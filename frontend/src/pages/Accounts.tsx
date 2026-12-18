import Box from "@cloudscape-design/components/box";
import Badge from "@cloudscape-design/components/badge";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import Container from "@cloudscape-design/components/container";
import Form from "@cloudscape-design/components/form";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { DataTable } from "../components/DataTable";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { post } from "../api/client";
import { useAccounts, useBalances } from "../api/queries";
import { type Kind, type Me } from "../api/types";
import { ErrorAlert, Pick, RLink, Stat } from "../components/common";
import { KIND_LABEL, balancesOf, natural, withDepth } from "../lib/accounts";
import { fmt } from "../lib/money";

const ROOT_KINDS: Kind[] = ["asset", "liability", "income", "expense", "equity"];

export function AccountsPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const accounts = useAccounts();
  const balances = useBalances();
  const canWrite = me.permissions.includes("finance:account:write");
  const refresh = () => { qc.invalidateQueries({ queryKey: ["accounts"] }); qc.invalidateQueries({ queryKey: ["balances"] }); };

  const [parentId, setParentId] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("asset");
  const [currency, setCurrency] = useState("");
  const [placeholder, setPlaceholder] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const seed = useMutation({ mutationFn: () => post("/finance/accounts/seed-defaults"), onSuccess: refresh });
  const create = useMutation({
    mutationFn: () => post("/finance/accounts", {
      parent_id: parentId || undefined, name: name.trim(), kind: parentId ? undefined : kind,
      currency: currency || undefined, is_placeholder: placeholder,
    }),
    onSuccess: () => { setName(""); setCurrency(""); setPlaceholder(false); refresh(); },
  });
  const submit = () => {
    setLocalError(null);
    if (!name.trim()) return;
    if (currency && !/^[A-Z]{3}$/.test(currency)) return setLocalError("A currency is three letters, such as EUR or USD.");
    create.mutate();
  };

  const list = accounts.data ?? [];
  const bal = balances.data ?? [];
  const rows = withDepth(list);

  // Net worth per currency: assets minus liabilities, using the root accounts' rolled-up totals.
  const worth = new Map<string, number>();
  for (const a of list.filter((x) => x.parent_id === null && (x.kind === "asset" || x.kind === "liability"))) {
    for (const b of balancesOf(a.id, bal)) worth.set(b.currency, (worth.get(b.currency) ?? 0) + b.total_minor);
  }

  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="A tree of places money can be: what you own, what you owe, where it comes from and where it goes.">Accounts</Header>
      <ErrorAlert error={accounts.error ?? balances.error} />

      {worth.size > 0 && (
        <Container header={<Header variant="h2" description="Assets minus liabilities, per currency. No conversion between currencies.">Net worth</Header>}>
          <ColumnLayout columns={Math.min(worth.size, 4)}>
            {[...worth].map(([cur, v]) => <Stat key={cur} label={cur} tone={v < 0 ? "bad" : undefined}>{fmt(v, cur)}</Stat>)}
          </ColumnLayout>
        </Container>
      )}

      {list.length === 0 && accounts.isSuccess && (
        <Container header={<Header variant="h2">Start with a chart of accounts</Header>}>
          <SpaceBetween size="s">
            <Box color="text-body-secondary">Creates a small starter tree (bank, cash, card, income, common expense categories). You can rename or add to it afterwards.</Box>
            {canWrite && <div><Button variant="primary" onClick={() => seed.mutate()} loading={seed.isPending}>Create starter accounts</Button></div>}
            <ErrorAlert error={seed.error} />
          </SpaceBetween>
        </Container>
      )}

      <DataTable
        id="accounts"
        title="All accounts"
        paginate={false}
        loading={accounts.isPending}
        items={rows}
        trackBy={(r) => r.account.id}
        emptyText="No accounts yet"
        columnDefinitions={[
          { id: "name", header: "Account", cell: ({ account: a, depth }) => (
            <span style={{ paddingInlineStart: `${depth * 1.5}rem`, opacity: a.closed_on ? 0.6 : 1 }}>
              {a.is_placeholder ? <strong>{a.name}</strong> : <RLink to={`/accounts/${a.id}`}>{a.name}</RLink>}
              {a.currency && <> <Badge>{a.currency}</Badge></>}
              {a.closed_on && <> <Badge color="grey">closed</Badge></>}
            </span>
          ) },
          { id: "type", header: "Type", cell: ({ account: a }) => KIND_LABEL[a.kind] },
          { id: "balance", header: "Balance", cell: ({ account: a }) => (
            <div className="num">{balancesOf(a.id, bal).map((b) => <div key={b.currency}>{fmt(natural(a.kind, b.total_minor), b.currency)}</div>)}</div>
          ) },
          { id: "trend", header: "", cell: ({ account: a }) => (a.kind === "expense" || a.kind === "income") && <RLink to={`/categories/${a.id}`}>Trend</RLink> },
        ]}
      />

      {canWrite && (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Container header={<Header variant="h2">Add an account</Header>}>
            <Form actions={<Button variant="primary" formAction="submit" disabled={!name.trim()} loading={create.isPending}>Add account</Button>}>
              <SpaceBetween size="m">
                <ColumnLayout columns={3}>
                  <FormField label="Inside">
                    <Pick value={parentId} onChange={setParentId} empty="(top level)" options={list.map((a) => ({ value: a.id, label: a.full_path }))} />
                  </FormField>
                  {!parentId && (
                    <FormField label="Type"><Pick value={kind} onChange={(v) => setKind(v as Kind)} options={ROOT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} /></FormField>
                  )}
                  <FormField label="Name"><Input value={name} onChange={(e) => setName(e.detail.value)} /></FormField>
                  <FormField label="Currency" description="Leave empty to allow any.">
                    <Input value={currency} placeholder="any" onChange={(e) => setCurrency(e.detail.value.toUpperCase().slice(0, 3))} />
                  </FormField>
                </ColumnLayout>
                <Checkbox checked={placeholder} onChange={(e) => setPlaceholder(e.detail.checked)} description="A group cannot hold transactions itself.">Group only</Checkbox>
                <ErrorAlert error={localError ?? create.error} />
              </SpaceBetween>
            </Form>
          </Container>
        </form>
      )}
    </SpaceBetween>
  );
}
