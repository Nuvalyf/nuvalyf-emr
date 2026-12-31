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
import { DENTITIONS, DENTITION_LABEL, DENTITION_TEETH, dentalConditions, dentalPartKey, dentitionForAge, dentitionParts, isUpperTooth, parseDentalKey, toothName, toothOfPart, toothSide } from "./dental-anatomy";
import type { OrganKey } from "./organ-catalog";
import { keyOf, respiratory } from "./respiratory-profile";
import { hematology, immunology, rheumatology } from "./specialty-profiles";

export type Side = "L" | "R" | "M";
export type LayerDef = { key: string; label: string; color: string; cap: string; def: boolean };
export type PresetDef = { key: string; label: string; layers: string[]; /** Also turns the camera to what the set shows (the default set: to the whole model). */ frame?: boolean };
export type ViewKey = "front" | "back" | "left" | "right" | "top" | "bottom" | "face";
/** Side recorded with a finding. "Bilateral" is chosen by the doctor, never by the click. */
export type SideChoice = "Left" | "Right" | "Midline" | "Bilateral";

/** One entry of the per-structure list in the Layers tab (shows, hides or isolates every mesh with this part key). */
export type StructureDef = { key: string; label: string; group: string; color?: string; /** Layer it belongs to, when the group is not the layer. */ layer?: string };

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
  /** An oblique cut, in patient mm: a point on it and the direction of the half that stays. */
  plane?: { point: [number, number, number]; keep: [number, number, number] };
  /** Show and frame one side only. */
  side?: "L" | "R";
  hideParts?: string[];
  /** Shown although hidden when the chart opens. */
  showParts?: string[];
  hideRegions?: string[];
  hideLayers?: string[];
  /** Layers turned on for this view beyond the default ones. */
  showLayers?: string[];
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
  /** Group in the Structures list, for lists read from the model (default: its layer or region). */
  group?: string;
  /** Own colour, when the model defines one per structure. */
  color?: string;
  /** Own colour of the cut face (default: the layer's). */
  cap?: string;
  /** A tube or sac: a cut shows its inside instead of filled tissue. */
  hollow?: boolean;
  /** Tissue grain (tissue-shader.ts), measured from origin in the mesh's own coordinates. */
  tissue?: { kind: "cortex" | "pyramid" | "sclera" | "iris" | "fat" | "lung" | "myocardium" | "atrium" | "vessel" | "papillary"; origin?: [number, number, number]; axis?: [number, number, number] };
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
  opacity: { layer: string; /** Layers that fade with it. */ also?: string[]; /** The far walls fade too, so a thin shell (rib cage) does not hide what lies behind it. */ glass?: boolean; label: string; /** Lowest slider value, in percent (default 10). */ min?: number; /** Value the chart opens with and Reset returns to (default 100). */ initial?: number } | null;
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
  /** Stage colours behind the model, where the usual dark ones give too little contrast. */
  backdrop?: [string, string, string];
  /** Opens this much closer than the usual framing. */
  homeZoom?: number;
  classify: (meshName: string, extras: Record<string, unknown>) => PartInfo | null;
  /** Conditions offered for a structure, most specific first; "Other" is added by the panel. */
  conditions: (a: { layer: string; region: string; partKey: string; structure: string }) => string[];
  /** Per-structure list in the Layers tab, grouped. */
  structures?: { title: string; groups: { key: string; label: string }[]; items: StructureDef[]; /** Models with many parts: the list is read from the model, grouped by layer or region, and items stays empty. */ fromModel?: "layer" | "region" };
  /** Key of a structure in that list, when the part key is coarser (MSK: bone / muscle / joint). */
  listKey?: (a: { partKey: string; structure: string }) => string;
  /** Clinical views shown before the standard ones. */
  customViews?: CustomView[];
  /** Sides the doctor can record for a clicked structure (first is the default); none: the click decides. */
  sideOptions?: (part: { side: Side; partKey: string }) => SideChoice[];
  /** How a recorded side is written (eye: "Right eye (OD)"). */
  sideLabels?: Partial<Record<SideChoice, string>>;
  /** Use the model's own materials and textures (eye, ear) instead of colouring by layer. */
  keepMaterials?: boolean;
  /** Part keys hidden when the chart opens (shown again by the Structures list or by zooming to a finding). */
  defaultHidden?: string[];
  /**
   * Variants of one model, chosen from the patient's sex or age (kidney: male /
   * female lower tract; teeth: adult / mixed / primary). exclusive: the variants
   * share no parts, so findings show only on their own variant and opening one
   * switches to it.
   */
  variants?: { title: string; chosenFrom?: string; options: { key: string; label: string; hideParts: string[] }[]; forSex: (sex: string, age?: number | null) => string; exclusive?: boolean };
  /** Layers shown only for the parts the chart asks for (implants). */
  onRequestLayers?: string[];
  /** How a part marked absent is drawn: layers faded, and layers left out (a missing tooth). */
  absent?: { fade: string[]; hide: string[] };
  /** Clicking a part outside the Mark tool selects it (teeth). */
  selectParts?: boolean;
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
  structures: { title: "Structures", fromModel: "region", groups: REGION_KEYS.map((k) => ({ key: k, label: REGIONS[k] })), items: [] },
  listKey: ({ partKey, structure }) => keyOf(`${partKey} ${structure}`),
  conditions: ({ layer, region }) => conditionsFor(layer as TissueKey, region as RegionKey).filter((c) => !/^Other/.test(c)),
};

/** The dark stage behind a model: centre, middle and edge. */
export const STAGE_BACKDROP: [string, string, string] = ["#2a3342", "#141a24", "#0a0d13"];

/* ------------------------------------------------------------ heart */

/** Model node name (as three.js names it) → [structure, layer, colour]. From the approved heart prototype. */
const HEART_PARTS: Record<string, [string, string, string]> = {
  "Anterior_interventricular_artery": ["Anterior interventricular artery", "coronary_artery", "#b8262a"],
  "Anterior_papillary_muscle_of_right_ventricle": ["Anterior papillary muscle of right ventricle", "valve", "#8a3a34"],
  "Anterior_semilunar_leaflet_of_pulmonary_valve": ["Anterior semilunar leaflet of pulmonary valve", "valve", "#e2cfa6"],
  "Aortic_arch": ["Aortic arch", "great_vessel", "#8e2026"],
  "Ascending_aorta": ["Ascending aorta", "great_vessel", "#8e2026"],
  "Bifurcation_of_pulmonary_trunk": ["Bifurcation of pulmonary trunk", "great_vessel", "#44548c"],
  "Circumflex_artery_of_heart": ["Circumflex artery of heart", "coronary_artery", "#b8262a"],
  "Coronary_sinus": ["Coronary sinus", "cardiac_vein", "#34518f"],
  "Great_cardiac_vein": ["Great cardiac vein", "cardiac_vein", "#34518f"],
  "Inferior_leaflet_of_right_atrioventricular_valve": ["Inferior leaflet of right atrioventricular valve", "valve", "#e2cfa6"],
  "Inferior_papillary_muscle_of_left_ventricle": ["Inferior papillary muscle of left ventricle", "valve", "#8a3a34"],
  "Inferior_papillary_muscle_of_right_ventricle": ["Inferior papillary muscle of right ventricle", "valve", "#8a3a34"],
  "Inferior_vein_of_left_ventricle": ["Inferior vein of left ventricle", "cardiac_vein", "#34518f"],
  "Inferior_vena_cava_(thoracic_part)": ["Inferior vena cava (thoracic part)", "great_vessel", "#2d477f"],
  "Left_atrium": ["Left atrium", "chamber", "#5e1420"],
  "Left_coronary_artery": ["Left coronary artery", "coronary_artery", "#b8262a"],
  "Left_coronary_leaflet": ["Left coronary leaflet", "valve", "#e2cfa6"],
  "Left_inferior_pulmonary_vein": ["Left inferior pulmonary vein", "great_vessel", "#963347"],
  "Left_pulmonary_artery": ["Left pulmonary artery", "great_vessel", "#44548c"],
  "Left_semilunar_leaflet_of_pulmonary_valve": ["Left semilunar leaflet of pulmonary valve", "valve", "#e2cfa6"],
  "Left_superior_pulmonary_vein": ["Left superior pulmonary vein", "great_vessel", "#963347"],
  "Left_ventricle": ["Left ventricle", "chamber", "#560e19"],
  "Middle_cardiac_vein": ["Middle cardiac vein", "cardiac_vein", "#34518f"],
  "Non-coronary_leaflet": ["Non-coronary leaflet", "valve", "#e2cfa6"],
  "Posterior_leaflet_of_left_atrioventricular_valve": ["Posterior leaflet of left atrioventricular valve", "valve", "#e2cfa6"],
  "Pulmonary_trunk": ["Pulmonary trunk", "great_vessel", "#44548c"],
  "Right_atrium": ["Right atrium", "chamber", "#5e1420"],
  "Right_coronary_artery": ["Right coronary artery", "coronary_artery", "#b8262a"],
  "Right_coronary_leaflet": ["Right coronary leaflet", "valve", "#e2cfa6"],
  "Right_inferior_pulmonary_vein": ["Right inferior pulmonary vein", "great_vessel", "#963347"],
  "Right_inferolateral_branch_of_right_coronary_artery": ["Right inferolateral branch of right coronary artery", "coronary_artery", "#b8262a"],
  "Right_pulmonary_artery": ["Right pulmonary artery", "great_vessel", "#44548c"],
  "Right_semilunar_leaflet_of_pulmonary_valve": ["Right semilunar leaflet of pulmonary valve", "valve", "#e2cfa6"],
  "Right_superior_pulmonary_vein": ["Right superior pulmonary vein", "great_vessel", "#963347"],
  "Right_ventricle": ["Right ventricle", "chamber", "#560e19"],
  "Septal_branches_of_anterior_interventricular_artery": ["Septal branches of anterior interventricular artery", "coronary_artery", "#b8262a"],
  "Septal_leaflet_of_right_atrioventricular_valve": ["Septal leaflet of right atrioventricular valve", "valve", "#e2cfa6"],
  "Septal_papillary_muscle_of_right_ventricle": ["Septal papillary muscle of right ventricle", "valve", "#8a3a34"],
  "Superior_vena_cava": ["Superior vena cava", "great_vessel", "#2d477f"],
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

/** Long axis of the ventricles, base to apex: to the patient's left, down and forward. */
const HEART_AXIS: [number, number, number] = [0.62, -0.64, 0.45];

const heart: OrganProfile = {
  organKey: "heart",
  subject: "the heart",
  draco: true,
  // Lighter and cool, so the dark maroon muscle stands out.
  backdrop: ["#93a6ba", "#3d4c5f", "#141b26"],
  homeZoom: 1.3,
  layersTitle: "Visible structures",
  layers: [
    { key: "chamber", label: "Chambers (walls)", color: "#560e19", cap: "#5a1019", def: true },
    { key: "valve", label: "Valves & papillary muscles", color: "#e2cfa6", cap: "#d8c98f", def: true },
    { key: "coronary_artery", label: "Coronary arteries", color: "#b8262a", cap: "#b8261a", def: true },
    { key: "cardiac_vein", label: "Cardiac veins", color: "#34518f", cap: "#2f4b9c", def: true },
    { key: "great_vessel", label: "Great vessels", color: "#8e2026", cap: "#9c2a29", def: true },
  ],
  presets: [],
  defaultPreset: null,
  regionsTitle: "",
  regions: [],
  sides: false,
  opacity: { layer: "chamber", label: "Wall opacity" },
  views: [...STANDARD_VIEWS, { key: "bottom", label: "Inferior" }],
  structures: {
    title: "Structures",
    fromModel: "layer",
    groups: [
      { key: "chamber", label: "Chambers (walls)" },
      { key: "valve", label: "Valves & papillary muscles" },
      { key: "coronary_artery", label: "Coronary arteries" },
      { key: "cardiac_vein", label: "Cardiac veins" },
      { key: "great_vessel", label: "Great vessels" },
    ],
    items: [],
  },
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
    return { structure: p[0], label: p[0], side: "M", layer: p[1], region: null, partKey: key, color: p[2], tissue: { kind: /papillary/.test(p[0]) ? "papillary" : /ventricle$/.test(p[0]) ? "myocardium" : /atrium$/.test(p[0]) ? "atrium" : "vessel", origin: [0.33, -0.15, 0.04], axis: HEART_AXIS } };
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

/** Part name (glTF extras "part") → [label, layer]. From the approved eye marking page, both eyes; built by scripts/models3d/build-eye-model.mjs. */
const EYE_PARTS: Record<string, [string, string]> = {
  Upper_eyelid: ["Upper eyelid", "lids"],
  Lower_eyelid: ["Lower eyelid", "lids"],
  Eyelashes: ["Eyelashes", "lids"],
  Caruncle: ["Lacrimal caruncle", "surface"],
  Conjunctiva: ["Conjunctiva", "surface"],
  Cornea: ["Cornea", "surface"],
  Sclera: ["Sclera", "surface"],
  Anterior_chamber: ["Anterior chamber", "anterior"],
  Drainage_angle: ["Drainage angle (trabecular meshwork)", "anterior"],
  Iris: ["Iris", "anterior"],
  Pupil: ["Pupil", "anterior"],
  Lens: ["Lens", "anterior"],
  Zonular_fibres: ["Zonular fibres", "anterior"],
  Ciliary_body: ["Ciliary body", "anterior"],
  Vitreous: ["Vitreous body", "posterior"],
  Retina: ["Retina", "posterior"],
  Macula: ["Macula & fovea", "posterior"],
  Optic_disc: ["Optic disc", "posterior"],
  Choroid: ["Choroid", "posterior"],
  Central_retinal_artery: ["Central retinal artery & branches", "posterior"],
  Medial_rectus: ["Medial rectus", "muscle"],
  Lateral_rectus: ["Lateral rectus", "muscle"],
  Superior_rectus: ["Superior rectus", "muscle"],
  Inferior_rectus: ["Inferior rectus", "muscle"],
  Superior_oblique: ["Superior oblique", "muscle"],
  Inferior_oblique: ["Inferior oblique", "muscle"],
  Trochlea: ["Trochlea", "muscle"],
  Suspensory_ligament: ["Suspensory ligament of eyeball", "muscle"],
  Levator_palpebrae: ["Levator palpebrae superioris", "lidmuscle"],
  Orbicularis_oculi: ["Orbicularis oculi (palpebral part)", "lidmuscle"],
  Upper_tarsus: ["Superior tarsus", "lidmuscle"],
  Lower_tarsus: ["Inferior tarsus", "lidmuscle"],
  Corrugator: ["Corrugator supercilii", "lidmuscle"],
  Lacrimal_gland: ["Lacrimal gland", "lacrimal"],
  Lacrimal_canaliculi: ["Lacrimal canaliculi", "lacrimal"],
  Lacrimal_sac: ["Lacrimal sac", "lacrimal"],
  Nasolacrimal_duct: ["Nasolacrimal duct", "lacrimal"],
  Optic_nerve: ["Optic nerve", "nerve"],
  Trochlear_nerve: ["Trochlear nerve (IV)", "nerve"],
  Central_retinal_artery_orbital: ["Central retinal artery (orbital part)", "nerve"],
  Ciliary_arteries: ["Long posterior ciliary arteries", "nerve"],
  Supratrochlear_artery: ["Supratrochlear artery", "nerve"],
};

const EYE_CONDITIONS: Record<string, string[]> = {
  eyelid: ["Chalazion", "Hordeolum (stye)", "Blepharitis", "Ptosis", "Entropion", "Ectropion", "Lid laceration", "Xanthelasma", "Lid lesion (suspicious, e.g. BCC)"],
  tarsus: ["Chalazion", "Meibomian gland dysfunction", "Trachoma scarring", "Entropion", "Ectropion"],
  levator: ["Ptosis", "Levator dehiscence", "Thyroid lid retraction"],
  orbicularis: ["Blepharospasm", "Facial nerve palsy (lagophthalmos)", "Lid laceration"],
  lashes: ["Trichiasis", "Distichiasis", "Madarosis (lash loss)", "Demodex / lice"],
  caruncle: ["Caruncular cyst / naevus", "Inflammation"],
  gland: ["Dacryoadenitis", "Lacrimal gland mass", "Dry eye (reduced tears)"],
  canaliculi: ["Epiphora (watering)", "Punctal stenosis", "Canaliculitis", "Canalicular laceration", "Punctal plug in situ"],
  duct: ["Acute dacryocystitis", "Chronic dacryocystitis", "Nasolacrimal duct obstruction", "Epiphora (watering)", "After DCR surgery"],
  chamber: ["Hyphaema", "Hypopyon", "Cells and flare (anterior uveitis)", "Shallow anterior chamber"],
  pupil: ["Relative afferent pupillary defect", "Abnormal pupil / anisocoria", "Posterior synechiae", "Leukocoria"],
  zonules: ["Lens subluxation", "Zonular weakness", "Pseudoexfoliation"],
  vitreous: ["Posterior vitreous detachment", "Vitreous haemorrhage", "Floaters / opacities", "Vitritis"],
  vessels: ["Central retinal artery occlusion", "Branch retinal artery occlusion", "Hypertensive vessel changes", "Diabetic microvascular changes"],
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
  upper_eyelid: "eyelid", lower_eyelid: "eyelid", eyelashes: "lashes", caruncle: "caruncle", conjunctiva: "conjunctiva", cornea: "cornea", sclera: "sclera",
  anterior_chamber: "chamber", drainage_angle: "angle", iris: "iris", pupil: "pupil", lens: "lens", zonular_fibres: "zonules", ciliary_body: "ciliary",
  vitreous: "vitreous", retina: "retina", macula: "macula", optic_disc: "disc", choroid: "choroid", central_retinal_artery: "vessels", central_retinal_artery_orbital: "vessels",
  levator_palpebrae: "levator", orbicularis_oculi: "orbicularis", upper_tarsus: "tarsus", lower_tarsus: "tarsus",
  lacrimal_gland: "gland", lacrimal_canaliculi: "canaliculi", lacrimal_sac: "duct", nasolacrimal_duct: "duct", optic_nerve: "nerve",
};

const EYE_PALSY: Record<string, string> = {
  lateral_rectus: "Sixth nerve palsy", superior_oblique: "Fourth nerve palsy", medial_rectus: "Third nerve palsy", superior_rectus: "Third nerve palsy", inferior_rectus: "Third nerve palsy", inferior_oblique: "Third nerve palsy",
};

const EYE_LAYERS: LayerDef[] = [
  { key: "lids", label: "Eyelids & lashes", color: "#c68e72", cap: "#b9806c", def: true },
  { key: "surface", label: "Conjunctiva, cornea & sclera", color: "#eee6dc", cap: "#d8cfc0", def: true },
  { key: "anterior", label: "Iris, lens & angle", color: "#6b4226", cap: "#6a4a38", def: true },
  { key: "posterior", label: "Retina, macula & choroid", color: "#d9704f", cap: "#7a2d2a", def: true },
  { key: "muscle", label: "Eye muscles", color: "#a8423c", cap: "#8a3a33", def: false },
  { key: "lidmuscle", label: "Lid muscles & tarsus", color: "#b5564c", cap: "#8a3a33", def: false },
  { key: "lacrimal", label: "Tear system", color: "#d99a8a", cap: "#b87868", def: false },
  { key: "nerve", label: "Nerves & arteries", color: "#e6cf8a", cap: "#cdb878", def: false },
];

/** Cut faces that differ from their layer. */
const EYE_CAP: Record<string, string> = { Lens: "#dccf9c", Ciliary_body: "#7a4636", Drainage_angle: "#d8b46a", Zonular_fibres: "#d9cdb8", Upper_tarsus: "#d2ad97", Lower_tarsus: "#d2ad97", Suspensory_ligament: "#bfb09a", Trochlea: "#bfae94", Central_retinal_artery: "#8f1a22", Central_retinal_artery_orbital: "#8f1a22", Ciliary_arteries: "#8f1a22", Supratrochlear_artery: "#8f1a22" };
const EYE_HOLLOW = ["Sclera", "Retina", "Conjunctiva", "Macula", "Optic_disc", "Upper_eyelid", "Lower_eyelid", "Pupil", "Optic_nerve"];

/** Right globe: centre and forward axis in patient mm (the left one is its mirror image). */
const EYE_GLOBE: [number, number, number] = [-30.55, 1590.7, 63.31];
const EYE_AXIS: [number, number, number] = [-0.051, 0.056, 0.997];
const eyeBack: [number, number, number] = [-EYE_AXIS[0], -EYE_AXIS[1], -EYE_AXIS[2]];
const mirrored = ([x, y, z]: [number, number, number]): [number, number, number] => [-x, y, z];

function eyeViews(side: "R" | "L"): CustomView[] {
  const at = side === "R" ? (p: [number, number, number]) => p : mirrored;
  const [key, eyeName] = side === "R" ? ["", "Right"] : ["_left", "Left"];
  return [
    { key: `fundus${key}`, label: `${eyeName} fundus`, title: `${eyeName} eye, posterior pole from the front (front of the eye cut away): disc, macula and vessels`, target: ["retina"], side, dir: at(EYE_AXIS), zoom: 0.95, plane: { point: at(EYE_GLOBE), keep: at(eyeBack) }, hideParts: ["vitreous", "zonular_fibres"], hideLayers: ["lids"] },
    { key: `section${key}`, label: `${eyeName} section`, title: `${eyeName} eye cut down the middle, seen from the outer side: cornea, angle, iris, lens, retina and optic nerve`, target: ["sclera"], side, dir: at([-1, 0.12, 0.12]), zoom: 1.05, plane: { point: at(EYE_GLOBE), keep: at([0.998, 0, 0.051]) }, hideLayers: ["lids"], showLayers: ["nerve"], showParts: ["drainage_angle", "zonular_fibres"], hideParts: ["trochlear_nerve", "ciliary_arteries", "supratrochlear_artery", "central_retinal_artery_orbital"] },
  ];
}

const eye: OrganProfile = {
  organKey: "eye",
  subject: "the eyes",
  draco: true,
  layersTitle: "Visible tissue",
  layers: EYE_LAYERS,
  presets: [
    { key: "external", label: "External", layers: ["lids", "surface", "anterior", "posterior"] },
    { key: "anatomy", label: "Inner anatomy", layers: ["surface", "anterior", "posterior", "muscle", "lidmuscle", "lacrimal", "nerve"] },
    { key: "globe", label: "Globe", layers: ["surface", "anterior", "posterior", "muscle", "nerve"] },
  ],
  defaultPreset: "external",
  regionsTitle: "",
  regions: [],
  sides: true,
  opacity: { layer: "surface", label: "Eye surface opacity" },
  views: STANDARD_VIEWS,
  customViews: [...eyeViews("R"), ...eyeViews("L")],
  structures: {
    title: "Structures",
    groups: EYE_LAYERS.map((l) => ({ key: l.key, label: l.label })),
    items: Object.entries(EYE_PARTS).map(([name, [label, layer]]) => ({ key: name.toLowerCase(), label, group: layer })),
  },
  // Behind the limbus in life; the section views bring them in.
  defaultHidden: ["anterior_chamber", "drainage_angle", "zonular_fibres"],
  sideOptions: ({ side }) => (side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]),
  sideLabels: { Right: "Right eye, OD", Left: "Left eye, OS", Bilateral: "Both eyes, OU" },
  keepMaterials: true,
  sectionHints: { x: "left ↔ right", y: "superior ↔ inferior", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0 (eyelids, lashes, optic nerve, choroid, ciliary body, angle, macula and disc illustrative)",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(meshName, extras) {
    const part = typeof extras.part === "string" ? extras.part : meshName;
    const p = EYE_PARTS[part];
    if (!p) return null;
    const side: Side = extras.side === "L" ? "L" : extras.side === "R" ? "R" : "M";
    const point = (v: unknown) => (Array.isArray(v) ? (v as [number, number, number]) : undefined);
    const kind = part === "Sclera" ? "sclera" : part === "Iris" ? "iris" : null;
    return {
      structure: p[0],
      label: p[0] + (side === "L" ? " (Left eye, OS)" : side === "R" ? " (Right eye, OD)" : ""),
      side,
      layer: p[1],
      region: null,
      partKey: part.toLowerCase(),
      cap: EYE_CAP[part],
      hollow: EYE_HOLLOW.includes(part),
      tissue: kind ? { kind, origin: point(extras.origin), axis: point(extras.axis) } : undefined,
    };
  },
  conditions({ layer, partKey }) {
    const generic = ["Trauma / injury", "Post-operative follow-up"];
    if (EYE_PALSY[partKey]) return [EYE_PALSY[partKey], ...EYE_CONDITIONS.muscle, ...generic];
    if (layer === "muscle") return [...EYE_CONDITIONS.muscle, ...generic];
    return [...(EYE_CONDITIONS[EYE_GROUP[partKey] ?? ""] ?? []), ...generic];
  },
};

/* ------------------------------------------------------------ kidney & urinary tract */

/** Source name (glTF extras "source", without .l / .r) → [part key, structure, layer, colour]. From the approved renal prototype. */
const KIDNEY_PARTS: [RegExp, string, string, string, string][] = [
  [/^Kidney$/, "kidney", "Kidney", "kidney", "#a8483c"],
  [/^Renal pyramid/, "renal_pyramid", "Renal pyramid (medulla)", "medulla", "#a03a42"],
  [/^Renal sinus fat$/, "renal_sinus", "Renal sinus", "medulla", "#e3bf78"],
  [/^Minor calyces$/, "minor_calyces", "Minor calyces", "collecting", "#f2c6a0"],
  [/^Renal pelvis$/, "renal_pelvis", "Renal pelvis", "collecting", "#ffbf97"],
  [/^Ureter$/, "ureter", "Ureter", "collecting", "#f0b287"],
  [/^Suprarenal gland$/, "adrenal", "Adrenal gland", "adrenal", "#e7a556"],
  [/^Urinary bladder$/, "bladder", "Urinary bladder", "lower", "#d77665"],
  [/^Prostate$/, "prostate", "Prostate", "lower", "#c48878"],
  [/^Male urethra$/, "male_urethra", "Urethra (male)", "lower", "#e69885"],
  [/^Female urethra$/, "female_urethra", "Urethra (female)", "lower", "#e69885"],
  [/^Abdominal aorta$/, "aorta", "Abdominal aorta", "artery", "#cd3740"],
  [/^Anterior branch of renal artery$/, "renal_artery_anterior", "Anterior branch of renal artery", "artery", "#cd3740"],
  [/^Posterior branch of renal artery$/, "renal_artery_posterior", "Posterior branch of renal artery", "artery", "#cd3740"],
  [/renal artery$/i, "renal_artery", "Renal artery", "artery", "#cd3740"],
  [/^Intrarenal arteries/, "intrarenal_arteries", "Intrarenal arteries", "artery", "#cd3740"],
  [/^Inferior vena cava/, "ivc", "Inferior vena cava", "vein", "#426da5"],
  [/renal vein$/i, "renal_vein", "Renal vein", "vein", "#426da5"],
  [/^Intrarenal veins/, "intrarenal_veins", "Intrarenal veins", "vein", "#426da5"],
];

const KIDNEY_CONDITIONS: Record<string, string[]> = {
  kidney: ["Renal calculus", "Simple renal cyst", "Complex cyst (Bosniak)", "Polycystic kidney", "Pyelonephritis", "Hydronephrosis", "Renal mass (suspicious)", "Angiomyolipoma", "Cortical scarring", "Small / atrophic kidney", "Renal injury"],
  renal_pyramid: ["Medullary nephrocalcinosis", "Papillary necrosis", "Medullary sponge kidney", "Medullary cyst", "Renal mass (suspicious)"],
  renal_sinus: ["Parapelvic cyst", "Renal sinus lipomatosis", "Renal sinus haemorrhage"],
  minor_calyces: ["Calyceal calculus", "Caliectasis (dilated calyx)", "Calyceal diverticulum", "Infundibular stenosis", "Urothelial tumour"],
  renal_pelvis: ["Renal pelvis calculus", "Staghorn calculus", "Pelvicalyceal dilatation", "PUJ obstruction", "Urothelial tumour"],
  ureter: ["Ureteric calculus", "Ureteric stricture", "Hydroureter", "Vesicoureteric reflux", "Ureteric stent (DJ) in situ", "Ureteric tumour"],
  adrenal: ["Adrenal adenoma", "Adrenal incidentaloma", "Phaeochromocytoma", "Adrenal hyperplasia", "Adrenal haemorrhage"],
  bladder: ["Cystitis", "Bladder calculus", "Bladder diverticulum", "Bladder mass (suspicious)", "Trabeculated bladder (outflow obstruction)", "Urinary retention", "Neurogenic bladder", "Catheter in situ"],
  prostate: ["Benign prostatic hyperplasia", "Prostatitis", "Prostate nodule (suspicious)", "After TURP / prostatectomy"],
  urethra: ["Urethral stricture", "Urethritis", "Urethral calculus", "Meatal stenosis", "Catheter in situ"],
  aorta: ["Abdominal aortic aneurysm", "Atherosclerosis", "Aortic dissection"],
  artery: ["Renal artery stenosis", "Renal artery aneurysm", "Renal artery thrombosis / embolism", "Fibromuscular dysplasia"],
  vein: ["Renal vein thrombosis", "Nutcracker (left renal vein compression)", "IVC thrombosis", "Tumour thrombus"],
};

const KIDNEY_LAYERS: LayerDef[] = [
  { key: "kidney", label: "Kidney cortex", color: "#a8483c", cap: "#ab5743", def: true },
  { key: "medulla", label: "Renal pyramids & sinus", color: "#a03a42", cap: "#8c2f3a", def: true },
  { key: "collecting", label: "Renal pelvis & ureters", color: "#f0b287", cap: "#c98a62", def: true },
  { key: "lower", label: "Bladder, prostate & urethra", color: "#d77665", cap: "#a8513f", def: true },
  { key: "adrenal", label: "Adrenal glands", color: "#e7a556", cap: "#b9802f", def: true },
  { key: "artery", label: "Arteries (aorta, renal)", color: "#cd3740", cap: "#962129", def: true },
  { key: "vein", label: "Veins (IVC, renal)", color: "#426da5", cap: "#2b4a75", def: true },
];

const kidney: OrganProfile = {
  organKey: "kidney",
  subject: "the urinary tract",
  draco: true,
  layersTitle: "Visible tissue",
  layers: KIDNEY_LAYERS,
  presets: [],
  defaultPreset: null,
  regionsTitle: "",
  regions: [],
  sides: true,
  opacity: { layer: "kidney", label: "Kidney opacity" },
  views: STANDARD_VIEWS,
  customViews: [
    { key: "kidneys", label: "Kidneys", title: "Both kidneys and adrenal glands from the front", target: ["kidney", "adrenal"], dir: [0, 0, 1], zoom: 0.9 },
// Each kidney is tilted its own way: the cut follows the plane its calyces lie in.
    { key: "kidney_cut", label: "Left kidney cut", title: "Left kidney opened from the front: cortex, pyramids, calyces, renal pelvis and vessels", target: ["kidney"], side: "L", dir: [0.216, 0.192, 1], zoom: 0.92, plane: { point: [65.1, 1109.2, -18.7], keep: [-0.216, -0.192, -1] } },
    { key: "kidney_cut_right", label: "Right kidney cut", title: "Right kidney opened from the front: cortex, pyramids, calyces, renal pelvis and vessels", target: ["kidney"], side: "R", dir: [-0.227, 0.141, 1], zoom: 0.92, plane: { point: [-58.7, 1093.8, -9], keep: [0.227, -0.141, -1] } },
    { key: "bladder", label: "Bladder", title: "Bladder, prostate and urethra from the front", target: ["bladder", "prostate", "male_urethra", "female_urethra"], dir: [0, 0.15, 1], zoom: 1.1 },
  ],
  structures: {
    title: "Structures",
    groups: KIDNEY_LAYERS.map((l) => ({ key: l.key, label: l.label })),
    items: KIDNEY_PARTS.map(([, key, label, layer, color]) => ({ key, label, group: layer, color })),
  },
  variants: {
    title: "Urinary tract",
    options: [
      { key: "male", label: "Male", hideParts: ["female_urethra"] },
      { key: "female", label: "Female", hideParts: ["prostate", "male_urethra"] },
    ],
    forSex: (sex) => (sex === "female" ? "female" : "male"),
  },
  sideOptions: ({ side }) => (side === "M" ? ["Midline", "Left", "Right"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]),
  sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0 (female urethra illustrative)",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(meshName, extras) {
    const source = typeof extras.source === "string" ? extras.source : meshName.replace(/_/g, " ");
    const lr = /\.(l|r)$/i.exec(source);
    const side: Side = lr ? (lr[1].toLowerCase() === "l" ? "L" : "R") : /^left|of left/i.test(source) ? "L" : /^right|of right/i.test(source) ? "R" : "M";
    const base = source.replace(/\.(l|r)$/i, "");
    const hit = KIDNEY_PARTS.find(([re]) => re.test(base));
    if (!hit) return null;
    const [, partKey, structure, layer, color] = hit;
    const apex = Array.isArray(extras.apex) ? (extras.apex as [number, number, number]) : undefined;
    const tissue: PartInfo["tissue"] = partKey === "kidney" ? { kind: "cortex" } : partKey === "renal_pyramid" ? { kind: "pyramid", origin: apex } : partKey === "renal_sinus" || partKey === "adrenal" ? { kind: "fat" } : undefined;
    const hollow = ["renal_pelvis", "ureter", "aorta", "ivc", "renal_vein", "renal_artery"].includes(partKey);
    return { structure, label: structure + SIDE_SUFFIX[side], side, layer, region: null, partKey, color, cap: partKey === "renal_sinus" ? "#d9b26a" : undefined, tissue, hollow };
  },
  conditions({ partKey }) {
    const group = partKey === "male_urethra" || partKey === "female_urethra" ? "urethra" : partKey.startsWith("renal_artery") || partKey === "intrarenal_arteries" ? "artery" : partKey === "ivc" || partKey.endsWith("veins") || partKey === "renal_vein" ? "vein" : partKey;
    return [...(KIDNEY_CONDITIONS[group] ?? []), "Pain / tenderness", "Post-operative follow-up"];
  },
};

/* ------------------------------------------------------------ ear */

/** Part key (glTF extras "part") → [label, layer, colour]. From the approved ear chart prototype (right ear, coronal cutaway). */
const EAR_PARTS: Record<string, [string, string, string]> = {
  pinna: ["Pinna (auricle)", "outer", "#f2ab8c"],
  canal: ["External ear canal", "outer", "#d9786a"],
  drum: ["Eardrum", "middle", "#d9d3dc"],
  malleus: ["Malleus", "middle", "#ead7ae"],
  incus: ["Incus", "middle", "#e3cb9a"],
  stapes: ["Stapes", "middle", "#efdfbb"],
  muscles: ["Middle ear muscles", "middle", "#c4574f"],
  cavity: ["Tympanic cavity", "middle", "#a8574c"],
  tube: ["Eustachian tube", "middle", "#e07f74"],
  windows: ["Oval and round windows", "inner", "#c9a184"],
  vestibule: ["Vestibule", "inner", "#f6e0bc"],
  scc: ["Semicircular canals", "inner", "#f8e5c4"],
  cochlea: ["Cochlea", "inner", "#f3dab8"],
  facial: ["Facial nerve", "nerve", "#eebd45"],
  vcn: ["Vestibulocochlear nerve", "nerve", "#f2b632"],
  chorda: ["Chorda tympani", "nerve", "#d99f2c"],
  bone: ["Temporal bone", "tissue", "#e6c99b"],
  fat: ["Fat tissue", "tissue", "#f6bf45"],
  cartilage: ["Cartilage", "tissue", "#dcdcdc"],
  muscle: ["Muscle", "tissue", "#cf5f57"],
};

const EAR_CONDITIONS: Record<string, string[]> = {
  pinna: ["Auricular haematoma", "Perichondritis", "Laceration / trauma", "Suspicious skin lesion", "Preauricular sinus"],
  canal: ["Otitis externa", "Impacted cerumen", "Foreign body", "Otomycosis", "Exostosis / osteoma"],
  drum: ["Central perforation", "Marginal / attic perforation", "Bulging eardrum (acute otitis media)", "Retraction pocket", "Tympanosclerosis", "Grommet in situ"],
  ossicle: ["Ossicular discontinuity", "Ossicular erosion", "Otosclerosis (stapes fixation)"],
  cavity: ["Acute otitis media", "Otitis media with effusion", "Chronic suppurative otitis media", "Cholesteatoma", "Haemotympanum"],
  tube: ["Eustachian tube dysfunction", "Patulous Eustachian tube"],
  muscles: ["Middle ear myoclonus"],
  windows: ["Perilymph fistula", "Otosclerosis"],
  cochlea: ["Sensorineural hearing loss", "Sudden sensorineural hearing loss", "Noise-induced hearing loss", "Presbycusis", "Cochlear implant in situ"],
  balance: ["BPPV", "Labyrinthitis", "Ménière's disease", "Superior canal dehiscence"],
  vcn: ["Vestibular schwannoma", "Vestibular neuritis"],
  facial: ["Bell's palsy", "Facial nerve injury"],
  chorda: ["Chorda tympani injury (taste change)"],
  bone: ["Mastoiditis", "Temporal bone fracture"],
  tissue: ["Trauma", "Swelling / mass"],
};

const EAR_LAYERS: LayerDef[] = [
  { key: "outer", label: "Outer ear", color: "#f2ab8c", cap: "#c97f63", def: true },
  { key: "middle", label: "Middle ear", color: "#ead7ae", cap: "#c2ab7e", def: true },
  { key: "inner", label: "Inner ear", color: "#f3dab8", cap: "#cdb08a", def: true },
  { key: "nerve", label: "Nerves", color: "#f2b632", cap: "#c48c18", def: true },
  { key: "tissue", label: "Surrounding tissue", color: "#e6c99b", cap: "#c2a173", def: true },
];

const ear: OrganProfile = {
  organKey: "ear",
  subject: "the ear",
  draco: true,
  layersTitle: "Visible tissue",
  layers: EAR_LAYERS,
  presets: [],
  defaultPreset: null,
  regionsTitle: "",
  regions: [],
  sides: false,
  opacity: { layer: "tissue", label: "Tissue opacity" },
  views: [
    { key: "front", label: "Cutaway" },
    { key: "right", label: "Lateral" },
    { key: "left", label: "Medial" },
    { key: "top", label: "Superior" },
    { key: "back", label: "Posterior" },
  ],
  customViews: [
    { key: "outer", label: "Outer ear", title: "The auricle and ear canal from the side", target: ["pinna"], dir: [-1, 0.1, 0.25], zoom: 0.9 },
    { key: "middle", label: "Middle ear", title: "Eardrum, ossicles and tympanic cavity (close-up)", target: ["drum", "malleus", "incus", "stapes"], point: [1, 3, 0], dir: [-0.12, 0.08, 1], zoom: 1.2 },
    { key: "inner", label: "Inner ear", title: "Cochlea, vestibule and semicircular canals (close-up)", target: ["cochlea", "vestibule", "scc"], point: [19, 4, 0], dir: [0.08, 0.1, 1], zoom: 0.9 },
  ],
  structures: {
    title: "Structures",
    groups: EAR_LAYERS.map((l) => ({ key: l.key, label: l.label })),
    items: Object.entries(EAR_PARTS).map(([key, [label, group, color]]) => ({ key, label, group, color })),
  },
  defaultHidden: ["facial", "chorda"],
  sideOptions: () => ["Right", "Left", "Bilateral"],
  sideLabels: { Right: "Right ear", Left: "Left ear", Bilateral: "Both ears" },
  keepMaterials: true,
  sectionHints: { x: "medial ↔ lateral", y: "superior ↔ inferior", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "eardrum centre, right-ear model",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0 · middle & inner ear enlarged 1.5×",
  solidCut: false,
  orientation: { left: -1, ant: -1 },
  ground: false,
  classify(meshName, extras) {
    const part = typeof extras.part === "string" ? extras.part : null;
    const p = part ? EAR_PARTS[part] : undefined;
    if (!part || !p) return null;
    const structure = typeof extras.structure === "string" ? extras.structure : p[0];
    return { structure, label: part === "pinna" ? `Pinna – ${structure}` : structure, side: "M", layer: p[1], region: null, partKey: part, color: p[2] };
  },
  conditions({ partKey }) {
    const group = ["malleus", "incus", "stapes"].includes(partKey) ? "ossicle" : ["vestibule", "scc"].includes(partKey) ? "balance" : ["fat", "cartilage", "muscle"].includes(partKey) ? "tissue" : partKey;
    return [...(EAR_CONDITIONS[group] ?? []), "Pain / tenderness", "Post-operative follow-up"];
  },
};

/* ------------------------------------------------------------ dentistry */

const DENTAL_LAYERS: LayerDef[] = [
  { key: "crown", label: "Tooth crowns", color: "#ece6d8", cap: "#e3cf9f", def: true },
  { key: "root", label: "Tooth roots", color: "#d8c9a6", cap: "#cdb684", def: true },
  { key: "pulp", label: "Pulp & root canals", color: "#d14b5a", cap: "#a52a3a", def: true },
  { key: "gum", label: "Gums", color: "#e39aa3", cap: "#c46f78", def: true },
  { key: "implant", label: "Implants (planned or placed)", color: "#8a94a6", cap: "#5d6678", def: true },
];

const DENTAL_JAWS = [
  { key: "upper", label: "Upper arch" },
  { key: "lower", label: "Lower arch" },
];

const jawParts = (jaw: "upper" | "lower") => DENTITIONS.flatMap((d) => DENTITION_TEETH[d][jaw].map((t) => dentalPartKey(d, t)));

const dentistry: OrganProfile = {
  organKey: "dentistry",
  subject: "the teeth",
  draco: true,
  layersTitle: "Visible tissue",
  layers: DENTAL_LAYERS,
  presets: [],
  defaultPreset: null,
  regionsTitle: "Visible arches",
  regions: DENTAL_JAWS,
  sides: true,
  opacity: { layer: "gum", label: "Gum opacity", min: 0, initial: 0 },
  views: STANDARD_VIEWS,
  customViews: [
    { key: "upper", label: "Upper arch", title: "Biting surfaces of the upper teeth, seen from below", target: jawParts("upper"), dir: [0, -1, 0.02], zoom: 0.85, hideRegions: ["lower"] },
    { key: "lower", label: "Lower arch", title: "Biting surfaces of the lower teeth, seen from above", target: jawParts("lower"), dir: [0, 1, 0.02], zoom: 0.85, hideRegions: ["upper"] },
    { key: "roots", label: "Roots", title: "Teeth with their roots, gums hidden", target: [], dir: [0, 0, 1], zoom: 0.85, hideLayers: ["gum"] },
    { key: "canals", label: "Root canals", title: "Pulp chambers and root canals only", target: [], dir: [0, 0, 1], zoom: 0.85, hideLayers: ["gum", "crown", "root"] },
  ],
  structures: {
    title: "Teeth",
    groups: DENTAL_JAWS,
    items: DENTITIONS.flatMap((d) =>
      [...DENTITION_TEETH[d].upper, ...DENTITION_TEETH[d].lower].map((t) => ({
        key: dentalPartKey(d, t),
        label: `${t} · ${capital(toothName(t).replace(/^(upper|lower) /, ""))} (${toothSide(t) === "R" ? "right" : "left"})`,
        group: isUpperTooth(t) ? "upper" : "lower",
        color: "#ece6d8",
      })),
    ),
  },
  variants: {
    title: "Dentition",
    chosenFrom: "age",
    options: DENTITIONS.map((d) => ({ key: d, label: DENTITION_LABEL[d], hideParts: DENTITIONS.filter((o) => o !== d).flatMap(dentitionParts) })),
    forSex: (_sex, age) => dentitionForAge(age),
    exclusive: true,
  },
  onRequestLayers: ["implant"],
  absent: { fade: ["crown"], hide: ["root", "pulp"] },
  selectParts: true,
  keepMaterials: true,
  sectionHints: { x: "left ↔ right", y: "upper ↔ lower", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, biting plane, arch centre",
  credit: "Dental model: procedural reference anatomy (approved prototype)",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(meshName) {
    const key = parseDentalKey(meshName);
    if (!key?.layer || !DENTAL_LAYERS.some((l) => l.key === key.layer)) return null;
    const name = `Tooth ${key.tooth} – ${toothName(key.tooth)}`;
    const structure = key.layer === "gum" ? `Gum at ${name.toLowerCase()}` : name;
    const side = toothSide(key.tooth);
    return { structure, label: structure + SIDE_SUFFIX[side], side, layer: key.layer, region: isUpperTooth(key.tooth) ? "upper" : "lower", partKey: dentalPartKey(key.dentition, key.tooth) };
  },
  conditions: ({ layer, partKey }) => [...dentalConditions(layer, toothOfPart(partKey)), "Pain / tenderness", "Post-operative follow-up"],
};

function capital(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const ORGAN_PROFILES: Record<OrganKey, OrganProfile> = {
  msk,
  heart,
  "nose-tongue": ent,
  eye,
  kidney,
  ear,
  dentistry,
  lungs: respiratory,
  hematology,
  rheumatology,
  immunology,
};

/** Condition list for a stored or new point, by the organ's rules. */
export function conditionsForPoint(organKey: OrganKey, a: { layer: string; region: string; partKey: string; structure: string }): string[] {
  return ORGAN_PROFILES[organKey].conditions(a);
}
