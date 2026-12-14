// Which ICD-10 codes matter most to a doctor's specialty. The specialty is free
// text on the staff profile ("Cardiology", "MD (Paediatrics)", "ENT surgeon"),
// so it is matched on keywords. Codes are not hidden, only put first: a
// specialist still treats the odd fever.

/** Inclusive ranges of three-character ICD-10 categories, e.g. ["I00", "I99"]. */
type Range = readonly [string, string];

const SPECIALTY_RANGES: { keywords: readonly string[]; ranges: readonly Range[] }[] = [
  { keywords: ["cardio", "heart"], ranges: [["I00", "I99"], ["R00", "R01"], ["R07", "R07"]] },
  { keywords: ["pulmo", "chest", "respirat", "lung"], ranges: [["J00", "J99"], ["A15", "A19"], ["R04", "R06"]] },
  { keywords: ["ent", "otolaryng", "otorhino", "ear, nose"], ranges: [["H60", "H95"], ["J00", "J06"], ["J30", "J39"]] },
  { keywords: ["gastro", "hepat", "digest", "liver"], ranges: [["K00", "K95"], ["A00", "A09"], ["R10", "R19"]] },
  { keywords: ["endocrin", "diabet", "thyroid"], ranges: [["E00", "E90"]] },
  { keywords: ["neuro"], ranges: [["G00", "G99"], ["I60", "I69"], ["R25", "R29"], ["R51", "R51"]] },
  { keywords: ["nephro", "kidney", "renal"], ranges: [["N00", "N29"], ["I12", "I13"]] },
  { keywords: ["urolog"], ranges: [["N00", "N53"], ["R30", "R39"]] },
  { keywords: ["gynae", "gyne", "obstet", "ob/gyn", "obg"], ranges: [["O00", "O9A"], ["N70", "N98"], ["Z30", "Z39"]] },
  { keywords: ["paed", "pediat", "child", "neonat"], ranges: [["P00", "P96"], ["A00", "B99"], ["J00", "J22"], ["R50", "R50"]] },
  { keywords: ["ortho", "bone", "joint", "sports"], ranges: [["M00", "M99"], ["S00", "T14"]] },
  { keywords: ["rheumat"], ranges: [["M00", "M36"], ["M45", "M49"]] },
  { keywords: ["dermat", "skin", "cosmet"], ranges: [["L00", "L99"], ["B00", "B09"], ["B35", "B49"]] },
  { keywords: ["ophthal", "eye"], ranges: [["H00", "H59"]] },
  { keywords: ["psych", "mental"], ranges: [["F00", "F99"]] },
  { keywords: ["oncolog", "cancer"], ranges: [["C00", "D49"]] },
  { keywords: ["haemat", "hemat", "blood"], ranges: [["D50", "D89"]] },
  { keywords: ["infectio"], ranges: [["A00", "B99"]] },
  { keywords: ["dental", "dentist", "oral surg", "maxillofac"], ranges: [["K00", "K14"]] },
];

/**
 * The ICD-10 ranges for a specialty, or none for general practice and for a
 * specialty that is not recognised (then the list keeps its usual order).
 */
export function specialtyRanges(specialty: string | null | undefined): Range[] {
  const text = (specialty ?? "").toLowerCase();
  if (!text.trim()) return [];
  // "ENT" is too short to search for inside words ("dENTal", "intENTion").
  const words = new Set(text.split(/[^a-z/]+/));
  return SPECIALTY_RANGES.filter(({ keywords }) =>
    keywords.some((k) => (k === "ent" ? words.has("ent") : text.includes(k))),
  ).flatMap(({ ranges }) => ranges);
}

/** Whether a code such as "J06.9" falls in any of the ranges. */
export function inRanges(code: string, ranges: readonly Range[]): boolean {
  if (ranges.length === 0) return false;
  const category = code.trim().toUpperCase().replace(".", "").slice(0, 3);
  if (category.length < 3) return false;
  return ranges.some(([from, to]) => category >= from && category <= to);
}
