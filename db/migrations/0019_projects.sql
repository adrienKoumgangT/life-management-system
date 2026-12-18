-- Projects: tasks and deadlines, linked to a budget, a tag and transactions.
-- Reading needs `projects:project:read`, writing `projects:project:write` (seeded below for the built-in roles).
--
-- A project costs what its transactions cost: expense postings of non-void transactions that carry the project's tag
-- or are linked to the project by hand. A project can also point at one budget to compare against (see the Budgets page).

INSERT INTO core.role_permission (role, permission)
SELECT r, p FROM (VALUES ('owner'), ('admin'), ('member')) AS roles(r), unnest(ARRAY['projects:project:read', 'projects:project:write']) AS p;
INSERT INTO core.role_permission (role, permission)
SELECT 'viewer', 'projects:project:read';

CREATE SCHEMA projects;

CREATE TABLE projects.project (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 200),
  description  text CHECK (length(description) <= 5000),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'done', 'archived')),
  starts_on    date,
  due_on       date,
  tag_id       uuid REFERENCES finance.tag(id),
  budget_id    uuid REFERENCES finance.budget(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (due_on IS NULL OR starts_on IS NULL OR due_on >= starts_on)
);
CREATE INDEX project_ws_idx ON projects.project (workspace_id, status);

CREATE TABLE projects.task (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects.project(id) ON DELETE CASCADE,
  title        text NOT NULL CHECK (btrim(title) <> '' AND length(title) <= 300),
  notes        text CHECK (length(notes) <= 5000),
  status       text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  due_on       date,
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_project_idx ON projects.task (project_id);
CREATE INDEX task_due_idx ON projects.task (workspace_id, due_on) WHERE status <> 'done';

CREATE TABLE projects.project_transaction (
  project_id     uuid NOT NULL REFERENCES projects.project(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES finance.transaction(id) ON DELETE CASCADE,
  workspace_id   uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, transaction_id)
);
CREATE INDEX project_transaction_tx_idx ON projects.project_transaction (transaction_id);

-- Transactions that belong to a project: tagged with its tag, or linked by hand. Void ones excluded.
CREATE FUNCTION projects.project_tx_ids(p_ws uuid, p_project uuid) RETURNS TABLE (transaction_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT t.id FROM finance.transaction t
  WHERE t.workspace_id = p_ws AND t.status <> 'void'
    AND (EXISTS (SELECT 1 FROM projects.project pr JOIN finance.transaction_tag tt ON tt.tag_id = pr.tag_id
                  WHERE pr.id = p_project AND pr.workspace_id = p_ws AND tt.transaction_id = t.id)
      OR EXISTS (SELECT 1 FROM projects.project_transaction l WHERE l.project_id = p_project AND l.transaction_id = t.id))
$$;

-- One row per project with task counts and cost per currency (a json array of {currency, spent_minor}).
CREATE FUNCTION projects.project_summary(p_ws uuid, p_project uuid, p_include_archived boolean)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date, costs jsonb)
LANGUAGE sql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT pr.id, pr.name, pr.description, pr.status, pr.starts_on, pr.due_on, g.name, pr.budget_id,
         CASE WHEN b.id IS NULL THEN NULL ELSE coalesce(ba.full_path, '#' || bg.name) || ' (' || b.currency || ')' END,
         (SELECT count(*) FROM projects.task k WHERE k.project_id = pr.id AND k.status <> 'done'),
         (SELECT count(*) FROM projects.task k WHERE k.project_id = pr.id AND k.status = 'done'),
         (SELECT count(*) FROM projects.task k WHERE k.project_id = pr.id AND k.status <> 'done' AND k.due_on < current_date),
         (SELECT min(k.due_on) FROM projects.task k WHERE k.project_id = pr.id AND k.status <> 'done'),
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

CREATE FUNCTION projects.resolve_links(p_ws uuid, p_tag text, p_budget uuid, OUT v_tag uuid)
LANGUAGE plpgsql SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_name text := lower(regexp_replace(btrim(coalesce(p_tag, '')), '^#', ''));
BEGIN
  IF p_budget IS NOT NULL AND NOT EXISTS (SELECT 1 FROM finance.budget b WHERE b.id = p_budget AND b.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'budget_not_found' USING ERRCODE = 'LF404';
  END IF;
  IF v_name <> '' THEN
    IF v_name !~ '^[a-z0-9][a-z0-9:_.-]{0,49}$' THEN RAISE EXCEPTION 'invalid_tag' USING ERRCODE = 'LF400'; END IF;
    INSERT INTO finance.tag (workspace_id, name) VALUES (p_ws, v_name) ON CONFLICT (workspace_id, name) DO NOTHING;
    SELECT g.id INTO v_tag FROM finance.tag g WHERE g.workspace_id = p_ws AND g.name = v_name;
  END IF;
END $$;

CREATE FUNCTION api.project_create(p_workspace_id uuid, p_name text, p_description text, p_starts_on date, p_due_on date,
                                   p_tag text, p_budget_id uuid, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid; v_tag uuid;
BEGIN
  v_tag := projects.resolve_links(p_workspace_id, p_tag, p_budget_id);
  INSERT INTO projects.project (workspace_id, name, description, starts_on, due_on, tag_id, budget_id)
  VALUES (p_workspace_id, btrim(p_name), nullif(btrim(p_description), ''), p_starts_on, p_due_on, v_tag, p_budget_id)
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.project_created', 'project', v_id, jsonb_build_object('name', btrim(p_name)));
  RETURN v_id;
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_project' USING ERRCODE = 'LF400';
END $$;

-- Replaces every editable field (the caller sends the whole project).
CREATE PROCEDURE api.project_update(p_workspace_id uuid, p_project_id uuid, p_name text, p_description text, p_status text,
                                    p_starts_on date, p_due_on date, p_tag text, p_budget_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_tag uuid;
BEGIN
  v_tag := projects.resolve_links(p_workspace_id, p_tag, p_budget_id);
  UPDATE projects.project SET name = btrim(p_name), description = nullif(btrim(p_description), ''), status = p_status,
         starts_on = p_starts_on, due_on = p_due_on, tag_id = v_tag, budget_id = p_budget_id, updated_at = now()
   WHERE id = p_project_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.project_updated', 'project', p_project_id, jsonb_build_object('status', p_status));
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_project' USING ERRCODE = 'LF400';
END $$;

-- Deleting a project removes its tasks and links; transactions, tags and budgets are untouched.
CREATE PROCEDURE api.project_delete(p_workspace_id uuid, p_project_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.project_deleted', 'project', p_project_id, '{}'::jsonb);
END $$;

CREATE FUNCTION api.project_list(p_workspace_id uuid, p_include_archived boolean)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date, costs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM projects.project_summary(p_workspace_id, NULL, coalesce(p_include_archived, false))
$$;

CREATE FUNCTION api.project_get(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date, costs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM projects.project_summary(p_workspace_id, p_project_id, true)
$$;

-- Tasks ---------------------------------------------------------------------------------------------------------
CREATE FUNCTION api.task_create(p_workspace_id uuid, p_project_id uuid, p_title text, p_notes text, p_due_on date, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404';
  END IF;
  INSERT INTO projects.task (workspace_id, project_id, title, notes, due_on)
  VALUES (p_workspace_id, p_project_id, btrim(p_title), nullif(btrim(p_notes), ''), p_due_on) RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.task_created', 'project', p_project_id, jsonb_build_object('task_id', v_id));
  RETURN v_id;
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_task' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.task_update(p_workspace_id uuid, p_task_id uuid, p_title text, p_notes text, p_status text, p_due_on date, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid;
BEGIN
  UPDATE projects.task SET title = btrim(p_title), notes = nullif(btrim(p_notes), ''), status = p_status, due_on = p_due_on,
         completed_at = CASE WHEN p_status = 'done' THEN coalesce(completed_at, now()) ELSE NULL END, updated_at = now()
   WHERE id = p_task_id AND workspace_id = p_workspace_id RETURNING project_id INTO v_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.task_updated', 'project', v_project, jsonb_build_object('task_id', p_task_id, 'status', p_status));
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_task' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.task_delete(p_workspace_id uuid, p_task_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid;
BEGIN
  DELETE FROM projects.task WHERE id = p_task_id AND workspace_id = p_workspace_id RETURNING project_id INTO v_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.task_deleted', 'project', v_project, jsonb_build_object('task_id', p_task_id));
END $$;

CREATE FUNCTION api.task_list(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, project_id uuid, title text, notes text, status text, due_on date, completed_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT k.id, k.project_id, k.title, k.notes, k.status, k.due_on, k.completed_at
  FROM projects.task k WHERE k.workspace_id = p_workspace_id AND k.project_id = p_project_id
  ORDER BY (k.status = 'done'), k.due_on NULLS LAST, k.created_at
$$;

-- Open tasks with a due date on or before p_until (overdue ones included), across active projects.
CREATE FUNCTION api.task_upcoming(p_workspace_id uuid, p_until date)
RETURNS TABLE (id uuid, project_id uuid, project_name text, title text, status text, due_on date, overdue boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT k.id, k.project_id, pr.name, k.title, k.status, k.due_on, k.due_on < current_date
  FROM projects.task k JOIN projects.project pr ON pr.id = k.project_id
  WHERE k.workspace_id = p_workspace_id AND k.status <> 'done' AND k.due_on IS NOT NULL AND k.due_on <= p_until
    AND pr.status IN ('active', 'on_hold')
  ORDER BY k.due_on, pr.name, k.title
$$;

-- Transactions of a project ----------------------------------------------------------------------------------------
CREATE PROCEDURE api.project_tx_link(p_workspace_id uuid, p_project_id uuid, p_transaction_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM finance.transaction WHERE id = p_transaction_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'transaction_not_found' USING ERRCODE = 'LF404';
  END IF;
  INSERT INTO projects.project_transaction (project_id, transaction_id, workspace_id)
  VALUES (p_project_id, p_transaction_id, p_workspace_id) ON CONFLICT DO NOTHING;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.transaction_linked', 'project', p_project_id, jsonb_build_object('transaction_id', p_transaction_id));
END $$;

CREATE PROCEDURE api.project_tx_unlink(p_workspace_id uuid, p_project_id uuid, p_transaction_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM projects.project_transaction WHERE project_id = p_project_id AND transaction_id = p_transaction_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'link_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.transaction_unlinked', 'project', p_project_id, jsonb_build_object('transaction_id', p_transaction_id));
END $$;

-- `via` says why it counts: the project's tag, a manual link, or both. `cost_minor` is the expense part of the transaction.
CREATE FUNCTION api.project_transactions(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (transaction_id uuid, booking_date date, description text, currency text, cost_minor bigint, via text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT t.id, t.booking_date, t.description, p.currency::text, sum(p.amount_minor)::bigint,
         CASE WHEN l.transaction_id IS NOT NULL AND tg.transaction_id IS NOT NULL THEN 'both'
              WHEN l.transaction_id IS NOT NULL THEN 'linked' ELSE 'tag' END
  FROM projects.project_tx_ids(p_workspace_id, p_project_id) x
  JOIN finance.transaction t ON t.id = x.transaction_id
  JOIN finance.posting p ON p.transaction_id = t.id
  JOIN finance.account a ON a.id = p.account_id AND a.kind = 'expense'
  LEFT JOIN projects.project_transaction l ON l.project_id = p_project_id AND l.transaction_id = t.id
  LEFT JOIN (SELECT tt.transaction_id FROM projects.project pr JOIN finance.transaction_tag tt ON tt.tag_id = pr.tag_id WHERE pr.id = p_project_id) tg
         ON tg.transaction_id = t.id
  GROUP BY t.id, t.booking_date, t.description, p.currency, l.transaction_id, tg.transaction_id
  ORDER BY t.booking_date DESC, t.id
$$;
