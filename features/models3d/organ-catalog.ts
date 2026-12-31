// The organ catalog (3D model specification v2, section 12). Each organ has
// one shared model under public/3d-models/organs/<organKey>/, used by every
// patient. Keys are technical identifiers: never rename or localise one after
// delivery, because stored points refer to them.
//
// Shared by server and client code: no imports.

export const ORGAN_KEYS = ["msk", "heart", "dentistry", "ear", "nose-tongue", "eye", "kidney", "oncology", "hepatology", "infectious-diseases", "pediatrics", "podiatry"] as const;
export type OrganKey = (typeof ORGAN_KEYS)[number];

/**
 * Organs offered in the app, in tab order. A key left out here stays valid for
 * stored data but is not shown anywhere and cannot take new points.
 */
export const SHOWN_ORGAN_KEYS: readonly OrganKey[] = ["msk", "heart", "kidney", "eye", "nose-tongue", "ear", "dentistry", "oncology", "hepatology", "infectious-diseases", "pediatrics", "podiatry"];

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
  oncology: entry("oncology", "Oncology"),
  hepatology: entry("hepatology", "Hepatology"),
  "infectious-diseases": entry("infectious-diseases", "Infectious diseases"),
  pediatrics: entry("pediatrics", "Pediatrics"),
  podiatry: entry("podiatry", "Podiatry"),
};

export function isOrganKey(value: string): value is OrganKey {
  return (ORGAN_KEYS as readonly string[]).includes(value);
}
