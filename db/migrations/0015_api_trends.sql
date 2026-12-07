-- Trends: net worth over time, monthly spending by category, and the per-category / per-person monthly series.
-- All amounts are minor units per currency, bucketed by the month of the booking date; voided transactions are ignored.

-- Month-end net worth: assets, liabilities (shown positive) and their difference, for every month in the range.
CREATE FUNCTION api.report_net_worth(p_workspace_id uuid, p_from date, p_to date)
RETURNS TABLE (month date, currency text, assets_minor bigint, liabilities_minor bigint, net_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH base AS (
    SELECT date_trunc('month', t.booking_date::timestamp)::date AS mth, p.currency::text AS cur, a.kind AS kind, sum(p.amount_minor) AS s
    FROM finance.posting p
    JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void'
    JOIN finance.account a ON a.id = p.account_id
    WHERE t.workspace_id = p_workspace_id AND a.kind IN ('asset', 'liability')
      AND t.booking_date < (date_trunc('month', p_to::timestamp) + interval '1 month')::date
    GROUP BY 1, 2, 3),
  curs AS (SELECT DISTINCT cur FROM base),
  spine AS (
    SELECT generate_series(date_trunc('month', p_from::timestamp), date_trunc('month', p_to::timestamp), interval '1 month')::date AS mth)
  SELECT sp.mth, c.cur,
         coalesce(sum(b.s) FILTER (WHERE b.kind = 'asset'), 0)::bigint,
         (-coalesce(sum(b.s) FILTER (WHERE b.kind = 'liability'), 0))::bigint,
         coalesce(sum(b.s), 0)::bigint
  FROM spine sp
  CROSS JOIN curs c
  LEFT JOIN base b ON b.cur = c.cur AND b.mth <= sp.mth
  GROUP BY sp.mth, c.cur
  ORDER BY sp.mth, c.cur
$$;

-- Spending (p_kind = expense) or income (p_kind = income) per month and category, categories cut at p_depth path segments.
CREATE FUNCTION api.report_category_monthly(p_workspace_id uuid, p_from date, p_to date, p_depth int, p_kind text)
RETURNS TABLE (month date, category text, currency text, total_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT date_trunc('month', t.booking_date::timestamp)::date,
         array_to_string((string_to_array(a.full_path, ':'))[1:greatest(coalesce(p_depth, 2), 1)], ':'),
         p.currency::text,
         (sum(p.amount_minor) * CASE WHEN a.kind = 'income' THEN -1 ELSE 1 END)::bigint
  FROM finance.posting p
  JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void'
  JOIN finance.account a ON a.id = p.account_id
  WHERE t.workspace_id = p_workspace_id AND a.kind = p_kind AND a.kind IN ('expense', 'income')
    AND (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
  GROUP BY 1, 2, 3, a.kind
  ORDER BY 1, 2
$$;

-- One account (with its sub-accounts) per month, in the account's natural sign (expense and income read as positive).
CREATE FUNCTION api.report_category_trend(p_workspace_id uuid, p_account_id uuid, p_from date, p_to date)
RETURNS TABLE (month date, currency text, total_minor bigint, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH acc AS (SELECT x.id, x.full_path, x.kind FROM finance.account x WHERE x.id = p_account_id AND x.workspace_id = p_workspace_id)
  SELECT date_trunc('month', t.booking_date::timestamp)::date, p.currency::text,
         (sum(p.amount_minor) * CASE WHEN acc.kind IN ('asset', 'expense') THEN 1 ELSE -1 END)::bigint,
         count(DISTINCT t.id)
  FROM acc
  JOIN finance.account a ON a.workspace_id = p_workspace_id
                        AND (a.id = acc.id OR left(a.full_path, length(acc.full_path) + 1) = acc.full_path || ':')
  JOIN finance.posting p ON p.account_id = a.id
  JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void'
  WHERE (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
  GROUP BY 1, 2, acc.kind
  ORDER BY 1, 2
$$;

-- The same account split by its direct children (the account itself shows up as its own path for direct postings).
CREATE FUNCTION api.report_category_breakdown(p_workspace_id uuid, p_account_id uuid, p_from date, p_to date)
RETURNS TABLE (child_path text, currency text, total_minor bigint, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH acc AS (SELECT x.id, x.full_path, x.kind FROM finance.account x WHERE x.id = p_account_id AND x.workspace_id = p_workspace_id)
  SELECT CASE WHEN a.id = acc.id THEN acc.full_path
              ELSE acc.full_path || ':' || split_part(substr(a.full_path, length(acc.full_path) + 2), ':', 1) END,
         p.currency::text,
         (sum(p.amount_minor) * CASE WHEN acc.kind IN ('asset', 'expense') THEN 1 ELSE -1 END)::bigint,
         count(DISTINCT t.id)
  FROM acc
  JOIN finance.account a ON a.workspace_id = p_workspace_id
                        AND (a.id = acc.id OR left(a.full_path, length(acc.full_path) + 1) = acc.full_path || ':')
  JOIN finance.posting p ON p.account_id = a.id
  JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void'
  WHERE (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
  GROUP BY 1, 2, acc.kind
  ORDER BY 3 DESC
$$;

-- Money sent to and received from one person per month (same definitions as api.report_by_contact).
CREATE FUNCTION api.report_contact_trend(p_workspace_id uuid, p_contact_id uuid, p_from date, p_to date)
RETURNS TABLE (month date, currency text, sent_minor bigint, received_minor bigint, tx_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT date_trunc('month', t.booking_date::timestamp)::date, p.currency::text,
         coalesce(sum(-p.amount_minor) FILTER (WHERE p.amount_minor < 0 AND a.kind IN ('asset', 'liability')), 0)::bigint,
         coalesce(sum(p.amount_minor)  FILTER (WHERE p.amount_minor > 0 AND a.kind = 'asset'), 0)::bigint,
         count(DISTINCT t.id)
  FROM finance.transaction t
  JOIN finance.posting p ON p.transaction_id = t.id
  JOIN finance.account a ON a.id = p.account_id
  WHERE t.workspace_id = p_workspace_id AND t.contact_id = p_contact_id AND t.status <> 'void'
    AND (p_from IS NULL OR t.booking_date >= p_from) AND (p_to IS NULL OR t.booking_date <= p_to)
  GROUP BY 1, 2
  HAVING coalesce(sum(-p.amount_minor) FILTER (WHERE p.amount_minor < 0 AND a.kind IN ('asset', 'liability')), 0) > 0
      OR coalesce(sum(p.amount_minor)  FILTER (WHERE p.amount_minor > 0 AND a.kind = 'asset'), 0) > 0
  ORDER BY 1, 2
$$;
