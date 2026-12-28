"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { ActionForm, CheckboxCard, Field, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { FormDialog } from "@/components/app/dialogs";
import { createPlanAction, updatePlanAction } from "@/features/platform/platform.actions";
import { MODULE_GROUPS, MODULES, OFFERED_MODULE_KEYS, isModuleKey, withDependents, withRequired, type ModuleKey } from "@/lib/access/modules";
import { roleName, SEAT_ROLE_KEYS } from "@/lib/access/seats";

type PlanValues = {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  modules: string[];
  seatLimits: Partial<Record<string, number>>;
};

/** Most active accounts per role; blank for no limit. */
function SeatLimitFields({ limits }: { limits: Partial<Record<string, number>> }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Staff accounts per role</p>
      <p className="text-xs text-zinc-500">
        The most active accounts a clinic on this plan can have for each role. Leave blank for no limit. A clinic can be given more on its own page, when it buys them.
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {SEAT_ROLE_KEYS.map((key) => (
          <Field key={key} label={roleName(key)} name={`seat_${key}`}>
            <TextInput name={`seat_${key}`} type="number" inputMode="numeric" min={key === "clinic_admin" ? 1 : 0} max={10000} defaultValue={limits[key] ?? ""} placeholder="No limit" />
          </Field>
        ))}
      </div>
    </div>
  );
}

/** One tick box per module, CMS first and HMS below. Ticking one also ticks what it needs. */
function ModuleCheckboxes({ selected }: { selected: string[] }) {
  const [on, setOn] = useState<ReadonlySet<ModuleKey>>(() => new Set(selected.filter(isModuleKey)));
  const toggle = (key: ModuleKey, ticked: boolean) =>
    setOn((before) => {
      const next = new Set(before);
      for (const k of ticked ? withRequired(key) : withDependents(key)) if (ticked) next.add(k);
        else next.delete(k);
      return next;
    });
  const both = on.has("inpatient") && on.has("hms_inpatient");

  return (
    <div className="space-y-6">
      {MODULE_GROUPS.map((group) => (
        <fieldset key={group.key} className="space-y-3">
          <legend className="text-base font-semibold text-zinc-900 dark:text-zinc-100">{group.name}</legend>
          <p className="text-xs text-zinc-500">{group.description}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {OFFERED_MODULE_KEYS.filter((key) => MODULES[key].group === group.key).map((key) => {
              const { name, description, requires } = MODULES[key];
              return (
                <CheckboxCard
                  key={key}
                  name="modules[]"
                  value={key}
                  label={name}
                  description={requires.length > 0 ? `${description}. Needs ${requires.map((r) => MODULES[r].name).join(", ")}.` : `${description}.`}
                  checked={on.has(key)}
                  onCheckedChange={(ticked) => toggle(key, ticked)}
                />
              );
            })}
          </div>
          {group.key === "hms" && both && (
            <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              Both Inpatient modules are ticked: clinics on this plan get the HMS one.
            </p>
          )}
        </fieldset>
      ))}
    </div>
  );
}

export function CreatePlanDialog() {
  return (
    <FormDialog
      title="New plan"
      description="Plans decide which optional modules a clinic can use, and how many staff accounts it can have for each role."
      wide
      trigger={
        <>
          <Plus className="h-4 w-4" /> New plan
        </>
      }
    >
      {(close) => (
        <ActionForm action={createPlanAction} successMessage="Plan created" onSuccess={close}>
          <Field label="Name" name="name" required>
            <TextInput name="name" placeholder="Standard" required />
          </Field>
          <Field label="Description" name="description">
            <TextArea name="description" rows={2} />
          </Field>
          <ModuleCheckboxes selected={[]} />
          <SeatLimitFields limits={{}} />
          <SubmitButton className="w-full">Create plan</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function EditPlanDialog({ plan }: { plan: PlanValues }) {
  return (
    <FormDialog
      title={`Edit ${plan.name}`}
      description="Changes apply to every clinic on this plan on their next request."
      wide
      variant="secondary"
      size="sm"
      trigger={
        <>
          <Pencil className="h-3.5 w-3.5" /> Edit
        </>
      }
    >
      {(close) => (
        <ActionForm action={updatePlanAction} successMessage="Plan updated" onSuccess={close}>
          <input type="hidden" name="id" value={plan.id} />
          <Field label="Name" name="name" required>
            <TextInput name="name" defaultValue={plan.name} required />
          </Field>
          <Field label="Description" name="description">
            <TextArea name="description" rows={2} defaultValue={plan.description ?? ""} />
          </Field>
          <ModuleCheckboxes selected={plan.modules} />
          <SeatLimitFields limits={plan.seatLimits} />
          <CheckboxCard
            name="isActive"
            value="on"
            label="Available for new assignments"
            description="Retired plans stay on clinics that already have them."
            defaultChecked={plan.isActive}
          />
          <SubmitButton className="w-full">Save plan</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}
