import Box from "@cloudscape-design/components/box";
import Container from "@cloudscape-design/components/container";
import ContentLayout from "@cloudscape-design/components/content-layout";
import Header from "@cloudscape-design/components/header";
import KeyValuePairs from "@cloudscape-design/components/key-value-pairs";
import SpaceBetween from "@cloudscape-design/components/space-between";
import type { Me } from "../api/types";
import { IncomeSpentCard } from "../components/IncomeSpentCard";
import { RLink } from "../components/common";

export function Overview({ me }: { me: Me }) {
  const ws = me.workspaces.find((w) => w.id === me.current_workspace_id);
  const groups = new Map<string, string[]>();
  for (const p of me.permissions) {
    const [module, ...rest] = p.split(":");
    groups.set(module, [...(groups.get(module) ?? []), rest.join(":")]);
  }
  return (
    <ContentLayout header={<Header variant="h1" description={ws ? `You are ${ws.role} here. Base currency ${ws.base_currency}.` : "You are not a member of any workspace."}>{ws?.name ?? "No workspace"}</Header>}>
      <SpaceBetween size="l">
        {me.permissions.includes("finance:report:read") && <IncomeSpentCard me={me} />}
        <Container header={<Header variant="h2">Get started</Header>}>
          <Box>
            Bring in a bank statement on the <RLink to="/import">Import</RLink> page (CSV, OFX or QIF), or record transactions by hand
            from <RLink to="/transactions">Transactions</RLink> once your <RLink to="/accounts">accounts</RLink> exist.
          </Box>
        </Container>
        <Container header={<Header variant="h2">What you can do</Header>}>
          {groups.size === 0 ? <Box color="text-body-secondary">No permissions in this workspace.</Box> : (
            <KeyValuePairs columns={3} items={[...groups].map(([module, perms]) => ({ label: module, value: perms.join(", ") }))} />
          )}
        </Container>
      </SpaceBetween>
    </ContentLayout>
  );
}
