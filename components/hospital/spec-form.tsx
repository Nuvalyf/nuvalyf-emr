"use client";

// Forms described as a list of fields, for the many small hospital screens
// (setup, ER, nursing, billing, insurance, stock, housekeeping). Built on the
// shared form kit, so validation errors, pending state and toasts behave the
// same as every other form in the app.
import { useRouter } from "next/navigation";
import { ActionForm, CheckboxCard, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { FormDialog } from "@/components/app/dialogs";
import type { ButtonSize, ButtonVariant } from "@/components/app/buttons";
import type { ActionResult } from "@/lib/action-result";
import { cn } from "@/lib/utils";

export type Opt = { value: string; label: string };

export type FieldSpec = {
  name: string;
  label: string;
  type?: "text" | "number" | "date" | "time" | "datetime" | "textarea" | "select" | "checks" | "checkbox" | "money" | "tel" | "password";
  options?: Opt[];
  required?: boolean;
  hint?: string;
  placeholder?: string;
  defaultValue?: string | number | boolean | string[] | null;
  /** Grid span: full width by default for textareas and checks. */
  half?: boolean;
  min?: string | number;
  max?: string | number;
  step?: string | number;
};

export type SpecFormProps<R> = {
  action: (input: FormData) => Promise<ActionResult<R>>;
  fields: FieldSpec[];
  hidden?: Record<string, string | number | null | undefined>;
  submitLabel?: string;
  successMessage?: string;
  /** Path to open once saved; `{id}` is replaced with the result's id. */
  navigateTo?: string;
  danger?: boolean;
  resetOnSuccess?: boolean;
  children?: React.ReactNode;
};

function FieldInput({ f }: { f: FieldSpec }) {
  const dv = f.defaultValue;
  switch (f.type) {
    case "textarea":
      return <TextArea name={f.name} defaultValue={(dv as string) ?? ""} placeholder={f.placeholder} />;
    case "select":
      return <SelectInput name={f.name} options={f.options ?? []} placeholder={f.required ? "Choose…" : "—"} defaultValue={(dv as string) ?? ""} />;
    case "checks":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          {(f.options ?? []).map((o) => (
            <CheckboxCard key={o.value} name={`${f.name}[]`} value={o.value} label={o.label} defaultChecked={Array.isArray(dv) && dv.includes(o.value)} />
          ))}
        </div>
      );
    case "checkbox":
      return (
        <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
          <input type="checkbox" name={f.name} defaultChecked={dv === true} className="h-4 w-4 rounded border-zinc-300 accent-(--accent-solid)" />
          {f.placeholder ?? "Yes"}
        </label>
      );
    case "datetime":
      return <TextInput name={f.name} type="datetime-local" defaultValue={(dv as string) ?? ""} max={f.max as string} />;
    case "money":
      return <TextInput name={f.name} inputMode="decimal" defaultValue={dv == null ? "" : String(dv)} placeholder={f.placeholder ?? "0.00"} />;
    default:
      return <TextInput name={f.name} type={f.type ?? "text"} defaultValue={dv == null ? "" : String(dv)} placeholder={f.placeholder} min={f.min} max={f.max} step={f.step} />;
  }
}

export function SpecFields({ fields }: { fields: FieldSpec[] }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {fields.map((f) => (
        <Field key={f.name} label={f.label} name={f.name} required={f.required} hint={f.hint} className={cn(!(f.half ?? (f.type !== "textarea" && f.type !== "checks")) && "sm:col-span-2")}>
          <FieldInput f={f} />
        </Field>
      ))}
    </div>
  );
}

export function SpecForm<R>({ action, fields, hidden, submitLabel = "Save", successMessage = "Saved", navigateTo, danger, resetOnSuccess, children, onDone }: SpecFormProps<R> & { onDone?: () => void }) {
  const router = useRouter();
  return (
    <ActionForm
      action={action}
      successMessage={successMessage}
      resetOnSuccess={resetOnSuccess}
      refresh={!navigateTo}
      onSuccess={(data: R) => {
        onDone?.();
        if (navigateTo) {
          const id = data && typeof data === "object" && "id" in (data as object) ? String((data as unknown as { id: unknown }).id) : "";
          router.push(navigateTo.replace("{id}", id));
        }
      }}
    >
      {Object.entries(hidden ?? {}).map(([k, v]) => (v === null || v === undefined ? null : <input key={k} type="hidden" name={k} value={String(v)} />))}
      {children}
      <SpecFields fields={fields} />
      <div className="flex justify-end">
        <SubmitButton variant={danger ? "danger" : "primary"}>{submitLabel}</SubmitButton>
      </div>
    </ActionForm>
  );
}

/** A button that opens a dialog holding a SpecForm. */
export function SpecDialog<R>({
  label,
  title,
  description,
  variant = "secondary",
  size = "sm",
  wide,
  ...form
}: SpecFormProps<R> & { label: React.ReactNode; title: string; description?: React.ReactNode; variant?: ButtonVariant; size?: ButtonSize; wide?: boolean }) {
  return (
    <FormDialog trigger={label} title={title} description={description} variant={variant} size={size} wide={wide ?? form.fields.length > 6}>
      {(close) => <SpecForm {...form} onDone={close} />}
    </FormDialog>
  );
}
