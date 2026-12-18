-- Project planning: a total budget and currency, people, categories, and per category activities, products, supplies and expenses.
--
-- Every planned line has a `cost` (the estimate: what you expect to spend) and a `price` (what it really cost, known at the end; NULL until then).
-- Activities are the existing tasks, extended with effort (hours or days) and progress. Products, supplies and expenses are `projects.item` rows.
-- All amounts are in the project's currency, which is fixed when the project is created.

ALTER TABLE projects.project
  ADD COLUMN currency     char(3) NOT NULL DEFAULT 'EUR',
  ADD COLUMN budget_minor bigint CHECK (budget_minor IS NULL OR budget_minor >= 0);
UPDATE projects.project pr SET currency = w.base_currency FROM core.workspace w WHERE w.id = pr.workspace_id;

CREATE TABLE projects.category (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects.project(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 100),
  position     int NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX category_name_uq ON projects.category (project_id, lower(name));

-- Deleting a category keeps its lines; they become uncategorised.
ALTER TABLE projects.task
  ADD COLUMN category_id uuid REFERENCES projects.category(id) ON DELETE SET NULL,
  ADD COLUMN cost_minor  bigint NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),
  ADD COLUMN price_minor bigint CHECK (price_minor IS NULL OR price_minor >= 0),
  ADD COLUMN effort      numeric(8,2) CHECK (effort IS NULL OR effort >= 0),
  ADD COLUMN effort_unit text NOT NULL DEFAULT 'hours' CHECK (effort_unit IN ('hours', 'days')),
  ADD COLUMN progress    int NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100);
UPDATE projects.task SET progress = 100 WHERE status = 'done';
CREATE INDEX task_category_idx ON projects.task (category_id);

CREATE TABLE projects.item (
  id           uuid PRIMARY KEY DEFAULT core.uuid_v7(),
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  project_id   uuid NOT NULL REFERENCES projects.project(id) ON DELETE CASCADE,
  category_id  uuid REFERENCES projects.category(id) ON DELETE SET NULL,
  kind         text NOT NULL CHECK (kind IN ('product', 'supply', 'expense')),
  name         text NOT NULL CHECK (btrim(name) <> '' AND length(name) <= 300),
  notes        text CHECK (length(notes) <= 5000),
  quantity     numeric(12,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit         text CHECK (length(unit) <= 20),
  cost_minor   bigint NOT NULL DEFAULT 0 CHECK (cost_minor >= 0),   -- estimate for the whole line
  price_minor  bigint CHECK (price_minor IS NULL OR price_minor >= 0), -- what it really cost
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX item_project_idx ON projects.item (project_id, kind);
CREATE INDEX item_category_idx ON projects.item (category_id);

CREATE TABLE projects.project_person (
  project_id   uuid NOT NULL REFERENCES projects.project(id) ON DELETE CASCADE,
  contact_id   uuid NOT NULL REFERENCES core.contact(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES core.workspace(id) ON DELETE CASCADE,
  role         text CHECK (length(role) <= 100),
  PRIMARY KEY (project_id, contact_id)
);

-- Routines whose signature or result changes ---------------------------------------------------------------------
DROP FUNCTION api.project_create(uuid, text, text, date, date, text, uuid, jsonb);
DROP PROCEDURE api.project_update(uuid, uuid, text, text, text, date, date, text, uuid, jsonb);
DROP FUNCTION api.project_list(uuid, boolean);
DROP FUNCTION api.project_get(uuid, uuid);
DROP FUNCTION projects.project_summary(uuid, uuid, boolean);
DROP FUNCTION api.task_create(uuid, uuid, text, text, date, jsonb);
DROP PROCEDURE api.task_update(uuid, uuid, text, text, text, date, jsonb);
DROP FUNCTION api.task_list(uuid, uuid);

-- Planned totals of a project: estimate (cost), actual (price), projected (price where known, else cost).
CREATE FUNCTION projects.project_lines(p_project uuid)
RETURNS TABLE (kind text, category_id uuid, cost_minor bigint, price_minor bigint, n bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT 'activity'::text, k.category_id, k.cost_minor, k.price_minor, 1::bigint FROM projects.task k WHERE k.project_id = p_project
  UNION ALL
  SELECT i.kind, i.category_id, i.cost_minor, i.price_minor, 1 FROM projects.item i WHERE i.project_id = p_project
$$;

-- Done share of the activities, weighted by effort (a day counts as 8 hours; no effort counts as 1 hour).
CREATE FUNCTION projects.project_progress(p_project uuid, p_category uuid, p_all boolean) RETURNS int
LANGUAGE sql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT coalesce(round(sum(w * progress) / nullif(sum(w), 0))::int, 0) FROM (
    SELECT k.progress, coalesce(nullif(k.effort * CASE k.effort_unit WHEN 'days' THEN 8 ELSE 1 END, 0), 1) AS w
    FROM projects.task k
    WHERE k.project_id = p_project AND (p_all OR k.category_id IS NOT DISTINCT FROM p_category)
  ) x
$$;

CREATE FUNCTION projects.project_summary(p_ws uuid, p_project uuid, p_include_archived boolean)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               currency text, budget_minor bigint, tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date,
               cost_minor bigint, price_minor bigint, progress int, costs jsonb)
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
               cost_minor bigint, price_minor bigint, progress int, costs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM projects.project_summary(p_workspace_id, NULL, coalesce(p_include_archived, false))
$$;

CREATE FUNCTION api.project_get(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, name text, description text, status text, starts_on date, due_on date, tag text, budget_id uuid, budget_label text,
               currency text, budget_minor bigint, tasks_open bigint, tasks_done bigint, tasks_overdue bigint, next_due date,
               cost_minor bigint, price_minor bigint, progress int, costs jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT * FROM projects.project_summary(p_workspace_id, p_project_id, true)
$$;

-- p_currency NULL = the workspace's base currency. The currency cannot change afterwards.
CREATE FUNCTION api.project_create(p_workspace_id uuid, p_name text, p_description text, p_starts_on date, p_due_on date,
                                   p_tag text, p_budget_id uuid, p_currency text, p_budget_minor bigint, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid; v_tag uuid; v_cur text;
BEGIN
  v_tag := projects.resolve_links(p_workspace_id, p_tag, p_budget_id);
  v_cur := coalesce(nullif(upper(btrim(p_currency)), ''), (SELECT w.base_currency::text FROM core.workspace w WHERE w.id = p_workspace_id));
  INSERT INTO projects.project (workspace_id, name, description, starts_on, due_on, tag_id, budget_id, currency, budget_minor)
  VALUES (p_workspace_id, btrim(p_name), nullif(btrim(p_description), ''), p_starts_on, p_due_on, v_tag, p_budget_id, v_cur, p_budget_minor)
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.project_created', 'project', v_id, jsonb_build_object('name', btrim(p_name)));
  RETURN v_id;
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_project' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.project_update(p_workspace_id uuid, p_project_id uuid, p_name text, p_description text, p_status text,
                                    p_starts_on date, p_due_on date, p_tag text, p_budget_id uuid, p_budget_minor bigint, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_tag uuid;
BEGIN
  v_tag := projects.resolve_links(p_workspace_id, p_tag, p_budget_id);
  UPDATE projects.project SET name = btrim(p_name), description = nullif(btrim(p_description), ''), status = p_status,
         starts_on = p_starts_on, due_on = p_due_on, tag_id = v_tag, budget_id = p_budget_id, budget_minor = p_budget_minor, updated_at = now()
   WHERE id = p_project_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.project_updated', 'project', p_project_id, jsonb_build_object('status', p_status));
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_project' USING ERRCODE = 'LF400';
END $$;

-- Categories ------------------------------------------------------------------------------------------------------
CREATE FUNCTION api.category_create(p_workspace_id uuid, p_project_id uuid, p_name text, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404';
  END IF;
  INSERT INTO projects.category (workspace_id, project_id, name, position)
  VALUES (p_workspace_id, p_project_id, btrim(p_name), (SELECT coalesce(max(position), 0) + 1 FROM projects.category WHERE project_id = p_project_id))
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.category_created', 'project', p_project_id, jsonb_build_object('category_id', v_id));
  RETURN v_id;
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_exists' USING ERRCODE = 'LF409';
  WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN RAISE EXCEPTION 'invalid_category' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.category_update(p_workspace_id uuid, p_category_id uuid, p_name text, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid;
BEGIN
  UPDATE projects.category SET name = btrim(p_name) WHERE id = p_category_id AND workspace_id = p_workspace_id RETURNING project_id INTO v_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.category_updated', 'project', v_project, jsonb_build_object('category_id', p_category_id));
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_exists' USING ERRCODE = 'LF409';
  WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN RAISE EXCEPTION 'invalid_category' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.category_delete(p_workspace_id uuid, p_category_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid;
BEGIN
  DELETE FROM projects.category WHERE id = p_category_id AND workspace_id = p_workspace_id RETURNING project_id INTO v_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.category_deleted', 'project', v_project, jsonb_build_object('category_id', p_category_id));
END $$;

CREATE FUNCTION api.category_list(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, name text, "position" int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT c.id, c.name, c.position FROM projects.category c
  WHERE c.workspace_id = p_workspace_id AND c.project_id = p_project_id ORDER BY c.position, c.name
$$;

-- Activities (tasks) ----------------------------------------------------------------------------------------------
-- Status and progress stay consistent: done means 100 %, 100 % means done, some progress on a to-do means in progress.
CREATE FUNCTION projects.task_state(p_status text, p_progress int, OUT v_status text, OUT v_progress int)
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  v_status := p_status; v_progress := coalesce(p_progress, 0);
  IF v_progress NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'invalid_task' USING ERRCODE = 'LF400'; END IF;
  IF v_status = 'done' THEN v_progress := 100;
  ELSIF v_progress = 100 THEN v_status := 'done';
  ELSIF v_progress > 0 AND v_status = 'todo' THEN v_status := 'doing'; END IF;
END $$;

CREATE FUNCTION projects.check_category(p_ws uuid, p_project uuid, p_category uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF p_category IS NOT NULL AND NOT EXISTS (SELECT 1 FROM projects.category c WHERE c.id = p_category AND c.project_id = p_project AND c.workspace_id = p_ws) THEN
    RAISE EXCEPTION 'category_not_found' USING ERRCODE = 'LF404';
  END IF;
END $$;

CREATE FUNCTION api.task_create(p_workspace_id uuid, p_project_id uuid, p_category_id uuid, p_title text, p_notes text, p_due_on date,
                                p_cost_minor bigint, p_price_minor bigint, p_effort double precision, p_effort_unit text, p_progress int, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid; st record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404';
  END IF;
  PERFORM projects.check_category(p_workspace_id, p_project_id, p_category_id);
  SELECT * INTO st FROM projects.task_state('todo', p_progress);
  INSERT INTO projects.task (workspace_id, project_id, category_id, title, notes, due_on, cost_minor, price_minor, effort, effort_unit, progress, status, completed_at)
  VALUES (p_workspace_id, p_project_id, p_category_id, btrim(p_title), nullif(btrim(p_notes), ''), p_due_on, coalesce(p_cost_minor, 0), p_price_minor,
          p_effort, coalesce(p_effort_unit, 'hours'), st.v_progress, st.v_status, CASE WHEN st.v_status = 'done' THEN now() END)
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.task_created', 'project', p_project_id, jsonb_build_object('task_id', v_id));
  RETURN v_id;
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_task' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.task_update(p_workspace_id uuid, p_task_id uuid, p_category_id uuid, p_title text, p_notes text, p_status text, p_due_on date,
                                 p_cost_minor bigint, p_price_minor bigint, p_effort double precision, p_effort_unit text, p_progress int, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid; st record;
BEGIN
  SELECT project_id INTO v_project FROM projects.task WHERE id = p_task_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'task_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM projects.check_category(p_workspace_id, v_project, p_category_id);
  SELECT * INTO st FROM projects.task_state(p_status, p_progress);
  UPDATE projects.task SET category_id = p_category_id, title = btrim(p_title), notes = nullif(btrim(p_notes), ''), status = st.v_status, due_on = p_due_on,
         cost_minor = coalesce(p_cost_minor, 0), price_minor = p_price_minor, effort = p_effort, effort_unit = coalesce(p_effort_unit, 'hours'),
         progress = st.v_progress,
         completed_at = CASE WHEN st.v_status = 'done' THEN coalesce(completed_at, now()) ELSE NULL END, updated_at = now()
   WHERE id = p_task_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.task_updated', 'project', v_project, jsonb_build_object('task_id', p_task_id, 'status', st.v_status));
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_task' USING ERRCODE = 'LF400';
END $$;

CREATE FUNCTION api.task_list(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, project_id uuid, category_id uuid, title text, notes text, status text, due_on date, completed_at timestamptz,
               cost_minor bigint, price_minor bigint, effort double precision, effort_unit text, progress int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT k.id, k.project_id, k.category_id, k.title, k.notes, k.status, k.due_on, k.completed_at, k.cost_minor, k.price_minor, k.effort::float8, k.effort_unit, k.progress
  FROM projects.task k WHERE k.workspace_id = p_workspace_id AND k.project_id = p_project_id
  ORDER BY (k.status = 'done'), k.due_on NULLS LAST, k.created_at
$$;

-- Products, supplies, expenses -------------------------------------------------------------------------------------
CREATE FUNCTION api.item_create(p_workspace_id uuid, p_project_id uuid, p_category_id uuid, p_kind text, p_name text, p_notes text,
                                p_quantity double precision, p_unit text, p_cost_minor bigint, p_price_minor bigint, p_ctx jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404';
  END IF;
  PERFORM projects.check_category(p_workspace_id, p_project_id, p_category_id);
  INSERT INTO projects.item (workspace_id, project_id, category_id, kind, name, notes, quantity, unit, cost_minor, price_minor)
  VALUES (p_workspace_id, p_project_id, p_category_id, p_kind, btrim(p_name), nullif(btrim(p_notes), ''), coalesce(p_quantity, 1),
          nullif(btrim(p_unit), ''), coalesce(p_cost_minor, 0), p_price_minor)
  RETURNING id INTO v_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.item_created', 'project', p_project_id, jsonb_build_object('item_id', v_id, 'kind', p_kind));
  RETURN v_id;
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_item' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.item_update(p_workspace_id uuid, p_item_id uuid, p_category_id uuid, p_name text, p_notes text,
                                 p_quantity double precision, p_unit text, p_cost_minor bigint, p_price_minor bigint, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid;
BEGIN
  SELECT project_id INTO v_project FROM projects.item WHERE id = p_item_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM projects.check_category(p_workspace_id, v_project, p_category_id);
  UPDATE projects.item SET category_id = p_category_id, name = btrim(p_name), notes = nullif(btrim(p_notes), ''), quantity = coalesce(p_quantity, 1),
         unit = nullif(btrim(p_unit), ''), cost_minor = coalesce(p_cost_minor, 0), price_minor = p_price_minor, updated_at = now()
   WHERE id = p_item_id;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.item_updated', 'project', v_project, jsonb_build_object('item_id', p_item_id));
EXCEPTION WHEN check_violation OR not_null_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_item' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.item_delete(p_workspace_id uuid, p_item_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_project uuid;
BEGIN
  DELETE FROM projects.item WHERE id = p_item_id AND workspace_id = p_workspace_id RETURNING project_id INTO v_project;
  IF NOT FOUND THEN RAISE EXCEPTION 'item_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.item_deleted', 'project', v_project, jsonb_build_object('item_id', p_item_id));
END $$;

CREATE FUNCTION api.item_list(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (id uuid, project_id uuid, category_id uuid, kind text, name text, notes text, quantity double precision, unit text, cost_minor bigint, price_minor bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT i.id, i.project_id, i.category_id, i.kind, i.name, i.notes, i.quantity::float8, i.unit, i.cost_minor, i.price_minor
  FROM projects.item i WHERE i.workspace_id = p_workspace_id AND i.project_id = p_project_id ORDER BY i.kind, i.created_at
$$;

-- People ----------------------------------------------------------------------------------------------------------
CREATE PROCEDURE api.project_person_set(p_workspace_id uuid, p_project_id uuid, p_contact_id uuid, p_role text, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM core.contact WHERE id = p_contact_id AND workspace_id = p_workspace_id) THEN
    RAISE EXCEPTION 'contact_not_found' USING ERRCODE = 'LF404';
  END IF;
  INSERT INTO projects.project_person (project_id, contact_id, workspace_id, role)
  VALUES (p_project_id, p_contact_id, p_workspace_id, nullif(btrim(p_role), ''))
  ON CONFLICT (project_id, contact_id) DO UPDATE SET role = EXCLUDED.role;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.person_set', 'project', p_project_id, jsonb_build_object('contact_id', p_contact_id));
EXCEPTION WHEN check_violation OR string_data_right_truncation THEN
  RAISE EXCEPTION 'invalid_project' USING ERRCODE = 'LF400';
END $$;

CREATE PROCEDURE api.project_person_remove(p_workspace_id uuid, p_project_id uuid, p_contact_id uuid, p_ctx jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
BEGIN
  DELETE FROM projects.project_person WHERE project_id = p_project_id AND contact_id = p_contact_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'person_not_found' USING ERRCODE = 'LF404'; END IF;
  PERFORM core.audit_ctx(p_workspace_id, p_ctx, 'projects.person_removed', 'project', p_project_id, jsonb_build_object('contact_id', p_contact_id));
END $$;

CREATE FUNCTION api.project_person_list(p_workspace_id uuid, p_project_id uuid)
RETURNS TABLE (contact_id uuid, name text, kind text, email text, phone text, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
  SELECT c.id, c.name, c.kind, c.email, c.phone, pp.role
  FROM projects.project_person pp JOIN core.contact c ON c.id = pp.contact_id
  WHERE pp.workspace_id = p_workspace_id AND pp.project_id = p_project_id ORDER BY c.name
$$;

-- Dashboard -------------------------------------------------------------------------------------------------------
-- One json document: totals against the budget, progress, effort, per kind and per category (null id = uncategorised),
-- the ledger cost (real transactions), the next deadlines and the people count.
--   estimate = sum of costs, actual = sum of prices known so far, projected = price where known, else cost.
CREATE FUNCTION api.project_dashboard(p_workspace_id uuid, p_project_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, core, pg_temp AS $$
DECLARE v_pr record; v jsonb;
BEGIN
  SELECT * INTO v_pr FROM projects.project WHERE id = p_project_id AND workspace_id = p_workspace_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'LF404'; END IF;
  SELECT jsonb_build_object(
    'currency', v_pr.currency,
    'budget_minor', v_pr.budget_minor,
    'estimate_minor', (SELECT coalesce(sum(l.cost_minor), 0) FROM projects.project_lines(p_project_id) l),
    'actual_minor',   (SELECT coalesce(sum(l.price_minor), 0) FROM projects.project_lines(p_project_id) l),
    'projected_minor',(SELECT coalesce(sum(coalesce(l.price_minor, l.cost_minor)), 0) FROM projects.project_lines(p_project_id) l),
    'progress', projects.project_progress(p_project_id, NULL, true),
    'tasks', jsonb_build_object(
      'total',   (SELECT count(*) FROM projects.task k WHERE k.project_id = p_project_id),
      'done',    (SELECT count(*) FROM projects.task k WHERE k.project_id = p_project_id AND k.status = 'done'),
      'overdue', (SELECT count(*) FROM projects.task k WHERE k.project_id = p_project_id AND k.status <> 'done' AND k.due_on < current_date)),
    'effort', jsonb_build_object(
      'hours', (SELECT coalesce(sum(k.effort), 0) FROM projects.task k WHERE k.project_id = p_project_id AND k.effort_unit = 'hours'),
      'days',  (SELECT coalesce(sum(k.effort), 0) FROM projects.task k WHERE k.project_id = p_project_id AND k.effort_unit = 'days')),
    'people', (SELECT count(*) FROM projects.project_person pp WHERE pp.project_id = p_project_id),
    'by_kind', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'count', x.n, 'cost_minor', x.cost, 'price_minor', x.price) ORDER BY x.kind)
                           FROM (SELECT l.kind, sum(l.n) AS n, sum(l.cost_minor) AS cost, sum(l.price_minor) AS price
                                   FROM projects.project_lines(p_project_id) l GROUP BY l.kind) x), '[]'::jsonb),
    'by_category', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'count', x.n, 'cost_minor', x.cost, 'price_minor', x.price,
                                                               'progress', projects.project_progress(p_project_id, x.id, false)) ORDER BY x.pos, x.name)
                               FROM (SELECT c.id, coalesce(c.name, 'Uncategorised') AS name, coalesce(c.position, 1000000) AS pos,
                                            coalesce(sum(l.n), 0) AS n, coalesce(sum(l.cost_minor), 0) AS cost, coalesce(sum(l.price_minor), 0) AS price
                                       FROM projects.category c
                                       FULL JOIN projects.project_lines(p_project_id) l ON l.category_id = c.id
                                      WHERE (c.project_id = p_project_id OR c.id IS NULL)
                                      GROUP BY c.id, c.name, c.position
                                     HAVING c.id IS NOT NULL OR sum(l.n) > 0) x), '[]'::jsonb),
    'ledger', (SELECT coalesce(jsonb_agg(jsonb_build_object('currency', c.currency, 'spent_minor', c.spent) ORDER BY c.currency), '[]'::jsonb)
                 FROM (SELECT p.currency::text AS currency, sum(p.amount_minor)::bigint AS spent
                         FROM projects.project_tx_ids(p_workspace_id, p_project_id) x
                         JOIN finance.posting p ON p.transaction_id = x.transaction_id
                         JOIN finance.account a ON a.id = p.account_id AND a.kind = 'expense'
                        GROUP BY p.currency) c),
    'next_tasks', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'due_on', t.due_on, 'progress', t.progress, 'overdue', t.due_on < current_date) ORDER BY t.due_on)
                              FROM (SELECT k.id, k.title, k.due_on, k.progress FROM projects.task k
                                     WHERE k.project_id = p_project_id AND k.status <> 'done' AND k.due_on IS NOT NULL ORDER BY k.due_on LIMIT 5) t), '[]'::jsonb)
  ) INTO v;
  RETURN v;
END $$;
