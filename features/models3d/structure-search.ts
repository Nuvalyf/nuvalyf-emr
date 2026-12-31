// Search over the layers, regions and structures of an organ model (Layers
// tab). Doctors type names, abbreviations (ACL, SVC, TMJ) or either spelling
// (coeliac / celiac). Pure functions: shared by the panel and the tests.
import type { StructureDef } from "./organ-profiles";

/** What doctors type → words of the names used in the models. */
export const SEARCH_ALIASES: Record<string, string[]> = {
  // Knee, ankle, hip
  acl: ["anterior cruciate"], pcl: ["posterior cruciate"], mcl: ["tibial collateral"], lcl: ["fibular collateral"],
  atfl: ["anterior talofibular"], ptfl: ["posterior talofibular"], cfl: ["calcaneofibular"], aitfl: ["anterior tibiofibular"], pitfl: ["posterior tibiofibular"],
  achilles: ["calcaneal tendon"], "plantar fascia": ["plantar aponeurosis"], "spring ligament": ["plantar calcaneonavicular"], itb: ["iliotibial"],
  meniscus: ["meniscus", "meniscotibial"], kneecap: ["patella"], heel: ["calcane"], "baker cyst": ["semimembranosus bursa", "gastrocnemius muscle"], "pes anserine": ["anserine"],
  hamstring: ["biceps femoris", "semitendinosus", "semimembranosus"], hamstrings: ["biceps femoris", "semitendinosus", "semimembranosus"],
  quadriceps: ["rectus femoris", "vastus"], quads: ["rectus femoris", "vastus"], calf: ["gastrocnemius", "soleus"], shin: ["tibia"],
  // Shoulder, elbow, hand
  "rotator cuff": ["supraspinatus", "infraspinatus", "subscapularis", "teres minor"], collarbone: ["clavicle"], "shoulder blade": ["scapula"],
  "ac joint": ["acromioclavicular"], ucl: ["ulnar collateral"], rcl: ["radial collateral"], tfcc: ["articular disc of distal radio ulnar"], sl: ["scapholunate"],
  "carpal tunnel": ["flexor retinaculum of wrist", "flexor retinaculum of hand"], "de quervain": ["abductor pollicis longus"], knuckle: ["metacarpophalangeal"], mcp: ["metacarpophalangeal"], mtp: ["metatarsophalangeal"], pip: ["proximal interphalangeal"], dip: ["distal interphalangeal"],
  // Spine, pelvis, jaw
  tmj: ["temporomandibular"], "si joint": ["sacro iliac"], sij: ["sacro iliac"], sacroiliac: ["sacro iliac"], all: ["anterior longitudinal ligament"], pll: ["posterior longitudinal ligament"], tailbone: ["coccyx"], jaw: ["mandible", "maxilla", "temporomandibular"], breastbone: ["sternum"],
  "iliac crest": ["hip bone"], pelvis: ["hip bone", "sacrum", "pelvis"],
  // Heart and vessels
  lad: ["anterior interventricular"], lcx: ["circumflex artery"], rca: ["right coronary artery"], lca: ["left coronary artery"], lv: ["left ventricle"], rv: ["right ventricle"], la: ["left atrium"], ra: ["right atrium"],
  svc: ["superior vena cava"], ivc: ["inferior vena cava"], mitral: ["left atrioventricular"], tricuspid: ["right atrioventricular"], "aortic valve": ["coronary leaflet"], "portal vein": ["hepatic portal"],
  // Lymph nodes
  virchow: ["supraclavicular"], cloquet: ["proximal deep inguinal"], armpit: ["axillary"], groin: ["inguinal", "lacunar"], "para aortic": ["aortic nodes", "lumbar nodes"], retroperitoneal: ["aortic nodes", "caval nodes", "lumbar nodes"],
  "tonsillar node": ["jugulodigastric"], hilar: ["intrapulmonary", "tracheobronchial"], subcarinal: ["inferior tracheobronchial"], mediastinal: ["paratracheal thoracic", "tracheobronchial", "brachiocephalic", "pericardial", "oesophageal"], mesenteric: ["mesenteric"],
  windpipe: ["trachea"], "voice box": ["thyroid cartilage", "cricoid", "arytenoid", "epiglottis"],
};

/** Lower case, one spelling (oe / ae → e), words separated by single spaces. */
export function normalise(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[oa]e/g, "e").replace(/[^a-z0-9]+/g, " ").trim();
}

const ALIASES = new Map(Object.entries(SEARCH_ALIASES).map(([k, v]) => [normalise(k), v.map(normalise)]));

/** Every word typed must start a word of the name; longer ones (4+ letters) may also sit inside one. */
function has(text: string, query: string): boolean {
  const padded = ` ${text}`;
  const joined = text.replace(/ /g, "");
  return query.split(" ").every((w) => padded.includes(` ${w}`) || (w.length >= 4 && padded.includes(w)) || (w.length >= 6 && joined.includes(w)));
}

/** True when a name answers what was typed. An empty query matches everything. */
export function matchesSearch(name: string, query: string): boolean {
  const q = normalise(query);
  if (!q) return true;
  const text = normalise(name);
  return has(text, q) || (ALIASES.get(q)?.some((a) => has(text, a)) ?? false);
}

/** Structures whose own name matches, or whose group or layer does ("knee", "bursae"). */
export function searchStructures(items: StructureDef[], query: string, names: { group: (key: string) => string; layer: (key: string) => string }): StructureDef[] {
  if (!normalise(query)) return items;
  return items.filter((i) => matchesSearch(i.label, query) || matchesSearch(names.group(i.group), query) || (!!i.layer && matchesSearch(names.layer(i.layer), query)));
}
