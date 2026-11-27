-- Register view and reports. All amounts are minor units per currency; no currency conversion in M2.

-- Postings of one account (optionally with its sub-accounts) with a running balance per currency.
-- Raw signed values; the UI flips the sign for liability, income and equity accounts.
CREATE FUNCTION api.account_register(p_workspace_id uuid, p_account_id uuid, p_include_children boolean,
                                     p_from date, p_to date, p_limit int, p_offset int)
RETURNS TABLE (transaction_id uuid, booking_date date, description text, payee_name text, contact_name text,
               counter_accounts text, memo text, amount_minor bigint, currency text, balance_minor bigint, status text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH acc AS (SELECT a.id, a.full_path FROM finance.account a WHERE a.id = p_account_id AND a.workspace_id = p_workspace_id),
  rows AS (
    SELECT t.id AS tid, t.booking_date AS bdate, t.description AS descr, pe.name AS payee, c.name AS contact,
           (SELECT string_agg(a2.full_path, ', ' ORDER BY a2.full_path)
              FROM finance.posting p2 JOIN finance.account a2 ON a2.id = p2.account_id
             WHERE p2.transaction_id = t.id AND p2.id <> p.id) AS counter,
           p.memo AS pmemo, p.amount_minor AS amt, p.currency::text AS cur, t.status AS st,
           t.created_at AS tcreated, p."position" AS pos,
           sum(p.amount_minor) OVER (PARTITION BY p.currency
                                     ORDER BY t.booking_date, t.created_at, t.id, p."position") AS bal
    FROM finance.posting p
    JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void' AND t.workspace_id = p_workspace_id
    JOIN finance.account a ON a.id = p.account_id
    JOIN acc ON a.id = acc.id OR (coalesce(p_include_children, false) AND left(a.full_path, length(acc.full_path) + 1) = acc.full_path || ':')
    LEFT JOIN finance.payee pe ON pe.id = t.payee_id
    LEFT JOIN core.contact c ON c.id = t.contact_id)
  SELECT tid, bdate, descr, payee, contact, counter, pmemo, amt, cur, bal::bigint, st
  FROM rows
  WHERE (p_from IS NULL OR bdate >= p_from) AND (p_to IS NULL OR bdate <= p_to)
  ORDER BY bdate DESC, tcreated DESC, tid DESC, pos DESC
  LIMIT least(greatest(coalesce(p_limit, 200), 1), 1000) OFFSET greatest(coalesce(p_offset, 0), 0)
$$;

-- Income and expenses per month and currency. income = credits to income accounts, expense = debits to expense accounts.
CREATE FUNCTION api.report_monthly_summary(p_workspace_id uuid, p_from date, p_to date)
RETURNS TABLE (month date, currency text, income_minor bigint, expense_minor bigint, net_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT m.month, m.cur, m.inc, m.exp, m.inc - m.exp
  FROM (
    SELECT date_trunc('month', t.booking_date)::date AS month, p.currency::text AS cur,
           coalesce(sum(-p.amount_minor) FILTER (WHERE a.kind = 'income'), 0)::bigint AS inc,
           coalesce(sum(p.amount_minor)  FILTER (WHERE a.kind = 'expense'), 0)::bigint AS exp
    FROM finance.posting p
    JOIN finance.transaction t ON t.id = p.transaction_id
    JOIN finance.account a ON a.id = p.account_id
    WHERE t.workspace_id = p_workspace_id AND t.status <> 'void' AND a.kind IN ('income', 'expense')
      AND (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
    GROUP BY 1, 2) m
  ORDER BY m.month, m.cur
$$;

-- Spending by expense category. p_depth = number of path segments kept (2 -> Expenses:Food).
CREATE FUNCTION api.report_spending(p_workspace_id uuid, p_from date, p_to date, p_depth int)
RETURNS TABLE (category text, currency text, total_minor bigint, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT array_to_string((string_to_array(a.full_path, ':'))[1:greatest(coalesce(p_depth, 2), 1)], ':') AS category,
         p.currency::text, sum(p.amount_minor)::bigint, count(DISTINCT t.id)
  FROM finance.posting p
  JOIN finance.transaction t ON t.id = p.transaction_id
  JOIN finance.account a ON a.id = p.account_id
  WHERE t.workspace_id = p_workspace_id AND t.status <> 'void' AND a.kind = 'expense'
    AND (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
  GROUP BY 1, 2
  ORDER BY 3 DESC
$$;

-- Money sent to and received from each contact.
-- sent = outflows from asset accounts plus charges on liability accounts; received = inflows to asset accounts.
CREATE FUNCTION api.report_by_contact(p_workspace_id uuid, p_from date, p_to date)
RETURNS TABLE (contact_id uuid, contact_name text, currency text, sent_minor bigint, received_minor bigint, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT c.id, c.name, p.currency::text,
         coalesce(sum(-p.amount_minor) FILTER (WHERE p.amount_minor < 0 AND a.kind IN ('asset', 'liability')), 0)::bigint,
         coalesce(sum(p.amount_minor)  FILTER (WHERE p.amount_minor > 0 AND a.kind = 'asset'), 0)::bigint,
         count(DISTINCT t.id)
  FROM finance.transaction t
  JOIN core.contact c ON c.id = t.contact_id
  JOIN finance.posting p ON p.transaction_id = t.id
  JOIN finance.account a ON a.id = p.account_id
  WHERE t.workspace_id = p_workspace_id AND t.status <> 'void'
    AND (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
  GROUP BY c.id, c.name, p.currency
  HAVING coalesce(sum(-p.amount_minor) FILTER (WHERE p.amount_minor < 0 AND a.kind IN ('asset', 'liability')), 0) > 0
      OR coalesce(sum(p.amount_minor)  FILTER (WHERE p.amount_minor > 0 AND a.kind = 'asset'), 0) > 0
  ORDER BY 4 DESC, 2
$$;
