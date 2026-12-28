// Teeth, dentitions and condition lists of the dental chart. Teeth are
// numbered the FDI way (16 = upper right first molar, 55 = upper right second
// primary molar). Mesh names in the model are <dentition>_<tooth>_<layer>;
// the part key of every mesh is <dentition>_<tooth>.
//
// Pure data and functions: shared by server and client code, no imports.

export const DENTITIONS = ["adult", "mixed", "primary"] as const;
export type Dentition = (typeof DENTITIONS)[number];

export const DENTITION_LABEL: Record<Dentition, string> = { adult: "Adult", mixed: "Mixed", primary: "Primary" };

/** Teeth of each dentition in chart order: the patient's right first, as the dentist sees them. */
export const DENTITION_TEETH: Record<Dentition, { upper: number[]; lower: number[] }> = {
  adult: {
    upper: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
    lower: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
  },
  mixed: {
    upper: [16, 55, 54, 53, 12, 11, 21, 22, 63, 64, 65, 26],
    lower: [46, 85, 84, 83, 42, 41, 31, 32, 73, 74, 75, 36],
  },
  primary: {
    upper: [55, 54, 53, 52, 51, 61, 62, 63, 64, 65],
    lower: [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
  },
};

const PERMANENT = ["central incisor", "lateral incisor", "canine", "first premolar", "second premolar", "first molar", "second molar", "third molar"];
const PRIMARY = ["primary central incisor", "primary lateral incisor", "primary canine", "primary first molar", "primary second molar"];

const quadrant = (tooth: number) => Math.floor(tooth / 10);

export function isTooth(tooth: number): boolean {
  const q = quadrant(tooth);
  const n = tooth % 10;
  return Number.isInteger(tooth) && ((q >= 1 && q <= 4 && n >= 1 && n <= 8) || (q >= 5 && q <= 8 && n >= 1 && n <= 5));
}

export const isPrimaryTooth = (tooth: number) => quadrant(tooth) >= 5;
export const isUpperTooth = (tooth: number) => [1, 2, 5, 6].includes(quadrant(tooth));
/** The patient's own right or left. */
export const toothSide = (tooth: number): "L" | "R" => ([1, 4, 5, 8].includes(quadrant(tooth)) ? "R" : "L");

/** "upper first molar" (no side). */
export function toothName(tooth: number): string {
  return `${isUpperTooth(tooth) ? "upper" : "lower"} ${(isPrimaryTooth(tooth) ? PRIMARY : PERMANENT)[(tooth % 10) - 1]}`;
}

/** "Tooth 16, upper right first molar". */
export function toothLabel(tooth: number): string {
  const [jaw, ...rest] = toothName(tooth).split(" ");
  return `Tooth ${tooth}, ${jaw} ${toothSide(tooth) === "R" ? "right" : "left"} ${rest.join(" ")}`;
}

export const dentalPartKey = (dentition: Dentition, tooth: number) => `${dentition}_${tooth}`;

/** Reads a part key or a mesh name ("adult_16", "adult_16_crown"). */
export function parseDentalKey(key: string): { dentition: Dentition; tooth: number; layer: string | null } | null {
  const m = /^(adult|mixed|primary)_(\d\d)(?:_([a-z]+))?/.exec(key);
  if (!m || !isTooth(Number(m[2]))) return null;
  return { dentition: m[1] as Dentition, tooth: Number(m[2]), layer: m[3] ?? null };
}

export const toothOfPart = (partKey: string | null | undefined) => (partKey ? (parseDentalKey(partKey)?.tooth ?? null) : null);

/** All part keys of a dentition (used to show one dentition at a time). */
export function dentitionParts(dentition: Dentition): string[] {
  const { upper, lower } = DENTITION_TEETH[dentition];
  return [...upper, ...lower].map((t) => dentalPartKey(dentition, t));
}

/** The dentition a chart opens with, from the patient's age. */
export function dentitionForAge(age: number | null | undefined): Dentition {
  if (age === null || age === undefined) return "adult";
  return age < 6 ? "primary" : age < 13 ? "mixed" : "adult";
}

/** The dentition to show a tooth in: the current one when it has the tooth. */
export function dentitionWith(tooth: number, current: Dentition): Dentition {
  const has = (d: Dentition) => DENTITION_TEETH[d].upper.includes(tooth) || DENTITION_TEETH[d].lower.includes(tooth);
  if (has(current)) return current;
  return (isPrimaryTooth(tooth) ? (["primary", "mixed"] as const) : (["adult", "mixed"] as const)).find(has) ?? current;
}

/* ------------------------------------------------------------ conditions */

export const MISSING_TOOTH = "Missing tooth";
export const IMPLANT_IN_SITU = "Implant in situ";

/** The prototype's colour-coded groups; every listed condition belongs to one. */
export const DENTAL_GROUPS = {
  decay: { label: "Decay", color: "#e8772e", plain: "a cavity (decay)" },
  nerve: { label: "Nerve / root", color: "#c0392b", plain: "a problem with the nerve or root" },
  gum: { label: "Gum concern", color: "#d6457f", plain: "inflamed or unhealthy gum" },
  fracture: { label: "Fracture", color: "#8e44ad", plain: "a crack or fracture" },
  wear: { label: "Wear", color: "#d4a017", plain: "wear on the biting surface" },
  restoration: { label: "Restoration", color: "#17a2b8", plain: "an existing filling or restoration" },
  missing: { label: "Missing", color: "#7b8a89", plain: "a missing tooth" },
  other: { label: "Other", color: "#4f6bd8", plain: "a finding to discuss with your dentist" },
} as const;
export type DentalGroup = keyof typeof DENTAL_GROUPS;

const CONDITION_GROUP: Record<string, DentalGroup> = {
  "Dental caries (enamel)": "decay",
  "Dental caries (dentine)": "decay",
  "Deep caries near the pulp": "decay",
  "Recurrent caries": "decay",
  "Root caries": "decay",
  "Reversible pulpitis": "nerve",
  "Irreversible pulpitis": "nerve",
  "Pulp necrosis": "nerve",
  "Pulp exposure": "nerve",
  "Periapical abscess": "nerve",
  "Periapical lesion": "nerve",
  "Root resorption": "nerve",
  Gingivitis: "gum",
  Periodontitis: "gum",
  "Gum recession": "gum",
  "Periodontal abscess": "gum",
  "Gingival swelling": "gum",
  Pericoronitis: "gum",
  "Peri-implantitis": "gum",
  "Crown fracture": "fracture",
  "Cracked tooth": "fracture",
  "Root fracture": "fracture",
  "Tooth wear (attrition, abrasion, erosion)": "wear",
  "Filling in place": "restoration",
  "Defective filling": "restoration",
  "Artificial crown in place": "restoration",
  "Root canal treated": "restoration",
  [IMPLANT_IN_SITU]: "restoration",
  [MISSING_TOOTH]: "missing",
  "Retained root": "other",
  "Impacted / unerupted tooth": "other",
  "Tooth discolouration": "other",
  "Tooth sensitivity": "other",
  "Loose implant": "other",
  "Ulcer / soft-tissue lesion": "other",
};

export const dentalGroupOf = (condition: string): DentalGroup => CONDITION_GROUP[condition] ?? "other";

const CROWN = [
  "Dental caries (enamel)",
  "Dental caries (dentine)",
  "Deep caries near the pulp",
  "Recurrent caries",
  "Crown fracture",
  "Cracked tooth",
  "Tooth wear (attrition, abrasion, erosion)",
  "Filling in place",
  "Defective filling",
  "Artificial crown in place",
  "Tooth sensitivity",
  "Tooth discolouration",
];
const ROOT = ["Root caries", "Periapical abscess", "Periapical lesion", "Root fracture", "Root resorption", "Root canal treated", "Retained root"];
const PULP = ["Reversible pulpitis", "Irreversible pulpitis", "Pulp exposure", "Pulp necrosis", "Root canal treated"];
const GUM = ["Gingivitis", "Periodontitis", "Gum recession", "Periodontal abscess", "Gingival swelling", "Ulcer / soft-tissue lesion"];
const IMPLANT = [IMPLANT_IN_SITU, "Peri-implantitis", "Loose implant"];

export function dentalConditions(layer: string, tooth: number | null): string[] {
  const wisdom = tooth !== null && !isPrimaryTooth(tooth) && tooth % 10 === 8;
  const whole = [MISSING_TOOTH, ...(tooth !== null && isPrimaryTooth(tooth) ? [] : [IMPLANT_IN_SITU])];
  if (layer === "gum") return [...(wisdom ? ["Pericoronitis"] : []), ...GUM];
  if (layer === "implant") return IMPLANT;
  if (layer === "pulp") return PULP;
  if (layer === "root") return [...ROOT, ...whole];
  return [...(wisdom ? ["Impacted / unerupted tooth"] : []), ...CROWN, ...(wisdom ? [] : ["Impacted / unerupted tooth"]), ...whole];
}
