-- The project list and detail also return `projected_minor` (price where known, cost otherwise), for the projects dashboard.
DROP FUNCTION api.project_list(uuid, boolean);
DROP FUNCTION api.project_get(uuid, uuid);
DROP FUNCTION projects.project_summary(uuid, uuid, boolean);

CREATE FUNCTION projects.project_summary(p_ws uuid, p_project uuid, p_include_archived boolean)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               currency text, budget_minor bigint, tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date,
               cost_minor bigint, price_minor bigint, projected_minor bigint, progress int, costs jsonb)
LANGUAGE sql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT pr.id, pr.name, pr.description, pr.status, pr.starts_on, pr.due_on, g.name, pr.budget_id,
         CASE WHEN b.id IS NULL THEN NULL ELSE coalesce(ba.full_path, '#' || bg.name) || ' (' || b.currency || ')' END,
         pr.currency::text, pr.budget_minor,
         (SELECT count(*) FROM projects.task k WHERE k.project_id = pr.id AND k.status <> 'done'),
         (SELECT count(*) FROM projects.task k WHERE k.project_id = pr.id AND k.status = 'done'),
         (SELECT count(*) FROM projects.task k WHERE k.project_id = pr.id AND k.status <> 'done' AND k.due_on < current_date),
         (SELECT min(k.due_on) FROM projects.task k WHERE k.project_id = pr.id AND k.status <> 'done'),
         (SELECT coalesce(sum(l.cost_minor), 0)::bigint FROM projects.project_lines(pr.id) l),
         (SELECT coalesce(sum(l.price_minor), 0)::bigint FROM projects.project_lines(pr.id) l),
         (SELECT coalesce(sum(coalesce(l.price_minor, l.cost_minor)), 0)::bigint FROM projects.project_lines(pr.id) l),
         projects.project_progress(pr.id, NULL, true),
         coalesce((SELECT jsonb_agg(jsonb_build_object('currency', c.currency, 'spent_minor', c.spent) ORDER BY c.currency)
                     FROM (SELECT p.currency::text AS currency, sum(p.amount_minor)::bigint AS spent
                             FROM projects.project_tx_ids(p_ws, pr.id) x
                             JOIN finance.posting p ON p.transaction_id = x.transaction_id
                             JOIN finance.account a ON a.id = p.account_id AND a.kind = 'expense'
                            GROUP BY p.currency) c), '[]'::jsonb)
  FROM projects.project pr
  LEFT JOIN finance.tag g ON g.id = pr.tag_id
  LEFT JOIN finance.budget b ON b.id = pr.budget_id
  LEFT JOIN finance.account ba ON ba.id = b.account_id
  LEFT JOIN finance.tag bg ON bg.id = b.tag_id
  WHERE pr.workspace_id = p_ws AND (p_project IS NULL OR pr.id = p_project) AND (p_include_archived OR pr.status <> 'archived')
  ORDER BY (pr.status IN ('done', 'archived')), pr.due_on NULLS LAST, pr.name
$$;

CREATE FUNCTION api.project_list(p_workspace_id uuid, p_include_archived boolean)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               currency text, budget_minor bigint, tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date,
               cost_minor bigint, price_minor bigint, projected_minor bigint, progress int, costs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM projects.project_summary(p_workspace_id, NULL, coalesce(p_include_archived, false))
$$;

CREATE FUNCTION api.project_get(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               currency text, budget_minor bigint, tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date,
               cost_minor bigint, price_minor bigint, projected_minor bigint, progress int, costs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM projects.project_summary(p_workspace_id, p_project_id, true)
$$;
