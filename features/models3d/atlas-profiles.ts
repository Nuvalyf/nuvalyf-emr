// Endocrine glands, from the approved endocrinology atlas page; model built by scripts/models3d/build-atlas-models.mjs. Mesh
// names are Z-Anatomy's (glTF extras "source").
import type { CustomView, LayerDef, OrganProfile, PartInfo, Side, StructureDef } from "./organ-profiles";

type Row = [structure: string, layer: string, color?: string];

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };
const VIEWS: OrganProfile["views"] = [
  { key: "front", label: "Anterior" },
  { key: "back", label: "Posterior" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
  { key: "top", label: "Superior" },
];

const keyOf = (structure: string) => structure.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** "Suprarenal gland.l" → Suprarenal gland, left. */
export function readSource(source: string): { structure: string; side: Side } {
  let s = source.trim().replace(/^\((.*)\)$/, "$1");
  let side: Side = "M";
  const suffix = /\.([lr])$/i.exec(s);
  if (suffix) {
    side = suffix[1].toLowerCase() === "l" ? "L" : "R";
    s = s.slice(0, -2);
  }
  const first = /^(Left|Right) /.exec(s);
  if (first) {
    side = first[1] === "Left" ? "L" : "R";
    s = s.slice(first[0].length);
  }
  return { structure: s.charAt(0).toUpperCase() + s.slice(1), side };
}

function atlas(rows: Row[], layers: LayerDef[], rename: Record<string, string>, look: (structure: string, layer: string) => Pick<PartInfo, "tissue" | "hollow">) {
  const byName = new Map(rows.map((r) => [r[0], r]));
  const items: StructureDef[] = rows.map(([label, group, color]) => ({ key: keyOf(label), label, group, color: color ?? layers.find((l) => l.key === group)!.color }));
  const classify = (meshName: string, extras: Record<string, unknown>): PartInfo | null => {
    const read = readSource(typeof extras.source === "string" ? extras.source : meshName.replace(/_/g, " "));
    const structure = rename[read.structure] ?? read.structure;
    const row = byName.get(structure);
    if (!row) return null;
    return { structure, label: structure + SIDE_SUFFIX[read.side], side: read.side, layer: row[1], region: null, partKey: keyOf(structure), color: row[2], ...look(structure, row[1]) };
  };
  return { classify, structures: { title: "Structures", groups: layers.map((l) => ({ key: l.key, label: l.label })), items } };
}

const bySide: OrganProfile["sideOptions"] = ({ side }) => (side === "M" ? ["Midline", "Left", "Right"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]);
const GENERIC = ["Pain / tenderness", "Post-operative follow-up"];
const rows = (layer: string, names: string[], color?: string): Row[] => names.map((n) => [n, layer, color]);

const RIBS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth"];

/* ------------------------------------------------------------ endocrine glands */

const ENDO_LAYERS: LayerDef[] = [
  { key: "brain", label: "Hypothalamus, pituitary & pineal", color: "#cf8d99", cap: "#a5646f", def: true },
  { key: "thyroid", label: "Thyroid", color: "#cc5958", cap: "#a03f3e", def: true },
  { key: "parathyroid", label: "Parathyroids", color: "#f7cc54", cap: "#c79c2c", def: true },
  { key: "thymus", label: "Thymus", color: "#e69a8f", cap: "#bd7368", def: true },
  { key: "adrenal", label: "Adrenal glands", color: "#e7ab53", cap: "#b9802f", def: true },
  { key: "pancreas", label: "Pancreas & ducts", color: "#efab75", cap: "#c98552", def: true },
  { key: "gonad", label: "Testes / ovaries", color: "#dda2ac", cap: "#b47883", def: true },
  { key: "artery", label: "Arteries", color: "#bb3940", cap: "#8a262c", def: false },
  { key: "vein", label: "Veins & sinuses", color: "#497abf", cap: "#305789", def: false },
  { key: "near", label: "Nearby anatomy", color: "#ad7971", cap: "#835650", def: false },
  { key: "bone", label: "Skeleton", color: "#99c2cc", cap: "#7aa0a9", def: true },
];

const ENDO_ROWS: Row[] = [
  ["Hypothalamus", "brain"],
  ["Anterior pituitary", "brain", "#ed9659"],
  ["Posterior pituitary", "brain", "#74b9c9"],
  ["Pineal gland", "brain", "#ffc05c"],
  ["Thyroid gland", "thyroid"],
  ["Superior parathyroid gland", "parathyroid"],
  ["Inferior parathyroid gland", "parathyroid"],
  ["Lobe of thymus", "thymus"],
  ["Adrenal gland", "adrenal"],
  ["Pancreas", "pancreas"],
  ["Pancreatic duct", "pancreas", "#f5dd93"],
  ["Accessory pancreatic duct", "pancreas", "#f5dd93"],
  ["Testis", "gonad"],
  ["Ovary", "gonad"],
  ["Ovarian follicles", "gonad", "#f5dd93"],
  ...rows("artery", [
    "Aortic arch", "Brachiocephalic trunk", "Common carotid artery", "Internal carotid artery", "Inferior thyroid artery", "Abdominal aorta", "Coeliac trunk", "Splenic artery",
    "Anterior inferior pancreaticoduodenal artery", "Inferior pancreaticoduodenal artery", "Renal artery", "Inferior adrenal artery", "Testicular artery", "Uterine artery",
    "Ovarian vascular arcade", "Ovarian surface vessels",
  ]),
  ...rows("vein", ["Cavernous sinus", "Internal jugular vein", "Superior thyroid vein", "Brachiocephalic vein", "Inferior vena cava", "Hepatic portal vein", "Splenic vein", "Renal vein", "Testicular vein"]),
  ...rows("near", ["Thalamus", "Third ventricle", "Thyroid cartilage", "Cricoid cartilage", "Trachea"], "#b7c1c5"),
  ...rows("near", ["Optic nerve", "Optic chiasm"], "#ebd6ae"),
  ...rows("near", ["Kidney", "Spleen", "Duodenum", "Epididymis", "Ductus deferens", "Uterus", "Fallopian tube", "Fimbriae", "Ovarian ligament"]),
  ...rows("bone", [
    "Frontal bone", "Parietal bone", "Occipital bone", "Temporal bone", "Sphenoid bone", "Nasal bone", "Maxilla", "Zygomatic bone", "Mandible",
    "Atlas (C1)", "Axis (C2)", ...[3, 4, 5, 6, 7].map((n) => `Vertebra C${n}`), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `Vertebra T${n}`), ...[1, 2, 3, 4, 5].map((n) => `Vertebra L${n}`),
    "Clavicle", "Scapula", "Manubrium of sternum", "Body of sternum", ...RIBS.map((r) => `${r} rib`), "Sacrum", "Hip bone",
  ]),
];

const ENDO_RENAME: Record<string, string> = {
  Adenohypophysis: "Anterior pituitary",
  Neurohypophysis: "Posterior pituitary",
  "Suprarenal gland": "Adrenal gland",
  "Inferior suprarenal artery": "Inferior adrenal artery",
  "Inferior vena cava (abdominal part)": "Inferior vena cava",
  "Optic nerve (II)": "Optic nerve",
};

const ENDO_CONDITIONS: Record<string, string[]> = {
  hypothalamus: ["Hypothalamic lesion", "Hypothalamic dysfunction", "Craniopharyngioma"],
  anterior_pituitary: ["Pituitary adenoma (non-functioning)", "Prolactinoma", "Acromegaly (GH adenoma)", "Cushing's disease (ACTH adenoma)", "Hypopituitarism", "Pituitary apoplexy", "Empty sella"],
  posterior_pituitary: ["Diabetes insipidus (AVP deficiency)", "SIADH", "Posterior pituitary lesion"],
  pineal_gland: ["Pineal cyst", "Pineal calcification", "Pineal mass"],
  thyroid: ["Thyroid nodule", "Multinodular goitre", "Diffuse goitre", "Hypothyroidism", "Hyperthyroidism", "Graves' disease", "Hashimoto's thyroiditis", "Subacute thyroiditis", "Thyroid cyst", "Thyroid nodule (suspicious)", "After thyroidectomy"],
  parathyroid: ["Parathyroid adenoma", "Parathyroid hyperplasia", "Hyperparathyroidism", "Hypoparathyroidism", "After parathyroidectomy"],
  thymus: ["Thymic hyperplasia", "Thymoma (suspicious mass)", "Thymic cyst", "After thymectomy"],
  adrenal: ["Adrenal adenoma", "Adrenal incidentaloma", "Phaeochromocytoma", "Cushing's syndrome (adrenal)", "Primary aldosteronism (Conn's)", "Adrenal insufficiency (Addison's)", "Adrenal hyperplasia", "Adrenal haemorrhage", "Adrenal cyst"],
  pancreas: ["Type 1 diabetes mellitus", "Type 2 diabetes mellitus", "Acute pancreatitis", "Chronic pancreatitis", "Pancreatic cyst / pseudocyst", "Insulinoma", "Neuroendocrine tumour", "Pancreatic mass (suspicious)"],
  duct: ["Duct dilatation", "Duct stricture", "Duct calculus", "Duct obstruction"],
  testis: ["Hypogonadism", "Testicular mass (suspicious)", "Testicular atrophy", "Varicocele", "Undescended testis", "Orchitis"],
  ovary: ["Polycystic ovary (PCOS)", "Ovarian cyst", "Ovarian mass (suspicious)", "Premature ovarian insufficiency", "Endometrioma"],
  ovarian_follicles: ["Multifollicular appearance", "Dominant follicle", "Follicular cyst"],
  artery: ["Stenosis", "Aneurysm", "Thrombosis"],
  vein: ["Thrombosis", "Compression", "Dilatation"],
  near: ["Focal lesion", "Compression by adjacent gland", "Enlargement", "Cyst"],
  bone: ["Osteoporosis", "Fragility fracture", "Bone lesion (suspicious)", "Osteomalacia / rickets"],
};

const endoAtlas = atlas(ENDO_ROWS, ENDO_LAYERS, ENDO_RENAME, (structure, layer) => ({
  hollow: ["artery", "vein"].includes(layer) || /duct|Trachea|Fallopian/i.test(structure),
  tissue: ["Pancreas", "Thyroid gland", "Adrenal gland", "Lobe of thymus"].includes(structure) ? { kind: "gland" } : undefined,
}));

const MALE = ["testis", "testicular_artery", "testicular_vein", "epididymis", "ductus_deferens"];
const FEMALE = ["ovary", "ovarian_follicles", "ovarian_ligament", "ovarian_vascular_arcade", "ovarian_surface_vessels", "uterus", "uterine_artery", "fallopian_tube", "fimbriae"];

/** A gland with what lies around it; the faint skeleton is left out up close. */
const glandView = (key: string, label: string, title: string, target: string[], more: Partial<CustomView> = {}): CustomView => ({ key, label, title, target, dir: [0, 0, 1], zoom: 1, hideLayers: ["bone"], ...more });

export const endocrine: OrganProfile = {
  organKey: "endocrine",
  subject: "the endocrine system",
  draco: true,
  layersTitle: "Visible tissue",
  layers: ENDO_LAYERS,
  presets: [
    { key: "glands", label: "Glands", layers: ENDO_LAYERS.filter((l) => l.def).map((l) => l.key) },
    { key: "vessels", label: "Glands & vessels", layers: ENDO_LAYERS.filter((l) => l.key !== "near").map((l) => l.key) },
    { key: "all", label: "Everything", layers: ENDO_LAYERS.map((l) => l.key) },
  ],
  defaultPreset: "glands",
  regionsTitle: "",
  regions: [],
  sides: true,
  // The skeleton is only a faint guide to position; glands are marked through it.
  opacity: { layer: "bone", label: "Skeleton opacity", initial: 14 },
  views: VIEWS,
  customViews: [
    glandView("pituitary", "Pituitary", "Pituitary and hypothalamus from the left, with the optic chiasm", ["anterior_pituitary", "posterior_pituitary", "hypothalamus"], { dir: [1, 0.05, 0.25], zoom: 1.15, showLayers: ["near"], hideParts: ["thalamus", "third_ventricle", "pineal_gland"] }),
    glandView("thyroid", "Thyroid", "Thyroid from the front, with the larynx, trachea and neck vessels", ["thyroid_gland"], { zoom: 1.35, showLayers: ["artery", "vein", "near"] }),
    glandView("parathyroids", "Parathyroids", "Parathyroid glands on the back of the thyroid", ["thyroid_gland"], { dir: [0, 0, -1], zoom: 1.05 }),
    glandView("thymus", "Thymus", "Both lobes of the thymus from the front", ["lobe_of_thymus"], { zoom: 1.1 }),
    glandView("adrenals", "Adrenals", "Adrenal glands on the kidneys, with the aorta and vena cava", ["adrenal_gland", "kidney"], { zoom: 0.95, showLayers: ["artery", "vein", "near"], hideLayers: ["bone", "pancreas"], hideParts: ["duodenum", "spleen", "testicular_artery", "testicular_vein", "splenic_artery", "splenic_vein", "hepatic_portal_vein", "anterior_inferior_pancreaticoduodenal_artery", "inferior_pancreaticoduodenal_artery"] }),
    glandView("pancreas", "Pancreas", "Pancreas from the front, with the duodenum and spleen", ["pancreas"], { zoom: 1.15, showLayers: ["near"], hideLayers: ["bone", "adrenal"], hideParts: ["kidney"] }),
    glandView("pancreas_cut", "Pancreatic duct", "Pancreatic ducts without the gland around them", ["pancreatic_duct"], { zoom: 1.05, hideParts: ["pancreas"], hideLayers: ["bone", "adrenal"] }),
    glandView("gonads", "Testes / ovaries", "Testes or ovaries from the front, by the chosen body", ["testis", "ovary"], { zoom: 1.2, showLayers: ["artery", "vein", "near"] }),
  ],
  structures: endoAtlas.structures,
  variants: {
    title: "Body",
    options: [
      { key: "male", label: "Male", hideParts: FEMALE },
      { key: "female", label: "Female", hideParts: MALE },
    ],
    forSex: (sex) => (sex === "female" ? "female" : "male"),
  },
  sideOptions: bySide,
  sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0 (ovaries, uterus and tubes illustrative)",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify: endoAtlas.classify,
  conditions({ layer, partKey }) {
    const group = partKey.endsWith("pancreatic_duct") ? "duct" : ENDO_CONDITIONS[partKey] ? partKey : layer;
    return [...(ENDO_CONDITIONS[group] ?? []), ...GENERIC];
  },
};
