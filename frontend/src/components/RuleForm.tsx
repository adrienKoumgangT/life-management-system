import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import Checkbox from "@cloudscape-design/components/checkbox";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import FormField from "@cloudscape-design/components/form-field";
import Header from "@cloudscape-design/components/header";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { patch, post } from "../api/client";
import type { Account, Contact, ImportRule, Me, Payee } from "../api/types";
import { postable } from "../lib/accounts";
import { explain } from "../lib/errors";
import { toInput, toMinor } from "../lib/money";
import { ErrorAlert, Pick } from "./common";

interface Props {
  me: Me;
  accounts: Account[];
  payees: Payee[];
  contacts: Contact[];
  title: string;
  ruleId?: string;
  initial?: Partial<ImportRule>;
  onSaved: () => void;
  onCancel: () => void;
}

const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

/** Create or edit a categorisation rule, shown as a dialog. */
export function RuleForm({ me, accounts, payees, contacts, title, ruleId, initial, onSaved, onCancel }: Props) {
  const currency = me.workspaces.find((w) => w.id === me.current_workspace_id)?.base_currency ?? "EUR";
  const c = initial?.conditions;
  const a = initial?.actions;
  const [name, setName] = useState(initial?.name ?? "");
  const [priority, setPriority] = useState(String(initial?.priority ?? 100));
  const [active, setActive] = useState(initial?.active ?? true);
  const [contains, setContains] = useState((c?.contains ?? []).join(", "));
  const [containsAny, setContainsAny] = useState((c?.contains_any ?? []).join(", "));
  const [regex, setRegex] = useState(c?.regex ?? "");
  const [direction, setDirection] = useState<string>(c?.direction ?? "");
  const [min, setMin] = useState(c?.amount_min_minor != null ? toInput(c.amount_min_minor, currency) : "");
  const [max, setMax] = useState(c?.amount_max_minor != null ? toInput(c.amount_max_minor, currency) : "");
  const [category, setCategory] = useState(a?.category_account_id ?? "");
  const [payee, setPayee] = useState(a?.payee_id ?? "");
  const [contact, setContact] = useState(a?.contact_id ?? "");
  const [tags, setTags] = useState((a?.tags ?? []).join(" "));
  const [description, setDescription] = useState(a?.description ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: object) => (ruleId ? patch(`/finance/rules/${ruleId}`, body) : post("/finance/rules", body)),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = () => {
    setError(null);
    const lo = min.trim() ? toMinor(min, currency) : null;
    const hi = max.trim() ? toMinor(max, currency) : null;
    if ((min.trim() && lo === null) || (max.trim() && hi === null)) return setError("Amounts must be numbers such as 25 or 25.50.");
    if (lo !== null && hi !== null && lo > hi) return setError("The smallest amount is larger than the biggest one.");
    if (!name.trim()) return setError("Give the rule a name.");
    if (!/^-?\d+$/.test(priority.trim())) return setError("Priority must be a whole number.");
    if (regex.trim()) {
      try { new RegExp(regex.trim()); } catch { return setError("The regular expression is not valid."); }
    }
    save.mutate({
      name: name.trim(), priority: Number(priority), active,
      conditions: {
        contains: list(contains), contains_any: list(containsAny), regex: regex.trim() || null, direction: direction || null,
        amount_min_minor: lo, amount_max_minor: hi,
      },
      actions: {
        category_account_id: category || null, payee_id: payee || null, contact_id: contact || null,
        tags: tags.split(/[\s,]+/).filter(Boolean), description: description.trim() || null,
      },
    });
  };

  return (
    <Modal
      visible size="large" onDismiss={onCancel} header={title}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{ruleId ? "Save rule" : "Create rule"}</Button>
      </SpaceBetween></Box>}
    >
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="l">
          <ColumnLayout columns={3}>
            <FormField label="Name"><Input value={name} onChange={(e) => setName(e.detail.value)} autoFocus /></FormField>
            <FormField label="Priority" description="Lowest number runs first.">
              <Input inputMode="numeric" value={priority} onChange={(e) => setPriority(e.detail.value)} />
            </FormField>
            <FormField label="Status"><Checkbox checked={active} onChange={(e) => setActive(e.detail.checked)}>Active</Checkbox></FormField>
          </ColumnLayout>

          <div>
            <Header variant="h3">When the statement line…</Header>
            <ColumnLayout columns={2}>
              <FormField label="contains all of" description="Comma separated.">
                <Input value={contains} placeholder="conad, supermercato" onChange={(e) => setContains(e.detail.value)} />
              </FormField>
              <FormField label="and any of"><Input value={containsAny} onChange={(e) => setContainsAny(e.detail.value)} /></FormField>
              <FormField label="Direction">
                <Pick value={direction} onChange={setDirection} empty="Any" options={[{ value: "out", label: "Money out" }, { value: "in", label: "Money in" }]} />
              </FormField>
              <FormField label="Regular expression (advanced)"><Input value={regex} onChange={(e) => setRegex(e.detail.value)} /></FormField>
              <FormField label={`Amount from (${currency})`}><Input inputMode="decimal" value={min} onChange={(e) => setMin(e.detail.value)} /></FormField>
              <FormField label="to"><Input inputMode="decimal" value={max} onChange={(e) => setMax(e.detail.value)} /></FormField>
            </ColumnLayout>
          </div>

          <div>
            <Header variant="h3">…then</Header>
            <ColumnLayout columns={3}>
              <FormField label="Category">
                <Pick value={category} onChange={setCategory} empty="(none)" options={accounts.filter(postable).map((x) => ({ value: x.id, label: x.full_path }))} />
              </FormField>
              <FormField label="Payee">
                <Pick value={payee} onChange={setPayee} empty="(none)" options={payees.filter((p) => !p.archived_at || p.id === payee).map((p) => ({ value: p.id, label: p.name }))} />
              </FormField>
              <FormField label="Person">
                <Pick value={contact} onChange={setContact} empty="(none)" options={contacts.filter((x) => !x.archived_at || x.id === contact).map((x) => ({ value: x.id, label: x.name }))} />
              </FormField>
              <FormField label="Tags"><Input value={tags} placeholder="trip:japan-2027" onChange={(e) => setTags(e.detail.value)} /></FormField>
              <FormField label="Description to use"><Input value={description} onChange={(e) => setDescription(e.detail.value)} /></FormField>
            </ColumnLayout>
          </div>
          <Box color="text-body-secondary" fontSize="body-s">The first active rule (lowest priority number) that matches wins. Text is matched without regard to upper or lower case.</Box>
          <ErrorAlert error={error} />
        </SpaceBetween>
      </form>
    </Modal>
  );
}
