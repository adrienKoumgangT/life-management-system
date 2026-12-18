import FormField from "@cloudscape-design/components/form-field";
import { useAiProviders } from "../api/queries";
import { Pick } from "./common";

/** Choose which model answers, when more than one provider is set up. Empty value = the default provider. */
export function AiProviderPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const providers = useAiProviders();
  const usable = (providers.data ?? []).filter((p) => p.enabled);
  if (usable.length < 2) return null;
  return (
    <FormField label="Model provider">
      <Pick value={value} onChange={onChange} empty="Default" options={usable.map((p) => ({ value: p.id, label: `${p.name} (${p.model})` }))} />
    </FormField>
  );
}
