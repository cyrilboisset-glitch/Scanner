// Génère les icônes PWA (PNG) : cube isométrique sur fond sombre.
import { writePNG } from './png';
function draw(size: number, maskable: boolean): Uint8Array {
  const px = new Uint8Array(size * size * 3);
  const bg = [15, 23, 32];
  for (let i = 0; i < size * size; i++) { px[3 * i] = bg[0]; px[3 * i + 1] = bg[1]; px[3 * i + 2] = bg[2]; }
  const s = size * (maskable ? 0.28 : 0.36), cx = size / 2, cy = size / 2;
  const hex = (k: number): [number, number] => [cx + s * Math.cos(Math.PI / 6 + (k * Math.PI) / 3), cy + s * Math.sin(Math.PI / 6 + (k * Math.PI) / 3)];
  const P = [0, 1, 2, 3, 4, 5].map(hex);
  const faces: { poly: [number, number][]; col: number[] }[] = [
    { poly: [[cx, cy], P[4], P[5], P[0]], col: [94, 200, 255] },
    { poly: [[cx, cy], P[0], P[1], P[2]], col: [40, 130, 200] },
    { poly: [[cx, cy], P[2], P[3], P[4]], col: [20, 80, 140] },
  ];
  for (const f of faces) {
    const xs = f.poly.map((p) => p[0]), ys = f.poly.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
      let inside = false;
      for (let i = 0, j = f.poly.length - 1; i < f.poly.length; j = i++) {
        const [xi, yi] = f.poly[i], [xj, yj] = f.poly[j];
        if ((yi > y + 0.5) !== (yj > y + 0.5) && x + 0.5 < ((xj - xi) * (y + 0.5 - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) { const o = (y * size + x) * 3; px[o] = f.col[0]; px[o + 1] = f.col[1]; px[o + 2] = f.col[2]; }
    }
  }
  return px;
}
for (const [name, size, mk] of [['icon-192', 192, false], ['icon-512', 512, false], ['icon-maskable-512', 512, true]] as const) {
  writePNG(`app/public/icons/${name}.png`, draw(size, mk), size, size, 3);
}
console.log('icônes générées');

// Icônes Android (Capacitor) : lanceur carré/rond (48 dp) et premier plan adaptatif (108 dp), fond sombre uni.
const DENS: [string, number][] = [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]];
for (const [d, k] of DENS) {
  const dir = `android/app/src/main/res/mipmap-${d}`;
  const l = Math.round(48 * k), f = Math.round(108 * k);
  writePNG(`${dir}/ic_launcher.png`, draw(l, true), l, l, 3);
  writePNG(`${dir}/ic_launcher_round.png`, draw(l, true), l, l, 3);
  writePNG(`${dir}/ic_launcher_foreground.png`, draw(f, true), f, f, 3);
}
console.log('icônes Android générées');
