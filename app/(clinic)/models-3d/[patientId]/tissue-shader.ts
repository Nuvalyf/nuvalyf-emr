// Tissue grain for the 3D viewer, computed from position so it adds nothing to
// the model files: kidney cortex and pyramids (also on the cut face), the fine
// vessels of the sclera and the fibres of the iris (from the approved eye page),
// lobules of the lung and of the glands (from the approved atlas pages), and the
// fine moist surface of the brain (from the approved neuro page).
export const TISSUE_KIND = { cortex: 1, pyramid: 2, sclera: 3, iris: 4, fat: 5, lung: 6, gland: 7, brain: 8 } as const;
export type TissueKind = keyof typeof TISSUE_KIND;

export const TISSUE_GLSL = `
varying vec3 vTissue;
uniform vec3 uOrigin;
uniform vec3 uAxis;
uniform float uMM;
uniform mat4 uToLocal;
float tHash(vec3 p){ p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float tNoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(tHash(i), tHash(i + vec3(1,0,0)), f.x), mix(tHash(i + vec3(0,1,0)), tHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(tHash(i + vec3(0,0,1)), tHash(i + vec3(1,0,1)), f.x), mix(tHash(i + vec3(0,1,1)), tHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
#if TISSUE == 6 || TISSUE == 7
/* How near q is to the border between two cells (1 on the border). */
float tBorder(vec3 q, float width){
  vec3 b = floor(q); float n1 = 9.0, n2 = 9.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) for (int k = -1; k <= 1; k++) {
    vec3 o = b + vec3(i, j, k);
    vec3 v = o + 0.15 + 0.7 * vec3(tHash(o), tHash(o + 9.0), tHash(o + 23.0)) - q;
    float d = dot(v, v); n2 = min(n2, max(n1, d)); n1 = min(n1, d);
  }
  return 1.0 - smoothstep(0.0, width, n2 - n1);
}
#endif
/* Colour change at p (model position), as a factor. mm is relative to the part's origin. */
vec3 tissueGrain(vec3 c, vec3 p, bool cut){
  vec3 mm = (p - uOrigin) * uMM;
#if TISSUE == 1
  float blotch = tNoise(mm * 0.16) * 0.6 + tNoise(mm * 0.55) * 0.4;
  if (!cut) return c * (0.84 + 0.3 * blotch);
  // Cut cortex: granular, with fine dark points (glomeruli).
  float dots = smoothstep(0.72, 0.9, tNoise(mm * 2.6));
  return c * (0.9 + 0.18 * blotch + 0.12 * tNoise(mm * 1.7)) * (1.0 - 0.28 * dots);
#elif TISSUE == 2
  // Pyramid: straight tubules fanning out from the papilla, darker towards the base.
  float d = length(mm);
  vec3 dir = mm / max(d, 0.001);
  float rays = tNoise(dir * 24.0) * 0.6 + tNoise(dir * 55.0 + 7.0) * 0.4;
  return c * mix(1.28, 0.86, smoothstep(1.5, 11.0, d)) * (0.72 + 0.56 * rays);
#elif TISSUE == 3
  vec3 q = mm * 0.36;
  float v = pow(1.0 - abs(2.0 * tNoise(q + tNoise(q * 2.0)) - 1.0), 14.0);
  // Vessels fade towards the cornea.
  float front = smoothstep(0.55, 0.95, dot(normalize(mm), uAxis));
  return mix(c * (0.94 + 0.1 * tNoise(q * 3.0)), vec3(0.45, 0.03, 0.02), v * 0.5 * (1.0 - 0.75 * front));
#elif TISSUE == 4
  vec3 r = mm - uAxis * dot(mm, uAxis);
  float len = length(r);
  float f = tNoise(normalize(r) * 30.0 + len * 0.22) * 0.65 + tNoise(normalize(r) * 70.0 + len * 0.4) * 0.35;
  float ring = 1.0 - 0.45 * smoothstep(4.6, 6.0, len) + 0.25 * (1.0 - smoothstep(0.3, 1.1, abs(len - 3.1)));
  return c * (0.45 + 1.1 * f) * ring;
#elif TISSUE == 6
  // Lung: lobules about 11 mm wide, spongy when cut.
  float lob = tBorder(mm * 0.087 + 0.15 * tNoise(mm * 0.23), 0.077);
  float mott = tNoise(mm * 0.12) + 0.5 * tNoise(mm * 0.47) - 0.75;
  float pores = cut ? smoothstep(0.6, 0.85, tNoise(mm * 1.5)) : 0.0;
  return c * (1.0 - 0.2 * lob) * (1.0 + 0.24 * mott) * (1.0 - 0.25 * pores);
#elif TISSUE == 7
  // Gland: small lobules.
  float lobe = tBorder(mm * 0.27 + 0.22 * tNoise(mm * 0.43), 0.12);
  return c * (1.04 - 0.16 * lobe) * (0.92 + 0.16 * tNoise(mm * 0.47));
#elif TISSUE == 8
  return c * (cut ? 0.96 + 0.08 * tNoise(mm * 0.5) : 0.84 + 0.17 * tNoise(mm * 0.12) + 0.1 * tNoise(mm * 0.25));
#else
  // Turned off the axes, so the noise lattice does not show as squares.
  vec3 q = mat3(0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6) * mm;
  return c * (0.88 + 0.14 * tNoise(q * 0.7) + 0.1 * tNoise(q * 1.9 + 5.0));
#endif
}
vec3 tissueSurface(vec3 c){ return tissueGrain(c, vTissue, false); }
#if TISSUE == 8
/* Fine relief of the brain surface. */
vec3 tissueNormal(vec3 pos, vec3 n){
  vec3 q = vTissue * uMM * 0.52;
  float h = 0.0004 * (0.5 * tNoise(q) + 0.25 * tNoise(q * 2.03 + 1.7) + 0.125 * tNoise(q * 4.1 + 9.2));
  vec3 dx = dFdx(pos), dy = dFdy(pos), r1 = cross(dy, n), r2 = cross(n, dx);
  float det = dot(dx, r1);
  return normalize(abs(det) * n - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
#endif
/* The cut face lies on the clipping plane, in front of the back face being drawn. */
vec3 tissueCap(vec3 c){
#if NUM_CLIPPING_PLANES > 0
  vec3 d = normalize(-vViewPosition);
  float t = 0.0;
  for (int i = 0; i < NUM_CLIPPING_PLANES; i++) {
    float dn = dot(d, clippingPlanes[i].xyz);
    if (dn > 1e-6) t = max(t, -clippingPlanes[i].w / dn);
  }
  vec3 world = (vec4(d * t, 0.0) * viewMatrix).xyz + cameraPosition;
  return tissueGrain(c, (uToLocal * vec4(world, 1.0)).xyz, true);
#else
  return c;
#endif
}
`;
