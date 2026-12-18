import Button from "@cloudscape-design/components/button";
import { DataTable } from "../components/DataTable";
import { useQuery } from "@tanstack/react-query";
import { get } from "../api/client";
import type { AuditRow } from "../api/types";
import { ErrorAlert } from "../components/common";

export function AuditPage() {
  const rows = useQuery({ queryKey: ["audit"], queryFn: () => get<AuditRow[]>("/audit-events?limit=200") });
  return (
    <>
      <ErrorAlert error={rows.error} />
      <DataTable
        id="audit"
        variant="full-page"
        stickyHeader
        headerVariant="awsui-h1-sticky"
        pageSize={50}
        title="Audit log"
        description="The most recent security-relevant events in this workspace."
        actions={<Button iconName="refresh" onClick={() => rows.refetch()} loading={rows.isFetching}>Refresh</Button>}
        loading={rows.isPending}
        items={rows.data ?? []}
        trackBy="id"
        searchText={(r) => `${r.action} ${r.actor_email ?? "system"} ${r.ip ?? ""} ${r.resource_type ?? ""} ${r.metadata ? JSON.stringify(r.metadata) : ""}`}
        searchPlaceholder="Find events"
        defaultSort={{ columnId: "occurred_at", descending: true }}
        emptyText="No events"
        columnDefinitions={[
          { id: "occurred_at", header: "When", sortingField: "occurred_at", cell: (r) => new Date(r.occurred_at).toLocaleString() },
          { id: "actor", header: "Who", sortingField: "actor_email", cell: (r) => r.actor_email ?? "system" },
          { id: "action", header: "Action", sortingField: "action", cell: (r) => <code>{r.action}</code> },
          { id: "ip", header: "IP", cell: (r) => r.ip ?? "" },
          { id: "meta", header: "Details", cell: (r) => (r.metadata && Object.keys(r.metadata).length ? <span className="pre">{JSON.stringify(r.metadata)}</span> : "") },
        ]}
      />
    </>
  );
}
