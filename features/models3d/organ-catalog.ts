// The organ catalog (3D model specification v2, section 12). Each organ has
// one shared model under public/3d-models/organs/<organKey>/, used by every
// patient. Keys are technical identifiers: never rename or localise one after
// delivery, because stored points refer to them.
//
// Shared by server and client code: no imports.

export const ORGAN_KEYS = ["msk", "heart", "dentistry", "ear", "nose-tongue", "eye"] as const;
export type OrganKey = (typeof ORGAN_KEYS)[number];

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
};

export function isOrganKey(value: string): value is OrganKey {
  return (ORGAN_KEYS as readonly string[]).includes(value);
}
