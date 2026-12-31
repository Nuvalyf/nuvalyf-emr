// The pediatrics model is stored once, in the adult shape of the atlas, and
// takes the body of the patient's recorded age when the chart opens. Every
// organ, lesion and stored point goes through the same change of shape, so a
// finding stays on the same spot at every later visit.
//
// Heights are the CDC 2000 medians for age; the proportions between them are
// illustrative. Pure functions: no three.js, no DOM.

type P = { x: number; y: number; z: number };

export type ChildShape = {
  /** Whole years, 0 (newborn) to 18. */
  age: number;
  /** Standing height (length under 2 years) in millimetres. */
  heightMm: number;
  /** Stored model position (metres) → position on this child. */
  toBody: (p: P) => P;
  /** Position on this child → stored model position. */
  toModel: (p: P) => P;
};

/** Median height in millimetres at 0, 1, ... 18 years. */
const HEIGHT = {
  male: [500, 755, 865, 950, 1022, 1089, 1154, 1218, 1279, 1335, 1386, 1435, 1491, 1561, 1638, 1699, 1735, 1753, 1762],
  female: [493, 738, 850, 939, 1008, 1077, 1147, 1215, 1276, 1329, 1380, 1440, 1512, 1572, 1604, 1619, 1625, 1629, 1631],
};

/** How far the proportions are from an adult's, per year of age. */
const CHILD = [0.81, 0.6, 0.51, 0.44, 0.39, 0.34, 0.3, 0.265, 0.23, 0.205, 0.18, 0.155, 0.134, 0.108, 0.082, 0.06, 0.043, 0.03, 0.018];

// The atlas is measured in millimetres from 855 mm above the soles.
const SOLE = 855;
const LO = -900;
const N = 1801;

const smooth = (x: number, a: number, b: number) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** Extra length and extra width of each level of the body, for the youngest shape. */
const { length: EXTRA_LENGTH, width: EXTRA_WIDTH } = (() => {
  const length = new Float64Array(N);
  const width = new Float64Array(N);
  const slope = (y: number) => (y < -20 ? -0.52 : y < 560 ? 0 : y < 632 ? 0.2 : y < 735 ? 0.72 : 1.42);
  const g = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let j = -14; j <= 14; j++) s += slope(i + LO + j);
    g[i] = s / 29;
  }
  let e = 0;
  for (let i = -LO; i < N; i++) {
    length[i] = e;
    e += g[i];
  }
  e = 0;
  for (let i = -LO; i >= 0; i--) {
    length[i] = e;
    e -= g[i];
  }
  const pts = [[-900, 0.2], [-60, 0.2], [60, 0.15], [480, 0.15], [575, 0.3], [650, 0.8], [745, 1.1], [901, 1.1]];
  for (let i = 0; i < N; i++) {
    const y = i + LO;
    let j = 0;
    while (j < pts.length - 2 && pts[j + 1][0] <= y) j++;
    width[i] = pts[j][1] + (pts[j + 1][1] - pts[j][1]) * smooth(y, pts[j][0], pts[j + 1][0]);
  }
  return { length, width };
})();

function look(table: Float64Array, y: number) {
  const f = Math.min(N - 1.001, Math.max(0, y - LO));
  const i = Math.floor(f);
  return table[i] + (table[i + 1] - table[i]) * (f - i);
}

/** The body at this age. Unknown age: 5 years; adults: the 18-year shape. */
export function childShape(sex: string, patientAge: number | null | undefined): ChildShape {
  const age = Math.min(18, Math.max(0, Math.floor(patientAge ?? 5)));
  const t = CHILD[age];
  const heightMm = sex === "male" ? HEIGHT.male[age] : sex === "female" ? HEIGHT.female[age] : (HEIGHT.male[age] + HEIGHT.female[age]) / 2;
  const belly = (x: number, y: number) => Math.exp(-(((y - 190) / 88) ** 2)) * (1 - smooth(Math.abs(x), 70, 150));
  // Shorter arms: the lift starts outside the hips, which are wider than the waist.
  const level = (x: number, y: number) => {
    const extra = look(EXTRA_LENGTH, y);
    if (y >= 440) return y + t * extra;
    const a = 151 + 36 * (1 - smooth(y, 130, 330));
    return y + t * (extra + smooth(Math.abs(x), a, a + 48) * (440 - y) * 0.23);
  };
  const sole = level(0, -SOLE);
  const size = heightMm / (level(0, 858) - sole);

  return {
    age,
    heightMm,
    toBody(p) {
      const x = p.x * 1000;
      const y = p.y * 1000 - SOLE;
      const z = p.z * 1000;
      const k = 1 + t * look(EXTRA_WIDTH, y);
      return { x: (x * k * size) / 1000, y: ((level(x, y) - sole) * size) / 1000, z: ((z > 0 ? z * k * (1 + 0.34 * t * belly(x, y)) : z * k) * size) / 1000 };
    },
    toModel(p) {
      const X = (p.x * 1000) / size;
      const W = (p.y * 1000) / size + sole;
      const Z = (p.z * 1000) / size;
      let a = LO;
      let b = -LO;
      let y = 0;
      let k = 1;
      for (let i = 0; i < 40; i++) {
        y = (a + b) / 2;
        k = 1 + t * look(EXTRA_WIDTH, y);
        if (level(X / k, y) < W) a = y;
        else b = y;
      }
      const x = X / k;
      return { x: x / 1000, y: (y + SOLE) / 1000, z: (Z > 0 ? Z / k / (1 + 0.34 * t * belly(x, y)) : Z / k) / 1000 };
    },
  };
}

/** "5 years", "1 year", "newborn". */
export function ageText(age: number): string {
  return age === 0 ? "newborn" : `${age} year${age === 1 ? "" : "s"}`;
}
