// The hematology, rheumatology and immunology charts: whole-body models of
// blood-forming and lymphoid organs, and of the joints. Built from the approved
// viewer pages by scripts/models3d/build-specialty-models.mjs; mesh names are
// Z-Anatomy's (glTF extras "source", "side", "group").
import { REGIONS, REGION_KEYS, regionByName, type RegionKey } from "./msk-anatomy";
import type { CustomView, LayerDef, OrganProfile, PartInfo, Side } from "./organ-profiles";
import { VIEWS, bySide, keyOf } from "./respiratory-profile";

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };
const HINTS = { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" };
const GENERIC = ["Pain / tenderness", "Post-operative follow-up"];

type Read = { source: string; side: Side; group: string; open: boolean };

/** The names the build script left on a mesh, or null for a mesh that is not anatomy. */
function read(extras: Record<string, unknown>): Read | null {
  const { source, side, group } = extras;
  if (typeof source !== "string" || typeof group !== "string" || (side !== "L" && side !== "R" && side !== "M")) return null;
  return { source, side, group, open: extras.open === true };
}

const unique = (list: string[]) => [...new Set(list)];

/* ------------------------------------------------ body regions of the lymphoid models */

const BODY_REGIONS = [
  { key: "head_neck", label: "Head & neck" },
  { key: "axilla_arm", label: "Axilla & arm" },
  { key: "chest", label: "Chest" },
  { key: "abdomen", label: "Abdomen" },
  { key: "pelvis_groin", label: "Pelvis & groin" },
  { key: "leg", label: "Leg" },
] as const;
type BodyRegion = (typeof BODY_REGIONS)[number]["key"];

/** First match wins. Subaortic nodes lie below the aortic bifurcation, with the common iliac ones. */
const BODY_RULES: [BodyRegion, RegExp][] = [
  ["pelvis_groin", /subaortic|iliac|lacunar|obturator|sacral|sacrum|gluteal|rectal|vesical|inguinal|hip bone/],
  ["leg", /tibial|fibular|popliteal|femur/],
  ["axilla_arm", /axillary|brachial|cubital|infraclavicular|interpectoral|supratrochlear|humerus|clavicle$/],
  ["abdomen", /inferior diaphragmatic|epigastric|abdominal|portal|splenic|spleen|liver|aortic nodes|caval nodes|lumbar|coeliac|gastric|gastro-omental|pyloric|pancrea|cystic|mesenteric|colic|caecal|appendi|sigmoid|vertebra l/],
  ["head_neck", /mastoid|occipital|parotid|auricular|bucinator|mandibular|nasolabial|pharyngeal|mental|supraclavicular|cervical|pretracheal|thyroid|jugul|tonsil|atlas|axis|vertebra c/],
  ["chest", /pulmonary|intercostal|parasternal|prevertebral|diaphragmatic|brachiocephalic|tracheobronchial|oesophageal|pericardial|azygos|arteriosum|paratracheal|thymus|\brib\b|sternum|xiphoid|vertebra t|aort|vena cava/],
];

export function bodyRegion(structure: string): BodyRegion | null {
  const s = structure.toLowerCase();
  return BODY_RULES.find(([, re]) => re.test(s))?.[0] ?? null;
}

/** Structure list groups: one per layer, and one per body region for the layers with many parts. */
function bodyGroups(layers: LayerDef[], split: Record<string, string>) {
  return layers.flatMap((l) => (split[l.key] ? BODY_REGIONS.map((r) => ({ key: `${l.key}:${r.key}`, label: `${split[l.key]} · ${r.label}` })) : [{ key: l.key, label: l.label }]));
}

const SPLIT = { node: "Lymph nodes", bone: "Bones" };

/** Soft organs show a fine grain; the spleen's cut face shows its follicles as points. */
const grain = (layer: string): PartInfo["tissue"] => (layer === "spleen" ? { kind: "cortex" } : ["liver", "thymus", "tonsil", "node", "appendix"].includes(layer) ? { kind: "fat" } : undefined);

function lymphoid(layerOf: (r: Read) => string | null, hollow: string[]): Pick<OrganProfile, "classify"> {
  return {
    classify(_meshName, extras) {
      const r = read(extras);
      const layer = r && layerOf(r);
      if (!r || !layer) return null;
      const region = bodyRegion(r.source);
      return {
        structure: r.source,
        label: r.source + SIDE_SUFFIX[r.side],
        side: r.side,
        layer,
        region,
        partKey: keyOf(r.source),
        group: layer in SPLIT ? `${layer}:${region}` : layer,
        hollow: hollow.includes(layer),
        tissue: grain(layer),
        color: /vena cava|vein/i.test(r.source) ? "#426da5" : undefined,
        cap: /vena cava|vein/i.test(r.source) ? "#2b4a75" : undefined,
      };
    },
  };
}

const only = (...keep: BodyRegion[]) => BODY_REGIONS.map((r) => r.key).filter((k) => !keep.includes(k));

/** Node stations as the doctor examines them; the same in both lymphoid charts. */
const NODE_VIEWS: CustomView[] = [
  { key: "neck", label: "Neck nodes", title: "Lymph nodes of the head and neck, with the tonsils", target: ["submandibular_nodes", "supraclavicular_nodes", "occipital_nodes", "submental_nodes"], dir: [0.55, 0.1, 1], zoom: 1, hideRegions: only("head_neck") },
  { key: "axilla", label: "Axillary nodes", title: "Axillary, infraclavicular and arm nodes from the front", target: ["central_axillary_nodes", "apical_axillary_nodes", "brachial_nodes"], dir: [0, 0.05, 1], zoom: 1.05, hideRegions: only("axilla_arm", "chest"), hideLayers: ["vessel", "thymus"] },
  { key: "mediastinum", label: "Mediastinum", title: "Mediastinal and hilar nodes, thymus and great vessels, bones hidden", target: ["paratracheal_thoracic_nodes", "superior_tracheobronchial_nodes", "inferior_tracheobronchial_nodes", "brachiocephalic_nodes", "left_lobe_of_thymus"], dir: [0.35, 0.05, 1], zoom: 1.5, hideRegions: only("chest"), hideLayers: ["bone"] },
  { key: "abdominal", label: "Abdominal nodes", title: "Para-aortic, coeliac and mesenteric nodes, bones and liver hidden", target: ["pre_aortic_nodes", "coeliac_nodes", "central_superior_mesenteric_nodes", "ileocolic_nodes"], dir: [0.15, 0.05, 1], zoom: 1.2, hideRegions: only("abdomen"), hideLayers: ["bone", "liver"] },
  { key: "groin", label: "Groin nodes", title: "Inguinal and iliac nodes from the front", target: ["superomedial_superficial_inguinal_nodes", "inferior_superficial_inguinal_nodes", "medial_external_iliac_nodes"], dir: [0, 0.05, 1], zoom: 1, hideRegions: only("pelvis_groin") },
];

/** Findings that belong to one node station, offered before the general ones. */
function stationConditions(structure: string): string[] {
  const s = structure.toLowerCase();
  if (/supraclavicular/.test(s)) return ["Virchow node (abdominal / thoracic malignancy)"];
  if (/axillary|interpectoral/.test(s)) return ["Metastasis from breast"];
  if (/tracheobronchial|paratracheal thoracic|intrapulmonary|brachiocephalic|pericardial/.test(s)) return ["Mediastinal / hilar mass", "Airway or SVC compression"];
  if (/inguinal|lacunar/.test(s)) return ["Infection of the leg / genital tract"];
  if (/aortic|caval|lumbar|iliac|mesenteric|coeliac/.test(s)) return ["Bulky nodal mass"];
  return [];
}

/* ------------------------------------------------ hematology */

const HEMA_LAYERS: LayerDef[] = [
  { key: "bone", label: "Bone marrow sites", color: "#dfcfa9", cap: "#a8433f", def: true },
  { key: "node", label: "Lymph nodes", color: "#7fa66a", cap: "#587a45", def: true },
  { key: "spleen", label: "Spleen", color: "#7d2a40", cap: "#8c3a46", def: true },
  { key: "liver", label: "Liver", color: "#8a3a2a", cap: "#7a3325", def: true },
  { key: "thymus", label: "Thymus", color: "#d7a27c", cap: "#b5805c", def: true },
  { key: "tonsil", label: "Tonsils", color: "#c76b73", cap: "#a04d56", def: true },
  { key: "vessel", label: "Blood vessels", color: "#cd3740", cap: "#962129", def: true },
];
const HEMA_GROUP: Record<string, string> = { "Bone marrow sites": "bone", "Lymph nodes": "node", Spleen: "spleen", Liver: "liver", Thymus: "thymus", Tonsils: "tonsil", "Blood vessels": "vessel" };

const HEMA_CONDITIONS: Record<string, string[]> = {
  bone: ["Acute myeloid leukaemia", "Acute lymphoblastic leukaemia", "Chronic myeloid leukaemia", "Multiple myeloma", "Plasmacytoma", "Myelodysplastic neoplasm", "Myelofibrosis", "Aplastic anaemia", "Marrow infiltration / metastasis", "Lytic lesion", "Bone marrow biopsy site", "Bone infarct (sickle cell disease)", "Bone pain"],
  spleen: ["Splenomegaly", "Splenic infarct", "Splenic sequestration", "Lymphoma involvement", "Hypersplenism", "Extramedullary haematopoiesis", "Rupture", "After splenectomy / functional asplenia"],
  liver: ["Hepatomegaly", "Lymphoma involvement", "Leukaemic infiltration", "Extramedullary haematopoiesis", "Iron overload", "Veno-occlusive disease", "Graft-versus-host disease"],
  thymus: ["T-cell lymphoblastic lymphoma", "Thymoma with cytopenia", "Mediastinal mass"],
  tonsil: ["Lymphoma involvement", "Leukaemic infiltration", "Enlargement"],
  node: ["Lymphadenopathy", "Hodgkin lymphoma", "Non-Hodgkin lymphoma", "CLL / SLL", "Leukaemic infiltration", "Reactive hyperplasia", "Biopsy site"],
  vessel: ["Thrombosis", "Compression by nodal mass", "Vascular access complication"],
};

function hemaConditions(layer: string, structure: string): string[] {
  const s = structure.toLowerCase();
  const first: string[] = [];
  if (layer === "bone") {
    if (/hip bone/.test(s)) first.push("Bone marrow aspiration / biopsy site (iliac crest)");
    if (/sternum/.test(s)) first.push("Sternal marrow aspiration site");
    if (/vertebra|sacrum/.test(s)) first.push("Vertebral compression fracture", "Spinal cord compression risk");
    if (/femur|humerus/.test(s)) first.push("Impending pathological fracture", "Avascular necrosis (sickle cell / steroid)");
    if (/rib/.test(s)) first.push("Pathological rib fracture");
  }
  if (layer === "vessel") first.push(...(/portal|splenic/.test(s) ? ["Portal or splenic vein thrombosis"] : /vena cava/.test(s) ? ["Vena cava thrombosis", "Central venous catheter in situ"] : []));
  if (layer === "node") first.push(...stationConditions(structure));
  return [...first, ...(HEMA_CONDITIONS[layer] ?? [])];
}

export const hematology: OrganProfile = {
  organKey: "hematology",
  subject: "the body",
  draco: true,
  layersTitle: "Visible tissue",
  layers: HEMA_LAYERS,
  presets: [
    { key: "all", label: "All", layers: HEMA_LAYERS.map((l) => l.key) },
    { key: "marrow", label: "Marrow", layers: ["bone"] },
    { key: "lymphoid", label: "Lymphoid", layers: ["node", "spleen", "thymus", "tonsil"] },
    { key: "organs", label: "Organs", layers: ["spleen", "liver", "thymus", "tonsil", "vessel"] },
  ],
  defaultPreset: "all",
  regionsTitle: "Visible regions",
  regions: [...BODY_REGIONS],
  sides: true,
  opacity: { layer: "bone", label: "Bone opacity", glass: true },
  views: VIEWS,
  customViews: [
    { key: "biopsy", label: "Biopsy site", title: "Posterior iliac crests and sacrum from behind: marrow aspiration and biopsy", target: ["hip_bone", "sacrum"], dir: [0, 0.2, -1], zoom: 0.85, hideRegions: only("pelvis_groin"), hideLayers: ["node"] },
    { key: "sternum", label: "Sternum & ribs", title: "Sternum and rib cage from the front", target: ["body_of_sternum", "manubrium_of_sternum", "sixth_rib"], dir: [0, 0.05, 1], zoom: 0.95, hideRegions: only("chest"), hideLayers: ["node", "vessel", "thymus"] },
    { key: "spleen", label: "Spleen & liver", title: "Spleen, liver and portal circulation, bones and nodes hidden", target: ["spleen", "liver"], dir: [0.1, 0.05, 1], zoom: 0.95, hideRegions: only("abdomen"), hideLayers: ["bone", "node"] },
    ...NODE_VIEWS,
  ],
  structures: { title: "Structures", fromModel: "layer", groups: bodyGroups(HEMA_LAYERS, { ...SPLIT, bone: "Marrow sites" }), items: [] },
  sideOptions: bySide,
  sectionHints: HINTS,
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  ...lymphoid((r) => HEMA_GROUP[r.group] ?? null, ["vessel"]),
  conditions: ({ layer, structure }) => unique([...hemaConditions(layer, structure), ...GENERIC]),
};

/* ------------------------------------------------ immunology */

const IMMUNO_LAYERS: LayerDef[] = [
  { key: "node", label: "Lymph nodes", color: "#78a85a", cap: "#557d3d", def: true },
  { key: "thymus", label: "Thymus", color: "#d9a08c", cap: "#b87d69", def: true },
  { key: "spleen", label: "Spleen", color: "#86293d", cap: "#8c3a46", def: true },
  { key: "tonsil", label: "Tonsils", color: "#c4606a", cap: "#9f4650", def: true },
  { key: "appendix", label: "Appendix (gut lymphoid tissue)", color: "#d58b72", cap: "#b06a52", def: true },
  { key: "bone", label: "Bones (marrow)", color: "#e6dcc3", cap: "#a8433f", def: true },
  { key: "cartilage", label: "Costal cartilage", color: "#b9d3d6", cap: "#8fb0bf", def: true },
];

const IMMUNO_CONDITIONS: Record<string, string[]> = {
  cartilage: ["Costochondritis", "Relapsing polychondritis", "Chondritis / infection"],
  node: ["Lymphadenopathy", "Lymphadenitis", "Suspected lymphoma", "Metastatic involvement", "Sarcoidosis", "Tuberculous lymphadenitis", "HIV-associated lymphadenopathy", "Kikuchi disease", "Castleman disease", "Biopsy site"],
  thymus: ["Thymoma", "Thymic hyperplasia", "Thymic hypoplasia / aplasia", "Myasthenia gravis-associated change", "Thymic carcinoma", "After thymectomy"],
  spleen: ["Splenomegaly", "Splenic infarct", "Splenic rupture", "Hypersplenism", "Asplenia / hyposplenism", "Splenic abscess", "Granulomatous disease"],
  tonsil: ["Acute tonsillitis", "Recurrent tonsillitis", "Tonsillar hypertrophy", "Peritonsillar abscess", "Absent / small tonsils (antibody deficiency)", "Suspected neoplasm"],
  appendix: ["Acute appendicitis", "Lymphoid hyperplasia", "Appendiceal mass"],
  bone: ["Marrow failure / aplasia", "Suspected leukaemia", "Multiple myeloma", "Marrow infiltration", "Biopsy / aspiration site", "Osteomyelitis"],
};

/** The approved page's own grouping: cartilage and bone of the skeleton, then organ by name. */
function immunoLayer({ source, group }: Read): string | null {
  const t = `${source} ${group}`.toLowerCase();
  if (/cartilage/.test(t)) return "cartilage";
  if (/vertebra|\brib|sternum|sacrum|bones? of/.test(t)) return "bone";
  if (/appendix/.test(t)) return "appendix";
  for (const k of ["thymus", "spleen", "tonsil"]) if (source.toLowerCase().includes(k)) return k;
  return /node/.test(t) ? "node" : null;
}

export const immunology: OrganProfile = {
  organKey: "immunology",
  subject: "the body",
  draco: true,
  layersTitle: "Visible tissue",
  layers: IMMUNO_LAYERS,
  presets: [
    { key: "all", label: "All", layers: IMMUNO_LAYERS.map((l) => l.key) },
    { key: "nodes", label: "Lymph nodes", layers: ["node"] },
    { key: "organs", label: "Lymphoid organs", layers: ["thymus", "spleen", "tonsil", "appendix", "bone", "cartilage"] },
    { key: "skeleton", label: "Skeleton", layers: ["bone", "cartilage"] },
  ],
  defaultPreset: "all",
  regionsTitle: "Visible regions",
  regions: [...BODY_REGIONS],
  sides: true,
  // As on the approved page, the skeleton opens see-through around the organs.
  opacity: { layer: "bone", also: ["cartilage"], label: "Bone opacity", min: 5, initial: 25, glass: true },
  views: VIEWS,
  customViews: [
    { key: "thymus", label: "Thymus", title: "Thymus behind the sternum, bones hidden", target: ["left_lobe_of_thymus", "right_lobe_of_thymus"], dir: [0, 0.05, 1], zoom: 1.4, hideLayers: ["bone", "cartilage", "node"] },
    { key: "spleen", label: "Spleen", title: "Spleen and splenic nodes from the front and left", target: ["spleen"], dir: [0.7, 0.05, 0.7], zoom: 1.2, hideRegions: only("abdomen"), hideLayers: ["bone", "cartilage"] },
    { key: "appendix", label: "Appendix", title: "Appendix, its mesentery and the ileocolic nodes", target: ["vermiform_appendix", "ileocolic_nodes"], dir: [0, 0.05, 1], zoom: 1.1, hideRegions: only("abdomen"), hideLayers: ["bone", "cartilage"] },
    // This chart has no vessels or liver, and its rib cartilages go with the bones.
    ...NODE_VIEWS.map((v) => ({ ...v, hideLayers: v.hideLayers?.flatMap((l) => (l === "bone" ? ["bone", "cartilage"] : IMMUNO_LAYERS.some((x) => x.key === l) ? [l] : [])) })),
  ],
  structures: { title: "Structures", fromModel: "layer", groups: bodyGroups(IMMUNO_LAYERS, SPLIT), items: [] },
  sideOptions: bySide,
  sectionHints: HINTS,
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy · CC BY-SA 4.0, BodyParts3D · CC BY-SA 2.1 JP",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  ...lymphoid(immunoLayer, []),
  conditions: ({ layer, structure }) => unique([...(layer === "node" ? stationConditions(structure) : []), ...(IMMUNO_CONDITIONS[layer] ?? []), ...GENERIC]),
};

/* ------------------------------------------------ rheumatology */

const RHEUM_LAYERS: LayerDef[] = [
  { key: "bone", label: "Bones", color: "#e3d3ae", cap: "#d8c79e", def: true },
  { key: "cartilage", label: "Cartilage, discs & menisci", color: "#9fc6cf", cap: "#7fa6b0", def: true },
  { key: "capsule", label: "Joint capsules & synovium", color: "#c7a2b8", cap: "#a27d93", def: true },
  { key: "ligament", label: "Ligaments", color: "#ddd3b4", cap: "#bfb491", def: true },
  { key: "tendon", label: "Tendons, sheaths & retinacula", color: "#efe2bd", cap: "#cbbd93", def: true },
  { key: "bursa", label: "Bursae", color: "#6fb6e8", cap: "#4b8dbb", def: true },
  { key: "muscle", label: "Muscles", color: "#9c3b34", cap: "#7a2a25", def: true },
  { key: "fascia", label: "Fasciae", color: "#d8cdb5", cap: "#bdb196", def: false },
];
const RHEUM_GROUP: Record<string, string> = { Bones: "bone", "Cartilage & discs": "cartilage", Ligaments: "ligament", "Capsules & synovium": "capsule", Bursae: "bursa", "Tendons & sheaths": "tendon", Muscles: "muscle" };

/** Where the approved page's category does not fit the structure. */
function rheumLayer({ source, group }: Read): string | null {
  if (/^Tensor fasciae latae|^Semitendinosus muscle/.test(source)) return "muscle";
  if (/^Nucleus pulposus/.test(source)) return "cartilage";
  if (/meniscotibial|meniscopatellar/i.test(source)) return "ligament";
  if (/\bfascia\b|^(Epicranial|Palmar) aponeurosis/i.test(source)) return "fascia";
  return RHEUM_GROUP[group] ?? null;
}

const RHEUM_NAMES: Record<string, string> = {
  "Tendon sheath - abd. pollicis longus - ext. pollicis brevis": "Tendon sheath of abductor pollicis longus & extensor pollicis brevis",
  "Subfacial prepatellar bursa": "Subfascial prepatellar bursa",
};

/** The musculoskeletal regions, with the few names its rules place away from where the part lies. */
export function rheumRegion(structure: string): RegionKey {
  const s = structure.toLowerCase();
  if (/^nucleus pulposus|^intercornual/.test(s)) return "spine";
  if (/^frenula capsulae|^zona orbicularis|^superior bursa of biceps femoris/.test(s)) return "pelvis_hip";
  if (/^inferior subtendinous bursa of biceps femoris|^subtendinous bursa of sartorius|^semimembranosus bursa/.test(s)) return "knee_leg";
  if (/^calcaneal tendon|^tendon of extensor digitorum longus|^subtendinous bursa of tibialis anterior|^superior extensor retinaculum of ankle|^common tendon sheath of fibularis|^tendon sheath of (tibialis|flexor (digitorum|hallucis) longus|extensor (digitorum|hallucis) longus)/.test(s)) return "ankle_foot";
  return regionByName(structure) ?? "head_neck";
}

const ARTHRITIS = ["Rheumatoid arthritis", "Osteoarthritis", "Psoriatic arthritis", "Gout", "CPPD (pseudogout)", "Septic arthritis", "Reactive arthritis", "Lupus arthritis", "Juvenile idiopathic arthritis"];
const RHEUM_BY_LAYER: Record<string, string[]> = {
  bone: ["Bone erosion", "Osteoporosis", "Osteitis", "Fragility fracture"],
  cartilage: ["Cartilage loss", "Chondrocalcinosis"],
  ligament: ["Enthesitis", "Ligament laxity"],
  capsule: ["Synovitis", "Joint effusion", "Capsulitis"],
  bursa: ["Bursitis", "Septic bursitis", "Gouty bursitis / tophus"],
  tendon: ["Tendinopathy", "Tenosynovitis", "Enthesitis", "Tendon rupture"],
  muscle: ["Myositis", "Fibromyalgia tender point", "Polymyalgia rheumatica"],
  fascia: ["Fasciitis", "Eosinophilic fasciitis"],
};
const RHEUM_BY_REGION: Partial<Record<string, string[]>> = {
  spine: ["Axial spondyloarthritis", "Ankylosing spondylitis", "Spondylosis", "DISH"],
  thorax_abdomen: ["Costochondritis", "Tietze syndrome"],
  shoulder: ["Adhesive capsulitis", "Rotator cuff tendinopathy", "Polymyalgia rheumatica"],
  arm_elbow: ["Lateral epicondylitis", "Medial epicondylitis", "Rheumatoid nodule"],
  forearm_hand: ["Carpal tunnel syndrome", "De Quervain tenosynovitis", "Dactylitis", "Erosive hand osteoarthritis", "Trigger finger"],
  pelvis_hip: ["Avascular necrosis", "Greater trochanteric pain syndrome", "Osteitis pubis", "Polymyalgia rheumatica"],
  thigh: ["Avascular necrosis", "Greater trochanteric pain syndrome"],
  knee_leg: ["Baker cyst"],
  ankle_foot: ["Plantar fasciitis", "Achilles enthesitis", "Dactylitis", "Podagra"],
};

function rheumConditions(layer: string, region: string, structure: string): string[] {
  const s = structure.toLowerCase();
  // Structures without a joint: only what rheumatic disease does to them.
  if (/incisor|canine|premolar|molar/.test(s)) return ["Dental infection (before biologic therapy)", "Periodontitis", "Dental caries (sicca / Sjögren)"];
  if (/nasal|alar|vomer|ethmoid|concha/.test(s)) return ["Saddle nose (relapsing polychondritis / GPA)", "Granulomatosis with polyangiitis", "Relapsing polychondritis", "Bone erosion"];
  if (/thyroid cartilage|cricoid|arytenoid|corniculate|quadrangular|cricothyroid|thyrohyoid|cricopharyngeal/.test(s)) return ["Relapsing polychondritis", "Cricoarytenoid arthritis", "Hoarseness / airway narrowing"];
  if (/malleus|incus|stapes/.test(s)) return ["Conductive hearing loss (rheumatoid ossicular joints)", "Autoimmune inner ear disease"];
  const first: string[] = [];
  if (/temporomandib|mandib/.test(s)) first.push("TMJ arthritis");
  if (/sacro-iliac|hip bone|sacrum/.test(s)) first.push("Sacroiliitis", "Axial spondyloarthritis");
  if (/atlas|axis/.test(s)) first.push("Atlantoaxial subluxation");
  if (/intervertebral disc|nucleus pulposus|^sacrococcygeal/.test(s)) first.push("Disc degeneration", "Discitis");
  if (/menisc/.test(s)) first.push("Meniscal degeneration", "Meniscal tear");
  if (/plantar aponeurosis/.test(s)) first.push("Plantar fasciitis");
  if (/palmar aponeurosis/.test(s)) first.push("Dupuytren contracture");
  if (/calcaneal tendon/.test(s)) first.push("Achilles enthesitis");
  if (/abductor pollicis longus/.test(s)) first.push("De Quervain tenosynovitis");
  if (/first (metatarsal|finger of foot)|great toe/.test(s)) first.push("Podagra (gout of the great toe)");
  const skull = region === "head_neck" && !/temporomandib|mandib/.test(s);
  const joints = ["muscle", "fascia"].includes(layer) || skull ? [] : ARTHRITIS;
  return [...first, ...(RHEUM_BY_LAYER[layer] ?? []), ...(layer === "muscle" ? [] : (RHEUM_BY_REGION[region] ?? [])), ...joints];
}

const onlyRegions = (...keep: RegionKey[]) => REGION_KEYS.filter((k) => !keep.includes(k));

/** One limb joint of each side, framed from the front. */
function pair(key: string, name: string, title: string, target: string[], region: RegionKey[], dir: [number, number, number], zoom: number): CustomView[] {
  return (["R", "L"] as const).map((side) => {
    const word = side === "R" ? "Right" : "Left";
    return { key: `${key}_${side.toLowerCase()}`, label: `${word} ${name}`, title: `${word} ${title}`, target, side, dir: [side === "R" ? -dir[0] : dir[0], dir[1], dir[2]], zoom, hideRegions: onlyRegions(...region) };
  });
}

export const rheumatology: OrganProfile = {
  organKey: "rheumatology",
  subject: "the joints",
  draco: true,
  layersTitle: "Visible tissue",
  layers: RHEUM_LAYERS,
  presets: [
    { key: "joints", label: "Joints", layers: ["bone", "cartilage", "capsule", "ligament", "tendon", "bursa", "muscle"] },
    { key: "bones", label: "Bones", layers: ["bone", "cartilage"] },
    { key: "synovium", label: "Synovium & bursae", layers: ["bone", "cartilage", "capsule", "bursa"] },
    { key: "entheses", label: "Entheses", layers: ["bone", "ligament", "tendon"] },
  ],
  defaultPreset: "joints",
  regionsTitle: "Visible regions",
  regions: REGION_KEYS.map((k) => ({ key: k, label: REGIONS[k] })),
  sides: true,
  opacity: { layer: "capsule", label: "Capsule opacity", glass: true },
  views: VIEWS,
  customViews: [
    { key: "si", label: "SI joints", title: "Sacro-iliac joints from behind", target: ["sacrum", "posterior_sacro_iliac_ligament"], dir: [0, 0.2, -1], zoom: 1, hideRegions: onlyRegions("pelvis_hip", "spine") },
    { key: "cspine", label: "Neck", title: "Cervical spine from the side: atlas, axis and discs", target: ["atlas_c1", "axis_c2", "vertebra_c7"], dir: [1, 0.05, 0.25], zoom: 1, hideRegions: onlyRegions("spine") },
    { key: "tmj", label: "Jaw joints", title: "Temporomandibular joint from the side", target: ["articular_capsule_of_temporomandibular_joint"], side: "L", dir: [1, 0.05, 0.35], zoom: 3.2, hideRegions: onlyRegions("head_neck") },
    ...pair("hand", "hand", "wrist and hand from the palm", ["capitate_bone", "distal_phalanx_of_third_finger_of_hand", "distal_phalanx_of_first_finger_of_hand", "distal_phalanx_of_fifth_finger_of_hand"], ["forearm_hand"], [0.35, 0.05, 1], 0.95),
    ...pair("knee", "knee", "knee from the front", ["patella", "medial_meniscus", "lateral_meniscus", "suprapatellar_bursa"], ["knee_leg", "thigh"], [0.2, 0.08, 1], 1.35),
    ...pair("foot", "foot", "ankle and foot from the outer side", ["talus", "calcaneus", "distal_phalanx_of_first_finger_of_foot", "distal_phalanx_of_fifth_finger_of_foot"], ["ankle_foot", "knee_leg"], [1, 0.45, 0.7], 0.95),
  ],
  structures: { title: "Structures", fromModel: "region", groups: REGION_KEYS.map((k) => ({ key: k, label: REGIONS[k] })), items: [] },
  sideOptions: bySide,
  sectionHints: HINTS,
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  classify(_meshName, extras) {
    const r = read(extras);
    const layer = r && rheumLayer(r);
    if (!r || !layer) return null;
    const structure = RHEUM_NAMES[r.source] ?? r.source;
    return { structure, label: structure + SIDE_SUFFIX[r.side], side: r.side, layer, region: rheumRegion(structure), partKey: keyOf(structure), hollow: r.open && layer !== "bone" };
  },
  conditions: ({ layer, region, structure }) => unique([...rheumConditions(layer, region, structure), ...GENERIC]),
};
