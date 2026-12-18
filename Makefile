.PHONY: pdf-test env up down logs reset psql db-test db-test-ledger db-test-import db-test-trends db-test-fixes db-test-budgets db-test-attachments db-test-projects db-test-ai web-dev api-logs obs-env obs-up obs-up-containers obs-down obs-logs obs-reload dashboards backup
env:        ; ./scripts/init-env.sh
up: env     ; docker compose up -d --build
down:       ; docker compose down
logs:       ; docker compose logs -f --tail=100
api-logs:   ; docker compose logs -f --tail=100 api
reset:      ; docker compose down -v   # DESTROYS database and file storage
psql:       ; docker compose exec postgres psql -U life_owner -d life
db-test:    ; docker compose exec -T postgres psql -U app_api -d life -v ON_ERROR_STOP=1 < db/tests/isolation.sql
pdf-test:       ; cd tools/pdf-to-csv && .venv/bin/python -m unittest -v test_reader
db-test-ledger: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/ledger.sql
db-test-trends: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/trends.sql
db-test-fixes:  ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/review_fixes.sql
db-test-budgets: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/budgets.sql
db-test-attachments: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/attachments.sql
db-test-projects: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/projects.sql
db-test-ai: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/ai.sql
db-test-import: ; docker compose exec -T postgres psql -U app_api -d life -v ON_ERROR_STOP=1 < db/tests/import.sql
web-dev:    ; cd frontend && npm install && npm run dev

OBS = -f docker-compose.yml -f docker-compose.observability.yml
obs-env:            ; ./scripts/add-obs-env.sh
obs-up: obs-env     ; docker compose $(OBS) up -d --build && ./scripts/create-metrics-role.sh && docker compose $(OBS) restart postgres-exporter
obs-up-containers: obs-env ; docker compose $(OBS) --profile containers up -d --build && ./scripts/create-metrics-role.sh && docker compose $(OBS) restart postgres-exporter
obs-down:           ; docker compose $(OBS) down
obs-logs:           ; docker compose $(OBS) logs -f --tail=50 prometheus grafana loki alloy alertmanager
obs-reload:         ; curl -fsS -X POST http://localhost:9090/-/reload && echo "Prometheus reloaded"
dashboards:         ; python3 infra/observability/grafana/gen_dashboards.py
backup:             ; ./scripts/backup.sh
