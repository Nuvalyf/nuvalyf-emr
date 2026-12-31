// Profiles of the condition models: Oncology, Hepatology, Infectious diseases,
// Pediatrics and Podiatry. Besides the healthy anatomy, their model files hold every
// stage of a list of conditions; the Conditions tab of the shared viewer shows
// one stage at a time.
//
// The structures, conditions, stages and wording are in condition-models/*.json,
// written together with the model file by scripts/models3d/build-condition-model.mjs
// (podiatry: build-podiatry-model.mjs).
import hepatologyData from "./condition-models/hepatology.json";
import infectionData from "./condition-models/infectious-diseases.json";
import oncologyData from "./condition-models/oncology.json";
import pediatricsData from "./condition-models/pediatrics.json";
import podiatryData from "./condition-models/podiatry.json";
import type { CustomView, LayerDef, OrganProfile, Side } from "./organ-profiles";

export type SceneStage = {
  label: string;
  /** Camera: centre and size of what to frame, in model millimetres, and the direction to look from. */
  view: { at: number[]; size: number[]; dir: number[] };
  /** Where the "Cut open" section goes, in model millimetres. */
  cut: { x?: number; y?: number; z?: number };
  /** This stage is best seen inside: it opens already cut. */
  opens?: boolean;
  /** The diagnosis of this stage, where the stages differ in it. */
  dx?: string;
  /** Explanation for the patient, where the one of the condition does not fit this stage. */
  plain?: string;
  /** The normal shape, shown to compare: no disease in this picture. */
  normal?: boolean;
};

/** One condition with its stages. */
export type ConditionScene = {
  key: string;
  name: string;
  group: string;
  about: string;
  note?: string;
  /** Source of the medical text. */
  url?: string;
  /** Usual ages. */
  usual?: string;
  /** What the pictures are called: Stage, Step, Grade, Type, Picture. */
  word: string;
  /** The stage it opens with (1-based). */
  start: number;
  sex?: string;
  /** Diagnoses offered when a finding is marked on it. */
  conditions: string[];
  /** Title and explanation for the patient. */
  plain: string[];
  /** What usually helps, for the patient. */
  help?: string[];
  stages: SceneStage[];
};

type PartEntry = { label: string; layer: string; conditions: string[]; sex?: string };
type ConditionData = { parts: Record<string, PartEntry>; scenes: ConditionScene[] };

const DISEASE: LayerDef = { key: "disease", label: "Disease", color: "#d9a441", cap: "#c98f35", def: true };
const layer = (key: string, label: string, color: string, def = true, cap = color): LayerDef => ({ key, label, color, cap, def });

const ORGAN_LAYERS: LayerDef[] = [
  layer("organ", "Organs", "#c98374"),
  layer("nerve", "Brain & nerves", "#dcbba6"),
  layer("vessel", "Heart & vessels", "#c8473f"),
  layer("node", "Lymph nodes", "#8fae5d"),
  layer("bone", "Bones", "#e6dcc3"),
  layer("skin", "Skin", "#d9a588", false),
];

const BODY_LAYERS: LayerDef[] = [
  layer("brain", "Brain & spinal cord", "#dca6a0"),
  layer("ent", "Throat & sinuses", "#ec9c84"),
  layer("air", "Airways", "#ebc398"),
  layer("lung", "Lungs", "#d37f79"),
  layer("pleura", "Lining of the lungs", "#74bcca", false),
  layer("heart", "Heart", "#ad4746"),
  layer("valve", "Heart valves", "#f2c78b"),
  layer("spleen", "Spleen & thymus", "#9e5277"),
  layer("gi", "Digestive tract", "#da906f"),
  layer("liver", "Liver & bile ducts", "#a34d46"),
  layer("renal", "Kidneys & ureters", "#c95844"),
  layer("bladder", "Bladder", "#de8e76"),
  layer("pelvis", "Reproductive organs", "#db98a9"),
  layer("nodes", "Lymph nodes", "#62d2a6"),
  layer("frame", "Bones", "#e2cda7"),
  layer("joint", "Joints & discs", "#8bbfd0"),
  layer("skin", "Skin", "#d9a588", false),
];

const FOOT_LAYERS: LayerDef[] = [
  layer("bone", "Bones", "#dcc99c", true, "#d2b987"),
  layer("joint", "Ligaments", "#cfcdb6"),
  layer("tendon", "Tendons & fascia", "#e2d6b8"),
  layer("muscle", "Muscles", "#a2433b"),
  layer("vessel", "Arteries & veins", "#c0261f"),
  layer("nerve", "Nerves", "#e5c546"),
  layer("nail", "Nails", "#dcab98"),
  layer("capsule", "Joint capsules", "#a9bdb9", false),
  layer("bursa", "Bursae", "#8fb9c4", false),
  layer("skin", "Skin", "#d9a17e", false),
];

const VIEWS: OrganProfile["views"] = [
  { key: "front", label: "Anterior" },
  { key: "back", label: "Posterior" },
  { key: "left", label: "Left" },
  { key: "right", label: "Right" },
  { key: "top", label: "Superior" },
];

const SIDE_SUFFIX: Record<Side, string> = { L: " (Left)", R: " (Right)", M: "" };

type Setup = Pick<OrganProfile, "organKey" | "subject" | "credit"> & { data: ConditionData; layers: LayerDef[]; views: CustomView[]; sexes: boolean; childShape?: boolean; /** The model is one foot and its mirror image. */ feet?: boolean };

/** Structures of the right foot: the same as the left ones, under their own keys. */
export const RIGHT = "right_";

function conditionProfile({ data, layers, views, sexes, feet, ...own }: Setup): OrganProfile {
  const { scenes } = data;
  const mirrored = (keys: string[]) => (feet ? [...keys, ...keys.map((k) => RIGHT + k)] : keys);
  const parts: Record<string, PartEntry> = feet ? { ...data.parts, ...Object.fromEntries(Object.entries(data.parts).map(([k, p]) => [RIGHT + k, p])) } : data.parts;
  const used = new Set(Object.values(parts).map((p) => p.layer));
  const all = [...layers.filter((l) => used.has(l.key)), DISEASE];
  const ofOther = (sex: string) => Object.keys(parts).filter((k) => parts[k].sex && parts[k].sex !== sex);
  return {
    ...own,
    draco: true,
    layersTitle: "Visible tissue",
    layers: all,
    presets: [],
    defaultPreset: null,
    regionsTitle: "",
    regions: [],
    sides: true,
    opacity: used.has("skin") ? { layer: "skin", label: "Skin opacity" } : null,
    views: VIEWS,
    customViews: views.map((v) => ({ ...v, target: mirrored(v.target), hideParts: v.hideParts && mirrored(v.hideParts) })),
    structures: {
      title: "Structures",
      groups: all.filter((l) => l !== DISEASE).map((l) => ({ key: l.key, label: l.label })),
      items: Object.entries(parts)
        .filter(([, p]) => p.layer !== DISEASE.key)
        .map(([key, p]) => ({ key, label: p.label, group: p.layer, color: all.find((l) => l.key === p.layer)?.color })),
    },
    scenes,
    variants: sexes
      ? {
          title: "Body",
          options: [
            { key: "male", label: "Male", hideParts: ofOther("male") },
            { key: "female", label: "Female", hideParts: ofOther("female") },
          ],
          forSex: (sex) => (sex === "female" ? "female" : "male"),
        }
      : feet
        ? {
            title: "Foot",
            hint: "The foot shown. Findings are recorded on this side.",
            options: [
              { key: "right", label: "Right foot", hideParts: Object.keys(parts).filter((k) => !k.startsWith(RIGHT)), mirror: true },
              { key: "left", label: "Left foot", hideParts: Object.keys(parts).filter((k) => k.startsWith(RIGHT)) },
            ],
            forSex: () => "left",
            exclusive: true,
          }
        : undefined,
    homeDir: feet ? [0.75, 0.5, 0.7] : undefined,
    // The click decides; a lesion on the midline can still be given a side.
    sideOptions: ({ side }) => (feet ? [side === "R" ? "Right" : "Left", "Bilateral"] : side === "M" ? ["Midline", "Left", "Right", "Bilateral"] : side === "L" ? ["Left", "Right", "Bilateral"] : ["Right", "Left", "Bilateral"]),
    keepMaterials: true,
    sectionHints: { x: "left ↔ right", y: "head ↔ feet", z: "front ↔ back" },
    mmPerUnit: 1000,
    coordinateNote: "midline, sole level",
    solidCut: true,
    orientation: { left: 1, ant: 1 },
    ground: false,
    classify(_meshName, extras) {
      const partKey = (feet && extras.side === "R" ? RIGHT : "") + String(extras.part ?? "");
      const part = parts[partKey];
      if (!part) return null;
      const side = (["L", "R"].includes(extras.side as string) ? extras.side : "M") as Side;
      const structure = String(extras.structure ?? part.label);
      return {
        structure,
        label: structure + SIDE_SUFFIX[side],
        side,
        layer: String(extras.layer),
        region: null,
        partKey,
        cap: typeof extras.cap === "string" ? extras.cap : undefined,
        hollow: typeof extras.cap !== "string",
        lesion: extras.lesion === true,
        scenes: extras.in as Record<string, number> | undefined,
      };
    },
    conditions: ({ partKey, region }) => {
      const own = parts[partKey]?.conditions ?? [];
      // Marked on a picture ("hcc/3"): that condition's diagnoses first, where they fit the structure.
      const scene = scenes.find((s) => region.startsWith(`${s.key}/`));
      const stage = scene?.stages[Number(region.split("/")[1]) - 1];
      const shown = [...(stage?.dx ? [stage.dx] : []), ...(scene?.conditions ?? [])];
      return [...new Set([...shown.filter((c) => own.includes(c)), ...own, "Pain / tenderness", "Post-operative follow-up"])];
    },
  };
}

const view = (key: string, label: string, title: string, target: string[], more: Partial<CustomView> = {}): CustomView => ({ key, label, title, target, dir: [0, 0, 1], zoom: 0.9, ...more });

export const oncology = conditionProfile({
  organKey: "oncology",
  subject: "the body",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0 (breasts and tumours illustrative)",
  data: oncologyData as ConditionData,
  layers: ORGAN_LAYERS,
  sexes: true,
  views: [
    view("head", "Head & neck", "Brain, mouth, throat and thyroid", ["cerebral_cortex", "thyroid"], { dir: [0.7, 0.1, 1], hideLayers: ["bone"] }),
    view("chest", "Chest", "Lungs, airways and heart, ribs hidden", ["lungs"], { hideLayers: ["bone"] }),
    view("abdomen", "Abdomen", "Digestive organs, ribs hidden", ["liver", "colon"], { hideLayers: ["bone"] }),
    view("pelvis", "Pelvis", "Bladder and reproductive organs, bowel hidden", ["pelvis"], { hideParts: ["small_intestine", "colon"] }),
    view("skin", "Skin", "The whole skin surface", [], { showLayers: ["skin"] }),
  ],
});

export const hepatology = conditionProfile({
  organKey: "hepatology",
  subject: "the liver",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0 (vessels in the liver and disease illustrative)",
  data: hepatologyData as ConditionData,
  layers: ORGAN_LAYERS,
  sexes: false,
  views: [
    view("liver", "Liver", "The liver from the front, ribs hidden", ["liver"], { hideLayers: ["bone"], hideParts: ["heart", "lungs"] }),
    view("vessels", "Vessels & bile ducts", "Portal vein, hepatic veins, artery and bile ducts, liver hidden", ["liver_vessels_bile_ducts"], { hideLayers: ["bone"], hideParts: ["liver", "heart", "lungs", "stomach", "colon", "small_intestine"] }),
    view("gallbladder", "Gallbladder", "Gallbladder, bile ducts and pancreas from below", ["gallbladder_bile_ducts"], { dir: [-0.1, -0.5, 1], hideLayers: ["bone"], hideParts: ["colon", "small_intestine", "stomach"] }),
    view("spleen", "Spleen", "Spleen and its vein, from the left", ["spleen"], { dir: [1, 0.1, 0.4], hideLayers: ["bone"], hideParts: ["lungs"] }),
  ],
});

const bodyViews = (extra: CustomView[]) => [
  view("brain", "Brain", "Brain with the skull hidden", ["cerebral_cortex"], { dir: [0.8, 0.2, 1], hideLayers: ["frame"] }),
  view("throat", "Throat", "Tonsils, throat and sinuses", ["tonsil", "pharynx"], { hideLayers: ["frame", "brain"], zoom: 1.3 }),
  view("chest", "Chest", "Lungs, airways and heart, ribs hidden", ["inferior_lobe_of_left_lung", "superior_lobe_of_right_lung"], { hideLayers: ["frame"] }),
  view("abdomen", "Abdomen", "Digestive organs, ribs hidden", ["liver", "colon"], { hideLayers: ["frame"] }),
  view("urinary", "Kidneys & bladder", "Kidneys, ureters and bladder", ["kidney", "urinary_bladder"], { hideLayers: ["frame", "gi", "liver", "spleen"] }),
  view("bones", "Bones", "Skeleton and joints", [], { hideLayers: ["brain", "ent", "air", "lung", "heart", "valve", "spleen", "gi", "liver", "renal", "bladder", "pelvis", "nodes"] }),
  view("skin", "Skin", "The whole skin surface", [], { showLayers: ["skin"] }),
  ...extra,
];

export const infectiousDiseases = conditionProfile({
  organKey: "infectious-diseases",
  subject: "the body",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0 (female pelvic organs and infections illustrative)",
  data: infectionData as ConditionData,
  layers: BODY_LAYERS,
  sexes: true,
  views: bodyViews([]),
});

export const pediatrics = conditionProfile({
  organKey: "pediatrics",
  subject: "the child's body",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0, shaped to the child's age (CDC median height; illustrative)",
  data: pediatricsData as ConditionData,
  layers: BODY_LAYERS,
  sexes: true,
  views: bodyViews([]),
  childShape: true,
});

export const podiatry = conditionProfile({
  organKey: "podiatry",
  subject: "the foot",
  credit: "Anatomy: Z-Anatomy / BodyParts3D · CC BY-SA 4.0 (skin, nails and conditions illustrative)",
  data: podiatryData as ConditionData,
  layers: FOOT_LAYERS,
  sexes: false,
  feet: true,
  views: [
    view("inner", "Inner side", "The arch, from the inner side of the foot", [], { dir: [-1, 0.15, 0.1] }),
    view("outer", "Outer side", "The outer ankle and edge of the foot", [], { dir: [1, 0.15, 0.1] }),
    view("sole", "Sole", "The sole from below", ["plantar_fascia"], { dir: [0.05, -1, 0.1], zoom: 1.35 }),
    view("bones", "Bones", "Bones and ligaments only", [], { dir: [0.75, 0.5, 0.7], hideLayers: ["tendon", "muscle", "vessel", "nerve"] }),
    view("vessels", "Vessels & nerves", "Arteries, veins and nerves on the bones", [], { dir: [0.4, 0.8, 0.7], hideLayers: ["tendon", "muscle"] }),
    view("skin", "Skin", "The whole foot with its skin", [], { dir: [0.75, 0.5, 0.7], showLayers: ["skin"] }),
  ],
});

/** The picture on screen in words, for the PDF; null when it does not exist. */
export function sceneText(scenes: ConditionScene[] | undefined, key: string, stage: number): { caption: string; plain: string; help?: string[] } | null {
  const s = scenes?.find((x) => x.key === key);
  const st = s?.stages[stage - 1];
  return s && st ? { caption: `${s.name} · ${s.word} ${stage}: ${st.label}`, plain: st.plain ?? s.plain[1], ...(s.help && !st.normal ? { help: s.help } : {}) } : null;
}
