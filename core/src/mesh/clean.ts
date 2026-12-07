import type { TriMesh } from './mesh';
import { meshVolume } from './mesh';

/** Soude les sommets confondus (tolérance mm), retire les triangles dégénérés et dupliqués. */
export function weldMesh(m: TriMesh, tol = 1e-4): TriMesh {
  const P = m.positions, T = m.indices;
  const nV = P.length / 3;
  const map = new Int32Array(nV);
  const cell = tol > 0 ? tol : 1e-9;
  const hash = new Map<string, number>();
  const outPos: number[] = [];
  for (let i = 0; i < nV; i++) {
    const kx = Math.round(P[3 * i] / cell), ky = Math.round(P[3 * i + 1] / cell), kz = Math.round(P[3 * i + 2] / cell);
    const key = kx + ',' + ky + ',' + kz;
    let id = hash.get(key);
    if (id === undefined) { id = outPos.length / 3; hash.set(key, id); outPos.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]); }
    map[i] = id;
  }
  const seen = new Set<string>();
  const outIdx: number[] = [];
  for (let i = 0; i < T.length; i += 3) {
    const a = map[T[i]], b = map[T[i + 1]], c = map[T[i + 2]];
    if (a === b || b === c || a === c) continue;
    const key = [a, b, c].sort((x, y) => x - y).join(',');
    if (seen.has(key)) continue; // triangle dupliqué (ou face double)
    seen.add(key);
    outIdx.push(a, b, c);
  }
  return { positions: Float32Array.from(outPos), indices: Uint32Array.from(outIdx) };
}

function find(p: Int32Array, a: number) { while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; }

/** Composantes connexes (par sommets partagés) : retourne l'étiquette de chaque triangle et les tailles. */
export function triangleComponents(m: TriMesh): { label: Int32Array; sizes: number[]; areas: number[] } {
  const nV = m.positions.length / 3, nT = m.indices.length / 3;
  const parent = Int32Array.from({ length: nV }, (_, i) => i);
  for (let t = 0; t < nT; t++) {
    const a = find(parent, m.indices[3 * t]), b = find(parent, m.indices[3 * t + 1]), c = find(parent, m.indices[3 * t + 2]);
    if (a !== b) parent[b] = a;
    const a2 = find(parent, a), c2 = find(parent, c);
    if (a2 !== c2) parent[c2] = a2;
  }
  const ids = new Map<number, number>();
  const label = new Int32Array(nT);
  const sizes: number[] = [], areas: number[] = [];
  const P = m.positions;
  for (let t = 0; t < nT; t++) {
    const r = find(parent, m.indices[3 * t]);
    let id = ids.get(r);
    if (id === undefined) { id = sizes.length; ids.set(r, id); sizes.push(0); areas.push(0); }
    label[t] = id; sizes[id]++;
    const a = m.indices[3 * t] * 3, b = m.indices[3 * t + 1] * 3, c = m.indices[3 * t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    areas[id] += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return { label, sizes, areas };
}

/** Compacte : retire les sommets inutilisés. */
export function compactMesh(m: TriMesh): TriMesh {
  const nV = m.positions.length / 3;
  const map = new Int32Array(nV).fill(-1);
  const pos: number[] = [];
  const idx = new Uint32Array(m.indices.length);
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i];
    if (map[v] < 0) { map[v] = pos.length / 3; pos.push(m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]); }
    idx[i] = map[v];
  }
  return { positions: Float32Array.from(pos), indices: idx };
}

/** Garde la plus grande composante (par surface). */
export function largestComponent(m: TriMesh): { mesh: TriMesh; removed: number; components: number } {
  const { label, areas } = triangleComponents(m);
  if (areas.length <= 1) return { mesh: m, removed: 0, components: areas.length };
  let best = 0; for (let i = 1; i < areas.length; i++) if (areas[i] > areas[best]) best = i;
  const idx: number[] = [];
  for (let t = 0; t < label.length; t++) if (label[t] === best) idx.push(m.indices[3 * t], m.indices[3 * t + 1], m.indices[3 * t + 2]);
  return { mesh: compactMesh({ positions: m.positions, indices: Uint32Array.from(idx) }), removed: areas.length - 1, components: areas.length };
}

export interface MeshHealth {
  vertices: number; triangles: number;
  boundaryEdges: number; nonManifoldEdges: number; inconsistentEdges: number;
  degenerateTriangles: number; components: number;
  volume: number; area: number;
  watertight: boolean;   // étanche : aucune arête libre, aucune arête non-manifold, orientation cohérente
  genus: number | null;
  summary: string[];
}
export function meshHealth(m: TriMesh): MeshHealth {
  const T = m.indices, P = m.positions, nT = T.length / 3;
  const edges = new Map<number, number>(); // clé orientée : a*N+b
  const N = P.length / 3;
  let degenerate = 0, area = 0;
  for (let t = 0; t < nT; t++) {
    const a = T[3 * t], b = T[3 * t + 1], c = T[3 * t + 2];
    const A = a * 3, B = b * 3, C = c * 3;
    const ux = P[B] - P[A], uy = P[B + 1] - P[A + 1], uz = P[B + 2] - P[A + 2], vx = P[C] - P[A], vy = P[C + 1] - P[A + 1], vz = P[C + 2] - P[A + 2];
    const ar = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    area += ar;
    if (ar < 1e-10 || a === b || b === c || a === c) degenerate++;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) { const k = p * N + q; edges.set(k, (edges.get(k) ?? 0) + 1); }
  }
  let boundary = 0, nonManifold = 0, inconsistent = 0, nEdges = 0;
  const seen = new Set<number>();
  for (const [k, cnt] of edges) {
    const p = Math.floor(k / N), q = k - p * N;
    const rk = q * N + p;
    const key = p < q ? k : rk;
    if (seen.has(key)) continue;
    seen.add(key);
    nEdges++;
    const fwd = edges.get(k) ?? 0, bwd = edges.get(rk) ?? 0;
    if (fwd + bwd === 1) boundary++;
    else if (fwd + bwd > 2) nonManifold++;
    else if (fwd !== 1 || bwd !== 1) inconsistent++;
    void cnt;
  }
  const { sizes } = triangleComponents(m);
  const vol = meshVolume(m);
  const usedV = new Set<number>(); for (let i = 0; i < T.length; i++) usedV.add(T[i]);
  const chi = usedV.size - nEdges + nT;
  const watertight = boundary === 0 && nonManifold === 0 && inconsistent === 0 && nT > 0;
  const genus = watertight && sizes.length === 1 ? Math.round((2 - chi) / 2) : null;
  const summary: string[] = [];
  summary.push(watertight ? 'Maillage étanche (fermé, manifold, orientation cohérente).' : 'Maillage NON étanche.');
  if (boundary) summary.push(`${boundary} arête(s) libre(s) (trous).`);
  if (nonManifold) summary.push(`${nonManifold} arête(s) non-manifold.`);
  if (inconsistent) summary.push(`${inconsistent} arête(s) d'orientation incohérente.`);
  if (degenerate) summary.push(`${degenerate} triangle(s) dégénéré(s).`);
  if (sizes.length > 1) summary.push(`${sizes.length} composantes séparées.`);
  if (vol < 0) summary.push('Volume négatif : normales inversées.');
  return { vertices: usedV.size, triangles: nT, boundaryEdges: boundary, nonManifoldEdges: nonManifold, inconsistentEdges: inconsistent, degenerateTriangles: degenerate, components: sizes.length, volume: vol, area, watertight, genus, summary };
}

/** Inverse l'orientation de tous les triangles. */
export function flipMesh(m: TriMesh): TriMesh {
  const idx = new Uint32Array(m.indices);
  for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  return { positions: m.positions, indices: idx };
}

/** Bouche les trous (boucles d'arêtes libres) par éventail autour du barycentre. */
export function fillHoles(m: TriMesh, maxLoopEdges = 500): { mesh: TriMesh; filled: number; skipped: number } {
  const T = m.indices, N = m.positions.length / 3;
  const half = new Map<number, number>(); // arête orientée → présence
  for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) half.set(T[t + k] * N + T[t + (k + 1) % 3], 1);
  const next = new Map<number, number[]>(); // arête libre orientée (inversée) : q→p si (p→q) n'a pas d'opposée
  for (const k of half.keys()) {
    const p = Math.floor(k / N), q = k - p * N;
    if (!half.has(q * N + p)) { const l = next.get(q) ?? []; l.push(p); next.set(q, l); }
  }
  const pos = Array.from(m.positions), idx = Array.from(T);
  let filled = 0, skipped = 0;
  const used = new Set<number>();
  for (const start of [...next.keys()]) {
    if (used.has(start)) continue;
    const loop: number[] = [start];
    let cur = start; let ok = true;
    while (true) {
      const outs = next.get(cur);
      if (!outs || !outs.length) { ok = false; break; }
      const nx = outs[0];
      if (nx === start) break;
      if (loop.length > maxLoopEdges || used.has(nx) || loop.includes(nx)) { ok = false; break; }
      loop.push(nx); cur = nx;
    }
    for (const v of loop) used.add(v);
    if (!ok || loop.length < 3 || loop.length > maxLoopEdges) { skipped++; continue; }
    let cx = 0, cy = 0, cz = 0;
    for (const v of loop) { cx += pos[3 * v]; cy += pos[3 * v + 1]; cz += pos[3 * v + 2]; }
    const c = pos.length / 3; pos.push(cx / loop.length, cy / loop.length, cz / loop.length);
    for (let i = 0; i < loop.length; i++) idx.push(loop[i], loop[(i + 1) % loop.length], c);
    filled++;
  }
  return { mesh: { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) }, filled, skipped };
}

/** Lissage de Taubin (λ|μ) : atténue le bruit sans rétrécir le volume. */
export function taubinSmooth(m: TriMesh, iterations = 10, lambda = 0.5, mu = -0.53): TriMesh {
  const nV = m.positions.length / 3, T = m.indices;
  const deg = new Int32Array(nV + 1);
  const nbrSet: Set<number>[] = Array.from({ length: nV }, () => new Set());
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t], b = T[t + 1], c = T[t + 2];
    nbrSet[a].add(b); nbrSet[a].add(c); nbrSet[b].add(a); nbrSet[b].add(c); nbrSet[c].add(a); nbrSet[c].add(b);
  }
  for (let i = 0; i < nV; i++) deg[i + 1] = deg[i] + nbrSet[i].size;
  const adj = new Int32Array(deg[nV]);
  for (let i = 0; i < nV; i++) { let k = deg[i]; for (const n of nbrSet[i]) adj[k++] = n; }
  let cur = new Float32Array(m.positions), nxt = new Float32Array(cur.length);
  const step = (f: number) => {
    for (let i = 0; i < nV; i++) {
      const s = deg[i], e = deg[i + 1];
      if (e === s) { nxt[3 * i] = cur[3 * i]; nxt[3 * i + 1] = cur[3 * i + 1]; nxt[3 * i + 2] = cur[3 * i + 2]; continue; }
      let x = 0, y = 0, z = 0;
      for (let k = s; k < e; k++) { const n = adj[k] * 3; x += cur[n]; y += cur[n + 1]; z += cur[n + 2]; }
      const inv = 1 / (e - s);
      nxt[3 * i] = cur[3 * i] + f * (x * inv - cur[3 * i]);
      nxt[3 * i + 1] = cur[3 * i + 1] + f * (y * inv - cur[3 * i + 1]);
      nxt[3 * i + 2] = cur[3 * i + 2] + f * (z * inv - cur[3 * i + 2]);
    }
    const t = cur; cur = nxt; nxt = t;
  };
  for (let it = 0; it < iterations; it++) { step(lambda); step(mu); }
  return { positions: cur, indices: m.indices };
}
