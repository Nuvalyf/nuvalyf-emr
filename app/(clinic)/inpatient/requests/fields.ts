// Field lists shared by the request pages.
import type { FieldSpec } from "@/components/hospital/spec-form";
import { ADMISSION_TYPES, ISOLATION_TYPES, PATIENT_NEEDS, PAYER_TYPES, PRIORITIES, SPECIALITIES, WARD_TYPE_OPTIONS } from "@/features/hospital/lists";

type Opt = { value: string; label: string };

export const REQUEST_STATUS_TONE: Record<string, "neutral" | "info" | "warning" | "accent" | "success" | "danger"> = { draft: "neutral", requested: "info", awaiting_bed: "warning", bed_reserved: "accent", admitted: "success", cancelled: "neutral", no_show: "neutral" };

export function requestFieldSpecs(o: { doctors: Opt[]; categories: Opt[]; payers: Opt[]; defaultDoctor: string | null }): FieldSpec[] {
  return [
    { name: "admissionType", label: "Admission type", type: "select", options: ADMISSION_TYPES, required: true, defaultValue: "planned", half: true },
    { name: "priority", label: "Priority", type: "select", options: PRIORITIES, required: true, defaultValue: "routine", half: true },
    { name: "reason", label: "Reason for admission", required: true },
    { name: "diagnosis", label: "Provisional diagnosis", half: true },
    { name: "icdCode", label: "ICD-10 code", placeholder: "I21.9", half: true },
    { name: "doctorId", label: "Admitting doctor", type: "select", options: o.doctors, required: true, defaultValue: o.defaultDoctor, half: true },
    { name: "speciality", label: "Speciality", type: "select", options: SPECIALITIES, required: true, half: true },
    { name: "wardType", label: "Ward type", type: "select", options: WARD_TYPE_OPTIONS, required: true, defaultValue: "general", half: true },
    { name: "categoryId", label: "Room category wanted", type: "select", options: o.categories, half: true },
    { name: "expectedDate", label: "Expected date", type: "date", hint: "Planned admissions", half: true },
    { name: "expectedDays", label: "Expected stay (days)", type: "number", min: 1, half: true },
    { name: "needs", label: "Patient needs", type: "checks", options: PATIENT_NEEDS },
    { name: "isolationType", label: "Isolation type", type: "select", options: ISOLATION_TYPES, hint: "Needed when Isolation is ticked", half: true },
    { name: "payerType", label: "Who pays", type: "select", options: PAYER_TYPES, required: true, defaultValue: "self", half: true },
    { name: "payerId", label: "Payer", type: "select", options: o.payers, hint: "Insurance, scheme or corporate", half: true },
    { name: "submit", label: "Send now", type: "checkbox", placeholder: "Send to bed management now (untick to save as draft)", defaultValue: true },
  ];
}
