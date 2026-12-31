// The respiratory system: nose, pharynx, larynx, trachea, bronchi and lungs,
// with the pleura, diaphragm and rib cage. Mesh names are Z-Anatomy's (glTF
// extras "source"). The organ key is "lungs".
import type { LayerDef, OrganProfile, PartInfo, Side, StructureDef } from "./organ-profiles";

type Row = [structure: string, layer: string, color?: string];

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };
const ROMAN: Record<string, string> = { I: "1", II: "2", III: "3", IV: "4", V: "5", VI: "6", VII: "7", VIII: "8", IX: "9", X: "10" };
export const VIEWS: OrganProfile["views"] = [
  { key: "front", label: "Anterior" },
  { key: "back", label: "Posterior" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
  { key: "top", label: "Superior" },
];

export const keyOf = (structure: string) => structure.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

/** "Lateral basal segmental bronchus of left lung (BIX)" → Lateral basal segmental bronchus B9, left. */
export function readSource(source: string): { structure: string; side: Side } {
  let s = source.trim().replace(/^\((.*)\)$/, "$1");
  let side: Side = "M";
  const suffix = /\.([lr])$/i.exec(s);
  if (suffix) {
    side = suffix[1].toLowerCase() === "l" ? "L" : "R";
    s = s.slice(0, -2);
  }
  s = s.replace(/ \((B[^)]*)\)$/, (_, b: string) => ` ${b.replace(/B([IVX]+)/g, (x, r: string) => `B${ROMAN[r] ?? r}`)}`);
  s = s.replace(/ of (left|right) lung/i, (_, w: string) => {
    side = w.toLowerCase() === "left" ? "L" : "R";
    return "";
  });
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

export const bySide: OrganProfile["sideOptions"] = ({ side }) => (side === "M" ? ["Midline", "Left", "Right"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]);
const GENERIC = ["Pain / tenderness", "Post-operative follow-up"];
const rows = (layer: string, names: string[], color?: string): Row[] => names.map((n) => [n, layer, color]);

const RIBS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth", "Eleventh", "Twelfth"];

const LAYERS: LayerDef[] = [
  { key: "nose", label: "Nose & nasal cavity", color: "#d99a8c", cap: "#b8766a", def: true },
  { key: "pharynx", label: "Pharynx, palate & tonsils", color: "#c46c66", cap: "#9c4a46", def: true },
  { key: "larynx", label: "Larynx (voice box)", color: "#a3c5cc", cap: "#7fa6b0", def: true },
  { key: "lobe", label: "Lung lobes", color: "#d48079", cap: "#b9605c", def: true },
  { key: "airway", label: "Trachea & bronchi", color: "#f1c9a3", cap: "#c99a70", def: true },
  { key: "artery", label: "Pulmonary arteries", color: "#477fc6", cap: "#2f5a93", def: true },
  { key: "vein", label: "Pulmonary veins", color: "#d2394b", cap: "#982433", def: true },
  { key: "nodes", label: "Lymph nodes", color: "#89b66f", cap: "#5f8748", def: true },
  { key: "diaphragm", label: "Diaphragm", color: "#a34645", cap: "#7c3130", def: true },
  { key: "pleura", label: "Pleura", color: "#96d5dd", cap: "#6fb0b9", def: false },
  { key: "bone", label: "Ribs & sternum", color: "#ead8b8", cap: "#c9b48d", def: false },
];

const SEGMENTS = ["Anterior basal", "Lateral basal", "Medial basal", "Posterior basal", "Superior"];

/** Z-Anatomy's names → the names used in the clinic. */
const AIRWAY_NAMES: Record<string, string> = {
  "Mucosa of nasal cavity": "Nasal cavity mucosa",
  "Inferior nasal concha bone": "Inferior turbinate",
  "Ethmoid bone": "Ethmoid bone & middle turbinate",
  "Anterior cells of ethmoid bone": "Anterior ethmoid sinus cells",
  "Middle cells of ethmoid bone": "Middle ethmoid sinus cells",
  "Posterior cells of ethmoid bone": "Posterior ethmoid sinus cells",
  "Lateral process of nasal septal cartilage": "Upper lateral nasal cartilage",
  Vomer: "Vomer (bony septum)",
  "Uvula of palate": "Uvula",
};

const ROWS: Row[] = [
  ["Nasal cavity mucosa", "nose", "#d4817f"],
  ["Inferior turbinate", "nose", "#c9787a"],
  ["Ethmoid bone & middle turbinate", "nose", "#dccba4"],
  ...rows("nose", ["Anterior ethmoid sinus cells", "Middle ethmoid sinus cells", "Posterior ethmoid sinus cells"], "#cfa98f"),
  ...rows("nose", ["Nasal bone", "Vomer (bony septum)"], "#e6dcc3"),
  ...rows("nose", ["Nasal septal cartilage", "Upper lateral nasal cartilage", "Major alar cartilage"], "#a9c9cf"),
  ["Nasopharynx", "pharynx", "#cf7f78"],
  ["Oropharynx", "pharynx", "#c46c66"],
  ["Laryngopharynx", "pharynx", "#b95f5b"],
  ...rows("pharynx", ["Soft palate", "Uvula"], "#d5787b"),
  ["Palatine tonsil", "pharynx", "#b04a57"],
  ["Tongue", "pharynx", "#c9696c"],
  ...rows("pharynx", ["Superior pharyngeal constrictor", "Middle pharyngeal constrictor", "Inferior pharyngeal constrictor"], "#a5504c"),
  ["Epiglottis", "larynx", "#e0a98f"],
  ["Thyroid cartilage", "larynx", "#98bcc6"],
  ["Cricoid cartilage", "larynx", "#8db2bf"],
  ["Arytenoid cartilage", "larynx", "#b7d2d6"],
  ["Hyoid bone", "larynx", "#e3d8bd"],
  ["Superior lobe", "lobe", "#db8882"],
  ["Middle lobe", "lobe", "#e19b83"],
  ["Inferior lobe", "lobe", "#bc6264"],
  ["Trachea", "airway", "#f5d7ac"],
  ...rows("airway", [
    "Main bronchus", "Superior lobar bronchus", "Intermediate bronchus", "Middle lobar bronchus", "Inferior lobar bronchus",
    "Apical segmental bronchus B1", "Apicoposterior segmental bronchus B1+B2", "Posterior segmental bronchus B2", "Anterior segmental bronchus B3",
    "Lateral segmental bronchus B4", "Medial segmental bronchus B5", "Superior lingular segmental bronchus B4", "Inferior lingular segmental bronchus B5",
    "Superior segmental bronchus B6", "Medial basal segmental bronchus B7", "Anteromedial basal segmental bronchus", "Anterior basal segmental bronchus B8",
    "Lateral basal segmental bronchus B9", "Posterior basal segmental bronchus B10",
  ]),
  ...rows("artery", [
    "Pulmonary trunk", "Bifurcation of pulmonary trunk", "Pulmonary artery", "Superior lobar artery", "Middle lobar artery", "Inferior lobar artery",
    ...["Apical", "Posterior", "Anterior", "Lateral", "Medial", ...SEGMENTS].map((s) => `${s} segmental artery`), "Superior lingular artery", "Inferior lingular artery",
  ]),
  ...rows("vein", [
    "Superior pulmonary vein", "Inferior pulmonary vein", "Apical vein", "Apicoposterior vein", "Posterior vein", "Anterior vein", "Lateral vein", "Medial vein",
    "Lingular vein", "Superior lingular vein", "Inferior lingular vein", "Superior vein", "Superior basal vein", "Inferior basal vein",
  ]),
  ...rows("nodes", ["Paratracheal thoracic nodes", "Superior tracheobronchial nodes", "Inferior tracheobronchial nodes", "Intrapulmonary nodes"]),
  ["Diaphragm", "diaphragm"],
  ["Pleura", "pleura"],
  ...rows("bone", ["Manubrium of sternum", "Body of sternum", ...RIBS.map((r) => `${r} rib`)]),
  ...rows("bone", RIBS.slice(0, 10).map((r) => `Costal cartilage of ${r.toLowerCase()} rib`), "#b3ced1"),
];

const CONDITIONS: Record<string, string[]> = {
  lobe: ["Pneumonia / consolidation", "Pulmonary nodule", "Lung mass (suspicious)", "Pulmonary tuberculosis", "Atelectasis / collapse", "Emphysema / COPD", "Ground-glass opacity", "Fibrosis / interstitial lung disease", "Cavity", "Lung abscess", "Bulla", "Pulmonary oedema", "Contusion"],
  airway: ["Bronchiectasis", "Mucus plug", "Foreign body", "Airway narrowing / stenosis", "Bronchitis", "Asthma (airway inflammation)", "Endobronchial lesion", "Tracheomalacia", "Tracheostomy / airway stent in situ"],
  artery: ["Pulmonary embolism", "Pulmonary hypertension (dilatation)", "Pulmonary artery stenosis", "Arteriovenous malformation"],
  vein: ["Pulmonary vein stenosis", "Pulmonary vein thrombosis", "Anomalous venous drainage", "Arteriovenous malformation"],
  nodes: ["Lymph node enlargement", "Calcified node", "Granulomatous disease (TB / sarcoidosis)", "Suspicious / metastatic node"],
  diaphragm: ["Raised hemidiaphragm", "Diaphragmatic palsy", "Diaphragmatic hernia", "Diaphragm rupture"],
  pleura: ["Pleural effusion", "Pneumothorax", "Empyema", "Haemothorax", "Pleural thickening", "Pleural plaque", "Pleurisy", "Chest drain in situ"],
  bone: ["Rib fracture", "Sternal fracture", "Costochondritis", "Bone lesion (suspicious)", "Chest wall deformity"],
};

const PHARYNX = ["Pharyngitis", "Foreign body", "Laryngopharyngeal reflux", "Retro- / parapharyngeal abscess", "Airway narrowing (OSA)", "Suspicious mass"];
const UPPER_AIRWAY_CONDITIONS: Record<string, string[]> = {
  "Nasal cavity mucosa": ["Acute rhinitis", "Allergic rhinitis", "Atrophic rhinitis / crusting", "Nasal polyp", "Epistaxis", "Foreign body", "Suspicious mass"],
  "Inferior turbinate": ["Turbinate hypertrophy", "Allergic rhinitis (pale, boggy turbinate)", "Rhinitis medicamentosa", "Epistaxis"],
  "Ethmoid bone & middle turbinate": ["Acute rhinosinusitis", "Chronic rhinosinusitis", "Concha bullosa", "Nasal polyp"],
  ...Object.fromEntries(["Anterior", "Middle", "Posterior"].map((s) => [`${s} ethmoid sinus cells`, ["Acute rhinosinusitis", "Chronic rhinosinusitis", "Nasal polyp", "Mucocele", "After sinus surgery (FESS)"]])),
  "Nasal bone": ["Nasal bone fracture", "Saddle nose deformity"],
  "Vomer (bony septum)": ["Bony septal deviation", "Septal spur", "Fracture"],
  "Nasal septal cartilage": ["Deviated nasal septum", "Septal perforation", "Septal haematoma", "Septal abscess", "Anterior epistaxis (Little's area)"],
  "Upper lateral nasal cartilage": ["Internal nasal valve collapse", "Trauma"],
  "Major alar cartilage": ["Alar collapse (external valve)", "Nasal vestibulitis / furuncle", "Trauma"],
  Nasopharynx: ["Adenoid hypertrophy", "Nasopharyngitis", "Choanal obstruction", "Suspicious mass"],
  Oropharynx: PHARYNX,
  Laryngopharynx: PHARYNX,
  "Soft palate": ["Snoring / OSA (palatal level)", "Palatal oedema", "Ulcer", "Submucous cleft", "Suspicious mass"],
  Uvula: ["Uvular oedema", "Elongated uvula", "Snoring / OSA (palatal level)"],
  "Palatine tonsil": ["Acute tonsillitis", "Chronic / recurrent tonsillitis", "Peritonsillar abscess (quinsy)", "Tonsillar hypertrophy", "Asymmetric tonsil (suspicious)", "After tonsillectomy"],
  Tongue: ["Tongue base obstruction (OSA)", "Lingual tonsil hypertrophy", "Tongue swelling / angioedema", "Suspicious mass"],
  Epiglottis: ["Epiglottitis", "Epiglottic oedema", "Vallecular cyst", "Laryngomalacia", "Suspicious mass"],
  "Thyroid cartilage": ["Laryngeal fracture", "Perichondritis", "Laryngeal trauma"],
  "Cricoid cartilage": ["Subglottic stenosis", "Croup (subglottic oedema)", "Fracture", "Cricothyroidotomy site"],
  "Arytenoid cartilage": ["Vocal fold immobility / fixation", "Arytenoid dislocation", "Arytenoid oedema (reflux)", "Contact granuloma"],
  "Hyoid bone": ["Fracture", "Thyroglossal duct cyst"],
};
for (const c of ["Superior", "Middle", "Inferior"]) UPPER_AIRWAY_CONDITIONS[`${c} pharyngeal constrictor`] = ["Dysphagia (pharyngeal weakness)", "Retro- / parapharyngeal abscess", "Suspicious mass"];

/** Tubes and linings: a cut shows their inside. */
const HOLLOW = ["Nasal cavity mucosa", "Nasopharynx", "Oropharynx", "Laryngopharynx"];

const parts = atlas(ROWS, LAYERS, AIRWAY_NAMES, (structure, layer) => ({
  tissue: layer === "lobe" ? { kind: "lung" } : undefined,
  hollow: ["airway", "artery", "vein"].includes(layer) || HOLLOW.includes(structure),
}));

export const respiratory: OrganProfile = {
  organKey: "lungs",
  subject: "the airways and chest",
  draco: true,
  layersTitle: "Visible tissue",
  layers: LAYERS,
  presets: [
    { key: "system", label: "Whole", layers: ["nose", "pharynx", "larynx", "lobe", "airway", "artery", "vein", "nodes", "diaphragm"], frame: true },
    { key: "upper", label: "Upper", layers: ["nose", "pharynx", "larynx"], frame: true },
    { key: "lungs", label: "Lungs", layers: ["lobe", "airway", "artery", "vein", "nodes"], frame: true },
    { key: "airways", label: "Airways", layers: ["nose", "pharynx", "larynx", "airway"], frame: true },
    { key: "thorax", label: "Rib cage", layers: ["lobe", "airway", "artery", "vein", "nodes", "diaphragm", "bone"], frame: true },
  ],
  defaultPreset: "system",
  regionsTitle: "",
  regions: [],
  sides: true,
  opacity: { layer: "lobe", label: "Lobe opacity" },
  views: VIEWS,
  customViews: [
    { key: "upper", label: "Nose & throat", title: "Nose, pharynx and larynx from the left", target: ["nasal_cavity_mucosa", "nasopharynx", "oropharynx", "laryngopharynx", "cricoid_cartilage", "major_alar_cartilage"], dir: [0.9, 0.08, 0.45], zoom: 0.9, hideLayers: ["lobe", "artery", "vein", "nodes", "diaphragm"] },
    { key: "upper_cut", label: "Throat cut", title: "Cut just beside the nasal septum: the way of the air from the nose to the windpipe", target: ["nasal_cavity_mucosa", "nasopharynx", "oropharynx", "laryngopharynx", "cricoid_cartilage", "major_alar_cartilage"], dir: [-1, 0.03, 0.1], zoom: 0.9, section: { axis: "x", v: 4, keep: "above" }, hideLayers: ["lobe", "artery", "vein", "nodes", "diaphragm"] },
    { key: "larynx", label: "Larynx", title: "Voice box: epiglottis, thyroid, cricoid and arytenoid cartilages", target: ["epiglottis", "thyroid_cartilage", "cricoid_cartilage", "hyoid_bone"], dir: [0.55, 0.15, 1], zoom: 0.9, hideLayers: ["nose", "pharynx", "lobe", "artery", "vein", "nodes", "diaphragm"] },
    { key: "lungs", label: "Both lungs", title: "Both lungs from the front", target: ["superior_lobe", "inferior_lobe", "trachea"], dir: [0, 0, 1], zoom: 0.88, hideLayers: ["nose", "pharynx", "larynx", "diaphragm"] },
    { key: "lung_cut", label: "Lungs cut", title: "Coronal cut through both lungs at the hilum: bronchi and vessels inside the lobes", target: ["superior_lobe", "inferior_lobe"], dir: [0, 0, 1], zoom: 0.88, section: { axis: "z", v: -4, keep: "below" }, hideLayers: ["nose", "pharynx", "larynx", "diaphragm"] },
    { key: "bronchi", label: "Bronchial tree", title: "Trachea and bronchi without the lobes and vessels", target: ["trachea", "superior_segmental_bronchus_b6", "apical_segmental_bronchus_b1", "posterior_basal_segmental_bronchus_b10"], dir: [0, 0, 1], zoom: 0.88, hideLayers: ["nose", "pharynx", "larynx", "lobe", "artery", "vein", "nodes", "diaphragm"] },
    { key: "hilum", label: "Hilum", title: "Carina, main bronchi, pulmonary arteries and veins, and lymph nodes", target: ["main_bronchus", "pulmonary_artery"], dir: [0, 0, 1], zoom: 1.25, hideLayers: ["nose", "pharynx", "larynx", "lobe", "diaphragm"] },
  ],
  structures: parts.structures,
  sideOptions: bySide,
  sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0 (fine bronchial and vessel branches illustrative)",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify: parts.classify,
  conditions: ({ layer, structure }) => [...(UPPER_AIRWAY_CONDITIONS[structure] ?? CONDITIONS[layer] ?? []), ...GENERIC],
};
