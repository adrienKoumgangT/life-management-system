import SegmentedControl from "@cloudscape-design/components/segmented-control";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { Pick } from "./common";

export const WINDOWS = [6, 12, 24];

/** Currency choice (only when there is more than one) and the number of months to show. */
export function TrendControls({ currencies, currency, onCurrency, n, onN }: {
  currencies: string[]; currency: string; onCurrency: (c: string) => void; n: number; onN: (n: number) => void;
}) {
  return (
    <SpaceBetween direction="horizontal" size="s">
      {currencies.length > 1 && (
        <div style={{ minWidth: 110 }}><Pick value={currency} onChange={onCurrency} options={currencies.map((c) => ({ value: c, label: c }))} ariaLabel="Currency" /></div>
      )}
      <SegmentedControl
        selectedId={String(n)}
        onChange={(e) => onN(Number(e.detail.selectedId))}
        options={WINDOWS.map((w) => ({ id: String(w), text: `${w} months` }))}
        label="Period"
      />
    </SpaceBetween>
  );
}
