import Box from "@cloudscape-design/components/box";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { get, qs } from "../api/client";
import { useContacts } from "../api/queries";
import type { ContactTrendRow, Me, Tx } from "../api/types";
import { ErrorAlert, RLink, Stat } from "../components/common";
import { MonthChart } from "../components/MonthChart";
import { TrendControls } from "../components/TrendControls";
import { TxList } from "../components/TxList";
import { fmt } from "../lib/money";
import { lastMonths } from "../lib/months";
import { COLORS, pickCurrency, seriesFor, sum, type Series } from "../lib/trends";
import { useAiPage } from "../lib/aiPanel";

export function PersonPage({ me }: { me: Me }) {
  const { id = "" } = useParams();
  const [n, setN] = useState(12);
  const [chosen, setChosen] = useState<string>();
  const contacts = useContacts(true);
  const contact = contacts.data?.find((c) => c.id === id);
  useAiPage("person", contact?.name, id);
  const trend = useQuery({ queryKey: ["reports", "contact-trend", id], queryFn: () => get<ContactTrendRow[]>(`/finance/reports/contact-trend${qs({ contact_id: id })}`), enabled: !!id });
  const txs = useQuery({ queryKey: ["tx", "person", id], queryFn: () => get<Tx[]>(`/finance/transactions${qs({ contact_id: id, limit: 15 })}`), enabled: !!id });

  const base = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const currencies = [...new Set((trend.data ?? []).map((r) => r.currency))];
  const currency = pickCurrency(currencies, base, chosen);
  const months = useMemo(() => lastMonths(n), [n]);

  const sent = seriesFor(trend.data, currency, months, (r) => r.sent_minor);
  const received = seriesFor(trend.data, currency, months, (r) => r.received_minor);
  const series: Series[] = [
    { key: "received", label: "Received from them", color: COLORS.income, values: received },
    { key: "sent", label: "Sent to them", color: COLORS.spent, values: sent },
  ];
  const rows = (trend.data ?? []).filter((r) => r.currency === currency);
  const totalSent = sum(rows.map((r) => r.sent_minor));
  const totalReceived = sum(rows.map((r) => r.received_minor));
  const first = rows.map((r) => r.month.slice(0, 7)).sort()[0];
  const details = contact && [contact.kind === "person" ? "Person" : "Organisation", contact.email, contact.phone, contact.archived_at && "archived", contact.notes].filter(Boolean).join(" · ");

  return (
    <SpaceBetween size="l">
      <Box><RLink to="/contacts">← People</RLink></Box>
      <Header variant="h1" description={details || undefined}
        actions={<TrendControls currencies={currencies} currency={currency} onCurrency={setChosen} n={n} onN={setN} />}>
        {contact?.name ?? "Person"}
      </Header>
      <ErrorAlert error={trend.error ?? txs.error} />

      <Container footer={first ? <Box color="text-body-secondary" fontSize="body-s">Activity since {first}. “Sent” is money leaving your accounts in transactions with this person; “received” is money arriving.</Box> : undefined}>
        <ColumnLayout columns={4} variant="text-grid">
          <Stat label="Sent, all time">{fmt(totalSent, currency)}</Stat>
          <Stat label="Received, all time" tone="good">{fmt(totalReceived, currency)}</Stat>
          <Stat label="Balance" tone={totalReceived - totalSent < 0 ? "bad" : "good"}>{fmt(totalReceived - totalSent, currency)}</Stat>
          <Stat label={`Sent in the last ${n} months`}>{fmt(sum(sent), currency)}</Stat>
        </ColumnLayout>
      </Container>

      <Container header={<Header variant="h2">Sent and received per month</Header>}>
        {trend.isSuccess && rows.length === 0
          ? <Box color="text-body-secondary">No money sent to or received from this person yet. Choose them as the person when you record or import a transaction.</Box>
          : <MonthChart months={months} series={series} currency={currency} ariaLabel="Money sent to and received from this person per month" />}
      </Container>

      <Container header={<Header variant="h2" actions={<RLink to={`/transactions?contact=${id}`}>All transactions</RLink>}>Latest transactions</Header>}>
        {txs.data && txs.data.length > 0 ? <TxList rows={txs.data} /> : <Box color="text-body-secondary">No transactions with this person.</Box>}
      </Container>
    </SpaceBetween>
  );
}
