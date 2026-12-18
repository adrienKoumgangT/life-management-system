-- M4 (part 1): monthly budgets per expense category (including its sub-categories) or per tag, with optional rollover.
-- Reading uses `finance:report:read`; writing uses `finance:budget:write` (already seeded in 0003).
--
-- A budget is one amount per month for one currency, valid from `starts_on` (a month start) to `ends_on` (a month start, NULL = open).
-- Changing the amount applies to every month of that budget; to change it from a month on, end the budget and create a new one.
-- With rollover, what was left over (or overspent) in earlier months of the budget is added to the current month.

CREATE TABLE finance.budget (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  account_id   uuid REFERENCES finance.account(id),
  tag_id       uuid REFERENCES finance.tag(id),
  currency     char(3) NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  rollover     boolean NOT NULL DEFAULT false,
  starts_on    date NOT NULL CHECK (starts_on = date_trunc('month', starts_on::timestamp)::date),
  ends_on      date CHECK (ends_on IS NULL OR (ends_on = date_trunc('month', ends_on::timestamp)::date AND ends_on >= starts_on)),
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK ((account_id IS NOT NULL) <> (tag_id IS NOT NULL))
);
CREATE UNIQUE INDEX budget_account_uq ON finance.budget (workspace_id, account_id, currency) WHERE archived_at IS NULL AND account_id IS NOT NULL;
CREATE UNIQUE INDEX budget_tag_uq     ON finance.budget (workspace_id, tag_id, currency)     WHERE archived_at IS NULL AND tag_id IS NOT NULL;

-- Spending per month counted against one budget (void transactions ignored, never before the budget starts).
--  * category budget: postings on the account and its sub-accounts, in the budget's currency
--  * tag budget: postings on expense accounts of transactions that carry the tag
CREATE FUNCTION finance.budget_spend(p_ws uuid, p_budget uuid) RETURNS TABLE (mth date, spent bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
  WITH b AS (
    SELECT bd.*, a.full_path FROM finance.budget bd LEFT JOIN finance.account a ON a.id = bd.account_id
    WHERE bd.id = p_budget AND bd.workspace_id = p_ws
  )
  SELECT date_trunc('month', t.booking_date::timestamp)::date, sum(p.amount_minor)::bigint
  FROM b
  JOIN finance.account a2 ON a2.workspace_id = p_ws AND b.account_id IS NOT NULL
                         AND (a2.id = b.account_id OR left(a2.full_path, length(b.full_path) + 1) = b.full_path || ':')
  JOIN finance.posting p ON p.account_id = a2.id AND p.currency = b.currency
  JOIN finance.transaction t ON t.id = p.transaction_id AND t.status <> 'void' AND t.booking_date >= b.starts_on
  GROUP BY 1
  UNION ALL
  SELECT date_trunc('month', t.booking_date::timestamp)::date, sum(p.amount_minor)::bigint
  FROM b
  JOIN finance.transaction_tag tt ON tt.tag_id = b.tag_id
  JOIN finance.transaction t ON t.id = tt.transaction_id AND t.workspace_id = p_ws AND t.status <> 'void' AND t.booking_date >= b.starts_on
  JOIN finance.posting p ON p.transaction_id = t.id AND p.currency = b.currency
  JOIN finance.account a2 ON a2.id = p.account_id AND a2.kind = 'expense'
  WHERE b.tag_id IS NOT NULL
  GROUP BY 1
$$;

CREATE FUNCTION api.budget_create(p_workspace_id uuid, p_account_id uuid, p_tag text, p_currency text, p_amount_minor bigint,
                                  p_rollover boolean, p_starts_on date, p_ends_on date, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid; v_tag uuid; v_name text := lower(regexp_replace(btrim(coalesce(p_tag, '')), '^#', ''));
BEGIN
  IF (p_account_id IS NULL) = (v_name = '') THEN RAISE EXCEPTION 'budget_needs_one_target' USING ERRCODE = 'LF400'; END IF;
  IF p_account_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM finance.account a WHERE a.id = p_account_id AND a.workspace_id = p_workspace_id) THEN
      RAISE EXCEPTION 'account_not_found' USING ERRCODE = 'LF404';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM finance.account a WHERE a.id = p_account_id AND a.kind = 'expense') THEN
      RAISE EXCEPTION 'budget_account_must_be_expense' USING ERRCODE = 'LF400';
    END IF;
  ELSE
    IF v_name !~ '^[a-z0-9][a-z0-9:_.-]{0,49}$' THEN RAISE EXCEPTION 'invalid_tag' USING ERRCODE = 'LF400'; END IF;
    INSERT INTO finance.tag (workspace_id, name) VALUES (p_workspace_id, v_name) ON CONFLICT (workspace_id, name) DO NOTHING;
    SELECT g.id INTO v_tag FROM finance.tag g WHERE g.workspace_id = p_workspace_id AND g.name = v_name;
  END IF;
  INSERT INTO finance.budget (workspace_id, account_id, tag_id, currency, amount_minor, rollover, starts_on, ends_on)
  VALUES (p_workspace_id, p_account_id, v_tag, upper(p_currency), p_amount_minor, coalesce(p_rollover, false), p_starts_on, p_ends_on)
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.budget_created', 'budget', v_id, jsonb_build_object('amount_minor', p_amount_minor));
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'budget_exists' USING ERRCODE = 'LF409';
  WHEN check_violation OR not_null_violation OR invalid_text_representation OR string_data_right_truncation THEN
    RAISE EXCEPTION 'invalid_budget' USING ERRCODE = 'LF400';
END $$;

-- Amount, rollover and end month can change; the target and the start month cannot (they define the history).
CREATE PROCEDURE api.budget_update(p_workspace_id uuid, p_budget_id uuid, p_amount_minor bigint, p_rollover boolean,
                                   p_ends_on date, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE finance.budget SET amount_minor = p_amount_minor, rollover = coalesce(p_rollover, false), ends_on = p_ends_on, updated_at = now()
   WHERE id = p_budget_id AND workspace_id = p_workspace_id AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'budget_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.budget_updated', 'budget', p_budget_id, jsonb_build_object('amount_minor', p_amount_minor));
EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE EXCEPTION 'invalid_budget' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.budget_archive(p_workspace_id uuid, p_budget_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  UPDATE finance.budget SET archived_at = now(), updated_at = now()
   WHERE id = p_budget_id AND workspace_id = p_workspace_id AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'budget_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'finance.budget_archived', 'budget', p_budget_id, '{}'::jsonb);
END $$;

CREATE FUNCTION api.budget_list(p_workspace_id uuid)
RETURNS TABLE (id uuid, account_id uuid, account_path text, tag text, currency text, amount_minor bigint, rollover boolean,
               starts_on date, ends_on date)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT b.id, b.account_id, a.full_path, g.name, b.currency::text, b.amount_minor, b.rollover, b.starts_on, b.ends_on
  FROM finance.budget b
  LEFT JOIN finance.account a ON a.id = b.account_id
  LEFT JOIN finance.tag g ON g.id = b.tag_id
  WHERE b.workspace_id = p_workspace_id AND b.archived_at IS NULL
  ORDER BY coalesce(a.full_path, '#' || g.name), b.currency
$$;

-- Budget versus actual for one month. `carried_minor` is what earlier months left over (negative: overspent), 0 without rollover.
-- remaining = amount + carried - spent.
CREATE FUNCTION api.budget_status(p_workspace_id uuid, p_month date)
RETURNS TABLE (id uuid, account_id uuid, account_path text, tag text, currency text, month date, amount_minor bigint, rollover boolean,
               carried_minor bigint, spent_minor bigint, remaining_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH m AS (SELECT date_trunc('month', p_month::timestamp)::date AS mth)
  SELECT b.id, b.account_id, a.full_path, g.name, b.currency::text, m.mth, b.amount_minor, b.rollover,
         x.carried, x.spent, b.amount_minor + x.carried - x.spent
  FROM m
  JOIN finance.budget b ON b.workspace_id = p_workspace_id AND b.archived_at IS NULL
                       AND b.starts_on <= m.mth AND (b.ends_on IS NULL OR b.ends_on >= m.mth)
  LEFT JOIN finance.account a ON a.id = b.account_id
  LEFT JOIN finance.tag g ON g.id = b.tag_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(s.spent) FILTER (WHERE s.mth = m.mth), 0)::bigint AS spent,
           CASE WHEN b.rollover
                THEN ((extract(year FROM m.mth) * 12 + extract(month FROM m.mth)) - (extract(year FROM b.starts_on) * 12 + extract(month FROM b.starts_on)))::bigint * b.amount_minor
                     - coalesce(sum(s.spent) FILTER (WHERE s.mth < m.mth), 0)::bigint
                ELSE 0 END AS carried
    FROM finance.budget_spend(p_workspace_id, b.id) s
  ) x
  ORDER BY coalesce(a.full_path, '#' || g.name), b.currency
$$;

-- Month by month for one budget: what was available (amount plus carried) and what was spent.
CREATE FUNCTION api.budget_history(p_workspace_id uuid, p_budget_id uuid, p_from date, p_to date)
RETURNS TABLE (month date, amount_minor bigint, carried_minor bigint, spent_minor bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  WITH b AS (SELECT * FROM finance.budget WHERE id = p_budget_id AND workspace_id = p_workspace_id),
  months AS (
    SELECT gs::date AS mth
    FROM b, generate_series(b.starts_on::timestamp,
                            least(coalesce(b.ends_on, date_trunc('month', p_to::timestamp)::date), date_trunc('month', p_to::timestamp)::date)::timestamp,
                            interval '1 month') gs
  ),
  per AS (
    SELECT months.mth, b.amount_minor, b.rollover, coalesce(sum(s.spent), 0)::bigint AS spent
    FROM b CROSS JOIN months
    LEFT JOIN LATERAL finance.budget_spend(p_workspace_id, b.id) s ON s.mth = months.mth
    GROUP BY months.mth, b.amount_minor, b.rollover
  )
  SELECT per.mth, per.amount_minor,
         CASE WHEN per.rollover
              THEN coalesce(sum(per.amount_minor - per.spent) OVER (ORDER BY per.mth ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)::bigint
              ELSE 0 END,
         per.spent
  FROM per
  WHERE per.mth >= date_trunc('month', coalesce(p_from, DATE '0001-01-01')::timestamp)::date
  ORDER BY per.mth
$$;
