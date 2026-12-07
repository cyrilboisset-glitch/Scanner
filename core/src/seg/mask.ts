/** Opérations sur masques binaires (Uint8Array 0/1). */
export function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m;
  // séparable (carré) ; r en pixels
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    // balayage avant/arrière pour distance au plus proche 1 sur la ligne
    const dist = new Int32Array(w).fill(1e9);
    for (let x = 0; x < w; x++) { if (m[y * w + x]) last = x; dist[x] = x - last; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (m[y * w + x]) last = x; dist[x] = Math.min(dist[x], last - x); }
    for (let x = 0; x < w; x++) tmp[y * w + x] = dist[x] <= r ? 1 : 0;
  }
  for (let x = 0; x < w; x++) {
    const dist = new Int32Array(h).fill(1e9);
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) last = y; dist[y] = y - last; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; dist[y] = Math.min(dist[y], last - y); }
    for (let y = 0; y < h; y++) out[y * w + x] = dist[y] <= r ? 1 : 0;
  }
  return out;
}
export function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m;
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = m[i] ? 0 : 1;
  // les bords de l'image ne comptent pas comme fond
  const d = dilate(inv, w, h, r);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i] ? 0 : 1;
  return out;
}
export const open = (m: Uint8Array, w: number, h: number, r: number) => dilate(erode(m, w, h, r), w, h, r);
export const close = (m: Uint8Array, w: number, h: number, r: number) => erode(dilate(m, w, h, r), w, h, r);

/** Composantes connexes (4-voisins) ; retourne labels et tailles. */
export function components(m: Uint8Array, w: number, h: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(w * h);
  const sizes: number[] = [0];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || labels[i]) continue;
    const id = sizes.length; sizes.push(0);
    stack.push(i); labels[i] = id;
    while (stack.length) {
      const p = stack.pop()!;
      sizes[id]++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && m[p - 1] && !labels[p - 1]) { labels[p - 1] = id; stack.push(p - 1); }
      if (x < w - 1 && m[p + 1] && !labels[p + 1]) { labels[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && m[p - w] && !labels[p - w]) { labels[p - w] = id; stack.push(p - w); }
      if (y < h - 1 && m[p + w] && !labels[p + w]) { labels[p + w] = id; stack.push(p + w); }
    }
  }
  return { labels, sizes };
}

/** Garde les composantes ≥ frac × la plus grande (et la plus grande). */
export function keepLargest(m: Uint8Array, w: number, h: number, frac = 0.25): Uint8Array {
  const { labels, sizes } = components(m, w, h);
  let big = 0; for (let i = 1; i < sizes.length; i++) if (sizes[i] > big) big = sizes[i];
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) if (labels[i] && sizes[labels[i]] >= big * frac) out[i] = 1;
  return out;
}

/** Remplit les trous du masque (composantes de fond non reliées au bord) plus petits que maxArea. */
export function fillSmallHoles(m: Uint8Array, w: number, h: number, maxArea: number): Uint8Array {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = m[i] ? 0 : 1;
  const { labels, sizes } = components(inv, w, h);
  const border = new Set<number>();
  for (let x = 0; x < w; x++) { border.add(labels[x]); border.add(labels[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { border.add(labels[y * w]); border.add(labels[y * w + w - 1]); }
  const out = new Uint8Array(m);
  for (let i = 0; i < out.length; i++) { const l = labels[i]; if (l && !border.has(l) && sizes[l] <= maxArea) out[i] = 1; }
  return out;
}

/** Transformée en distance euclidienne 1D/2D (Felzenszwalb) du fond : distance (px) à la case 1 la plus proche. */
export function edt(binary: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e12;
  const f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const out = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = binary[i] ? 0 : INF;
  const pass = (n: number, get: (i: number) => number, set: (i: number, val: number) => void) => {
    for (let i = 0; i < n; i++) f[i] = get(i);
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s: number;
      while (true) {
        const p = v[k];
        s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
        if (s <= z[k] && k > 0) k--; else break;
      }
      if (s <= z[k]) { v[k] = q; continue; }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
    for (let i = 0; i < n; i++) set(i, d[i]);
  };
  for (let x = 0; x < w; x++) pass(h, (y) => out[y * w + x], (y, val) => { out[y * w + x] = val; });
  for (let y = 0; y < h; y++) pass(w, (x) => out[y * w + x], (x, val) => { out[y * w + x] = val; });
  const res = new Float32Array(w * h);
  for (let i = 0; i < res.length; i++) res[i] = Math.sqrt(Math.min(out[i], INF));
  return res;
}

/** Distance signée (px) : > 0 à l'intérieur (distance au fond − 0.5), < 0 à l'extérieur (−(distance au masque − 0.5)). */
export function signedDistance(mask: Uint8Array, w: number, h: number): Float32Array {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = mask[i] ? 0 : 1;
  const dOut = edt(mask, w, h);   // distance au masque pour les pixels du fond
  const dIn = edt(inv, w, h);     // distance au fond pour les pixels du masque
  const s = new Float32Array(w * h);
  for (let i = 0; i < s.length; i++) s[i] = mask[i] ? dIn[i] - 0.5 : -(dOut[i] - 0.5);
  return s;
}
