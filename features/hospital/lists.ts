// Drop-down lists and status labels from the NuvaUnite IPD/ER module flow.
// Shared by server and browser: no database here. Status keys and triage
// level numbers are fixed so reports stay comparable; hospitals add their own
// options to lists through Hospital setup → Lists (hospital_settings.lists).

import type { ModuleKey } from "@/lib/access/modules";

export type Option = { value: string; label: string };
const opts = (pairs: readonly (readonly [string, string])[]): Option[] => pairs.map(([value, label]) => ({ value, label }));
export const labelOf = (list: readonly Option[], value: string | null | undefined) => (value ? (list.find((o) => o.value === value)?.label ?? value) : "—");

// ---------------------------------------------------------------------------
// Phase 0
// ---------------------------------------------------------------------------

export const HOSPITAL_TYPES = opts([
  ["single", "Single speciality"],
  ["multi", "Multi-speciality"],
  ["teaching", "Teaching"],
  ["nursing_home", "Nursing home"],
  ["day_care", "Day care centre"],
  ["other", "Other"],
]);

export const FEATURE_KEYS = opts([
  ["er", "Emergency (ER)"],
  ["icu", "ICU"],
  ["hdu", "HDU"],
  ["maternity", "Maternity"],
  ["daycare", "Day care"],
  ["insurance", "Insurance desk"],
  ["nhcx", "NHCX cashless claims"],
  ["wardStock", "Ward stock"],
  ["housekeeping", "Housekeeping"],
  ["codes", "Emergency codes"],
]);
/** The plan module a switch belongs to; the others are ward types of the hospital itself. */
export const FEATURE_MODULE: Record<string, ModuleKey> = { er: "hms_emergency", codes: "hms_emergency", insurance: "hms_insurance", nhcx: "hms_insurance", wardStock: "hms_stock", housekeeping: "hms_housekeeping" };
/** A module that needs another one on. */
export const FEATURE_REQUIRES: Record<string, string[]> = { nhcx: ["insurance"], hdu: ["icu"] };

/** Ward types: default rules and the bed care settings that suit them. */
export const WARD_TYPES = [
  { value: "emergency", label: "Emergency / Casualty", rules: "Open 24/7; no payer or deposit block; boarding timer", beds: ["icu", "standard"], vitalsHours: 1 },
  { value: "icu", label: "ICU", rules: "Intensivist approval; continuous vitals; ventilator ready", beds: ["icu"], vitalsHours: 1, critical: true },
  { value: "iccu", label: "ICCU (cardiac)", rules: "As ICU, with cardiac monitoring", beds: ["icu"], vitalsHours: 1, critical: true },
  { value: "nicu", label: "NICU (neonatal)", rules: "Linked to mother's UHID; weight recorded daily", beds: ["paediatric"], vitalsHours: 1, critical: true, age: "newborn" },
  { value: "picu", label: "PICU (paediatric)", rules: "Age limit; weight needed for dosing; attendant allowed", beds: ["paediatric", "icu"], vitalsHours: 1, critical: true, age: "child" },
  { value: "hdu", label: "HDU", rules: "Step-up or step-down; frequent vitals", beds: ["icu", "standard"], vitalsHours: 2, critical: true },
  { value: "general", label: "General / Medical", rules: "Gender rule; shared or standard beds", beds: ["standard", "bariatric", "low"], vitalsHours: 6 },
  { value: "day_care", label: "Day Care", rules: "No overnight stay; convert to admission if stay extends", beds: ["rehab", "standard"], vitalsHours: 4 },
  { value: "surgical", label: "Surgical and Post-Op", rules: "Linked to OT date; post-op checklist", beds: ["standard", "bariatric"], vitalsHours: 4 },
  { value: "maternity", label: "Maternity and Neonatal", rules: "Female rule; newborn record linked to mother", beds: ["maternity", "standard"], vitalsHours: 4, gender: "female" },
  { value: "paediatric", label: "Paediatric", rules: "Age limit; child-friendly equipment; attendant required", beds: ["paediatric"], vitalsHours: 4, age: "child" },
  { value: "geriatric", label: "Geriatric / Elderly Care", rules: "Fall-risk screen mandatory", beds: ["low", "standard"], vitalsHours: 6, age: "senior" },
  { value: "psychiatric", label: "Psychiatric / Mental Health", rules: "Restricted access; safety checks; consent rules", beds: ["low", "standard"], vitalsHours: 8 },
  { value: "isolation", label: "Isolation / Negative-Pressure", rules: "Isolation type mandatory; terminal cleaning", beds: ["standard", "icu", "low", "bariatric"], vitalsHours: 4 },
  { value: "orthopaedics", label: "Orthopaedics", rules: "Mobility and traction needs", beds: ["traction", "standard"], vitalsHours: 6 },
  { value: "oncology", label: "Oncology", rules: "Infection precautions", beds: ["standard", "rehab"], vitalsHours: 6 },
  { value: "burns", label: "Burns", rules: "Infection control; MLC check", beds: ["air_fluidised", "icu"], vitalsHours: 2 },
  { value: "spinal", label: "Spinal / Rehabilitation", rules: "Turning schedule; physiotherapy plan", beds: ["icu", "rehab"], vitalsHours: 6 },
  { value: "renal", label: "Renal / Dialysis", rules: "Session slots; machine linked", beds: ["rehab", "standard"], vitalsHours: 4 },
] as const;
export const WARD_TYPE_OPTIONS: Option[] = WARD_TYPES.map((w) => ({ value: w.value, label: w.label }));
export const wardTypeOf = (value: string | null | undefined) => WARD_TYPES.find((w) => w.value === value);
export const CRITICAL_WARD_TYPES: string[] = WARD_TYPES.filter((w) => "critical" in w && w.critical).map((w) => w.value);

export const ROOM_TIERS = opts([
  ["general", "General / Economy"],
  ["semi_private", "Semi-private / Twin sharing"],
  ["private", "Private"],
  ["deluxe", "Deluxe"],
  ["suite", "Suite"],
  ["critical", "Critical care"],
]);

export const SPECIALITIES = opts([
  ["general_medicine", "General medicine"],
  ["surgery", "Surgery"],
  ["cardiology", "Cardiology"],
  ["neurology", "Neurology"],
  ["orthopaedics", "Orthopaedics"],
  ["oncology", "Oncology"],
  ["nephrology", "Nephrology"],
  ["paediatrics", "Paediatrics"],
  ["obgyn", "Obstetrics and gynaecology"],
  ["psychiatry", "Psychiatry"],
  ["pulmonology", "Pulmonology"],
  ["burns_plastics", "Burns and plastics"],
  ["other", "Other"],
]);

export const GENDER_RULES = opts([
  ["male", "Male"],
  ["female", "Female"],
  ["mixed", "Mixed"],
  ["by_room", "Set by room"],
]);

export const AGE_GROUPS = opts([
  ["newborn", "Newborn"],
  ["child", "Child"],
  ["adult", "Adult"],
  ["senior", "Senior"],
  ["all", "All ages"],
]);

export const ADJUSTMENT_TYPES = opts([
  ["manual", "Manual"],
  ["semi_electric", "Semi-electric"],
  ["fully_electric", "Fully electric"],
]);
export const FUNCTION_COUNTS = opts([
  ["1", "1-function (backrest)"],
  ["2", "2-function (backrest, knee)"],
  ["3", "3-function (+ height)"],
  ["4", "4-function (+ Trendelenburg)"],
  ["5", "5-function (+ both tilts)"],
  ["7", "7-function ICU (+ lateral tilt, CPR)"],
]);

export const CARE_SETTINGS = opts([
  ["standard", "Standard"],
  ["icu", "ICU / critical care"],
  ["bariatric", "Bariatric"],
  ["low", "Low / ultra-low (fall risk)"],
  ["paediatric", "Paediatric"],
  ["maternity", "Maternity / birthing"],
  ["traction", "Orthopaedic traction"],
  ["rehab", "Rehab / recliner"],
  ["air_fluidised", "Air-fluidised"],
]);

export const BED_FEATURES = opts([
  ["oxygen", "Oxygen point"],
  ["suction", "Suction"],
  ["monitor", "Monitor"],
  ["ventilator", "Ventilator ready"],
  ["scale", "Weighing scale"],
  ["alarm", "Bed alarm"],
  ["rails", "Side rails"],
  ["cpr", "CPR release"],
  ["battery", "Battery backup"],
]);

export const MATTRESSES = opts([
  ["foam", "Foam"],
  ["air", "Air (alternating)"],
  ["pressure_relief", "Pressure-relief"],
  ["bariatric", "Bariatric"],
  ["paediatric", "Paediatric"],
]);

export const BILLING_BASES = opts([
  ["hourly", "Hourly (daily rate ÷ 24)"],
  ["cycle24", "24-hour cycle"],
  ["calendar", "Calendar day"],
  ["slab", "Slab"],
  ["per_use", "Per use or visit"],
  ["package", "Package"],
]);

export const BED_STATUSES = [
  { value: "vacant_ready", label: "Vacant ready", tone: "success", colour: "bg-emerald-500" },
  { value: "reserved", label: "Reserved", tone: "info", colour: "bg-sky-500" },
  { value: "occupied", label: "Occupied", tone: "danger", colour: "bg-red-500" },
  { value: "discharge_planned", label: "Discharge planned", tone: "warning", colour: "bg-amber-500" },
  { value: "cleaning", label: "Cleaning", tone: "accent", colour: "bg-purple-500" },
  { value: "blocked", label: "Blocked", tone: "neutral", colour: "bg-zinc-400" },
  { value: "retired", label: "Retired", tone: "neutral", colour: "bg-zinc-300" },
] as const;
export type BedStatus = (typeof BED_STATUSES)[number]["value"];
export const bedStatusOf = (value: string) => BED_STATUSES.find((s) => s.value === value) ?? BED_STATUSES[0];

// ---------------------------------------------------------------------------
// Phase 1: emergency
// ---------------------------------------------------------------------------

export const ARRIVAL_MODES = opts([
  ["walk_in", "Walk-in"],
  ["ambulance", "Ambulance"],
  ["police", "Police"],
  ["referral", "Referral"],
  ["relative", "Brought by relative"],
  ["bystander", "Brought by bystander"],
]);

export const SEXES = opts([
  ["female", "Female"],
  ["male", "Male"],
  ["other", "Other"],
  ["unknown", "Unknown"],
]);

export const COMPLAINTS = opts([
  ["chest_pain", "Chest pain"],
  ["breathlessness", "Breathlessness"],
  ["trauma", "Trauma"],
  ["road_accident", "Road accident"],
  ["stroke", "Stroke signs"],
  ["fever", "Fever"],
  ["poisoning", "Poisoning"],
  ["burns", "Burns"],
  ["seizure", "Seizure"],
  ["abdominal_pain", "Abdominal pain"],
  ["pregnancy", "Pregnancy related"],
  ["other", "Other"],
]);

export const CONSCIOUSNESS = opts([
  ["alert", "Alert"],
  ["voice", "Responds to voice"],
  ["pain", "Responds to pain"],
  ["unresponsive", "Unresponsive"],
]);

/** Default triage scale; hospitals rename, recolour and set targets and timers. Level numbers stay. */
export const DEFAULT_TRIAGE = [
  { level: 1, name: "Red", meaning: "Immediate life threat", colour: "#dc2626", targetMinutes: 0, retriageMinutes: 5 },
  { level: 2, name: "Orange", meaning: "Very urgent", colour: "#ea580c", targetMinutes: 10, retriageMinutes: 15 },
  { level: 3, name: "Yellow", meaning: "Urgent", colour: "#ca8a04", targetMinutes: 60, retriageMinutes: 30 },
  { level: 4, name: "Green", meaning: "Less urgent", colour: "#16a34a", targetMinutes: 120, retriageMinutes: 60 },
  { level: 5, name: "Blue", meaning: "Non-urgent", colour: "#2563eb", targetMinutes: 240, retriageMinutes: 120 },
];
export type TriageLevel = (typeof DEFAULT_TRIAGE)[number];

export const ER_ZONES = opts([
  ["resuscitation", "Resuscitation"],
  ["acute", "Acute"],
  ["observation", "Observation"],
  ["fast_track", "Fast track"],
]);

export const ORDER_SETS: { value: string; label: string; orders: { orderType: string; item: string; dose?: string; route?: string; frequency?: string }[] }[] = [
  {
    value: "chest_pain",
    label: "Chest pain",
    orders: [
      { orderType: "lab", item: "ECG (12-lead)" },
      { orderType: "lab", item: "Troponin I" },
      { orderType: "medicine", item: "Aspirin", dose: "300 mg", route: "oral", frequency: "once" },
      { orderType: "nursing", item: "Continuous cardiac monitoring" },
    ],
  },
  {
    value: "stroke",
    label: "Stroke",
    orders: [
      { orderType: "imaging", item: "CT brain (plain)" },
      { orderType: "lab", item: "Blood glucose" },
      { orderType: "nursing", item: "Neuro observations every 15 minutes" },
    ],
  },
  {
    value: "trauma",
    label: "Trauma",
    orders: [
      { orderType: "imaging", item: "FAST scan" },
      { orderType: "imaging", item: "X-ray chest" },
      { orderType: "lab", item: "Blood grouping and cross-match" },
      { orderType: "fluid", item: "Ringer lactate", dose: "1000 ml", route: "iv", frequency: "once" },
    ],
  },
  {
    value: "sepsis",
    label: "Sepsis",
    orders: [
      { orderType: "lab", item: "Blood culture" },
      { orderType: "lab", item: "Serum lactate" },
      { orderType: "fluid", item: "Normal saline", dose: "30 ml/kg", route: "iv", frequency: "once" },
      { orderType: "medicine", item: "Broad-spectrum antibiotic (per protocol)", route: "iv", frequency: "immediately" },
    ],
  },
  {
    value: "poisoning",
    label: "Poisoning",
    orders: [
      { orderType: "lab", item: "Toxicology screen" },
      { orderType: "nursing", item: "Airway and GCS monitoring" },
    ],
  },
  {
    value: "burns",
    label: "Burns",
    orders: [
      { orderType: "fluid", item: "Ringer lactate (Parkland formula)", route: "iv", frequency: "once" },
      { orderType: "nursing", item: "Wound dressing" },
      { orderType: "medicine", item: "Analgesic (per protocol)", route: "iv", frequency: "as_needed" },
    ],
  },
];

export const MLC_TYPES = opts([
  ["road_accident", "Road accident"],
  ["assault", "Assault"],
  ["burns", "Burns"],
  ["poisoning", "Poisoning"],
  ["suicide_attempt", "Suicide attempt"],
  ["fall", "Fall"],
  ["unknown_patient", "Unknown patient"],
  ["other", "Other"],
]);

export const DISPOSITIONS = opts([
  ["admit", "Admit"],
  ["discharge", "Discharge"],
  ["refer", "Refer"],
  ["ot", "Send to OT"],
  ["observe", "Observe"],
  ["lama", "LAMA"],
  ["lwbs", "LWBS"],
  ["death", "Death"],
]);

export const DEFAULT_EMERGENCY_CODES = [
  { key: "cardiac_arrest", name: "Cardiac arrest (Code Blue)" },
  { key: "rapid_response", name: "Rapid response" },
  { key: "fire", name: "Fire (Code Red)" },
  { key: "violence", name: "Violence (Code Grey)" },
  { key: "mass_casualty", name: "Mass casualty" },
];

export const ER_STATUS_LABELS: Record<string, string> = {
  arrived: "Arrived",
  triaged: "Triaged",
  in_bay: "In bay",
  under_treatment: "Under treatment",
  observation: "Observation",
  disposition_decided: "Disposition decided",
  admitted: "Admitted",
  discharged: "Discharged",
  referred: "Referred",
  to_ot: "To OT",
  deceased: "Deceased",
  lama: "LAMA",
  lwbs: "LWBS",
};
export const ER_OPEN_STATUSES = ["arrived", "triaged", "in_bay", "under_treatment", "observation", "disposition_decided"];

// ---------------------------------------------------------------------------
// Phases 2 and 3
// ---------------------------------------------------------------------------

export const ADMISSION_TYPES = opts([
  ["emergency", "Emergency"],
  ["planned", "Planned"],
  ["day_care", "Day care"],
  ["maternity", "Maternity"],
  ["newborn", "Newborn"],
  ["transfer_in", "Transfer in"],
]);

export const PRIORITIES = opts([
  ["immediate", "Immediate"],
  ["urgent", "Urgent"],
  ["routine", "Routine"],
]);

export const PATIENT_NEEDS = opts([
  ["isolation", "Isolation"],
  ["oxygen", "Oxygen"],
  ["ventilator", "Ventilator"],
  ["monitor", "Monitor"],
  ["bariatric", "Bariatric"],
  ["fall_risk", "Fall risk"],
]);

export const ISOLATION_TYPES = opts([
  ["contact", "Contact"],
  ["droplet", "Droplet"],
  ["airborne", "Airborne"],
  ["protective", "Protective"],
]);

export const PAYER_TYPES = opts([
  ["self", "Self"],
  ["insurance", "Insurance or TPA"],
  ["government", "Government scheme"],
  ["corporate", "Corporate"],
]);

export const ID_PROOFS = opts([
  ["aadhaar", "Aadhaar"],
  ["pan", "PAN"],
  ["passport", "Passport"],
  ["voter", "Voter ID"],
  ["driving", "Driving licence"],
  ["other", "Other"],
]);

export const RELATIONS = opts([
  ["spouse", "Spouse"],
  ["parent", "Parent"],
  ["child", "Child"],
  ["sibling", "Sibling"],
  ["relative", "Relative"],
  ["friend", "Friend"],
  ["guardian", "Guardian"],
  ["other", "Other"],
]);

export const CONSENT_TYPES = opts([
  ["general", "General"],
  ["category_rate", "Category and rate"],
  ["high_risk", "High-risk"],
  ["data_use", "Data use"],
]);

export const CANCEL_REASONS = opts([
  ["declined", "Patient declined"],
  ["no_bed", "No bed"],
  ["financial", "Financial"],
  ["moved", "Moved elsewhere"],
  ["duplicate", "Duplicate"],
  ["other", "Other"],
]);

export const REQUEST_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  requested: "Requested",
  awaiting_bed: "Awaiting bed",
  bed_reserved: "Bed reserved",
  admitted: "Admitted",
  cancelled: "Cancelled",
  no_show: "No show",
};

export const STAGE_LABELS: Record<string, string> = {
  awaiting_arrival: "Admitted – awaiting arrival",
  in_ward: "Admitted – in ward",
  discharge_planned: "Discharge planned",
  discharge_ordered: "Discharge ordered",
  discharged: "Discharged",
  closed: "Closed",
  cancelled: "Cancelled",
};

// ---------------------------------------------------------------------------
// Phases 4 and 5
// ---------------------------------------------------------------------------

export const OXYGEN_SUPPORT = opts([
  ["room_air", "Room air"],
  ["nasal", "Nasal cannula"],
  ["mask", "Mask"],
  ["high_flow", "High flow"],
  ["niv", "Non-invasive ventilation"],
  ["ventilator", "Ventilator"],
]);

export const UNABLE_REASONS = opts([
  ["away", "Patient away"],
  ["refused", "Refused"],
  ["asleep", "Asleep"],
  ["equipment", "Equipment fault"],
  ["other", "Other"],
]);

export const NOTE_TYPES = opts([
  ["doctor", "Doctor progress"],
  ["nursing", "Nursing"],
  ["diet", "Diet"],
  ["physio", "Physiotherapy"],
  ["procedure", "Procedure"],
  ["addendum", "Addendum"],
]);

export const ORDER_TYPES = opts([
  ["medicine", "Medicine"],
  ["fluid", "Fluids"],
  ["lab", "Lab"],
  ["imaging", "Imaging"],
  ["procedure", "Procedure"],
  ["diet", "Diet"],
  ["physio", "Physiotherapy"],
  ["blood", "Blood"],
  ["nursing", "Nursing care"],
]);

export const FREQUENCIES = [
  { value: "once", label: "Once", perDay: 0 },
  { value: "od", label: "Once daily", perDay: 1 },
  { value: "bd", label: "Twice daily", perDay: 2 },
  { value: "tds", label: "Thrice daily", perDay: 3 },
  { value: "qid", label: "Four times daily", perDay: 4 },
  { value: "every_n", label: "Every N hours", perDay: -1 },
  { value: "as_needed", label: "As needed", perDay: 0 },
  { value: "immediately", label: "Immediately", perDay: 0 },
] as const;
export const FREQUENCY_OPTIONS: Option[] = FREQUENCIES.map((f) => ({ value: f.value, label: f.label }));

export const ROUTES = opts([
  ["oral", "Oral"],
  ["iv", "IV"],
  ["im", "IM"],
  ["sc", "Subcutaneous"],
  ["inhaled", "Inhaled"],
  ["topical", "Topical"],
  ["rectal", "Rectal"],
  ["tube", "Feeding tube"],
]);

export const HOLD_REASONS = opts([
  ["refused", "Patient refused"],
  ["npo", "Nil by mouth"],
  ["vitals", "Vitals out of range"],
  ["not_available", "Not available"],
  ["doctor_advice", "Doctor advice"],
  ["other", "Other"],
]);

export const DIETS = opts([
  ["normal", "Normal"],
  ["soft", "Soft"],
  ["liquid", "Liquid"],
  ["diabetic", "Diabetic"],
  ["low_salt", "Low salt"],
  ["renal", "Renal"],
  ["npo", "Nil by mouth"],
  ["tube", "Tube feed"],
]);

export const CARE_RISKS = opts([
  ["fall", "Fall"],
  ["pressure", "Pressure injury"],
  ["infection", "Infection"],
  ["aspiration", "Aspiration"],
  ["self_harm", "Self-harm"],
  ["clotting", "Clotting"],
]);

export const TRANSFER_TYPES = opts([
  ["step_up", "Step up"],
  ["step_down", "Step down"],
  ["ward_change", "Ward or tier change"],
  ["temporary", "Temporary move (OT, scan, dialysis)"],
  ["inter_branch", "Inter-branch"],
  ["external", "External referral"],
]);

export const TRANSFER_REASONS = opts([
  ["worse", "Condition worse"],
  ["better", "Condition better"],
  ["request", "Patient request"],
  ["infection", "Infection control"],
  ["maintenance", "Bed maintenance"],
  ["speciality", "Speciality care"],
  ["other", "Other"],
]);

export const ESCORTS = opts([
  ["porter", "Porter"],
  ["nurse", "Nurse"],
  ["doctor", "Doctor"],
]);
export const TRANSFER_EQUIPMENT = opts([
  ["wheelchair", "Wheelchair"],
  ["stretcher", "Stretcher"],
  ["oxygen", "Oxygen"],
  ["monitor", "Monitor"],
  ["ventilator", "Ventilator"],
]);

export const TRANSFER_STATUS_LABELS: Record<string, string> = {
  requested: "Requested",
  bed_reserved: "Bed reserved",
  ready_to_move: "Ready to move",
  in_transit: "In transit",
  completed: "Completed",
  rejected: "Rejected",
  cancelled: "Cancelled",
  sent_out: "Sent out",
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  ordered: "Ordered",
  acknowledged: "Acknowledged",
  in_progress: "In progress",
  completed: "Completed",
  on_hold: "On hold",
  cancelled: "Cancelled",
  discontinued: "Discontinued",
  pending_countersign: "Pending countersign",
};

export const INTAKE_KINDS = opts([
  ["oral", "Oral"],
  ["iv", "IV fluids"],
  ["feed", "Tube feed"],
  ["blood", "Blood"],
]);
export const OUTPUT_KINDS = opts([
  ["urine", "Urine"],
  ["drain", "Drain"],
  ["vomit", "Vomit"],
  ["stool", "Stool"],
  ["ng", "NG aspirate"],
]);

export const ICU_KINDS = opts([
  ["ventilator", "Ventilator setting"],
  ["infusion", "Infusion rate"],
  ["line", "Line or tube"],
  ["score", "Severity score"],
  ["flowsheet", "Hourly flowsheet"],
]);

// ---------------------------------------------------------------------------
// Phase 6
// ---------------------------------------------------------------------------

export const DISCHARGE_TYPES = opts([
  ["recovered", "Recovered or improved"],
  ["referred", "Referred"],
  ["branch", "Transfer to branch"],
  ["lama", "LAMA"],
  ["absconded", "Absconded"],
  ["death", "Death"],
]);

export const CLEARANCE_DEPARTMENTS = opts([
  ["doctor", "Discharge summary"],
  ["nursing", "Nursing checklist"],
  ["pharmacy", "Pharmacy returns"],
  ["lab", "Pending reports"],
  ["billing", "Billing"],
  ["insurance", "Insurer / TPA approval"],
]);

export const CONDITIONS_AT_DISCHARGE = opts([
  ["stable", "Stable"],
  ["improved", "Improved"],
  ["unchanged", "Unchanged"],
  ["worse", "Worse"],
  ["critical", "Critical"],
  ["expired", "Expired"],
]);

export const FOLLOW_UPS = opts([
  ["3d", "3 days"],
  ["1w", "1 week"],
  ["2w", "2 weeks"],
  ["1m", "1 month"],
  ["3m", "3 months"],
  ["date", "Specific date"],
  ["prn", "As needed"],
]);

export const CHARGE_TYPES = opts([
  ["doctor", "Doctor visit"],
  ["nursing", "Nursing"],
  ["procedure", "Procedure"],
  ["ot", "OT"],
  ["lab", "Lab"],
  ["imaging", "Imaging"],
  ["pharmacy", "Pharmacy"],
  ["consumable", "Consumable"],
  ["equipment", "Equipment"],
  ["oxygen", "Oxygen"],
  ["blood", "Blood"],
  ["diet", "Diet"],
  ["ambulance", "Ambulance"],
  ["other", "Other"],
]);

export const PAYMENT_MODES = opts([
  ["cash", "Cash"],
  ["card", "Card"],
  ["upi", "UPI"],
  ["bank", "Bank transfer"],
  ["cheque", "Cheque"],
  ["payer", "Payer settlement"],
  ["deposit", "Deposit adjustment"],
]);

export const DISCOUNT_REASONS = opts([
  ["management", "Management"],
  ["staff", "Staff or family"],
  ["hardship", "Financial hardship"],
  ["correction", "Billing correction"],
  ["package", "Package adjustment"],
  ["other", "Other"],
]);

export const REFUND_REASONS = opts([
  ["excess_deposit", "Excess deposit"],
  ["cancelled_service", "Cancelled service"],
  ["billing_error", "Billing error"],
  ["payer_approval", "Payer approval received"],
  ["other", "Other"],
]);

export const BILL_STATUS_LABELS: Record<string, string> = {
  open: "Open",
  interim: "Interim issued",
  frozen: "Frozen",
  finalised: "Finalised",
  credit_approved: "Credit approved",
  cancelled: "Cancelled",
  reopened: "Reopened",
};

export const APPROVAL_KIND_LABELS: Record<string, string> = {
  discount: "Discount",
  refund: "Refund",
  bill_reopen: "Bill reopen",
  charge_cancel: "Charge cancellation",
  unpaid_discharge: "Unpaid discharge",
  bed_mismatch: "Bed rule mismatch",
  stock_writeoff: "Stock write-off",
  count_adjustment: "Count adjustment",
};

// ---------------------------------------------------------------------------
// Phase 7
// ---------------------------------------------------------------------------

export const PAYER_KINDS = opts([
  ["private_insurer", "Private insurer"],
  ["tpa", "TPA"],
  ["government", "Government scheme"],
  ["corporate", "Corporate"],
]);

export const CLAIM_DOCUMENTS = opts([
  ["policy", "Policy or health card"],
  ["id_proof", "ID proof"],
  ["estimate", "Estimate"],
  ["clinical_notes", "Clinical notes"],
  ["reports", "Reports"],
  ["final_bill", "Final bill"],
  ["summary", "Discharge summary"],
  ["implant", "Implant sticker or invoice"],
  ["mlc", "MLC copy"],
]);

export const QUERY_CATEGORIES = opts([
  ["clinical", "Clinical detail"],
  ["document", "Missing document"],
  ["bill", "Bill clarification"],
  ["policy", "Policy detail"],
  ["other", "Other"],
]);

export const MANUAL_REASONS = opts([
  ["not_on_nhcx", "Payer not on NHCX"],
  ["unreachable", "Exchange unreachable"],
  ["payer_changed", "Payer changed"],
  ["self_pay", "Patient chose self-pay"],
  ["other", "Other"],
]);

export const DEDUCTION_REASONS = opts([
  ["non_payable", "Non-payable item"],
  ["room_rent", "Room rent limit"],
  ["copay", "Co-pay"],
  ["exclusion", "Policy exclusion"],
  ["tariff", "Tariff difference"],
  ["other", "Other"],
]);

export const CASE_STAGES = opts([
  ["eligibility", "Eligibility"],
  ["preauth", "Pre-auth"],
  ["enhancement", "Enhancement"],
  ["query", "Query"],
  ["discharge", "Discharge claim"],
  ["settlement", "Settlement"],
  ["dispute", "Dispute"],
  ["closed", "Closed"],
]);

export const CASE_STATUS_LABELS: Record<string, string> = {
  checking: "Checking",
  eligible: "Eligible",
  not_eligible: "Not eligible",
  failed: "Failed",
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  partly_approved: "Partly approved",
  query_raised: "Query raised",
  replied: "Replied",
  rejected: "Rejected",
  enhancement_sent: "Enhancement sent",
  final_sent: "Final sent",
  final_approved: "Final approved",
  payment_pending: "Payment pending",
  settled: "Settled",
  partly_settled: "Partly settled",
  resubmitted: "Resubmitted",
  cancelled: "Cancelled",
};

// ---------------------------------------------------------------------------
// Phase 8
// ---------------------------------------------------------------------------

export const ITEM_CATEGORIES = opts([
  ["medicine", "Medicine"],
  ["consumable", "Consumable"],
  ["surgical", "Surgical"],
  ["linen", "Linen"],
  ["equipment", "Equipment"],
  ["stationery", "Stationery"],
  ["controlled", "Controlled drug"],
]);

export const INDENT_PRIORITIES = opts([
  ["routine", "Routine"],
  ["urgent", "Urgent"],
  ["emergency", "Emergency"],
]);

export const RETURN_REASONS = opts([
  ["unused", "Unused"],
  ["expired", "Expired"],
  ["damaged", "Damaged"],
  ["recalled", "Recalled"],
  ["wrong_item", "Wrong item"],
  ["short", "Short supply"],
]);

export const COUNT_REASONS = opts([
  ["count_error", "Count error"],
  ["breakage", "Breakage"],
  ["expiry", "Expiry"],
  ["loss", "Loss"],
  ["unrecorded", "Unrecorded use"],
]);

export const CLEANING_TASKS = opts([
  ["turnover", "Turnover clean"],
  ["terminal", "Terminal disinfection"],
  ["daily_round", "Daily round"],
  ["spill", "Spill"],
  ["urgent", "Urgent request"],
]);

export const REWORK_REASONS = opts([
  ["bed", "Bed not clean"],
  ["linen", "Linen not changed"],
  ["washroom", "Washroom"],
  ["waste", "Waste not removed"],
  ["other", "Other"],
]);

export const WASTE_CATEGORIES = opts([
  ["yellow", "Yellow"],
  ["red", "Red"],
  ["white", "White (sharps)"],
  ["blue", "Blue"],
]);

export const LINEN_ACTIONS = opts([
  ["issued", "Issued"],
  ["soiled", "Soiled"],
  ["sent", "Sent to laundry"],
  ["returned", "Returned"],
]);

export const CLEANING_CHECKLIST = ["Strip and change linen", "Disinfect bed, rails and mattress", "Clean locker and overbed table", "Clean washroom", "Remove waste", "Restock consumables"];
export const TERMINAL_CHECKLIST = [...CLEANING_CHECKLIST, "Disinfect walls and curtains", "Change curtains", "UV or fogging done"];

export const INDENT_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
  issued: "Issued",
  partly_issued: "Partly issued",
  received: "Received",
  discrepancy: "Discrepancy",
  closed: "Closed",
  cancelled: "Cancelled",
};

export const HOUSEKEEPING_STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  assigned: "Assigned",
  in_progress: "In progress",
  completed: "Completed",
  verified: "Verified",
  rework: "Rework",
};

/** Lists a hospital may extend (Hospital setup → Lists). */
export const EXTENSIBLE_LISTS: Record<string, { label: string; options: Option[] }> = {
  specialities: { label: "Speciality", options: SPECIALITIES },
  complaints: { label: "ER complaint", options: COMPLAINTS },
  arrivalModes: { label: "Arrival mode", options: ARRIVAL_MODES },
  mlcTypes: { label: "MLC case type", options: MLC_TYPES },
  chargeTypes: { label: "Manual charge type", options: CHARGE_TYPES },
  discountReasons: { label: "Discount reason", options: DISCOUNT_REASONS },
  claimDocuments: { label: "Claim document", options: CLAIM_DOCUMENTS },
  itemCategories: { label: "Item category", options: ITEM_CATEGORIES },
};

/** The base list plus the hospital's own options. */
export function withCustom(base: readonly Option[], custom: unknown): Option[] {
  const extra = Array.isArray(custom) ? custom.filter((v): v is string => typeof v === "string" && v.trim().length > 0) : [];
  return [...base, ...extra.filter((v) => !base.some((o) => o.label.toLowerCase() === v.toLowerCase())).map((v) => ({ value: v, label: v }))];
}
