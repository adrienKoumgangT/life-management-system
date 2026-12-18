import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import DatePicker from "@cloudscape-design/components/date-picker";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SegmentedControl from "@cloudscape-design/components/segmented-control";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { patch, post } from "../api/client";
import type { Account, Budget } from "../api/types";
import { explain } from "../lib/errors";
import { toInput, toMinor } from "../lib/money";
import { monthKey } from "../lib/months";
import { ErrorAlert, Pick } from "./common";

interface Props {
  accounts: Account[];
  currency: string;
  /** Set when editing: only amount, rollover and end month can change. */
  budget?: Budget;
  onSaved: () => void;
  onCancel: () => void;
}

const monthOf = (d: string | null) => (d ? d.slice(0, 7) : "");

/** Create or edit a monthly budget, shown as a dialog. */
export function BudgetForm({ accounts, currency: baseCurrency, budget, onSaved, onCancel }: Props) {
  const editing = !!budget;
  const [kind, setKind] = useState<"category" | "tag">(budget?.tag ? "tag" : "category");
  const [accountId, setAccountId] = useState(budget?.account_id ?? "");
  const [tag, setTag] = useState(budget?.tag ?? "");
  const [currency, setCurrency] = useState(budget?.currency ?? baseCurrency);
  const [amount, setAmount] = useState(budget ? toInput(budget.amount_minor, budget.currency) : "");
  const [rollover, setRollover] = useState(budget?.rollover ?? false);
  const [starts, setStarts] = useState(budget ? monthOf(budget.starts_on) : monthKey(new Date()));
  const [ends, setEnds] = useState(monthOf(budget?.ends_on ?? null));
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: object) => (budget ? patch(`/finance/budgets/${budget.id}`, body) : post("/finance/budgets", body)),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = () => {
    setError(null);
    const cur = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) return setError("A currency is three letters, such as EUR.");
    const minor = toMinor(amount, cur);
    if (minor === null || minor <= 0) return setError(`Enter a positive amount in ${cur}, such as 300 or 300.50.`);
    if (ends && starts && ends < starts) return setError("The last month is before the first month.");
    const endsOn = ends ? `${ends}-01` : null;
    if (budget) return save.mutate({ amount_minor: minor, rollover, ends_on: endsOn });
    if (!starts) return setError("Choose the first month.");
    if (kind === "category" && !accountId) return setError("Choose a category.");
    if (kind === "tag" && !tag.trim()) return setError("Type a tag, for example trip:japan-2027.");
    save.mutate({
      account_id: kind === "category" ? accountId : null, tag: kind === "tag" ? tag.trim() : null,
      currency: cur, amount_minor: minor, rollover, starts_on: `${starts}-01`, ends_on: endsOn,
    });
  };

  const expenses = accounts.filter((a) => a.kind === "expense" && !a.closed_on);

  return (
    <Modal
      visible size="medium" onDismiss={onCancel} header={editing ? "Edit budget" : "New budget"}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{editing ? "Save" : "Create budget"}</Button>
      </SpaceBetween></Box>}
    >
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="m">
          {editing ? (
            <Box><strong>{budget.account_path ?? `#${budget.tag}`}</strong> <Box variant="span" color="text-body-secondary">(the target cannot change; archive it and create a new budget instead)</Box></Box>
          ) : (
            <>
              <SegmentedControl selectedId={kind} onChange={(e) => setKind(e.detail.selectedId as "category" | "tag")}
                options={[{ id: "category", text: "Category" }, { id: "tag", text: "Tag (for example a trip)" }]} />
              {kind === "category" ? (
                <FormField label="Expense category" description="Sub-categories count too.">
                  <Pick value={accountId} onChange={setAccountId} options={expenses.map((a) => ({ value: a.id, label: a.full_path }))} />
                </FormField>
              ) : (
                <FormField label="Tag" description="Counts expenses of every transaction that carries this tag.">
                  <Input value={tag} placeholder="trip:japan-2027" onChange={(e) => setTag(e.detail.value)} autoFocus />
                </FormField>
              )}
            </>
          )}
          <ColumnLayout columns={2}>
            <FormField label="Amount per month"><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.detail.value)} autoFocus={editing || kind === "category"} /></FormField>
            <FormField label="Currency" description="Other currencies are not counted.">
              <Input value={currency} disabled={editing} onChange={(e) => setCurrency(e.detail.value.toUpperCase().slice(0, 3))} />
            </FormField>
            <FormField label="First month"><DatePicker granularity="month" value={starts} disabled={editing} onChange={(e) => setStarts(e.detail.value.slice(0, 7))} placeholder="YYYY/MM" /></FormField>
            <FormField label="Last month" description="Leave empty for no end.">
              <DatePicker granularity="month" value={ends} onChange={(e) => setEnds(e.detail.value.slice(0, 7))} placeholder="YYYY/MM" />
            </FormField>
          </ColumnLayout>
          <Checkbox checked={rollover} onChange={(e) => setRollover(e.detail.checked)}
            description="What is left over (or overspent) in a month is added to the next month.">Roll over</Checkbox>
          <Box color="text-body-secondary" fontSize="body-s">Changing the amount applies to every month of this budget. To change it from a certain month on, set a last month here and create a new budget.</Box>
          <ErrorAlert error={error} />
        </SpaceBetween>
      </form>
    </Modal>
  );
}
