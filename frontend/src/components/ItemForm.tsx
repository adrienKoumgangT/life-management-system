import Box from "@cloudscape-design/components/box";
import Button from "@cloudscape-design/components/button";
import ColumnLayout from "@cloudscape-design/components/column-layout";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Modal from "@cloudscape-design/components/modal";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Textarea from "@cloudscape-design/components/textarea";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { post, put } from "../api/client";
import type { Category, Item, ItemKind } from "../api/types";
import { explain } from "../lib/errors";
import { toInput, toMinor } from "../lib/money";
import { ErrorAlert, Pick } from "./common";

export const KIND_LABEL: Record<ItemKind, string> = { product: "Product", supply: "Supply", expense: "Expense" };

interface Props {
  projectId: string;
  currency: string;
  categories: Category[];
  kind: ItemKind;
  item?: Item;
  categoryId?: string | null;
  onSaved: () => void;
  onCancel: () => void;
}

/** Create or edit a product, supply or expense: quantity, estimated cost and real price of the whole line. */
export function ItemForm({ projectId, currency, categories, kind, item, categoryId, onSaved, onCancel }: Props) {
  const [name, setName] = useState(item?.name ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [category, setCategory] = useState(item ? item.category_id ?? "" : categoryId ?? "");
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1));
  const [unit, setUnit] = useState(item?.unit ?? "");
  const [cost, setCost] = useState(item ? toInput(item.cost_minor, currency) : "");
  const [price, setPrice] = useState(item?.price_minor != null ? toInput(item.price_minor, currency) : "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: object) => (item ? put(`/items/${item.id}`, body) : post(`/projects/${projectId}/items`, { ...body, kind })),
    onSuccess: onSaved,
    onError: (e) => setError(explain(e)),
  });

  const submit = () => {
    setError(null);
    if (!name.trim()) return setError("Give it a name.");
    const q = Number(quantity.replace(",", "."));
    if (!Number.isFinite(q) || q <= 0) return setError("The quantity must be above 0.");
    const costMinor = cost.trim() ? toMinor(cost, currency) : 0;
    const priceMinor = price.trim() ? toMinor(price, currency) : null;
    if (costMinor === null || costMinor < 0) return setError(`The cost is an amount in ${currency}, such as 120 or 120.50.`);
    if (price.trim() && (priceMinor === null || priceMinor < 0)) return setError(`The price is an amount in ${currency}, such as 120 or 120.50.`);
    save.mutate({ name: name.trim(), notes: notes.trim() || null, category_id: category || null, quantity: q, unit: unit.trim() || null, cost_minor: costMinor, price_minor: priceMinor });
  };

  const label = KIND_LABEL[kind].toLowerCase();
  return (
    <Modal visible size="medium" onDismiss={onCancel} header={item ? `Edit ${label}` : `New ${label}`}
      footer={<Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={submit}>{item ? "Save" : `Add ${label}`}</Button>
      </SpaceBetween></Box>}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <SpaceBetween size="m">
          <ErrorAlert error={error} />
          <FormField label="Name"><Input value={name} onChange={(e) => setName(e.detail.value)} autoFocus /></FormField>
          <FormField label="Notes" constraintText="Optional."><Textarea value={notes} onChange={(e) => setNotes(e.detail.value)} rows={2} /></FormField>
          <FormField label="Category"><Pick value={category} onChange={setCategory} empty="Uncategorised" options={categories.map((c) => ({ value: c.id, label: c.name }))} /></FormField>
          <ColumnLayout columns={2}>
            <FormField label="Quantity"><Input value={quantity} onChange={(e) => setQuantity(e.detail.value)} inputMode="decimal" /></FormField>
            <FormField label="Unit" constraintText="For example pcs, kg. Optional."><Input value={unit} onChange={(e) => setUnit(e.detail.value)} /></FormField>
            <FormField label={`Cost (${currency})`} description="What you expect to spend, for the whole line."><Input value={cost} onChange={(e) => setCost(e.detail.value)} inputMode="decimal" /></FormField>
            <FormField label={`Price (${currency})`} description="What it really cost, once known."><Input value={price} onChange={(e) => setPrice(e.detail.value)} inputMode="decimal" /></FormField>
          </ColumnLayout>
        </SpaceBetween>
      </form>
    </Modal>
  );
}
