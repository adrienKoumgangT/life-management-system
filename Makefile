.PHONY: env up down logs reset psql db-test db-test-ledger web-dev api-logs
env:        ; ./scripts/init-env.sh
up: env     ; docker compose up -d --build
down:       ; docker compose down
logs:       ; docker compose logs -f --tail=100
api-logs:   ; docker compose logs -f --tail=100 api
reset:      ; docker compose down -v   # DESTROYS database and file storage
psql:       ; docker compose exec postgres psql -U life_owner -d life
db-test:    ; docker compose exec -T postgres psql -U app_api -d life -v ON_ERROR_STOP=1 < db/tests/isolation.sql
db-test-ledger: ; docker compose exec -T postgres psql -U life_owner -d life -v ON_ERROR_STOP=1 < db/tests/ledger.sql
web-dev:    ; cd frontend && npm install && npm run dev
