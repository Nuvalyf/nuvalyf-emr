// One definition per organ model, read by the shared 3D viewer
// (app/(clinic)/models-3d/[patientId]/anatomy-engine.ts and AnatomyWorkspace.tsx).
// Every organ uses the same viewer, tools, findings panel and PDF report; a
// profile only says how that organ's model is named, which layers and regions
// it has, and which conditions are offered when a point is marked.
//
// Coordinates shown to the doctor are always patient-oriented millimetres:
// +X towards the patient's left, +Y superior, +Z anterior.
//
// Pure data and functions: shared by server and client code.
import { REGIONS, REGION_KEYS, SYSTEM_TISSUES, TISSUES, TISSUE_KEYS, conditionsFor, parseMeshName, type RegionKey, type TissueKey } from "./msk-anatomy";
import type { OrganKey } from "./organ-catalog";

export type Side = "L" | "R" | "M";
export type LayerDef = { key: string; label: string; color: string; cap: string; def: boolean };
export type PresetDef = { key: string; label: string; layers: string[] };
export type ViewKey = "front" | "back" | "left" | "right" | "top" | "bottom" | "face";
/** Side recorded with a finding. "Bilateral" is chosen by the doctor, never by the click. */
export type SideChoice = "Left" | "Right" | "Midline" | "Bilateral";

/** One entry of the per-structure list in the Layers tab (shows, hides or isolates every mesh with this part key). */
export type StructureDef = { key: string; label: string; group: string; color?: string };

/**
 * A clinical view: frames a set of structures from a direction, optionally
 * with a cut and with some structures or regions hidden (for example the
 * laryngoscope view hides the nose and soft palate).
 */
export type CustomView = {
  key: string;
  label: string;
  title: string;
  /** Part keys to frame; empty frames the whole model. */
  target: string[];
  /** Fixed target in patient-oriented mm instead of the part centre (a point on a ring such as the drainage angle). */
  point?: [number, number, number];
  /** Camera direction from the target, patient-oriented (+X left, +Y superior, +Z anterior). */
  dir: [number, number, number];
  /** Distance as a multiple of the framed size (default 1). */
  zoom?: number;
  /** One cross-section, in patient mm; "centre" is the model centre. keep: which side of the cut stays. */
  section?: { axis: "x" | "y" | "z"; v: number | "centre"; keep: "above" | "below" };
  hideParts?: string[];
  hideRegions?: string[];
};

/** What the viewer knows about one mesh of the model. */
export type PartInfo = {
  /** Anatomical name without side, e.g. "Left ventricle", "Palatine tonsil". */
  structure: string;
  /** Name shown on hover and in the findings list, with the side. */
  label: string;
  side: Side;
  layer: string;
  /** Region key, or null when the profile places it by position. */
  region: string | null;
  /** Finer key used for condition lists (ENT part, heart structure). */
  partKey: string;
  /** Own colour, when the model defines one per structure. */
  color?: string;
};

export type OrganProfile = {
  organKey: OrganKey;
  /** Short noun for messages: "the body", "the heart". */
  subject: string;
  /** The model file is Draco-compressed. */
  draco: boolean;
  layersTitle: string;
  layers: LayerDef[];
  /** Quick layer sets shown as a segmented control on the viewer (MSK: Skeletal / Muscular / Both). */
  presets: PresetDef[];
  defaultPreset: string | null;
  regionsTitle: string;
  regions: { key: string; label: string }[];
  /** Left / right filters make sense for this model. */
  sides: boolean;
  /** A layer whose opacity can be lowered to see inside (muscles, heart walls). */
  opacity: { layer: string; label: string } | null;
  views: { key: ViewKey; label: string }[];
  sectionHints: { x: string; y: string; z: string };
  /** Model units to millimetres. */
  mmPerUnit: number;
  /** Short description of the millimetre origin, shown as "origin: …". */
  coordinateNote: string;
  credit: string;
  /** Solid models show a cut as filled tissue; hollow ones (heart, airway) show their inside. */
  solidCut: boolean;
  /** Patient orientation of the raw model axes, or "detect" (MSK: from left/right bones). */
  orientation: { left: 1 | -1; ant: 1 | -1 } | "detect";
  ground: boolean;
  classify: (meshName: string, extras: Record<string, unknown>) => PartInfo | null;
  /** Conditions offered for a structure, most specific first; "Other" is added by the panel. */
  conditions: (a: { layer: string; region: string; partKey: string; structure: string }) => string[];
  /** Per-structure list in the Layers tab, grouped. */
  structures?: { title: string; groups: { key: string; label: string }[]; items: StructureDef[] };
  /** Clinical views shown before the standard ones. */
  customViews?: CustomView[];
  /** Sides the doctor can record for a clicked structure (first is the default); none: the click decides. */
  sideOptions?: (part: { side: Side; partKey: string }) => SideChoice[];
  /** How a recorded side is written (eye: "Right eye (OD)"). */
  sideLabels?: Partial<Record<SideChoice, string>>;
  /** Use the model's own materials and textures (eye) instead of colouring by layer. */
  keepMaterials?: boolean;
};

/** The recorded side as the organ writes it, or "" for midline. */
export function sideText(profile: Pick<OrganProfile, "sideLabels">, side: SideChoice): string {
  if (profile.sideLabels?.[side]) return profile.sideLabels[side]!;
  return side === "Midline" ? "" : side;
}

/** "Palatine tonsil (Left)", "Cornea (Right eye, OD)". */
export function structureWithSide(profile: Pick<OrganProfile, "sideLabels">, structure: string, side: SideChoice): string {
  const t = sideText(profile, side);
  return t ? `${structure} (${t})` : structure;
}

const STANDARD_VIEWS: OrganProfile["views"] = [
  { key: "front", label: "Anterior" },
  { key: "back", label: "Posterior" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
  { key: "top", label: "Superior" },
];

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };

/* ------------------------------------------------------------ musculoskeletal */

const msk: OrganProfile = {
  organKey: "msk",
  subject: "the body",
  draco: true,
  layersTitle: "Visible tissue",
  layers: TISSUE_KEYS.map((k) => ({ key: k, label: TISSUES[k].label, color: TISSUES[k].color, cap: TISSUES[k].cap, def: TISSUES[k].def })),
  presets: [
    { key: "skeletal", label: "Skeletal", layers: SYSTEM_TISSUES.skeletal },
    { key: "muscular", label: "Muscular", layers: SYSTEM_TISSUES.muscular },
    { key: "both", label: "Both", layers: SYSTEM_TISSUES.both },
  ],
  defaultPreset: "both",
  regionsTitle: "Visible regions",
  regions: REGION_KEYS.map((k) => ({ key: k, label: REGIONS[k] })),
  sides: true,
  opacity: { layer: "muscle", label: "Muscle opacity" },
  views: [...STANDARD_VIEWS, { key: "face", label: "Face" }],
  sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0",
  solidCut: true,
  orientation: "detect",
  ground: true,
  classify(meshName) {
    const info = parseMeshName(meshName);
    if (!info) return null;
    return { structure: info.base, label: info.label, side: info.side, layer: info.tissue, region: info.region, partKey: info.tag };
  },
  conditions: ({ layer, region }) => conditionsFor(layer as TissueKey, region as RegionKey).filter((c) => !/^Other/.test(c)),
};

/* ------------------------------------------------------------ heart */

/** Model node name (as three.js names it) → [structure, layer, colour]. From the approved heart prototype. */
const HEART_PARTS: Record<string, [string, string, string]> = {
  "Anterior_interventricular_artery": ["Anterior interventricular artery", "coronary_artery", "#ff4d3d"],
  "Anterior_papillary_muscle_of_right_ventricle": ["Anterior papillary muscle of right ventricle", "valve", "#e3b48a"],
  "Anterior_semilunar_leaflet_of_pulmonary_valve": ["Anterior semilunar leaflet of pulmonary valve", "valve", "#f5ecc4"],
  "Aortic_arch": ["Aortic arch", "great_vessel", "#d6403f"],
  "Ascending_aorta": ["Ascending aorta", "great_vessel", "#d6403f"],
  "Bifurcation_of_pulmonary_trunk": ["Bifurcation of pulmonary trunk", "great_vessel", "#5b86e0"],
  "Circumflex_artery_of_heart": ["Circumflex artery of heart", "coronary_artery", "#ff4d3d"],
  "Coronary_sinus": ["Coronary sinus", "cardiac_vein", "#4b6fd1"],
  "Great_cardiac_vein": ["Great cardiac vein", "cardiac_vein", "#4b6fd1"],
  "Inferior_leaflet_of_right_atrioventricular_valve": ["Inferior leaflet of right atrioventricular valve", "valve", "#f5ecc4"],
  "Inferior_papillary_muscle_of_left_ventricle": ["Inferior papillary muscle of left ventricle", "valve", "#e3b48a"],
  "Inferior_papillary_muscle_of_right_ventricle": ["Inferior papillary muscle of right ventricle", "valve", "#e3b48a"],
  "Inferior_vein_of_left_ventricle": ["Inferior vein of left ventricle", "cardiac_vein", "#4b6fd1"],
  "Inferior_vena_cava_(thoracic_part)": ["Inferior vena cava (thoracic part)", "great_vessel", "#4a74d6"],
  "Left_atrium": ["Left atrium", "chamber", "#e09aa6"],
  "Left_coronary_artery": ["Left coronary artery", "coronary_artery", "#ff4d3d"],
  "Left_coronary_leaflet": ["Left coronary leaflet", "valve", "#f5ecc4"],
  "Left_inferior_pulmonary_vein": ["Left inferior pulmonary vein", "great_vessel", "#e4574f"],
  "Left_pulmonary_artery": ["Left pulmonary artery", "great_vessel", "#5b86e0"],
  "Left_semilunar_leaflet_of_pulmonary_valve": ["Left semilunar leaflet of pulmonary valve", "valve", "#f5ecc4"],
  "Left_superior_pulmonary_vein": ["Left superior pulmonary vein", "great_vessel", "#e4574f"],
  "Left_ventricle": ["Left ventricle", "chamber", "#b8455c"],
  "Middle_cardiac_vein": ["Middle cardiac vein", "cardiac_vein", "#4b6fd1"],
  "Non-coronary_leaflet": ["Non-coronary leaflet", "valve", "#f5ecc4"],
  "Posterior_leaflet_of_left_atrioventricular_valve": ["Posterior leaflet of left atrioventricular valve", "valve", "#f5ecc4"],
  "Pulmonary_trunk": ["Pulmonary trunk", "great_vessel", "#5b86e0"],
  "Right_atrium": ["Right atrium", "chamber", "#eab5bd"],
  "Right_coronary_artery": ["Right coronary artery", "coronary_artery", "#ff4d3d"],
  "Right_coronary_leaflet": ["Right coronary leaflet", "valve", "#f5ecc4"],
  "Right_inferior_pulmonary_vein": ["Right inferior pulmonary vein", "great_vessel", "#e4574f"],
  "Right_inferolateral_branch_of_right_coronary_artery": ["Right inferolateral branch of right coronary artery", "coronary_artery", "#ff4d3d"],
  "Right_pulmonary_artery": ["Right pulmonary artery", "great_vessel", "#5b86e0"],
  "Right_semilunar_leaflet_of_pulmonary_valve": ["Right semilunar leaflet of pulmonary valve", "valve", "#f5ecc4"],
  "Right_superior_pulmonary_vein": ["Right superior pulmonary vein", "great_vessel", "#e4574f"],
  "Right_ventricle": ["Right ventricle", "chamber", "#dd7a8c"],
  "Septal_branches_of_anterior_interventricular_artery": ["Septal branches of anterior interventricular artery", "coronary_artery", "#ff4d3d"],
  "Septal_leaflet_of_right_atrioventricular_valve": ["Septal leaflet of right atrioventricular valve", "valve", "#f5ecc4"],
  "Septal_papillary_muscle_of_right_ventricle": ["Septal papillary muscle of right ventricle", "valve", "#e3b48a"],
  "Superior_vena_cava": ["Superior vena cava", "great_vessel", "#4a74d6"],
};

const HEART_CONDITIONS: Record<string, string[]> = {
  atrium: ["Atrial fibrillation / flutter", "Atrial enlargement", "Atrial septal defect", "Left atrial appendage thrombus", "Atrial myxoma / mass"],
  ventricle: ["Myocardial infarction / scar", "Regional wall-motion abnormality", "Ventricular hypertrophy", "Ventricular dilatation", "Cardiomyopathy", "Ventricular septal defect", "Ventricular thrombus", "Ventricular aneurysm"],
  valve: ["Valve stenosis", "Valve regurgitation", "Valve prolapse", "Vegetation / endocarditis", "Valve calcification", "Prosthetic valve in situ", "Repaired valve"],
  papillary: ["Papillary muscle dysfunction", "Papillary muscle rupture"],
  coronary_artery: ["Coronary artery stenosis", "Coronary artery occlusion", "Stent in situ", "Bypass graft (CABG)", "Coronary calcification", "Coronary aneurysm / ectasia", "Anomalous coronary origin"],
  cardiac_vein: ["Pacing lead in coronary sinus", "Dilated coronary sinus", "Venous anomaly"],
  aorta: ["Aortic aneurysm", "Aortic dissection", "Coarctation of aorta", "Atherosclerotic plaque", "Aortic root dilatation"],
  pulmonary: ["Pulmonary embolism", "Pulmonary artery dilatation (pulmonary hypertension)", "Pulmonary stenosis", "Patent ductus arteriosus"],
  vein: ["Venous obstruction / stenosis", "Thrombus", "Anomalous venous return"],
};

const heart: OrganProfile = {
  organKey: "heart",
  subject: "the heart",
  draco: false,
  layersTitle: "Visible structures",
  layers: [
    { key: "chamber", label: "Chambers (walls)", color: "#dd7a8c", cap: "#a94b5e", def: true },
    { key: "valve", label: "Valves & papillary muscles", color: "#f5ecc4", cap: "#d8c98f", def: true },
    { key: "coronary_artery", label: "Coronary arteries", color: "#ff4d3d", cap: "#b8261a", def: true },
    { key: "cardiac_vein", label: "Cardiac veins", color: "#4b6fd1", cap: "#2f4b9c", def: true },
    { key: "great_vessel", label: "Great vessels", color: "#d6403f", cap: "#9c2a29", def: true },
  ],
  presets: [],
  defaultPreset: null,
  regionsTitle: "",
  regions: [],
  sides: false,
  opacity: { layer: "chamber", label: "Wall opacity" },
  views: [...STANDARD_VIEWS, { key: "bottom", label: "Inferior" }],
  sectionHints: { x: "left ↔ right", y: "base ↔ apex", z: "front ↔ back" },
  mmPerUnit: 59.6,
  coordinateNote: "heart model centre",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0",
  solidCut: false,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(meshName) {
    const key = meshName.replace(/\s/g, "_");
    const p = HEART_PARTS[key];
    if (!p) return null;
    return { structure: p[0], label: p[0], side: "M", layer: p[1], region: null, partKey: key, color: p[2] };
  },
  conditions({ layer, structure }) {
    const s = structure.toLowerCase();
    if (layer === "chamber") return /atrium/.test(s) ? [...HEART_CONDITIONS.atrium, ...HEART_CONDITIONS.ventricle.slice(0, 1)] : HEART_CONDITIONS.ventricle;
    if (layer === "valve" && /papillary/.test(s)) return [...HEART_CONDITIONS.papillary, /left/.test(s) ? "Ischaemic mitral regurgitation" : "Functional tricuspid regurgitation"];
    if (layer === "valve") return HEART_CONDITIONS.valve;
    if (layer === "great_vessel") return /aort/.test(s) ? HEART_CONDITIONS.aorta : /pulmonary (trunk|artery)|bifurcation/.test(s) ? HEART_CONDITIONS.pulmonary : HEART_CONDITIONS.vein;
    return HEART_CONDITIONS[layer] ?? [];
  },
};

/* ------------------------------------------------------------ ENT (nose & throat) */

/** Part key (glTF extras "part") → label, region, colour and conditions. From the approved ENT prototype. */
const ENT_PARTS: Record<string, { label: string; region: "nose" | "throat"; color: string; conditions: string[] }> = {
  nasal_bone: { label: "Nasal bone", region: "nose", color: "#e6dcc3", conditions: ["Nasal bone fracture (displaced)", "Nasal bone fracture (undisplaced)", "Deviated nasal pyramid", "Dorsal hump", "Saddle nose deformity"] },
  septal_cartilage: { label: "Nasal septum (cartilage)", region: "nose", color: "#a9c9cf", conditions: ["Deviated nasal septum", "Septal spur", "Septal perforation", "Septal haematoma", "Septal abscess", "Caudal septal dislocation", "Little's area bleed (anterior epistaxis)"] },
  vomer: { label: "Vomer (bony septum)", region: "nose", color: "#ddd0ae", conditions: ["Bony septal spur", "Bony septal deviation", "Fracture"] },
  alar: { label: "Alar cartilages", region: "nose", color: "#9fc0c9", conditions: ["Alar collapse (external valve)", "Nasal vestibulitis / furuncle", "Trauma / laceration", "Skin lesion"] },
  lateral_cartilage: { label: "Upper lateral cartilage", region: "nose", color: "#b4d0d4", conditions: ["Internal nasal valve collapse", "Trauma"] },
  inf_concha: { label: "Inferior turbinate", region: "nose", color: "#c9787a", conditions: ["Turbinate hypertrophy", "Allergic rhinitis (pale, boggy turbinate)", "Rhinitis medicamentosa", "Epistaxis", "After turbinate reduction"] },
  ethmoid: { label: "Ethmoid sinus & middle turbinate", region: "nose", color: "#d6bf95", conditions: ["Acute rhinosinusitis", "Chronic rhinosinusitis", "Concha bullosa", "Nasal polyps", "Paradoxical middle turbinate", "After sinus surgery (FESS)"] },
  nasal_mucosa: { label: "Nasal cavity mucosa", region: "nose", color: "#d4817f", conditions: ["Acute rhinitis", "Allergic rhinitis", "Atrophic rhinitis / crusting", "Nasal polyp", "Anterior epistaxis", "Posterior epistaxis", "Foreign body", "Suspicious mass"] },
  soft_palate: { label: "Soft palate & uvula", region: "throat", color: "#cf6f74", conditions: ["Elongated uvula", "Palatal / uvular oedema", "Snoring / OSA (palatal level)", "Ulcer", "Submucous cleft", "Suspicious mass"] },
  palatine_tonsil: {
    label: "Palatine tonsil",
    region: "throat",
    color: "#b85560",
    conditions: ["Acute tonsillitis", "Chronic / recurrent tonsillitis", "Peritonsillar abscess (quinsy)", "Tonsillar hypertrophy grade 1", "Tonsillar hypertrophy grade 2", "Tonsillar hypertrophy grade 3", "Tonsillar hypertrophy grade 4", "Tonsillolith", "Asymmetric tonsil (suspicious)", "After tonsillectomy"],
  },
  tongue: { label: "Tongue & lingual tonsil", region: "throat", color: "#c4676a", conditions: ["Ulcer", "Leukoplakia", "Erythroplakia", "Lingual tonsil hypertrophy", "Tongue tie", "Geographic tongue", "Suspicious mass"] },
  pharynx: { label: "Pharynx", region: "throat", color: "#b9615c", conditions: ["Acute pharyngitis", "Chronic pharyngitis", "Laryngopharyngeal reflux", "Foreign body", "Retro- / parapharyngeal abscess", "Suspicious mass"] },
  hyoid: { label: "Hyoid bone", region: "throat", color: "#e3d8bd", conditions: ["Fracture", "Tenderness", "Thyroglossal duct cyst"] },
  epiglottis: { label: "Epiglottis", region: "throat", color: "#d58a80", conditions: ["Epiglottitis", "Epiglottic oedema", "Vallecular cyst", "Suspicious mass"] },
  thyroid_cart: { label: "Thyroid cartilage", region: "throat", color: "#98bcc6", conditions: ["Laryngeal fracture", "Perichondritis", "Laryngeal trauma"] },
  cricoid: { label: "Cricoid cartilage", region: "throat", color: "#8db2bf", conditions: ["Subglottic stenosis", "Fracture"] },
  arytenoid: { label: "Arytenoid cartilage", region: "throat", color: "#a8c8cd", conditions: ["Arytenoid dislocation", "Contact granuloma", "Arytenoid oedema (reflux)", "Vocal fold immobility / fixation"] },
  trachea: { label: "Trachea", region: "throat", color: "#c7a39d", conditions: ["Tracheal stenosis", "Tracheitis", "Tracheomalacia", "Foreign body", "Tracheostomy site"] },
};

const ENT_LAYER: Record<string, string> = {
  nasal_bone: "bone", vomer: "bone", ethmoid: "bone", inf_concha: "bone", hyoid: "bone",
  septal_cartilage: "cartilage", alar: "cartilage", lateral_cartilage: "cartilage", thyroid_cart: "cartilage", cricoid: "cartilage", arytenoid: "cartilage", epiglottis: "cartilage", trachea: "cartilage",
  nasal_mucosa: "mucosa", soft_palate: "mucosa", palatine_tonsil: "mucosa", tongue: "mucosa", pharynx: "mucosa",
};

const ENT_GENERIC = ["Pain / tenderness", "Swelling / mass / lesion", "Post-operative follow-up"];

const ent: OrganProfile = {
  organKey: "nose-tongue",
  subject: "the nose and throat",
  draco: false,
  layersTitle: "Visible tissue",
  layers: [
    { key: "bone", label: "Bones", color: "#e3d8bd", cap: "#d8c79e", def: true },
    { key: "cartilage", label: "Cartilage", color: "#a8c8cd", cap: "#8fb0bf", def: true },
    { key: "mucosa", label: "Mucosa, tongue & tonsils", color: "#c9787a", cap: "#a6585b", def: true },
    { key: "muscle", label: "Pharyngeal muscles", color: "#b9615c", cap: "#8e3c38", def: true },
  ],
  presets: [],
  defaultPreset: null,
  regionsTitle: "Visible regions",
  regions: [
    { key: "nose", label: "Nose & sinuses" },
    { key: "throat", label: "Throat & larynx" },
  ],
  sides: true,
  opacity: { layer: "muscle", label: "Muscle opacity" },
  views: STANDARD_VIEWS,
  customViews: [
    { key: "nasal", label: "Nasal", title: "Anterior rhinoscopy: the nasal cavity from the nostrils", target: ["alar", "septal_cartilage", "inf_concha", "nasal_mucosa"], dir: [0, -0.25, 1], zoom: 0.8 },
    { key: "midline", label: "Midline cut", title: "Sagittal cut through the midline, seen from the right", target: [], dir: [-1, 0.05, 0.12], zoom: 0.85, section: { axis: "x", v: "centre", keep: "above" } },
    { key: "oral", label: "Oral", title: "Through the open mouth: soft palate, uvula and tonsils", target: ["palatine_tonsil", "soft_palate"], dir: [0, 0.05, 1], zoom: 1.5, hideRegions: ["nose"] },
    { key: "laryngo", label: "Laryngoscope", title: "From above: epiglottis and larynx (nose, soft palate and tongue hidden)", target: ["epiglottis", "arytenoid"], dir: [0, 1, 0.35], zoom: 2.4, hideRegions: ["nose"], hideParts: ["soft_palate", "tongue"] },
  ],
  structures: {
    title: "Structures",
    groups: [
      { key: "nose", label: "Nose & sinuses" },
      { key: "throat", label: "Throat & larynx" },
    ],
    items: Object.entries(ENT_PARTS).map(([key, p]) => ({ key, label: p.label, group: p.region, color: p.color })),
  },
  sideOptions: ({ side }) => (side === "M" ? ["Midline", "Left", "Right"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]),
  sectionHints: { x: "left ↔ right", y: "top ↔ bottom", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0",
  solidCut: false,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(meshName, extras) {
    const key = typeof extras.part === "string" ? extras.part : null;
    const p = key ? ENT_PARTS[key] : undefined;
    if (!key || !p) return null;
    const source = typeof extras.source === "string" ? extras.source : meshName;
    const side: Side = extras.side === "left" ? "L" : extras.side === "right" ? "R" : "M";
    const structure = source.replace(/\.(l|r)$/i, "").replace(/\.\d+$/, "").trim();
    const layer = key === "pharynx" && /constrictor/i.test(source) ? "muscle" : (ENT_LAYER[key] ?? "mucosa");
    return { structure, label: structure + SIDE_SUFFIX[side], side, layer, region: p.region, partKey: key, color: p.color };
  },
  conditions: ({ partKey }) => [...(ENT_PARTS[partKey]?.conditions ?? []), ...ENT_GENERIC],
};

/* ------------------------------------------------------------ eye */

/** Mesh name → [label, layer]. The eye model is built from the approved eye prototype, keeping only the structures a clinic marks. */
const EYE_PARTS: Record<string, [string, string]> = {
  Upper_eyelid: ["Upper eyelid", "lids"],
  Lower_eyelid: ["Lower eyelid", "lids"],
  Upper_lid_margin: ["Upper lid margin", "lids"],
  Lower_lid_margin: ["Lower lid margin", "lids"],
  Eyelashes: ["Eyelashes", "lids"],
  Caruncle: ["Caruncle", "lids"],
  Upper_lacrimal_punctum: ["Upper lacrimal punctum", "lids"],
  Lower_lacrimal_punctum: ["Lower lacrimal punctum", "lids"],
  Conjunctiva: ["Conjunctiva", "surface"],
  Cornea: ["Cornea", "surface"],
  Sclera: ["Sclera", "surface"],
  Iris: ["Iris & pupil", "anterior"],
  Lens: ["Lens", "anterior"],
  Ciliary_body: ["Ciliary body", "anterior"],
  Drainage_angle: ["Drainage angle (trabecular meshwork)", "anterior"],
  Retina: ["Retina", "posterior"],
  Macula: ["Macula & fovea", "posterior"],
  Optic_disc: ["Optic disc", "posterior"],
  Choroid: ["Choroid", "posterior"],
  Medial_rectus: ["Medial rectus", "muscle"],
  Lateral_rectus: ["Lateral rectus", "muscle"],
  Superior_rectus: ["Superior rectus", "muscle"],
  Inferior_rectus: ["Inferior rectus", "muscle"],
  Superior_oblique: ["Superior oblique", "muscle"],
  Inferior_oblique: ["Inferior oblique", "muscle"],
  Optic_nerve: ["Optic nerve", "nerve"],
};

const EYE_CONDITIONS: Record<string, string[]> = {
  eyelid: ["Chalazion", "Hordeolum (stye)", "Blepharitis", "Ptosis", "Entropion", "Ectropion", "Lid laceration", "Xanthelasma", "Lid lesion (suspicious, e.g. BCC)"],
  margin: ["Blepharitis", "Meibomian gland dysfunction", "Trichiasis", "Lid margin lesion"],
  lashes: ["Trichiasis", "Distichiasis", "Madarosis (lash loss)", "Demodex / lice"],
  caruncle: ["Caruncular cyst / naevus", "Inflammation"],
  punctum: ["Epiphora (watering)", "Punctal stenosis", "Nasolacrimal duct obstruction", "Canaliculitis", "Punctal plug in situ"],
  conjunctiva: ["Bacterial conjunctivitis", "Viral conjunctivitis", "Allergic conjunctivitis", "Subconjunctival haemorrhage", "Pterygium", "Pinguecula", "Conjunctival foreign body", "Conjunctival naevus / lesion"],
  cornea: ["Corneal abrasion", "Corneal ulcer / keratitis", "Corneal foreign body", "Corneal opacity / scar", "Keratoconus", "Corneal oedema", "Dry eye (punctate keratopathy)", "After refractive surgery / graft"],
  sclera: ["Episcleritis", "Scleritis", "Scleral thinning", "Globe laceration / rupture"],
  iris: ["Anterior uveitis (iritis)", "Posterior synechiae", "Iris naevus / mass", "Rubeosis (iris neovascularisation)", "Iris coloboma", "Abnormal pupil / anisocoria"],
  lens: ["Nuclear cataract", "Cortical cataract", "Posterior subcapsular cataract", "Pseudophakia (IOL in situ)", "Posterior capsule opacification", "Lens subluxation", "Aphakia"],
  ciliary: ["Intermediate uveitis", "Ciliary body mass", "Cyclodialysis cleft"],
  angle: ["Open-angle glaucoma", "Narrow angle / angle closure", "Peripheral anterior synechiae", "Angle recession", "Hyphaema"],
  retina: ["Non-proliferative diabetic retinopathy", "Proliferative diabetic retinopathy", "Hypertensive retinopathy", "Retinal detachment", "Retinal tear / hole", "Retinal vein occlusion", "Retinal artery occlusion", "Retinal haemorrhage", "Lattice degeneration"],
  macula: ["Dry age-related macular degeneration", "Wet age-related macular degeneration", "Diabetic macular oedema", "Macular hole", "Epiretinal membrane", "Central serous chorioretinopathy"],
  disc: ["Glaucomatous cupping", "Papilloedema", "Optic disc swelling (optic neuritis / NAION)", "Optic atrophy (pale disc)", "Disc haemorrhage"],
  choroid: ["Choroidal naevus", "Choroidal mass (suspicious)", "Posterior uveitis / choroiditis", "Choroidal detachment"],
  muscle: ["Restriction", "Thyroid eye disease (enlarged muscle)", "Strabismus", "After strabismus surgery"],
  nerve: ["Optic neuritis", "Ischaemic optic neuropathy", "Compressive optic neuropathy", "Optic atrophy"],
};

const EYE_GROUP: Record<string, string> = {
  upper_eyelid: "eyelid", lower_eyelid: "eyelid", upper_lid_margin: "margin", lower_lid_margin: "margin", eyelashes: "lashes", caruncle: "caruncle",
  upper_lacrimal_punctum: "punctum", lower_lacrimal_punctum: "punctum", conjunctiva: "conjunctiva", cornea: "cornea", sclera: "sclera", iris: "iris", lens: "lens",
  ciliary_body: "ciliary", drainage_angle: "angle", retina: "retina", macula: "macula", optic_disc: "disc", choroid: "choroid", optic_nerve: "nerve",
};

const EYE_PALSY: Record<string, string> = {
  lateral_rectus: "Sixth nerve palsy", superior_oblique: "Fourth nerve palsy", medial_rectus: "Third nerve palsy", superior_rectus: "Third nerve palsy", inferior_rectus: "Third nerve palsy", inferior_oblique: "Third nerve palsy",
};

const EYE_LAYERS: LayerDef[] = [
  { key: "lids", label: "Eyelids & lacrimal", color: "#d9a48f", cap: "#b9806c", def: true },
  { key: "surface", label: "Conjunctiva, cornea & sclera", color: "#efe9df", cap: "#d8cfc0", def: true },
  { key: "anterior", label: "Iris, lens & angle", color: "#7a5a46", cap: "#5a3e2e", def: true },
  { key: "posterior", label: "Retina, macula & choroid", color: "#c8643a", cap: "#9a4526", def: true },
  { key: "muscle", label: "Extraocular muscles", color: "#b5524a", cap: "#8a3a33", def: true },
  { key: "nerve", label: "Optic nerve", color: "#e9e2d4", cap: "#cfc6b4", def: true },
];

const eye: OrganProfile = {
  organKey: "eye",
  subject: "the eye",
  draco: true,
  layersTitle: "Visible tissue",
  layers: EYE_LAYERS,
  presets: [
    { key: "external", label: "External", layers: ["lids", "surface", "anterior", "posterior", "muscle", "nerve"] },
    { key: "globe", label: "Globe", layers: ["surface", "anterior", "posterior", "muscle", "nerve"] },
  ],
  defaultPreset: "external",
  regionsTitle: "",
  regions: [],
  sides: false,
  opacity: { layer: "lids", label: "Eyelid opacity" },
  views: [
    { key: "front", label: "Front" },
    { key: "left", label: "Nasal side" },
    { key: "right", label: "Temporal side" },
    { key: "top", label: "Superior" },
    { key: "back", label: "Posterior" },
  ],
  customViews: [
    { key: "fundus", label: "Fundus", title: "Posterior pole from the front (anterior eye cut away): disc, macula and vessels", target: ["retina"], point: [0, 0, -9], dir: [0, 0, 1], zoom: 0.75, section: { axis: "z", v: -1, keep: "below" } },
    { key: "section", label: "Horizontal section", title: "The globe cut through its equator, seen from above: cornea, angle, iris, lens, retina and optic nerve", target: ["sclera"], dir: [0, 1, -0.02], zoom: 1.05, section: { axis: "y", v: 0, keep: "below" }, hideParts: ["eyelashes"] },
  ],
  structures: {
    title: "Structures",
    groups: EYE_LAYERS.map((l) => ({ key: l.key, label: l.label })),
    items: Object.entries(EYE_PARTS).map(([name, [label, layer]]) => ({ key: name.toLowerCase(), label, group: layer })),
  },
  sideOptions: () => ["Right", "Left", "Bilateral"],
  sideLabels: { Right: "Right eye, OD", Left: "Left eye, OS", Bilateral: "Both eyes, OU" },
  keepMaterials: true,
  sectionHints: { x: "nasal ↔ temporal", y: "superior ↔ inferior", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "globe centre, right-eye model",
  credit: "Eye model: procedural reference anatomy (approved prototype)",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(meshName) {
    const p = EYE_PARTS[meshName];
    if (!p) return null;
    return { structure: p[0], label: p[0], side: "M", layer: p[1], region: null, partKey: meshName.toLowerCase() };
  },
  conditions({ layer, partKey }) {
    const generic = ["Trauma / injury", "Post-operative follow-up"];
    if (layer === "muscle") return [EYE_PALSY[partKey] ?? "Nerve palsy", ...EYE_CONDITIONS.muscle, ...generic];
    return [...(EYE_CONDITIONS[EYE_GROUP[partKey] ?? ""] ?? []), ...generic];
  },
};

/* ------------------------------------------------------------ organs without a model yet */

function placeholder(organKey: OrganKey, subject: string): OrganProfile {
  return {
    organKey,
    subject,
    draco: true,
    layersTitle: "Visible structures",
    layers: [{ key: "all", label: "All structures", color: "#d9c7b0", cap: "#bfa98c", def: true }],
    presets: [],
    defaultPreset: null,
    regionsTitle: "",
    regions: [],
    sides: false,
    opacity: null,
    views: STANDARD_VIEWS,
    sectionHints: { x: "left ↔ right", y: "top ↔ bottom", z: "front ↔ back" },
    mmPerUnit: 1000,
    coordinateNote: "model centre",
    credit: "",
    solidCut: false,
    orientation: { left: 1, ant: 1 },
    ground: false,
    classify: (meshName) => ({ structure: meshName.replace(/_/g, " "), label: meshName.replace(/_/g, " "), side: "M", layer: "all", region: null, partKey: meshName }),
    conditions: () => ["Pain / tenderness", "Swelling / mass / lesion", "Post-operative follow-up"],
  };
}

export const ORGAN_PROFILES: Record<OrganKey, OrganProfile> = {
  msk,
  heart,
  "nose-tongue": ent,
  eye,
  dentistry: placeholder("dentistry", "the teeth"),
  ear: placeholder("ear", "the ear"),
};

/** Condition list for a stored or new point, by the organ's rules. */
export function conditionsForPoint(organKey: OrganKey, a: { layer: string; region: string; partKey: string; structure: string }): string[] {
  return ORGAN_PROFILES[organKey].conditions(a);
}
