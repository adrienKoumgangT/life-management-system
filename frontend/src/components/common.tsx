import Alert from "@cloudscape-design/components/alert";
import Box from "@cloudscape-design/components/box";
import FormField from "@cloudscape-design/components/form-field";
import Input from "@cloudscape-design/components/input";
import Link, { type LinkProps } from "@cloudscape-design/components/link";
import Modal from "@cloudscape-design/components/modal";
import Button from "@cloudscape-design/components/button";
import SpaceBetween from "@cloudscape-design/components/space-between";
import Select from "@cloudscape-design/components/select";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { explain } from "../lib/errors";

/** In-app link: real href (middle-click, copy) but navigates without a page load. */
export function RLink({ to, children, ...rest }: { to: string; children: ReactNode } & Omit<LinkProps, "href" | "onFollow" | "children">) {
  const nav = useNavigate();
  return (
    <Link {...rest} href={to} onFollow={(e) => {
      // Cloudscape does not call onFollow for modified clicks, so the browser keeps its native behaviour for those.
      if (e.detail.external) return;
      e.preventDefault();
      nav(to);
    }}>{children}</Link>
  );
}

/** Shows the first error of a list of mutations/queries. */
export function ErrorAlert({ error, header }: { error: unknown; header?: string }) {
  if (!error) return null;
  return <Alert type="error" header={header}>{typeof error === "string" ? error : explain(error)}</Alert>;
}

export interface Opt { value: string; label: string; description?: string }

interface PickProps {
  value: string;
  onChange: (v: string) => void;
  options: Opt[];
  /** Label of the "no choice" entry (value ""). Omit to force a choice. */
  empty?: string;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  invalid?: boolean;
}

/** Cloudscape Select with a plain string value. */
export function Pick({ value, onChange, options, empty, placeholder, disabled, ariaLabel, invalid }: PickProps) {
  const all = empty !== undefined ? [{ value: "", label: empty }, ...options] : options;
  const selected = all.find((o) => o.value === value) ?? null;
  return (
    <Select
      selectedOption={selected}
      onChange={(e) => onChange(e.detail.selectedOption.value ?? "")}
      options={all}
      placeholder={placeholder ?? "Choose…"}
      disabled={disabled}
      ariaLabel={ariaLabel}
      invalid={invalid}
      filteringType={all.length > 12 ? "auto" : "none"}
      selectedAriaLabel="Selected"
      expandToViewport
    />
  );
}

/** A large figure with a caption, used on dashboards. */
export function Stat({ label, children, tone }: { label: string; children: ReactNode; tone?: "good" | "bad" }) {
  return (
    <div>
      <Box variant="awsui-key-label">{label}</Box>
      <Box variant="awsui-value-large" color={tone === "good" ? "text-status-success" : tone === "bad" ? "text-status-error" : undefined}>{children}</Box>
    </div>
  );
}

interface ConfirmProps {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onDismiss: () => void;
  danger?: boolean;
}

export function ConfirmModal({ title, message, confirmLabel, onConfirm, onDismiss }: ConfirmProps) {
  return (
    <Modal visible onDismiss={onDismiss} header={title} footer={
      <Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onDismiss}>Cancel</Button>
        <Button variant="primary" onClick={onConfirm}>{confirmLabel}</Button>
      </SpaceBetween></Box>
    }>{message}</Modal>
  );
}

interface PromptProps {
  title: string;
  label: string;
  confirmLabel: string;
  onConfirm: (text: string) => void;
  onDismiss: () => void;
}

/** Asks for a mandatory piece of text (e.g. a reason). */
export function PromptModal({ title, label, confirmLabel, onConfirm, onDismiss }: PromptProps) {
  const [text, setText] = useState("");
  const ok = text.trim().length > 0;
  return (
    <Modal visible onDismiss={onDismiss} header={title} footer={
      <Box float="right"><SpaceBetween direction="horizontal" size="xs">
        <Button variant="link" onClick={onDismiss}>Cancel</Button>
        <Button variant="primary" disabled={!ok} onClick={() => ok && onConfirm(text.trim())}>{confirmLabel}</Button>
      </SpaceBetween></Box>
    }>
      <form onSubmit={(e) => { e.preventDefault(); if (ok) onConfirm(text.trim()); }}>
        <FormField label={label}><Input value={text} autoFocus onChange={(e) => setText(e.detail.value)} /></FormField>
      </form>
    </Modal>
  );
}
