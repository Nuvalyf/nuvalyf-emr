type Vec3 = { x: number; y: number; z: number };

/** What was clicked: the model's key for the structure, the organ it is on, and the place in that organ's own frame. */
export type CycleSpot = { key: string; name: string; organ: string; side: "L" | "R" | "M"; cut: boolean; mm: Vec3; normal: Vec3 };
export type CycleOrgan = "uterus" | "tubes" | "ovL" | "ovR" | "vagina" | "ligs" | "pelvis";

export function mountCycle(
  canvas: HTMLCanvasElement,
  stage: HTMLElement,
  options: { url: string; onProgress: (fraction: number) => void; onReady: () => void; onError: (message: string) => void; onFrame: () => void },
): {
  /** Names and lights up what is under the pointer. */
  pick: (e: { clientX: number; clientY: number }) => CycleSpot | null;
  unmark: () => void;
  view: (name: "Anterior" | "Posterior" | "Left" | "Right" | "Superior") => void;
  goTo: (organ: string, mm: Vec3, normal: Vec3 | null) => void;
  project: (organ: string, mm: Vec3, normal: Vec3 | null) => { x: number; y: number } | null;
  /** Cuts in the order sagittal, axial, coronal: offset in mm (o) and which side is kept (f). */
  set: (change: { vis?: Partial<Record<CycleOrgan, boolean>>; cuts?: { on: boolean; o: number; f: 1 | -1 }[]; cutB?: boolean; boneA?: number; day?: number }) => void;
  ranges: () => number[];
  pan: (on: boolean) => void;
  rotate: (on: boolean) => void;
  redraw: () => void;
  draw: () => void;
  dispose: () => void;
};
