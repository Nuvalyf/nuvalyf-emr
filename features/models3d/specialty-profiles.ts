// Male reproductive, menstrual cycle, maxillofacial, skin and pregnancy charts,
// from the approved chart pages; models built by
// scripts/models3d/build-specialty-models.mjs. Every mesh carries glTF extras
// { structure, side, variant? }. A variant is one state of the model (a week of
// pregnancy, a body); parts that belong to one state have it at the end of
// their part key. The menstrual cycle model is drawn by code of its own.
import { MAXILLOFACIAL_STRUCTURES } from "./maxillofacial-structures";
import type { CustomView, LayerDef, OrganProfile, PartInfo, Side, StructureDef } from "./organ-profiles";
import { SKIN_REGIONS } from "./skin-regions";

type Row = { structure: string; layer: string; variants?: string[]; color?: string };

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };
const VIEWS: OrganProfile["views"] = [
  { key: "front", label: "Anterior" },
  { key: "back", label: "Posterior" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
  { key: "top", label: "Superior" },
];
const GENERIC = ["Pain / tenderness", "Post-operative follow-up"];

const keyOf = (structure: string, variant?: string) => structure.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") + (variant ? `__${variant}` : "");
/** The structure's key without its variant. */
const plain = (partKey: string) => partKey.split("__")[0];
const rows = (layer: string, structures: readonly string[], variants?: string[], color?: string): Row[] => structures.map((structure) => ({ structure, layer, variants, color }));

const bySide: OrganProfile["sideOptions"] = ({ side }) => (side === "M" ? ["Midline", "Left", "Right"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]);

/** What all five charts share, from their list of structures. */
function chart(table: Row[], layers: LayerDef[], hollow: (structure: string, layer: string) => boolean = () => false) {
  const byName = new Map(table.map((r) => [r.structure, r]));
  const items: StructureDef[] = table.flatMap((r) => (r.variants ?? [undefined]).map((v) => ({ key: keyOf(r.structure, v), label: r.structure, group: r.layer, color: r.color ?? layers.find((l) => l.key === r.layer)!.color })));
  const classify = (_meshName: string, extras: Record<string, unknown>): PartInfo | null => {
    const row = byName.get(String(extras.structure));
    if (!row) return null;
    const side: Side = extras.side === "L" || extras.side === "R" ? extras.side : "M";
    const variant = typeof extras.variant === "string" ? extras.variant : undefined;
    return { structure: row.structure, label: row.structure + SIDE_SUFFIX[side], side, layer: row.layer, region: null, partKey: keyOf(row.structure, variant), hollow: hollow(row.structure, row.layer) };
  };
  /** Part keys of some structures in every state. */
  const keys = (...structures: string[]) => structures.flatMap((s) => (byName.get(s)?.variants ?? [undefined]).map((v) => keyOf(s, v)));
  /** Parts that belong to other states than this one. */
  const others = (variant: string) => table.flatMap((r) => (r.variants ?? []).filter((v) => v !== variant).map((v) => keyOf(r.structure, v)));
  return { keys, others, profile: { classify, structures: { title: "Structures", groups: layers.map((l) => ({ key: l.key, label: l.label })), items } } };
}

const SHARED = {
  draco: true,
  layersTitle: "Visible tissue",
  regionsTitle: "",
  regions: [],
  sides: true,
  views: VIEWS,
  sideOptions: bySide,
  sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
  mmPerUnit: 1000,
  solidCut: true,
  orientation: { left: 1, ant: 1 },
  ground: false,
  evenLight: true,
  keepMaterials: true,
} satisfies Partial<OrganProfile>;

const Z_ANATOMY = "Anatomy: Z-Anatomy · CC BY-SA 4.0";
const HUBMAP = "Anatomy: HuBMAP Human Reference Atlas, Visible Human Female · CC BY 4.0";

/* ------------------------------------------------------------ male reproductive */

const MALE_LAYERS: LayerDef[] = [
  { key: "testis", label: "Testes & epididymides", color: "#e3c3ae", cap: "#d9b08f", def: true },
  { key: "duct", label: "Ducts & urethra", color: "#ecd3b4", cap: "#c99a70", def: true },
  { key: "gland", label: "Prostate & seminal glands", color: "#c98672", cap: "#b06f5c", def: true },
  { key: "erectile", label: "Erectile tissue", color: "#b5606a", cap: "#8e3e4a", def: true },
  { key: "urinary", label: "Bladder & ureters", color: "#d99a86", cap: "#b9705c", def: true },
  { key: "vessel", label: "Vessels", color: "#c9302e", cap: "#7d1a1c", def: true },
  { key: "muscle", label: "Pelvic floor muscles", color: "#a8443a", cap: "#8d3c35", def: false },
  { key: "bone", label: "Bones & cartilage", color: "#e8d9ba", cap: "#d3b48b", def: false },
  { key: "bowel", label: "Rectum & sigmoid colon", color: "#cf9184", cap: "#a8655a", def: false },
  { key: "skin", label: "Skin", color: "#d9a583", cap: "#e0b890", def: false },
];

const maleChart = chart(
  [
    ...rows("testis", ["Testis", "Epididymis"]),
    ...rows("duct", ["Ductus (vas) deferens", "Ejaculatory duct", "Urethra"]),
    ...rows("gland", ["Prostate", "Seminal gland (vesicle)"]),
    ...rows("erectile", ["Corpus cavernosum of penis", "Corpus spongiosum of penis", "Glans penis"]),
    ...rows("urinary", ["Urinary bladder", "Ureter"]),
    ...rows("vessel", ["Testicular artery", "Internal pudendal artery", "Dorsal artery of penis", "Deep artery of penis"]),
    ...rows("vessel", ["Testicular vein", "Deep dorsal vein of penis", "Superficial dorsal veins of penis"], undefined, "#4467ab"),
    ...rows("muscle", ["Pubococcygeus muscle", "Iliococcygeus muscle", "Coccygeus muscle", "External anal sphincter", "Tendinous arch of levator ani"]),
    ...rows("bone", ["Hip bone", "Sacrum", "Coccyx", "Pubic symphysis"]),
    ...rows("bowel", ["Rectum & sigmoid colon"]),
    ...rows("skin", ["Skin of penis & scrotum"]),
  ],
  MALE_LAYERS,
  (s, layer) => layer === "vessel" || s === "Ureter",
);

const MALE_CONDITIONS: Record<string, string[]> = {
  testis: ["Testicular torsion", "Epididymitis / epididymo-orchitis", "Orchitis", "Testicular mass / suspected tumour", "Epididymal cyst / spermatocele", "Hydrocele", "Testicular trauma / rupture", "Testicular atrophy", "Undescended testis (cryptorchidism)"],
  duct: ["Urethral stricture", "Urethritis", "Urethral trauma", "Vas deferens obstruction", "Previous vasectomy", "Congenital absence of vas deferens", "Ejaculatory duct obstruction", "Hypospadias"],
  gland: ["Benign prostatic hyperplasia", "Acute prostatitis", "Chronic prostatitis / pelvic pain", "Suspected prostate cancer", "Prostatic abscess", "Prostatic calcification", "Seminal vesiculitis", "Seminal vesicle cyst"],
  erectile: ["Erectile dysfunction", "Peyronie disease (plaque)", "Priapism", "Penile fracture", "Balanitis", "Phimosis / paraphimosis", "Penile lesion / suspected tumour"],
  urinary: ["Cystitis", "Bladder outlet obstruction", "Bladder stone", "Bladder mass / suspected tumour", "Haematuria source", "Ureteric stone", "Vesicoureteric reflux"],
  vessel: ["Varicocele", "Arterial insufficiency", "Venous leak", "Dorsal vein thrombosis (penile Mondor)"],
  muscle: ["Pelvic floor dysfunction", "Muscle spasm / trigger point", "Anal sphincter injury"],
  bone: ["Pelvic fracture", "Osteitis pubis", "Symphysis diastasis", "Suspected metastasis", "Coccydynia"],
  bowel: ["Rectal mass", "Proctitis", "Diverticular disease"],
  skin: ["Genital ulcer", "Genital wart", "Dermatitis / fungal infection", "Cellulitis / abscess", "Scrotal swelling", "Inguinoscrotal hernia"],
};

const MALE_MAIN = ["testis", "duct", "gland", "erectile", "vessel"];

export const maleReproductive: OrganProfile = {
  ...SHARED,
  ...maleChart.profile,
  organKey: "male-reproductive",
  subject: "the male reproductive system",
  layers: MALE_LAYERS,
  presets: [
    { key: "repro", label: "Reproductive", layers: MALE_MAIN },
    { key: "gu", label: "With bladder", layers: [...MALE_MAIN, "urinary"] },
    { key: "pelvis", label: "Pelvis", layers: [...MALE_MAIN, "urinary", "muscle", "bone", "bowel"] },
    { key: "skin", label: "Skin", layers: [...MALE_MAIN, "urinary", "skin"] },
  ],
  defaultPreset: "gu",
  opacity: { layer: "skin", label: "Skin opacity" },
  customViews: [
    { key: "midline", label: "Midline cut", title: "Cut down the middle, seen from the patient's left: bladder, prostate, urethra and erectile tissue", target: maleChart.keys("Urinary bladder", "Prostate", "Glans penis", "Corpus spongiosum of penis"), dir: [1, 0, 0], section: { axis: "x", v: 0, keep: "below" }, showLayers: ["bowel"] },
    { key: "testis_cut", label: "Testis cut", title: "Cut through the left testis and epididymis", target: maleChart.keys("Testis", "Epididymis"), side: "L", dir: [1, 0, 0], zoom: 1.2, section: { axis: "x", v: 20, keep: "below" } },
    { key: "prostate", label: "Prostate", title: "Prostate, seminal glands and ends of the vas deferens from behind", target: maleChart.keys("Prostate", "Seminal gland (vesicle)"), dir: [0, 0.1, -1], zoom: 1.2 },
    { key: "testes", label: "Testes", title: "Both testes from the front", target: maleChart.keys("Testis", "Epididymis"), dir: [0, 0, 1], zoom: 1.2, hideLayers: ["erectile"] },
  ],
  coordinateNote: "midline, pubic symphysis",
  credit: Z_ANATOMY,
  conditions: ({ layer }) => [...(MALE_CONDITIONS[layer] ?? []), "Swelling / mass / lesion", ...GENERIC],
};

/* ------------------------------------------------------------ menstrual cycle */

const PHASES = [
  { key: "menstrual", label: "Menstrual", day: 2 },
  { key: "proliferative", label: "Proliferative", day: 12.6 },
  { key: "ovulation", label: "Ovulation", day: 14.4 },
  { key: "luteal", label: "Luteal", day: 21 },
];
/** The day of the cycle the model shows for each phase. */
export const CYCLE_DAYS: Record<string, number> = Object.fromEntries(PHASES.map((p) => [p.key, p.day]));
/** The phase a finding belongs to, for structures that change through the cycle. */
export const phaseOf = (partKey?: string | null) => partKey?.split("__")[1];

const CYCLE_LAYERS: LayerDef[] = [
  { key: "uterus", label: "Uterus", color: "#cf8178", cap: "#b9625a", def: true },
  { key: "ovary", label: "Ovary", color: "#e6c3b4", cap: "#c98f80", def: true },
  { key: "tube", label: "Fallopian tube", color: "#d98880", cap: "#b8605c", def: true },
  { key: "ligament", label: "Ligaments", color: "#e4bfae", cap: "#c79a86", def: true },
  { key: "vagina", label: "Vagina", color: "#d58885", cap: "#b9605c", def: true },
  { key: "bone", label: "Pelvic bones", color: "#e8d9ba", cap: "#d3b48b", def: true },
];

const cycleChart = chart(
  [
    ...rows("uterus", ["Fundus of uterus", "Body of uterus", "Myometrium", "Cervix", "Cervical canal"]),
    ...rows("uterus", ["Endometrium", "Uterine cavity"]),
    ...rows("ovary", ["Ovary", "Dominant follicle", "Growing follicle", "Antral follicle", "Egg in cumulus", "Released egg", "Ruptured follicle", "Corpus luteum", "Corpus albicans"]),
    ...rows("tube", ["Fallopian tube, isthmus", "Fallopian tube, ampulla", "Fallopian tube, fimbriae"]),
    ...rows("ligament", ["Ligament of ovary", "Ovarian fimbria", "Mesosalpinx"]),
    ...rows("vagina", ["Vagina"]),
    ...rows("bone", ["Sacrum", "Coccyx", "Ilium", "Ischium", "Pubis"]),
  ],
  CYCLE_LAYERS,
);

const CERVIX = ["Cervical ectropion", "Cervicitis", "Cervical polyp", "Nabothian cyst", "Cervical stenosis", "Abnormal cervical screening / CIN", "Cervical lesion (suspicious)"];
const FOLLICLE = ["Follicular cyst", "Anovulation", "Luteinised unruptured follicle", "Ovulation confirmed", "Mid-cycle pain (mittelschmerz)"];
const SMALL_FOLLICLES = ["Multifollicular appearance", "Polycystic ovary (PCOS)", "Low antral follicle count", "Ovarian hyperstimulation"];
/** By structure, otherwise by layer. */
const CYCLE_CONDITIONS: Record<string, string[]> = {
  uterus: ["Uterine fibroid (leiomyoma)", "Adenomyosis", "Uterine enlargement", "Uterine malformation (septate / bicornuate)", "Retroverted uterus", "Caesarean scar defect (niche)", "Uterine prolapse", "Uterine mass (suspicious)"],
  cervix: CERVIX,
  cervical_canal: CERVIX,
  endometrium: ["Heavy menstrual bleeding", "Intermenstrual bleeding", "Thin endometrium", "Thickened endometrium", "Endometrial polyp", "Endometrial hyperplasia", "Endometritis", "Intrauterine adhesions (Asherman)", "Endometrial lesion (suspicious)"],
  uterine_cavity: ["Submucosal fibroid", "Endometrial polyp", "Fluid / blood in the cavity", "Retained products of conception", "Intrauterine device in situ", "Intrauterine device misplaced", "Intrauterine adhesions (Asherman)"],
  ovary: ["Polycystic ovary (PCOS)", "Simple ovarian cyst", "Haemorrhagic cyst", "Endometrioma", "Dermoid cyst", "Ovarian torsion", "Premature ovarian insufficiency", "Ovarian mass (suspicious)"],
  dominant_follicle: FOLLICLE,
  growing_follicle: SMALL_FOLLICLES,
  antral_follicle: SMALL_FOLLICLES,
  egg_in_cumulus: FOLLICLE,
  released_egg: ["Ovulation confirmed", "Anovulation", "Mid-cycle pain (mittelschmerz)", "Ectopic pregnancy"],
  ruptured_follicle: ["Ovulation confirmed", "Mid-cycle pain (mittelschmerz)", "Haemorrhagic corpus luteum", "Free fluid in the pelvis"],
  corpus_luteum: ["Corpus luteum cyst", "Haemorrhagic corpus luteum", "Ruptured corpus luteum", "Luteal phase deficiency"],
  corpus_albicans: ["Normal finding", "Calcification", "Ovarian fibrosis"],
  tube: ["Hydrosalpinx", "Salpingitis / pelvic inflammatory disease", "Tubal occlusion", "Ectopic pregnancy", "Paratubal cyst", "Previous tubal ligation / salpingectomy"],
  ligament: ["Endometriosis deposit", "Adhesions", "Paraovarian cyst", "Ovarian torsion"],
  vagina: ["Vaginitis / discharge", "Vaginal prolapse", "Atrophic change", "Vaginal septum", "Vaginal wall cyst", "Vaginal lesion (suspicious)"],
  bone: ["Pelvic fracture", "Sacroiliac pain", "Osteitis pubis", "Coccydynia", "Bone lesion (suspicious)"],
};

/** The model's keys that are not simply the structure's name. */
const CYCLE_NAMES: Record<string, string> = {
  "Ovarian tissue": "Ovary",
  isthmus: "Fallopian tube, isthmus",
  ampulla: "Fallopian tube, ampulla",
  fimbriae: "Fallopian tube, fimbriae",
  olig: "Ligament of ovary",
  ofim: "Ovarian fimbria",
  meso: "Mesosalpinx",
};
/** The structure for a key of the cycle model. */
export const cycleStructure = (key: string) => CYCLE_NAMES[key] ?? key[0].toUpperCase() + key.slice(1);

/** Drawn by its own code (cycle-model/); this names what was clicked and offers its conditions. */
export const menstrualCycle: OrganProfile = {
  ...SHARED,
  classify(meshName, extras) {
    const part = cycleChart.profile.classify(meshName, extras);
    // The lining and what grows in the ovary belong to the phase they are seen in.
    if (!part) return null;
    const key = plain(part.partKey);
    const changes = /^(endometrium|uterine_cavity)$/.test(key) || (part.layer === "ovary" && key !== "ovary");
    return changes ? part : { ...part, partKey: key };
  },
  sides: false,
  viewer: "cycle",
  organKey: "menstrual-cycle",
  subject: "the uterus and ovaries",
  layers: CYCLE_LAYERS,
  presets: [],
  defaultPreset: null,
  opacity: { layer: "bone", label: "Pelvis opacity" },
  variants: { title: "Cycle phase", chosenFrom: null, options: PHASES.map(({ key, label }) => ({ key, label, hideParts: [] })), forSex: () => "proliferative" },
  coordinateNote: "centre of the uterus",
  credit: `${HUBMAP} (lining, follicles and ligaments illustrative)`,
  conditions: ({ layer, partKey }) => [...(CYCLE_CONDITIONS[plain(partKey)] ?? CYCLE_CONDITIONS[layer] ?? []), ...GENERIC],
};

/* ------------------------------------------------------------ pregnancy */

const WEEKS = [8, 12, 20, 28, 36, 40];
const WEEK_KEYS = WEEKS.map((w) => `w${w}`);
const FETAL = WEEK_KEYS.slice(1);

const PREGNANCY_LAYERS: LayerDef[] = [
  { key: "baby", label: "Baby", color: "#e3a78f", cap: "#c97f6c", def: true },
  { key: "organs", label: "Baby’s organs", color: "#b8555a", cap: "#94383f", def: true },
  { key: "skeleton", label: "Baby’s bones", color: "#efe4cb", cap: "#cdbb95", def: true },
  { key: "placenta", label: "Placenta & cord", color: "#a33c41", cap: "#7d272c", def: true },
  { key: "womb", label: "Womb", color: "#c27a70", cap: "#a05a52", def: true },
  { key: "mother", label: "Mother’s pelvis & bladder", color: "#e8d9ba", cap: "#d3b48b", def: true },
  { key: "outline", label: "Mother’s body & amniotic sac", color: "#dcae90", cap: "#c79a7e", def: true },
];

const BABY_SKIN = ["head", "eye", "nose", "mouth", "ear", "chest", "belly", "upper arm", "forearm", "hand", "thigh", "lower leg", "foot"].map((p) => `Baby’s ${p}`);
const BABY_ORGANS = ["brain", "heart", "lungs", "liver", "stomach", "bowel", "kidneys", "bladder"].map((p) => `Baby’s ${p}`);

const pregnancyChart = chart(
  [
    ...rows("baby", ["Embryo"], ["w8"]),
    ...rows("baby", BABY_SKIN, FETAL),
    ...rows("organs", BABY_ORGANS, FETAL),
    ...rows("skeleton", ["Baby’s spine", "Baby’s ribs", "Baby’s limb bones"], FETAL),
    ...rows("placenta", ["Placenta", "Placental vessels", "Umbilical cord"], WEEK_KEYS),
    ...rows("placenta", ["Yolk sac"], ["w8"], "#efcf7a"),
    ...rows("womb", ["Myometrium (wall of the womb)", "Decidua (lining of the womb)", "Cervix"], WEEK_KEYS),
    ...rows("mother", ["Mother’s pelvis"]),
    ...rows("mother", ["Mother’s bladder"], WEEK_KEYS, "#d9a08c"),
    ...rows("outline", ["Mother’s body"], WEEK_KEYS),
    ...rows("outline", ["Amniotic sac"], WEEK_KEYS, "#cfe3ec"),
  ],
  PREGNANCY_LAYERS,
  // The womb is drawn opened from the patient's left.
  (_, layer) => layer === "womb" || layer === "outline",
);

const PREGNANCY_CONDITIONS: Record<string, string[]> = {
  embryo: ["Threatened miscarriage", "Missed miscarriage", "Bradycardia on scan", "Small for dates", "Uncertain dates", "Multiple pregnancy"],
  baby_s_head: ["Ventriculomegaly", "Neural tube defect (anencephaly / encephalocele)", "Microcephaly", "Macrocephaly", "Raised nuchal translucency / cystic hygroma", "Breech presentation", "Head not engaged"],
  baby_s_eye: ["Microphthalmia", "Hypertelorism", "Congenital cataract (suspected)", "Absent orbit"],
  baby_s_nose: ["Absent / short nasal bone", "Cleft lip", "Facial cleft"],
  baby_s_mouth: ["Cleft lip", "Cleft palate", "Micrognathia", "Macroglossia"],
  baby_s_ear: ["Low-set ears", "Microtia", "Preauricular tag"],
  baby_s_chest: ["Congenital diaphragmatic hernia", "Pleural effusion", "Small chest (skeletal dysplasia)", "Hydrops (skin oedema)"],
  baby_s_belly: ["Fetal growth restriction", "Large for dates (macrosomia)", "Omphalocele", "Gastroschisis", "Ascites", "Echogenic bowel"],
  baby: ["Short limb", "Clubfoot (talipes)", "Polydactyly / syndactyly", "Limb reduction defect", "Contracture (arthrogryposis)", "Reduced movements"],
  baby_s_brain: ["Ventriculomegaly", "Holoprosencephaly", "Agenesis of corpus callosum", "Posterior fossa anomaly", "Choroid plexus cyst", "Intracranial haemorrhage"],
  baby_s_heart: ["Ventricular septal defect", "Atrioventricular septal defect", "Hypoplastic left heart", "Tetralogy of Fallot", "Transposition of great arteries", "Fetal arrhythmia", "Pericardial effusion", "Echogenic cardiac focus"],
  baby_s_lungs: ["Lung hypoplasia", "Congenital pulmonary airway malformation", "Bronchopulmonary sequestration", "Pleural effusion", "Risk of respiratory distress (preterm)"],
  baby_s_liver: ["Hepatomegaly", "Liver calcification", "Liver herniation (diaphragmatic hernia)", "Gallstones / sludge"],
  baby_s_stomach: ["Absent stomach bubble", "Double bubble (duodenal atresia)", "Stomach in the chest", "Oesophageal atresia (suspected)"],
  baby_s_bowel: ["Echogenic bowel", "Bowel dilatation / atresia", "Meconium peritonitis", "Gastroschisis", "Omphalocele"],
  baby_s_kidneys: ["Hydronephrosis / pelviectasis", "Multicystic dysplastic kidney", "Renal agenesis", "Polycystic kidneys", "Ectopic kidney"],
  baby_s_bladder: ["Bladder outlet obstruction (posterior urethral valves)", "Megacystis", "Absent bladder filling", "Ureterocele"],
  skeleton: ["Spina bifida", "Hemivertebra / scoliosis", "Skeletal dysplasia", "Short long bones", "Fracture", "Rib anomaly"],
  placenta: ["Placenta praevia", "Low-lying placenta", "Placental abruption", "Placenta accreta spectrum", "Placental insufficiency", "Placental infarct / lakes", "Succenturiate lobe", "Molar change", "Vasa praevia"],
  placental_vessels: ["Vasa praevia", "Chorioangioma", "Abnormal Doppler flow", "Twin-to-twin transfusion"],
  umbilical_cord: ["Single umbilical artery", "Nuchal cord", "True knot", "Cord prolapse", "Velamentous insertion", "Marginal insertion", "Absent / reversed end-diastolic flow", "Cord cyst"],
  yolk_sac: ["Enlarged yolk sac", "Absent yolk sac", "Small / irregular yolk sac"],
  womb: ["Uterine fibroid in pregnancy", "Preterm contractions", "Thin caesarean scar", "Uterine rupture (suspected)", "Uterine malformation", "Overdistended uterus", "Subchorionic haematoma", "Chorioamnionitis"],
  cervix: ["Short cervix", "Cervical insufficiency", "Cervical cerclage in situ", "Preterm labour", "Cervical dilatation", "Bleeding from cervix"],
  mother_s_pelvis: ["Pelvic girdle pain", "Symphysis pubis dysfunction", "Cephalopelvic disproportion (suspected)", "Previous pelvic fracture"],
  mother_s_bladder: ["Urinary tract infection", "Asymptomatic bacteriuria", "Urinary retention", "Haematuria"],
  mother_s_body: ["Pre-eclampsia", "Gestational hypertension", "Gestational diabetes", "Hyperemesis", "Anaemia in pregnancy", "Obstetric cholestasis", "Oedema", "Antepartum haemorrhage"],
  amniotic_sac: ["Polyhydramnios", "Oligohydramnios", "Premature rupture of membranes", "Amniotic band", "Chorioamnionitis", "Meconium-stained liquor"],
};

const BABY_LAYERS = ["baby", "organs", "skeleton"];

export const pregnancy: OrganProfile = {
  ...SHARED,
  ...pregnancyChart.profile,
  organKey: "pregnancy",
  subject: "the womb",
  layers: PREGNANCY_LAYERS,
  presets: [],
  defaultPreset: null,
  // The mother's outline is only a guide to position; what lies inside is marked through it.
  opacity: { layer: "outline", label: "Mother & sac opacity", initial: 14 },
  customViews: [
    { key: "womb", label: "In the womb", title: "The womb opened from the patient's left", target: pregnancyChart.keys("Myometrium (wall of the womb)"), dir: [1, 0, 0.12], hideParts: pregnancyChart.keys("Mother’s body"), hideLayers: ["mother"] },
    { key: "baby", label: "Baby", title: "The baby alone", target: pregnancyChart.keys("Embryo", ...BABY_SKIN), dir: [1, 0, 0.3], hideLayers: ["womb", "placenta", "mother", "outline"] },
    { key: "organs", label: "Baby’s organs", title: "Organs and bones of the baby without the skin (from week 12)", target: pregnancyChart.keys("Embryo", ...BABY_ORGANS, "Baby’s spine", "Baby’s limb bones"), dir: [1, 0, 0.3], hideParts: pregnancyChart.keys(...BABY_SKIN), hideLayers: ["womb", "placenta", "mother", "outline"] },
    { key: "placenta", label: "Placenta", title: "Placenta, its vessels and the umbilical cord on the wall of the womb", target: pregnancyChart.keys("Placenta", "Umbilical cord"), dir: [1, 0, 0.12], hideLayers: [...BABY_LAYERS, "mother", "outline"] },
    { key: "cervix", label: "Cervix", title: "Cervix and lower part of the womb", target: pregnancyChart.keys("Cervix"), dir: [1, 0, 0.12], zoom: 1.4, hideLayers: ["mother", "outline"] },
  ],
  variants: { title: "Pregnancy", chosenFrom: null, options: WEEKS.map((w) => ({ key: `w${w}`, label: `${w} wk`, hideParts: pregnancyChart.others(`w${w}`) })), forSex: () => "w20", exclusive: true },
  sideOptions: (part) => (/^baby_s_(eye|ear)__/.test(part.partKey) ? ["Bilateral", "Left", "Right"] : bySide!(part)),
  coordinateNote: "mother's midline",
  credit: `${HUBMAP} (baby, womb and mother illustrative)`,
  conditions: ({ layer, partKey }) => [...(PREGNANCY_CONDITIONS[plain(partKey)] ?? PREGNANCY_CONDITIONS[layer] ?? []), ...GENERIC],
};

/* ------------------------------------------------------------ skin */

const BODIES = ["male", "female"];

const SKIN_LAYERS: LayerDef[] = [
  { key: "head", label: "Head & face", color: "#dcae90", cap: "#c98d6c", def: true },
  { key: "neck", label: "Neck", color: "#d8a789", cap: "#c98d6c", def: true },
  { key: "torso", label: "Torso & back", color: "#dbab8d", cap: "#c98d6c", def: true },
  { key: "upper", label: "Upper limbs", color: "#d9a98a", cap: "#c98d6c", def: true },
  { key: "lower", label: "Lower limbs", color: "#d6a486", cap: "#c98d6c", def: true },
  { key: "perineum", label: "Perineum", color: "#c98f78", cap: "#b9785f", def: true },
  { key: "nails", label: "Nails", color: "#eed6c8", cap: "#d9b8a6", def: true },
];

const skinChart = chart(Object.entries(SKIN_REGIONS).flatMap(([layer, names]) => rows(layer, names, BODIES)), SKIN_LAYERS);

const SKIN_COMMON = ["Atopic dermatitis", "Psoriasis", "Vitiligo", "Melanocytic nevus", "Suspicious lesion", "Ulcer", "Scar", "Rash"];
const SKIN_BY_LAYER: Record<string, string[]> = {
  head: ["Acne", "Rosacea", "Seborrhoeic dermatitis", "Melasma"],
  neck: ["Contact dermatitis", "Acanthosis nigricans", "Folliculitis"],
  torso: ["Acne", "Tinea versicolor", "Herpes zoster", "Folliculitis"],
  upper: ["Keratosis pilaris", "Contact dermatitis", "Verruca"],
  lower: ["Stasis dermatitis", "Cellulitis", "Tinea corporis"],
  perineum: ["Intertrigo", "Candidiasis", "Lichen sclerosus"],
};
/** Regions with a list of their own; the first match counts. */
const SKIN_BY_REGION: [RegExp, string[]][] = [
  [/inguinal|gluteal/, ["Intertrigo", "Tinea cruris", "Folliculitis"]],
  [/parietal|temporal|occipital/, ["Alopecia", "Scalp psoriasis", "Seborrhoeic dermatitis", "Tinea capitis"]],
  [/palm|hand|wrist/, ["Hand eczema", "Dyshidrosis", "Contact dermatitis", "Verruca"]],
  [/foot|sole|heel|hallucial|metatarsal/, ["Tinea pedis", "Plantar wart", "Callus", "Fissure"]],
];

const face = SKIN_REGIONS.head;
const hand = ["Dorsum of hand", "Palm", "Palmar surfaces of digits of hand", "Dorsal surfaces of digits of hand"];
const foot = ["Dorsum of foot", "Sole", "Heel region", "Dorsal surfaces of digits of foot"];

const skinView = (key: string, label: string, title: string, regions: readonly string[], more: Partial<CustomView>): CustomView => ({ key, label, title, target: skinChart.keys(...regions), dir: [0, 0, 1], ...more });

export const skin: OrganProfile = {
  ...SHARED,
  ...skinChart.profile,
  organKey: "skin",
  subject: "the skin",
  layersTitle: "Body regions",
  layers: SKIN_LAYERS,
  presets: [],
  defaultPreset: null,
  opacity: null,
  customViews: [
    skinView("head", "Head", "Head and face from the front", face, {}),
    skinView("hand", "Hand", "Left hand", hand, { side: "L", zoom: 1.05, dir: [0.35, 0, 1] }),
    skinView("foot", "Foot", "Left foot", foot, { side: "L", zoom: 1.05, dir: [0.6, 0.7, 1] }),
  ],
  variants: {
    title: "Body",
    options: [
      { key: "male", label: "Male", hideParts: skinChart.others("male") },
      { key: "female", label: "Female", hideParts: skinChart.others("female") },
    ],
    forSex: (sex) => (sex === "female" ? "female" : "male"),
    exclusive: true,
  },
  coordinateNote: "midline, sole level",
  credit: `${Z_ANATOMY} (female body illustrative)`,
  conditions({ layer, partKey }) {
    const region = plain(partKey);
    if (layer === "nails") return ["Onychomycosis", "Nail psoriasis", "Onycholysis", "Melanonychia", "Paronychia", "Ingrown nail", "Unspecified lesion", ...GENERIC];
    return [...(SKIN_BY_REGION.find(([r]) => r.test(region))?.[1] ?? SKIN_BY_LAYER[layer] ?? []), ...SKIN_COMMON, "Unspecified lesion", ...GENERIC];
  },
};

/* ------------------------------------------------------------ maxillofacial */

type FaceGroup = keyof typeof MAXILLOFACIAL_STRUCTURES;
const FACE_GROUPS: [FaceGroup, color: string, cap: string, label?: string][] = [
  ["Facial bones", "#e0cda9", "#d3b48b"],
  ["Upper teeth", "#f1e9d7", "#e6d09c"],
  ["Lower teeth", "#f1e9d7", "#e6d09c"],
  ["Gingiva", "#cf7672", "#b85452", "Gums"],
  ["TMJ and ligaments", "#d3c7ae", "#c4b596", "Jaw joint (TMJ) & ligaments"],
  ["Muscles of mastication", "#98382f", "#a14b40"],
  ["Muscles of facial expression", "#98382f", "#a14b40"],
  ["Tongue, floor of mouth and suprahyoid", "#a8443a", "#a14b40", "Tongue & floor of mouth"],
  ["Palate and pharynx", "#bb6260", "#9e4244", "Palate & pharynx"],
  ["Nerves", "#e2b945", "#d9b355"],
  ["Arteries", "#bd2422", "#6b0b0e"],
  ["Veins", "#3a5895", "#20305c"],
  ["Salivary glands", "#cb9763", "#bb8453"],
  ["Lymph nodes", "#8aa258", "#879d5f"],
  ["Paranasal sinuses", "#d69890", "#b9766e"],
  ["Nasal and laryngeal cartilage", "#abc2c6", "#b5cacb", "Nasal & laryngeal cartilage"],
  ["Orbit", "#98382f", "#a14b40"],
  ["Cranium", "#e0cda9", "#d3b48b"],
  ["Hyoid and cervical spine", "#e0cda9", "#d3b48b", "Hyoid & cervical spine"],
  ["Skin and ear", "#d09a78", "#d4a37e", "Skin & ear"],
];
const FACE_OVERVIEW: FaceGroup[] = ["Facial bones", "Upper teeth", "Lower teeth", "Gingiva", "TMJ and ligaments", "Cranium", "Muscles of mastication", "Nerves", "Arteries", "Veins", "Salivary glands", "Nasal and laryngeal cartilage", "Orbit", "Hyoid and cervical spine"];
const groups = (...g: FaceGroup[]) => g.map((x) => keyOf(x));
const allBut = (...g: FaceGroup[]) => FACE_GROUPS.map(([k]) => keyOf(k)).filter((k) => !groups(...g).includes(k));

const FACE_LAYERS: LayerDef[] = FACE_GROUPS.map(([g, color, cap, label]) => ({ key: keyOf(g), label: label ?? g, color, cap, def: FACE_OVERVIEW.includes(g) }));
const faceChart = chart(FACE_GROUPS.flatMap(([g]) => rows(keyOf(g), MAXILLOFACIAL_STRUCTURES[g])), FACE_LAYERS, (_, layer) => layer === "arteries" || layer === "veins");

const L = (s: string) => s.split('|').map(x => x.trim());

const jawLesions = L('Osteomyelitis|Osteoradionecrosis|Medication-related osteonecrosis (MRONJ)|Radicular cyst|Dentigerous cyst|Odontogenic keratocyst|Ameloblastoma|Odontoma|Central giant cell granuloma|Fibrous dysplasia|Ossifying fibroma|Exostosis or torus|Osteosarcoma|Metastatic lesion|Alveolar bone atrophy');
const boneGeneral = L('Undisplaced fracture|Displaced fracture|Comminuted fracture|Osteomyelitis|Fibrous dysplasia|Osteoma|Benign bone lesion|Malignant bone lesion|Congenital deformity|Post-surgical defect');

const FACE_CONDITIONS: Record<string, string[]> = {
  tooth: L('Dental caries|Reversible pulpitis|Irreversible pulpitis|Pulp necrosis|Apical periodontitis|Periapical abscess|Radicular cyst|Impacted tooth|Crown fracture|Crown-root fracture|Root fracture|Luxation|Avulsion|Root resorption|Retained root|Periodontal bone loss|Ankylosed tooth|Failed endodontic treatment|Peri-implantitis'),
  mandibleCondyle: L('Intracapsular (condylar head) fracture|Condylar neck fracture|Subcondylar fracture|Condylar dislocation|Condylar hyperplasia|Condylar hypoplasia|Idiopathic condylar resorption|Degenerative joint disease|TMJ ankylosis|Osteochondroma'),
  mandibleCoronoid: L('Coronoid fracture|Coronoid hyperplasia|Osteochondroma|Trismus from coronoid impingement'),
  mandibleRamus: ['Ramus fracture', 'Mandibular asymmetry', ...jawLesions],
  mandibleAngle: ['Angle fracture', 'Pericoronitis-related infection', ...jawLesions],
  mandibleBody: ['Body fracture', 'Mental nerve involvement', ...jawLesions],
  mandibleSymphysis: ['Symphyseal fracture', 'Parasymphyseal fracture', 'Mandibular prognathism', 'Mandibular retrognathism', ...jawLesions],
  maxilla: ['Le Fort I fracture', 'Le Fort II fracture', 'Alveolar process fracture', 'Zygomaticomaxillary complex fracture', 'Oroantral communication', 'Cleft alveolus or palate', 'Maxillary hypoplasia', 'Maxillary sinusitis', 'Nasopalatine duct cyst', ...jawLesions],
  zygoma: L('Zygomaticomaxillary complex fracture|Zygomatic arch fracture|Zygomatic body fracture|Fibrous dysplasia|Osteomyelitis|Malar hypoplasia|Post-traumatic malunion'),
  nasal: L('Nasal bone fracture|Naso-orbito-ethmoid (NOE) fracture|Septal deviation|Septal haematoma|Septal perforation|Turbinate hypertrophy|Post-traumatic nasal deformity'),
  ethmoid: L('Naso-orbito-ethmoid (NOE) fracture|Medial orbital wall fracture|Ethmoid sinusitis|Cerebrospinal fluid leak|Mucocele|Sinonasal tumour'),
  palatine: L('Cleft palate|Palatal fracture|Torus palatinus|Oroantral or oronasal fistula|Osteonecrosis|Palatal tumour with bone invasion'),
  temporalBone: L('Glenoid fossa fracture|Zygomatic arch fracture|Temporal bone fracture|Articular eminence hypertrophy|TMJ ankylosis|Mastoiditis|Elongated styloid (Eagle syndrome)'),
  cranium: ['Frontal sinus fracture', 'Skull base fracture', 'Craniosynostosis', 'Le Fort III fracture', ...boneGeneral],
  bone: boneGeneral,
  sinus: L('Acute sinusitis|Chronic sinusitis|Odontogenic sinusitis|Mucocele|Mucous retention cyst|Sinus wall fracture|Foreign body or displaced root|Fungal sinusitis|Sinonasal tumour'),
  tmjDisc: L('Disc displacement with reduction|Disc displacement without reduction|Disc perforation|Disc adhesion|Internal derangement'),
  tmjLigament: L('Capsulitis|Synovitis|TMJ hypermobility|TMJ dislocation|Ligament sprain|Ligament calcification|Joint effusion'),
  masticatory: L('Myofascial pain|Trismus|Muscle hypertrophy|Myositis|Myositis ossificans|Muscle spasm|Contusion or haematoma|Masticator space abscess|Buccal space abscess|Muscle tumour'),
  facialMuscle: L('Laceration|Weakness from facial nerve palsy|Contracture|Dystonia or spasm|Contusion or haematoma|Cleft lip muscle discontinuity|Atrophy'),
  tongue: L('Squamous cell carcinoma|Leukoplakia|Erythroplakia|Traumatic ulcer|Aphthous ulcer|Laceration|Ankyloglossia|Haemangioma|Macroglossia|Candidiasis|Lingual abscess'),
  floorMouth: L('Ludwig angina|Submandibular space abscess|Sublingual space abscess|Ranula|Dermoid cyst|Floor of mouth carcinoma|Haematoma|Muscle injury'),
  palatePharynx: L('Cleft palate|Velopharyngeal insufficiency|Peritonsillar abscess|Tonsillitis|Parapharyngeal space abscess|Retropharyngeal abscess|Squamous cell carcinoma|Obstructive sleep apnoea site|Minor salivary gland tumour|Mucosal ulcer'),
  gingiva: L('Gingivitis|Periodontitis|Periodontal abscess|Pericoronitis|Gingival recession|Gingival hyperplasia|Pyogenic granuloma|Peripheral giant cell granuloma|Epulis|Leukoplakia|Lichen planus|Squamous cell carcinoma|Laceration'),
  trigeminal: L('Trigeminal neuralgia|Neurapraxia|Axonotmesis|Neurotmesis|Paraesthesia|Anaesthesia|Dysaesthesia|Traumatic neuroma|Nerve compression|Perineural tumour spread|Schwannoma'),
  facialNerve: L('Bell palsy|Traumatic facial nerve injury|Iatrogenic facial nerve injury|Partial facial weakness|Complete facial paralysis|Nerve compression|Perineural tumour spread|Schwannoma'),
  nerve: L('Nerve palsy|Traumatic nerve injury|Iatrogenic nerve injury|Nerve compression|Neuralgia|Schwannoma|Perineural tumour spread'),
  artery: L('Active haemorrhage|Laceration|Pseudoaneurysm|Aneurysm|Arteriovenous malformation|Thrombosis or occlusion|Giant cell arteritis|Tumour encasement'),
  vein: L('Active haemorrhage|Laceration|Thrombophlebitis|Thrombosis|Venous malformation|Tumour invasion'),
  gland: L('Sialolithiasis|Acute sialadenitis|Chronic sialadenitis|Sialocele|Salivary fistula|Pleomorphic adenoma|Warthin tumour|Mucoepidermoid carcinoma|Adenoid cystic carcinoma|Sjogren syndrome involvement|Duct stricture|Duct laceration'),
  node: L('Reactive lymphadenopathy|Suppurative lymphadenitis|Tuberculous lymphadenitis|Metastatic node|Lymphoma|Node for biopsy'),
  cartilage: L('Fracture|Deviation|Haematoma|Perichondritis|Perforation|Congenital deformity|Cartilage tumour'),
  spine: L('Fracture|Dislocation|Degenerative change|Osteomyelitis|Metastatic lesion|Restricted extension (airway concern)'),
  hyoid: L('Hyoid fracture|Thyroglossal duct cyst|Hyoid position (sleep apnoea planning)|Tumour involvement'),
  orbit: L('Blowout fracture involvement|Muscle entrapment|Enophthalmos|Exophthalmos|Diplopia|Retrobulbar haemorrhage|Globe injury|Orbital cellulitis|Nasolacrimal duct injury|Dacryocystitis'),
  skin: L('Laceration|Abrasion|Haematoma|Facial swelling|Cellulitis|Draining sinus tract|Burn|Hypertrophic scar or keloid|Basal cell carcinoma|Squamous cell carcinoma|Melanoma|Sebaceous cyst|Numbness|Cleft lip')
};

/** Lists chosen by the structure's name; the first match counts. Otherwise the list of its layer. */
const FACE_BY_NAME: [RegExp, string][] = [
  [/^Tooth /, "tooth"],
  [/^Mandible, condyle/, "mandibleCondyle"],
  [/^Mandible, coronoid/, "mandibleCoronoid"],
  [/^Mandible, ramus/, "mandibleRamus"],
  [/^Mandible, angle/, "mandibleAngle"],
  [/^Mandible, body/, "mandibleBody"],
  [/^Mandible, symphysis/, "mandibleSymphysis"],
  [/^Maxilla$/, "maxilla"],
  [/^Zygomatic bone/, "zygoma"],
  [/^(Nasal bone|Vomer|Inferior nasal|Nasal septal|Major alar|Lateral process of nasal)/, "nasal"],
  [/^Ethmoid/, "ethmoid"],
  [/^Palatine bone/, "palatine"],
  [/^Temporal bone/, "temporalBone"],
  [/^Hyoid/, "hyoid"],
  [/^Tongue|glossus/, "tongue"],
  [/^Articular disc/, "tmjDisc"],
];
const FACE_BY_LAYER: Record<string, string> = {
  facial_bones: "bone", cranium: "cranium", paranasal_sinuses: "sinus", hyoid_and_cervical_spine: "spine", tmj_and_ligaments: "tmjLigament", muscles_of_mastication: "masticatory", muscles_of_facial_expression: "facialMuscle",
  tongue_floor_of_mouth_and_suprahyoid: "floorMouth", palate_and_pharynx: "palatePharynx", gingiva: "gingiva", arteries: "artery", veins: "vein", salivary_glands: "gland", lymph_nodes: "node", nasal_and_laryngeal_cartilage: "cartilage", orbit: "orbit", skin_and_ear: "skin",
};

function faceConditions(structure: string, layer: string): string[] {
  if (layer === "nerves") return FACE_CONDITIONS[/Facial|Chorda/.test(structure) ? "facialNerve" : /trigeminal|axillary|andibular|alveolar|Mental|Lingual|Buccal|mylohyoid|Ophthalmic/i.test(structure) ? "trigeminal" : "nerve"];
  return FACE_CONDITIONS[FACE_BY_NAME.find(([r]) => r.test(structure))?.[1] ?? FACE_BY_LAYER[layer]] ?? [];
}

export const maxillofacial: OrganProfile = {
  ...SHARED,
  ...faceChart.profile,
  organKey: "maxillofacial",
  subject: "the face and jaws",
  layers: FACE_LAYERS,
  presets: [
    { key: "overview", label: "Overview", layers: groups(...FACE_OVERVIEW) },
    { key: "bone", label: "Bone", layers: groups("Facial bones", "Upper teeth", "Lower teeth", "Cranium", "Hyoid and cervical spine") },
    { key: "teeth", label: "Teeth", layers: groups("Upper teeth", "Lower teeth", "Gingiva"), frame: true },
    { key: "muscles", label: "Muscles", layers: groups("Facial bones", "Upper teeth", "Lower teeth", "Cranium", "Muscles of mastication", "Muscles of facial expression", "Tongue, floor of mouth and suprahyoid", "Nasal and laryngeal cartilage", "Orbit", "Hyoid and cervical spine") },
    { key: "vessels", label: "Nerves & vessels", layers: groups("Facial bones", "Upper teeth", "Lower teeth", "Nerves", "Arteries", "Veins") },
    { key: "skin", label: "Skin", layers: FACE_GROUPS.map(([g]) => keyOf(g)) },
  ],
  defaultPreset: "overview",
  opacity: { layer: "skin_and_ear", label: "Skin opacity" },
  customViews: [
    { key: "tmj", label: "Jaw joint", title: "Left jaw joint from the side: disc, capsule, ligaments and condyle", target: faceChart.keys("Articular disc of temporomandibular joint", "Mandible, condyle"), side: "L", dir: [1, 0, 0.15], zoom: 1.6, hideLayers: allBut("Facial bones", "Cranium", "TMJ and ligaments", "Upper teeth", "Lower teeth") },
    { key: "upper", label: "Upper teeth", title: "Upper teeth from below", target: MAXILLOFACIAL_STRUCTURES["Upper teeth"].map((s) => keyOf(s)), dir: [0, -1, 0.02], hideLayers: allBut("Upper teeth") },
    { key: "lower", label: "Lower teeth", title: "Lower teeth from above", target: MAXILLOFACIAL_STRUCTURES["Lower teeth"].map((s) => keyOf(s)), dir: [0, 1, 0.02], hideLayers: allBut("Lower teeth") },
    { key: "midline", label: "Midline cut", title: "Head cut down the middle, seen from the patient's left: nose, palate, tongue and pharynx", target: faceChart.keys("Tongue", "Soft palate", "Mandible, symphysis"), dir: [1, 0, 0], zoom: 1.3, section: { axis: "x", v: 0, keep: "below" }, showLayers: groups("Tongue, floor of mouth and suprahyoid", "Palate and pharynx", "Paranasal sinuses") },
  ],
  coordinateNote: "midpoint between the jaw joints",
  credit: Z_ANATOMY,
  conditions: ({ layer, structure }) => [...faceConditions(structure, layer), ...GENERIC],
};
