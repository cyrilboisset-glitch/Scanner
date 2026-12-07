/**
 * Dictionnaire de repères ArUco générés par l'application (déterministe, "v1").
 * N'est PAS compatible avec les dictionnaires standard d'OpenCV : les planches sont générées par l'appli
 * et lues par l'appli. Ne jamais modifier l'algorithme (planches déjà imprimées) : un test verrouille les codes.
 */
export interface Dictionary {
  bits: number;            // n : grille n×n
  minDistance: number;     // distance de Hamming minimale (rotations incluses)
  codes: number[];         // code de chaque id (bit i = ligne*n + colonne ; 1 = blanc)
  rotations: number[][];   // rotations[id][k] = code après k rotations de 90° horaires
  maxCorrection: number;
}

const pop = (x: number) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

/** Rotation de 90° dans le sens horaire de la grille de bits. */
export function rotateCode(code: number, n: number): number {
  let o = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if ((code >>> ((n - 1 - c) * n + r)) & 1) o |= 1 << (r * n + c);
  }
  return o >>> 0;
}

function mulberry32(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map<string, Dictionary>();

export function getDictionary(bits: 4 | 5 = 4): Dictionary {
  const key = String(bits);
  const hit = cache.get(key);
  if (hit) return hit;
  const n = bits, nb = n * n;
  const d = n === 4 ? 5 : 8;
  const maxN = n === 4 ? 30 : 90;
  const rnd = mulberry32(n === 4 ? 1 : 2);
  const codes: number[] = [];
  const rots: number[][] = [];
  for (let tries = 0; tries < 500000 && codes.length < maxN; tries++) {
    const c = Math.floor(rnd() * 2 ** nb);
    const r1 = rotateCode(c, n), r2 = rotateCode(r1, n), r3 = rotateCode(r2, n);
    const rs = [c, r1, r2, r3];
    let ok = true;
    for (let k = 1; k < 4 && ok; k++) if (pop((c ^ rs[k]) >>> 0) < d) ok = false;
    const p = pop(c);
    if (p < nb * 0.3 || p > nb * 0.7) ok = false;
    if (ok) outer: for (const o of rots) for (let a = 0; a < 4; a++) if (pop((c ^ o[a]) >>> 0) < d) { ok = false; break outer; }
    if (ok) { codes.push(c); rots.push(rs); }
  }
  const dict: Dictionary = { bits: n, minDistance: d, codes, rotations: rots, maxCorrection: Math.floor((d - 1) / 2) };
  cache.set(key, dict);
  return dict;
}

/** Cherche le code observé (n×n) dans le dictionnaire. Retourne id, rotation k (observé = rot^k(code)), erreurs. */
export function matchCode(dict: Dictionary, observed: number, maxErr = dict.maxCorrection): { id: number; rotation: number; errors: number } | null {
  let best: { id: number; rotation: number; errors: number } | null = null;
  for (let id = 0; id < dict.codes.length; id++) {
    const rs = dict.rotations[id];
    for (let k = 0; k < 4; k++) {
      const e = pop((observed ^ rs[k]) >>> 0);
      if (e <= maxErr && (!best || e < best.errors)) best = { id, rotation: k, errors: e };
    }
  }
  return best;
}

/** Grille de (bits+2)² cellules (1 = blanc), bordure noire, pour un id donné. */
export function markerGrid(dict: Dictionary, id: number): Uint8Array {
  const n = dict.bits, N = n + 2;
  const g = new Uint8Array(N * N);
  const code = dict.codes[id];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) g[(r + 1) * N + c + 1] = (code >>> (r * n + c)) & 1;
  return g;
}
