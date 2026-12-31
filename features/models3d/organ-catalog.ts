// The organ catalog (3D model specification v2, section 12). Each organ has
// one shared model under public/3d-models/organs/<organKey>/, used by every
// patient. Keys are technical identifiers: never rename or localise one after
// delivery, because stored points refer to them.
//
// Shared by server and client code: no imports.

export const ORGAN_KEYS = ["msk", "heart", "dentistry", "ear", "nose-tongue", "eye", "kidney", "endocrine", "neuro", "male-reproductive", "menstrual-cycle", "maxillofacial", "skin", "pregnancy"] as const;
export type OrganKey = (typeof ORGAN_KEYS)[number];

/**
 * Organs offered in the app, in tab order. A key left out here stays valid for
 * stored data but is not shown anywhere and cannot take new points.
 */
export const SHOWN_ORGAN_KEYS: readonly OrganKey[] = ["msk", "neuro", "heart", "kidney", "endocrine", "eye", "nose-tongue", "ear", "dentistry", "maxillofacial", "skin", "male-reproductive", "menstrual-cycle", "pregnancy"];

export function isShownOrganKey(value: string): value is OrganKey {
  return (SHOWN_ORGAN_KEYS as readonly string[]).includes(value);
}

export type OrganEntry = {
  organKey: OrganKey;
  displayName: string;
  modelFile: string;
  previewFile: string;
  metadataFile: string;
};

function entry(organKey: OrganKey, displayName: string): OrganEntry {
  const base = `/3d-models/organs/${organKey}`;
  return {
    organKey,
    displayName,
    modelFile: `${base}/model.glb`,
    previewFile: `${base}/preview.png`,
    metadataFile: `${base}/model-metadata.txt`,
  };
}

export const ORGAN_CATALOG: Record<OrganKey, OrganEntry> = {
  msk: entry("msk", "Musculoskeletal"),
  heart: entry("heart", "Heart"),
  dentistry: entry("dentistry", "Dentistry"),
  ear: entry("ear", "Ear"),
  "nose-tongue": entry("nose-tongue", "ENT (nose & throat)"),
  eye: entry("eye", "Eye"),
  kidney: entry("kidney", "Kidney & urinary tract"),
  endocrine: entry("endocrine", "Endocrine glands"),
  neuro: entry("neuro", "Brain & nerves"),
  "male-reproductive": entry("male-reproductive", "Male reproductive"),
  // Drawn by its own code (cycle-model/) from the chart page's data file.
  "menstrual-cycle": { ...entry("menstrual-cycle", "Menstrual cycle"), modelFile: "/3d-models/organs/menstrual-cycle/model.json" },
  maxillofacial: entry("maxillofacial", "Maxillofacial"),
  skin: entry("skin", "Skin"),
  pregnancy: entry("pregnancy", "Pregnancy"),
};

export function isOrganKey(value: string): value is OrganKey {
  return (ORGAN_KEYS as readonly string[]).includes(value);
}
