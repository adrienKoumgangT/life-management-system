#!/usr/bin/env python3
"""Generates the Grafana dashboards in ./dashboards. Edit here, then run: python3 gen_dashboards.py"""
import json, pathlib

OUT = pathlib.Path(__file__).parent / "dashboards"
PROM = {"type": "prometheus", "uid": "prometheus"}
LOKI = {"type": "loki", "uid": "loki"}


class Board:
    def __init__(self, uid, title, tags, variables=None):
        self.uid, self.title, self.tags, self.vars = uid, title, tags, variables or []
        self.panels, self._id, self._row_y = [], 0, 0

    def _next(self):
        self._id += 1
        return self._id

    def row(self, title):
        self.panels.append({"id": self._next(), "type": "row", "title": title, "collapsed": False,
                            "gridPos": {"h": 1, "w": 24, "x": 0, "y": self._row_y}})
        self._row_y += 1

    def _place(self, w, h, x):
        pos = {"h": h, "w": w, "x": x, "y": self._row_y}
        return pos

    def stat(self, title, expr, x, w=6, unit="short", thresholds=None, desc=""):
        steps = thresholds or [{"color": "green", "value": None}]
        self.panels.append({
            "id": self._next(), "type": "stat", "title": title, "description": desc, "datasource": PROM,
            "gridPos": self._place(w, 4, x),
            "targets": [{"refId": "A", "expr": expr, "datasource": PROM}],
            "fieldConfig": {"defaults": {"unit": unit, "thresholds": {"mode": "absolute", "steps": steps}}, "overrides": []},
            "options": {"reduceOptions": {"calcs": ["lastNotNull"]}, "colorMode": "value", "graphMode": "area"},
        })

    def ts(self, title, targets, x, w=12, h=8, unit="short", desc="", stack=False):
        self.panels.append({
            "id": self._next(), "type": "timeseries", "title": title, "description": desc, "datasource": PROM,
            "gridPos": self._place(w, h, x),
            "targets": [{"refId": chr(65 + i), "expr": e, "legendFormat": l, "datasource": PROM} for i, (e, l) in enumerate(targets)],
            "fieldConfig": {"defaults": {"unit": unit, "custom": {"fillOpacity": 15 if stack else 5, "stacking": {"mode": "normal" if stack else "none"}}}, "overrides": []},
            "options": {"legend": {"displayMode": "table", "placement": "bottom", "calcs": ["lastNotNull", "max"]}, "tooltip": {"mode": "multi"}},
        })

    def logs(self, title, expr, x=0, w=24, h=10):
        self.panels.append({
            "id": self._next(), "type": "logs", "title": title, "datasource": LOKI,
            "gridPos": self._place(w, h, x),
            "targets": [{"refId": "A", "expr": expr, "datasource": LOKI}],
            "options": {"showTime": True, "wrapLogMessage": True, "enableLogDetails": True, "sortOrder": "Descending", "prettifyLogMessage": False},
        })

    def logvol(self, title, expr, x=0, w=24, h=6):
        self.panels.append({
            "id": self._next(), "type": "timeseries", "title": title, "datasource": LOKI,
            "gridPos": self._place(w, h, x),
            "targets": [{"refId": "A", "expr": expr, "legendFormat": "{{service}}", "datasource": LOKI}],
            "fieldConfig": {"defaults": {"unit": "short", "custom": {"fillOpacity": 30, "stacking": {"mode": "normal"}, "drawStyle": "bars"}}, "overrides": []},
            "options": {"legend": {"displayMode": "list", "placement": "bottom"}},
        })

    def advance(self, rows):
        self._row_y += rows

    def save(self, name):
        doc = {
            "uid": self.uid, "title": self.title, "tags": self.tags, "schemaVersion": 39, "version": 1,
            "editable": False, "timezone": "browser", "refresh": "30s", "time": {"from": "now-3h", "to": "now"},
            "templating": {"list": self.vars}, "annotations": {"list": []}, "panels": self.panels,
        }
        (OUT / name).write_text(json.dumps(doc, indent=2) + "\n")


def ok_warn_crit(warn, crit):
    return [{"color": "green", "value": None}, {"color": "orange", "value": warn}, {"color": "red", "value": crit}]


# ------------------------------------------------------------------------------------------------ API
b = Board("life-api", "Life: API", ["life"])
b.row("Traffic and errors")
b.stat("Requests / s", "sum(rate(http_requests_total[5m]))", 0, unit="reqps")
b.stat("5xx error rate", 'sum(rate(http_requests_total{status=~"5.."}[5m])) / clamp_min(sum(rate(http_requests_total[5m])), 0.001)', 6,
       unit="percentunit", thresholds=ok_warn_crit(0.01, 0.05), desc="Share of requests answered with a server error.")
b.stat("p95 latency", "histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))", 12, unit="s",
       thresholds=ok_warn_crit(0.5, 1))
b.stat("In flight", "sum(http_requests_in_flight)", 18)
b.advance(4)
b.ts("Requests per route", [("sum by (path) (rate(http_requests_total[5m]))", "{{path}}")], 0, unit="reqps", stack=True)
b.ts("Responses by status", [("sum by (status) (rate(http_requests_total[5m]))", "{{status}}")], 12, unit="reqps", stack=True)
b.advance(8)
b.ts("Latency p50 / p95 / p99", [
    ("histogram_quantile(0.50, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))", "p50"),
    ("histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))", "p95"),
    ("histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))", "p99")], 0, unit="s")
b.ts("p95 latency by route", [("histogram_quantile(0.95, sum by (le, path) (rate(http_request_duration_seconds_bucket[5m])))", "{{path}}")], 12, unit="s")
b.advance(8)
b.row("Database")
b.ts("Routine p95 latency", [("histogram_quantile(0.95, sum by (le, routine) (rate(db_routine_duration_seconds_bucket[5m])))", "{{routine}}")], 0, unit="s",
     desc="Time spent in each api.* function or procedure called by the backend.")
b.ts("Routine calls / s", [("sum by (routine) (rate(db_routine_duration_seconds_count[5m]))", "{{routine}}")], 12, unit="ops", stack=True)
b.advance(8)
b.ts("Routine errors / s", [('sum by (routine) (rate(db_routine_duration_seconds_count{result="error"}[5m]))', "{{routine}}")], 0, unit="ops")
b.ts("Connection pool", [("db_pool_connections", "{{state}}")], 12)
b.advance(8)
b.row("Security and business events")
b.ts("Sign-in and second-factor events (5 min)", [("sum by (event, result) (increase(auth_events_total[5m]))", "{{event}} {{result}}")], 0)
b.ts("Ledger writes (1 h)", [("sum by (action) (increase(finance_writes_total[1h]))", "{{action}}")], 12)
b.advance(8)
b.row("Logs")
b.logs("API logs", '{service="api"}')
b.save("life-api.json")

# ------------------------------------------------------------------------------------ infrastructure
b = Board("life-infra", "Life: Infrastructure", ["life"])
b.row("Availability")
b.stat("API", 'min(probe_success{instance="http://api:8080/api/v1/health"})', 0, w=4, unit="bool_on_off", thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}])
b.stat("Web", 'min(probe_success{instance="http://web/"})', 4, w=4, unit="bool_on_off", thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}])
b.stat("RustFS", 'min(probe_success{instance="rustfs:9000"})', 8, w=4, unit="bool_on_off", thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}])
b.stat("PostgreSQL", "min(pg_up)", 12, w=4, unit="bool_on_off", thresholds=[{"color": "red", "value": None}, {"color": "green", "value": 1}])
b.stat("Database size", 'pg_database_size_bytes{datname="life"}', 16, w=4, unit="bytes")
b.stat("Firing alerts", 'count(ALERTS{alertstate="firing"}) or vector(0)', 20, w=4, thresholds=ok_warn_crit(1, 1))
b.advance(4)
b.ts("Probe duration", [("probe_duration_seconds", "{{instance}}")], 0, unit="s")
b.ts("Scrape targets up", [("up", "{{job}}")], 12)
b.advance(8)
b.row("PostgreSQL")
b.ts("Connections", [("sum by (state) (pg_stat_activity_count{datname=\"life\"})", "{{state}}"), ("pg_stat_database_numbackends{datname=\"life\"}", "backends")], 0)
b.ts("Transactions / s", [('rate(pg_stat_database_xact_commit{datname="life"}[5m])', "commit"), ('rate(pg_stat_database_xact_rollback{datname="life"}[5m])', "rollback")], 12, unit="ops")
b.advance(8)
b.ts("Cache hit ratio", [('pg_stat_database_blks_hit{datname="life"} / clamp_min(pg_stat_database_blks_hit{datname="life"} + pg_stat_database_blks_read{datname="life"}, 1)', "hit ratio")], 0, unit="percentunit")
b.ts("Rows returned / fetched / written per s", [
    ('rate(pg_stat_database_tup_returned{datname="life"}[5m])', "returned"),
    ('rate(pg_stat_database_tup_fetched{datname="life"}[5m])', "fetched"),
    ('rate(pg_stat_database_tup_inserted{datname="life"}[5m])', "inserted"),
    ('rate(pg_stat_database_tup_updated{datname="life"}[5m])', "updated")], 12, unit="ops")
b.advance(8)
b.row("Web server")
b.ts("nginx requests / s", [("rate(nginx_http_requests_total[5m])", "requests")], 0, unit="reqps")
b.ts("nginx connections", [("nginx_connections_active", "active"), ("nginx_connections_waiting", "waiting")], 12)
b.advance(8)
b.row("Containers (needs --profile containers)")
b.ts("Memory", [('container_memory_working_set_bytes{name=~"life-.*"}', "{{name}}")], 0, unit="bytes")
b.ts("CPU", [('rate(container_cpu_usage_seconds_total{name=~"life-.*"}[5m])', "{{name}}")], 12, unit="percentunit")
b.save("life-infra.json")

# ------------------------------------------------------------------------------------------- logs
svc = {"name": "service", "label": "Service", "type": "query", "datasource": LOKI, "query": "label_values(service)",
       "refresh": 2, "includeAll": True, "multi": True, "allValue": ".+", "current": {"text": "All", "value": "$__all"}}
txt = {"name": "search", "label": "Contains", "type": "textbox", "query": "", "current": {"text": "", "value": ""}}
b = Board("life-logs", "Life: Logs", ["life"], [svc, txt])
b.row("Volume")
b.logvol("Log lines per minute", 'sum by (service) (count_over_time({service=~"$service"}[1m]))')
b.advance(6)
b.logvol("Errors and warnings per minute", 'sum by (service) (count_over_time({service=~"$service"} |~ "(?i)(error|warn)" [1m]))')
b.advance(6)
b.row("Lines")
b.logs("Logs", '{service=~"$service"} |= "$search"', h=16)
b.save("life-logs.json")
print("generated:", sorted(p.name for p in OUT.iterdir()))
