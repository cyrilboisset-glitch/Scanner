/** Image en niveaux de gris 8 bits. Convention de coordonnées : le centre du pixel (i,j) est en (i,j). */
export interface GrayImage { data: Uint8Array | Uint8ClampedArray; width: number; height: number }
export interface RGBImage { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels: 3 | 4 }

export function newGray(width: number, height: number): GrayImage {
  return { data: new Uint8Array(width * height), width, height };
}

export function rgbToGray(img: RGBImage): GrayImage {
  const { data, width, height, channels } = img;
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += channels)
    out[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29 + 128) >> 8;
  return { data: out, width, height };
}

/** Réduction par moyenne de blocs (facteur entier). Le pixel (x,y) de sortie ↔ centre plein-res ((x+.5)f-.5). */
export function downsampleGray(img: GrayImage, f: number): GrayImage {
  if (f <= 1) return img;
  const w = Math.floor(img.width / f), h = Math.floor(img.height / f);
  const out = new Uint8Array(w * h);
  const f2 = f * f;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < f; dy++) {
        const row = (y * f + dy) * img.width + x * f;
        for (let dx = 0; dx < f; dx++) s += img.data[row + dx];
      }
      out[y * w + x] = (s + (f2 >> 1)) / f2;
    }
  }
  return { data: out, width: w, height: h };
}

export function sampleBilinear(img: GrayImage, x: number, y: number): number {
  const w = img.width, h = img.height;
  if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
  if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
  const i = y0 * w + x0, d = img.data;
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + w] * (1 - fx) + d[i + w + 1] * fx) * fy;
}

/** Image intégrale (Uint32, taille (w+1)×(h+1)). */
export function integralImage(img: GrayImage): Uint32Array {
  const { width: w, height: h, data } = img;
  const W = w + 1;
  const I = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row;
    }
  }
  return I;
}

/** Flou gaussien séparable (σ en px). */
export function gaussianBlurGray(img: GrayImage, sigma: number): GrayImage {
  if (sigma <= 0.01) return img;
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const { width: w, height: h, data } = img;
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) { let xx = x + i; if (xx < 0) xx = 0; else if (xx >= w) xx = w - 1; a += k[i + r] * data[y * w + xx]; }
    tmp[y * w + x] = a;
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    for (let i = -r; i <= r; i++) { let yy = y + i; if (yy < 0) yy = 0; else if (yy >= h) yy = h - 1; a += k[i + r] * tmp[yy * w + x]; }
    out[y * w + x] = Math.round(a);
  }
  return { data: out, width: w, height: h };
}

/** Netteté : variance du laplacien (sur image réduite à ~640 px de large pour comparabilité). */
export function laplacianVariance(img: GrayImage, targetWidth = 640): number {
  const f = Math.max(1, Math.floor(img.width / targetWidth));
  const g = f > 1 ? downsampleGray(img, f) : img;
  const { width: w, height: h, data } = g;
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const l = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - w] - data[i + w];
    s += l; s2 += l * l; n++;
  }
  if (!n) return 0;
  const m = s / n;
  return s2 / n - m * m;
}

/**
 * Flou de bougé : rapport d'anisotropie des gradients. Un flou directionnel affaiblit les gradients le long
 * de la direction du mouvement ⇒ rapport λmin/λmax du tenseur de structure moyen (sur pixels à fort gradient).
 * Retourne { ratio ∈ [0,1] (1 = isotrope), angle (rad) }. Un ratio faible = flou directionnel probable.
 */
export function motionBlurAnisotropy(img: GrayImage, targetWidth = 480): { ratio: number; angle: number } {
  const f = Math.max(1, Math.floor(img.width / targetWidth));
  const g = f > 1 ? downsampleGray(img, f) : img;
  const { width: w, height: h, data } = g;
  let sxx = 0, syy = 0, sxy = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = data[i + 1] - data[i - 1], gy = data[i + w] - data[i - w];
    const m = gx * gx + gy * gy;
    if (m < 400) continue;
    sxx += gx * gx; syy += gy * gy; sxy += gx * gy; n++;
  }
  if (n < 50) return { ratio: 1, angle: 0 };
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(0, tr / 2 - disc);
  return { ratio: l1 > 0 ? Math.sqrt(l2 / l1) : 1, angle: 0.5 * Math.atan2(2 * sxy, sxx - syy) };
}

/** Redimensionnement bilinéaire RGB(A) → RGB (3 canaux). */
export function resizeRGB(img: RGBImage, w: number, h: number): RGBImage {
  const out = new Uint8Array(w * h * 3);
  const sx = img.width / w, sy = img.height / h, c = img.channels;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(img.height - 1.001, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(img.width - 1.001, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = fx | 0, tx = fx - x0;
      const i00 = (y0 * img.width + x0) * c, i10 = i00 + c, i01 = i00 + img.width * c, i11 = i01 + c;
      for (let k = 0; k < 3; k++) {
        const a = img.data[i00 + k] * (1 - tx) + img.data[i10 + k] * tx;
        const b = img.data[i01 + k] * (1 - tx) + img.data[i11 + k] * tx;
        out[(y * w + x) * 3 + k] = a * (1 - ty) + b * ty + 0.5;
      }
    }
  }
  return { data: out, width: w, height: h, channels: 3 };
}
