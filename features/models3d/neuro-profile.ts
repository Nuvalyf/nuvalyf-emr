// Brain, spinal cord and nerves, from the approved neuro chart page; the model is
// built by scripts/models3d/build-neuro-model.mjs. Mesh names are Z-Anatomy's
// (glTF extras "source" and "side").
import { NEURO_SOURCES } from "./neuro-structures";
import type { LayerDef, OrganProfile, PartInfo, Side, StructureDef } from "./organ-profiles";

const LAYERS: LayerDef[] = [
  { key: "cortex", label: "Cerebral cortex (gyri)", color: "#d6b3a6", cap: "#b5877a", def: true },
  { key: "white", label: "White matter & commissures", color: "#eee2d1", cap: "#eadfce", def: true },
  { key: "deep", label: "Basal ganglia, thalamus & limbic", color: "#b4847a", cap: "#a3746a", def: true },
  { key: "brainstem", label: "Brainstem", color: "#d2aa99", cap: "#bf9787", def: true },
  { key: "cerebellum", label: "Cerebellum", color: "#c4968a", cap: "#a87a6f", def: true },
  { key: "ventricle", label: "Ventricles & choroid plexus", color: "#5aa8de", cap: "#3d8fc7", def: true },
  { key: "cord", label: "Spinal cord (grey matter & tracts)", color: "#e8d7c5", cap: "#dcc6b0", def: true },
  { key: "cranial", label: "Cranial nerves (I–XII)", color: "#f0cc5e", cap: "#d9b043", def: true },
  { key: "nerve", label: "Spinal & peripheral nerves", color: "#e6b74c", cap: "#cf9d34", def: true },
  { key: "autonomic", label: "Sympathetic trunk & ganglia", color: "#9ccf6a", cap: "#7fb34f", def: true },
  { key: "spine", label: "Spine & pelvis", color: "#e6dac0", cap: "#d8c79e", def: true },
  { key: "skull", label: "Skull & mandible", color: "#e6dac0", cap: "#d8c79e", def: false },
  { key: "meninges", label: "Dura, falx & tentorium", color: "#cfc6b4", cap: "#bdb39f", def: false },
  { key: "sulci", label: "Sulci & fissures", color: "#7d4d45", cap: "#6c3f38", def: false },
  { key: "nuclei", label: "Cranial-nerve & brainstem nuclei", color: "#ff8a3d", cap: "#e0702a", def: false },
];
const BRAIN = ["cortex", "white", "deep", "brainstem", "cerebellum", "ventricle"];

const CRANIAL = /\((i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)\)|optic nerve|olfactory|oculomotor|trochlear|trigeminal|abducens|facial nerve|vestibul|cochlear|glossopharyngeal|vagus|accessory nerve|hypoglossal|maxillary nerve|ophthalmic nerve|mandibular nerve|lingual nerve|alveolar nerve|mental nerve|buccal nerve|chorda tympani|mylohyoid/;

function layerOf(n: string): string {
  if (/^(vertebra |atlas|axis|sacrum|coccyx|intervertebral|hip bone)/.test(n)) return "spine";
  if (/ bone$|^mandible$/.test(n)) return "skull";
  if (/nucle(us|i) of |nucleus ambiguus|salivatory|vestibular nuclei|cochlear nucleus|solitary tract/.test(n) && !/septal/.test(n)) return "nuclei";
  if (/sympathetic/.test(n)) return "autonomic";
  if (/optic (chiasm|tract)/.test(n)) return "white";
  if (/dura|falx|tentorium/.test(n)) return "meninges";
  if (/ventricle|aqueduct|choroid plexus/.test(n)) return "ventricle";
  if (/spinal cord|central canal|fasciculus|spinocerebellar|spinothalamic|corticospinal|reticulospinal|vestibulospinal|rubrospinal|tectospinal|spinotectal|posterolateral tract|nucleus proprius|intermediolateral|intermediomedial|intermediate substance|spinal reticular/.test(n)) return "cord";
  if (/quadrangular|semilunar|biventral|gracile lobule|central lobule|vermis|flocculus|tonsil|culmen|declive|lingula of cerebellum|cerebellar peduncle/.test(n)) return "cerebellum";
  if (/midbrain|^pons$|medulla oblongata|base of peduncle|colliculus|^olive$|interpeduncular|red nucleus/.test(n)) return "brainstem";
  if (/caudate|putamen|pallidus|lentiform|thalam|amygdal|^hippocampus$|septal nuclei|habenula|geniculate|mamillary|stria terminalis/.test(n)) return "deep";
  if (/white matter|corpus callosum|commissure|fornix|septum pellucidum/.test(n)) return "white";
  if (/gyr/.test(n)) return "cortex";
  if (/sulc|fissure/.test(n)) return "sulci";
  if (/pole|cuneus|lobule|temporal plane/.test(n)) return "cortex";
  return CRANIAL.test(n) ? "cranial" : "nerve";
}

/** Textbook colours: spine by region, tracts told apart in a cross-section. */
const COLORS: [RegExp, string][] = [
  [/^(atlas|axis|vertebra c)/, "#d9706b"],
  [/^vertebra t/, "#6c98d8"],
  [/^vertebra l/, "#86c06a"],
  [/^(sacrum|coccyx)/, "#a387d0"],
  [/^intervertebral/, "#dfe6ee"],
  [/corticospinal/, "#d94a3d"],
  [/spinothalamic/, "#3d7fd9"],
  [/spinocerebellar/, "#46b07a"],
  [/gracile fasciculus|cuneate fasciculus/, "#e3b23c"],
  [/reticulospinal|vestibulospinal|tectospinal|rubrospinal|spinotectal/, "#9b6bd1"],
  [/horn of spinal|intermediate substance|nucleus proprius|intermedio|spinal reticular/, "#b4867a"],
  [/central canal/, "#5aa8de"],
  [/^white matter of spinal cord/, "#f2cf7a"],
  [/choroid plexus/, "#b5524a"],
];

const RENAMED: Record<string, string> = {
  "Lat_Fis-ant-Horizont": "Lateral fissure (anterior horizontal ramus)",
  "Lat_Fis-ant-Vertical": "Lateral fissure (anterior vertical ramus)",
  "Lat_Fis-post": "Lateral fissure (posterior ramus)",
  "Sulcus interm_prim-Jensen": "Intermediate sulcus (Jensen)",
  "Insula (Subcentral gyrus and ant. and post. sulci*)": "Subcentral gyrus and sulci",
};

/** Z-Anatomy name → name shown to the doctor. */
export function neuroName(source: string): string {
  const s = source.trim();
  return RENAMED[s] ?? s.replace(/^\((.*)\)$/, "$1").replace(/\*/g, "").replace(/\s+/g, " ");
}

const keyOf = (structure: string) => structure.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const colorOf = (structure: string) => COLORS.find(([re]) => re.test(structure.toLowerCase()))?.[1];

const names = [...new Set(NEURO_SOURCES.map(neuroName))];
const known = new Map(names.map((n) => [n, layerOf(n.toLowerCase())]));
const items: StructureDef[] = names.map((n) => ({ key: keyOf(n), label: n, group: known.get(n)!, color: colorOf(n) ?? LAYERS.find((l) => l.key === known.get(n))!.color }));
const keysIn = (...layers: string[]) => items.filter((i) => layers.includes(i.group)).map((i) => i.key);

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };

function classify(meshName: string, extras: Record<string, unknown>): PartInfo | null {
  if (typeof extras.source !== "string") return null;
  const structure = neuroName(extras.source);
  const layer = known.get(structure);
  if (!layer) return null;
  const side: Side = extras.side === "L" || extras.side === "R" ? extras.side : "M";
  const color = colorOf(structure);
  return {
    structure,
    label: structure + SIDE_SUFFIX[side],
    side,
    layer,
    region: null,
    partKey: keyOf(structure),
    color,
    cap: color,
    hollow: structure === "Spinal dura",
    tissue: ["cortex", "deep", "brainstem", "cerebellum"].includes(layer) ? { kind: "brain" } : undefined,
  };
}

/* ------------------------------------------------------------ conditions, from the approved page */

const CONDITIONS: Record<string, Record<string, string[]>> = {
  cortex: {
    any: ["Ischaemic stroke / infarct (cortical)", "Intracerebral haemorrhage", "Cerebral contusion (traumatic)", "Glioma — low grade", "Glioma — high grade / glioblastoma", "Brain metastasis", "Cerebral abscess", "Encephalitis", "Focal cortical dysplasia / epileptogenic focus", "Cortical atrophy / neurodegeneration", "Cortical vein thrombosis / venous infarct", "Arteriovenous malformation", "Cavernous malformation (cavernoma)", "PRES (posterior reversible encephalopathy)"],
    frontal: ["Frontotemporal lobar degeneration pattern", "Precentral (motor) cortex lesion", "Broca area lesion (expressive aphasia)"],
    temporal: ["Herpes simplex encephalitis", "Wernicke area lesion (receptive aphasia)", "Temporal lobe epilepsy focus"],
    occipital: ["Posterior cerebral artery territory infarct", "Visual cortex lesion (homonymous field defect)"],
    parietal: ["Parietal lobe infarct (sensory / neglect)", "Postcentral (sensory) cortex lesion"],
    limbic: ["Mesial temporal sclerosis", "Limbic encephalitis", "Insular infarct / glioma"],
  },
  sulci: {
    any: ["Subarachnoid haemorrhage (sulcal)", "Leptomeningeal enhancement / meningitis", "Sulcal effacement (mass effect / oedema)", "Widened sulci (atrophy)"],
  },
  white: {
    any: ["Demyelinating plaque (multiple sclerosis)", "Small-vessel ischaemic disease / leukoaraiosis", "Lacunar infarct", "Diffuse axonal injury", "Leukodystrophy", "PML / infective leukoencephalopathy", "Vasogenic oedema", "Radiation necrosis", "Corpus callosum lesion (MS / lymphoma / glioma)", "Optic chiasm compression (e.g. pituitary macroadenoma)", "Optic tract lesion"],
  },
  deep: {
    any: ["Lacunar infarct", "Hypertensive haemorrhage (basal ganglia / thalamus)", "Thalamic infarct / haemorrhage", "Basal ganglia calcification", "Parkinsonism-related change", "Caudate atrophy (Huntington disease)", "Hippocampal sclerosis / atrophy", "Hypothalamic lesion / hamartoma", "Wilson disease / metabolic deposition", "Deep brain stimulation target"],
  },
  brainstem: {
    any: ["Brainstem infarct", "Pontine haemorrhage", "Lateral medullary (Wallenberg) syndrome", "Osmotic demyelination (central pontine myelinolysis)", "Brainstem glioma", "Brainstem demyelination", "Brainstem cavernoma", "Compression at foramen magnum (Chiari / mass)"],
  },
  nuclei: {
    any: ["Cranial nerve nuclear palsy (specify nerve)", "Brainstem infarct involving nucleus", "Demyelination involving nucleus", "Motor neurone disease (bulbar)"],
  },
  cerebellum: {
    any: ["Cerebellar infarct", "Cerebellar haemorrhage", "Medulloblastoma", "Pilocytic astrocytoma", "Haemangioblastoma", "Cerebellar metastasis", "Cerebellar degeneration / atrophy", "Cerebellar abscess"],
    tonsil: ["Chiari I malformation (tonsillar ectopia)", "Tonsillar herniation"],
  },
  ventricle: {
    any: ["Hydrocephalus — obstructive", "Hydrocephalus — communicating / normal pressure", "Intraventricular haemorrhage", "Colloid cyst", "Ventriculitis", "Aqueductal stenosis", "Choroid plexus papilloma / cyst", "Shunt / EVD catheter position", "Ventricular entrapment"],
  },
  cord: {
    any: ["Spinal cord compression (degenerative)", "Metastatic cord compression", "Cervical spondylotic myelopathy", "Transverse myelitis", "Multiple sclerosis plaque (cord)", "Neuromyelitis optica (longitudinal lesion)", "Syringomyelia / syrinx", "Spinal cord injury — complete", "Spinal cord injury — incomplete", "Spinal cord infarct", "Intramedullary tumour (ependymoma / astrocytoma)", "Subacute combined degeneration (B12)", "Motor neurone disease (anterior horn / corticospinal)", "Brown-Séquard (hemicord) syndrome", "Conus medullaris lesion / tethered cord"],
  },
  meninges: {
    any: ["Meningioma", "Subdural haematoma", "Extradural haematoma", "Meningitis", "Dural arteriovenous fistula", "Spinal epidural abscess", "Spinal epidural haematoma", "CSF leak / intracranial hypotension", "Dural ectasia"],
  },
  spine: {
    any: ["Vertebral compression fracture", "Burst fracture", "Degenerative spondylosis / osteophytes", "Spinal canal stenosis", "Foraminal stenosis", "Spondylolisthesis", "Spondylolysis (pars defect)", "Disc herniation / protrusion", "Degenerative disc disease", "Discitis / vertebral osteomyelitis", "Vertebral metastasis", "Scoliosis / kyphosis deformity", "Ankylosing spondylitis", "Post-fusion / instrumented level"],
  },
  pelvis: {
    any: ["Pelvic fracture", "Sacroiliitis / SI joint dysfunction", "Bone metastasis", "Hip osteoarthritis"],
  },
  skull: {
    any: ["Skull fracture", "Craniotomy / burr-hole site", "Skull-base lesion", "Calvarial metastasis", "Temporomandibular disorder"],
  },
  cranial: {
    any: ["Cranial neuropathy / palsy", "Compression by mass or aneurysm", "Cranial nerve schwannoma", "Neuritis", "Traumatic cranial nerve injury"],
  },
  nerve: {
    any: ["Radiculopathy", "Nerve root compression", "Peripheral neuropathy", "Mononeuropathy", "Nerve entrapment / compression", "Traumatic nerve injury (neurapraxia / axonotmesis / neurotmesis)", "Plexopathy", "Peripheral nerve sheath tumour (schwannoma / neurofibroma)", "Neuroma", "Herpes zoster / post-herpetic neuralgia", "Guillain–Barré syndrome", "CIDP"],
  },
  autonomic: {
    any: ["Horner syndrome (sympathetic chain lesion)", "Autonomic neuropathy", "Complex regional pain syndrome", "Sympathectomy site", "Sympathetic / stellate ganglion block target"],
  },
};

/** Conditions of single structures, offered first. */
const BY_NAME: [RegExp, string[]][] = [
  [/^(atlas|axis)/, ["Atlanto-axial instability", "Odontoid / C1–C2 fracture"]],
  [/^vertebra c|^intervertebral disc c/, ["Cervical spondylotic myelopathy level", "Cervical radiculopathy level"]],
  [/^vertebra l|^intervertebral disc l|^sacrum/, ["Lumbar radiculopathy level", "Lumbar canal stenosis (neurogenic claudication)"]],
  [/^coccyx/, ["Coccydynia"]],
  [/median nerve|palmar.*median/, ["Carpal tunnel syndrome", "Anterior interosseous syndrome"]],
  [/ulnar nerve|of ulnar/, ["Cubital tunnel syndrome", "Guyon canal syndrome"]],
  [/radial nerve|of radial/, ["Radial nerve palsy", "Posterior interosseous nerve syndrome"]],
  [/sciatic/, ["Sciatica", "Piriformis syndrome"]],
  [/common fibular|deep fibular|superficial fibular/, ["Foot drop (fibular neuropathy)"]],
  [/tibial nerve|plantar nerve/, ["Tarsal tunnel syndrome"]],
  [/plantar digital/, ["Morton's neuroma"]],
  [/lateral femoral cutaneous/, ["Meralgia paraesthetica"]],
  [/femoral nerve/, ["Femoral neuropathy"]],
  [/brachial plexus/, ["Brachial plexus injury (Erb / Klumpke)", "Thoracic outlet syndrome", "Brachial neuritis (Parsonage–Turner)"]],
  [/long thoracic/, ["Winged scapula (long thoracic palsy)"]],
  [/axillary nerve/, ["Axillary nerve palsy"]],
  [/suprascapular/, ["Suprascapular neuropathy"]],
  [/root of spinal nerve|spinal ganglion/, ["Cervical radiculopathy", "Lumbosacral radiculopathy", "Dorsal root ganglion lesion"]],
  [/cauda equina/, ["Cauda equina syndrome"]],
  [/intercostal/, ["Intercostal neuralgia"]],
  [/pudendal/, ["Pudendal neuralgia"]],
  [/obturator nerve/, ["Obturator neuropathy"]],
  [/optic nerve/, ["Optic neuritis", "Papilloedema", "Ischaemic optic neuropathy", "Optic nerve glioma"]],
  [/olfactory/, ["Anosmia / olfactory dysfunction"]],
  [/oculomotor/, ["Third nerve palsy (pupil-involving)", "Third nerve palsy (pupil-sparing)"]],
  [/trochlear/, ["Fourth nerve palsy"]],
  [/abducens/, ["Sixth nerve palsy"]],
  [/trigeminal|maxillary nerve|mandibular nerve|ophthalmic nerve|alveolar|lingual nerve|mental nerve|buccal nerve/, ["Trigeminal neuralgia", "Trigeminal neuropathy", "Herpes zoster ophthalmicus"]],
  [/facial nerve|chorda tympani/, ["Bell's palsy", "Ramsay Hunt syndrome", "Hemifacial spasm"]],
  [/vestibul|cochlear/, ["Vestibular schwannoma (acoustic neuroma)", "Vestibular neuritis", "Sensorineural hearing loss"]],
  [/glossopharyngeal/, ["Glossopharyngeal neuralgia"]],
  [/vagus/, ["Vagal neuropathy / vocal cord palsy", "Vagus nerve stimulator position"]],
  [/accessory nerve/, ["Accessory nerve palsy"]],
  [/hypoglossal/, ["Hypoglossal nerve palsy"]],
];
const GENERIC = ["Lesion of uncertain nature (for imaging review)", "Post-operative / surgical site", "Biopsy site", "Radiotherapy target / field", "Implanted electrode / stimulator / shunt position", "Pain / tenderness localisation"];

/** Lobe of a cortical structure, for its own conditions. */
function lobeOf(n: string): string {
  if (/cingulate|insula|subcentral|parahippocampal/.test(n)) return "limbic";
  if (/occipitotemporal/.test(n)) return "temporal";
  if (/lingual/.test(n) || (/occipital|cuneus/.test(n) && !/precuneus/.test(n))) return "occipital";
  if (/parietal|postcentral|supramarginal|angular|precuneus/.test(n)) return "parietal";
  if (/temporal/.test(n)) return "temporal";
  return "frontal";
}

function conditions({ layer, structure }: { layer: string; structure: string }): string[] {
  const n = structure.toLowerCase();
  const own = CONDITIONS[layer === "spine" && n === "hip bone" ? "pelvis" : layer] ?? {};
  const place = layer === "cortex" ? lobeOf(n) : /tonsil/.test(n) ? "tonsil" : "";
  return [...new Set([...BY_NAME.filter(([re]) => re.test(n)).flatMap(([, list]) => list), ...(own[place] ?? []), ...(own.any ?? []), ...GENERIC])];
}

export const neuro: OrganProfile = {
  organKey: "neuro",
  subject: "the nervous system",
  draco: true,
  layersTitle: "Visible tissue",
  layers: LAYERS,
  // Opens on the whole body, as the musculoskeletal chart does.
  presets: [
    { key: "all", label: "Whole body", layers: LAYERS.filter((l) => l.def).map((l) => l.key), frame: true },
    { key: "brain", label: "Brain", layers: BRAIN, frame: true },
    { key: "cord", label: "Spinal cord", layers: ["cord", "spine", "autonomic"], frame: true },
    { key: "nerves", label: "Nerves", layers: ["cord", "cranial", "nerve", "autonomic", "spine"], frame: true },
  ],
  defaultPreset: "all",
  regionsTitle: "",
  regions: [],
  sides: true,
  // See-through, so the cord inside the spine can be seen and marked.
  opacity: { layer: "spine", label: "Spine opacity", initial: 45 },
  views: [
    { key: "front", label: "Anterior" },
    { key: "back", label: "Posterior" },
    { key: "left", label: "Left" },
    { key: "right", label: "Right" },
    { key: "top", label: "Superior" },
    { key: "bottom", label: "Inferior" },
  ],
  customViews: [
    { key: "brain_left", label: "Brain (left)", title: "Left side of the brain", target: keysIn("cortex", "brainstem", "cerebellum"), dir: [1, 0.12, 0.2], zoom: 0.95, hideLayers: ["cranial", "nerve", "autonomic", "cord", "spine"] },
    { key: "brain_right", label: "Brain (right)", title: "Right side of the brain", target: keysIn("cortex", "brainstem", "cerebellum"), dir: [-1, 0.12, 0.2], zoom: 0.95, hideLayers: ["cranial", "nerve", "autonomic", "cord", "spine"] },
    { key: "brain_half", label: "Brain halved", title: "Brain cut in the midline: corpus callosum, thalamus, brainstem and ventricles", target: keysIn("cortex", "brainstem", "cerebellum"), dir: [-1, 0.05, 0.1], zoom: 0.95, section: { axis: "x", v: 1, keep: "above" }, hideLayers: ["cranial", "nerve", "autonomic", "cord", "spine"] },
    { key: "brain_cut", label: "Brain cut", title: "Coronal cut through the basal ganglia and thalamus", target: keysIn("cortex", "brainstem", "cerebellum"), dir: [0, 0.05, 1], zoom: 0.95, section: { axis: "z", v: -2, keep: "below" }, hideLayers: ["cranial", "nerve", "autonomic", "cord", "spine"] },
    { key: "cranial", label: "Cranial nerves", title: "Brainstem and cranial nerves without the cerebrum", target: ["pons", "medulla_oblongata", "facial_nerve_vii", "optic_nerve_ii"], dir: [0.7, 0.05, 1], zoom: 1, hideLayers: ["cortex", "white", "deep", "ventricle", "nerve", "autonomic", "spine"] },
    { key: "cord_cut", label: "Cord cut", title: "Cervical cord cut across: grey matter and tracts from above", target: ["white_matter_of_spinal_cord"], point: [0, 1480, -24], dir: [0, 1, 0.12], zoom: 0.045, section: { axis: "y", v: 1480, keep: "below" }, hideLayers: [...BRAIN, "cranial", "nerve", "autonomic", "spine"] },
  ],
  structures: { title: "Structures", groups: LAYERS.map((l) => ({ key: l.key, label: l.label })), items },
  layerSearch: true,
  sideOptions: ({ side }) => (side === "M" ? ["Midline", "Left", "Right"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]),
  sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
  mmPerUnit: 1000,
  coordinateNote: "midline, sole level",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0",
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: true,
  evenLight: true,
  classify,
  conditions,
};
