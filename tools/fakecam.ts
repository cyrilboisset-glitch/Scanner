// Vidéos MJPEG synthétiques pour la caméra simulée de Chrome (--use-file-for-fake-video-capture).
// calib.mjpeg : mire ChArUco vue sous ~26 poses ; scan.mjpeg : cube de 30 mm sur la planche podium (spirale de 2 tours).
import jpeg from 'jpeg-js';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { makeCharucoBoard, makeRingBoard } from '../core/src/aruco/board';
import { makeIntrinsics, type Intrinsics } from '../core/src/camera/model';
import { render } from '../core/src/synth/render';
import { lookAtPose, orbitEye } from '../core/src/synth/cameras';
import { boxMesh, transformMesh } from '../core/src/mesh/mesh';
import { ZONE_TINT } from '../core/src/pdf/boardsPdf';

export const FAKE_W = 640, FAKE_H = 480;
/** Caméra « vraie » de la simulation (inconnue de l'application : elle doit la retrouver par étalonnage). */
export function fakeTrueIntrinsics(): Intrinsics {
  const K = makeIntrinsics(FAKE_W, FAKE_H, 540);
  K.cx = 322.5; K.cy = 238.5; K.k1 = -0.035; K.k2 = 0.004;
  return K;
}
const rgbToJpeg = (rgb: Uint8Array, w: number, h: number) => {
  const d = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { d[4 * i] = rgb[3 * i]; d[4 * i + 1] = rgb[3 * i + 1]; d[4 * i + 2] = rgb[3 * i + 2]; d[4 * i + 3] = 255; }
  return jpeg.encode({ data: d, width: w, height: h }, 80).data;
};

export function makeCalibVideo(path = 'out/fake/calib.mjpeg', hold = 24): void {
  mkdirSync('out/fake', { recursive: true });
  const board = makeCharucoBoard(); const K = fakeTrueIntrinsics();
  let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const bufs: Buffer[] = [];
  const N = 32;
  for (let i = 0; i < N; i++) {
    // positions variées : centre et 4 coins, inclinaisons ±35°, distances 300..420 mm
    const gx = [0, -1, 1, -1, 1][i % 5], gy = [0, -1, -1, 1, 1][i % 5];
    const tilt = 5 + rnd() * 32, az = rnd() * 360, dist = 300 + rnd() * 110;
    const tgt: [number, number, number] = [gx * 22 + (rnd() - 0.5) * 20, gy * 30 + (rnd() - 0.5) * 20, 0];
    const eye = orbitEye(az, 90 - tilt, dist, tgt);
    const pose = lookAtPose(eye, [tgt[0] + gx * 8, tgt[1] + gy * 8, 0], (rnd() - 0.5) * 1.0);
    const r = render({ board }, { K, pose, noise: 2, blur: 0.8, distort: true, seed: i + 1, ss: 2 });
    const j = rgbToJpeg(r.rgb, r.width, r.height);
    for (let k = 0; k < hold; k++) bufs.push(j);
  }
  writeFileSync(path, Buffer.concat(bufs));
}

export function makeScanVideo(path = 'out/fake/scan.mjpeg', perTurn = 120, repeat = 5): void {
  mkdirSync('out/fake', { recursive: true });
  const board = makeRingBoard(); const K = fakeTrueIntrinsics();
  const a = 0.5;
  const cube = transformMesh(boxMesh(30, 30, 30), (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]]);
  const bufs: Buffer[] = [];
  const total = 2 * perTurn;
  for (let i = 0; i < total; i++) {
    const turnFrac = (i % perTurn) / perTurn, el = 32 + 38 * (i / total);
    const az = 90 - turnFrac * 360, theta = (turnFrac * 360 * Math.PI) / 180;
    const eye = orbitEye(az, el, 260, [0, 0, 12]);
    const pose = lookAtPose(eye, [0, 0, 12]);
    const r = render({ board, mesh: cube, speckle: 0.25, speckleScale: 1.8, worldRotZ: theta, zoneTint: ZONE_TINT },
      { K, pose, noise: 2, blur: 0.8, shadows: true, distort: true, seed: i + 1, ss: 2 });
    const j = rgbToJpeg(r.rgb, r.width, r.height);
    for (let k = 0; k < repeat; k++) bufs.push(j);
  }
  writeFileSync(path, Buffer.concat(bufs));
}

if (process.argv[1]?.endsWith('fakecam.ts')) {
  const which = process.argv[2] ?? 'all';
  const t = Date.now();
  if ((which === 'all' || which === 'calib') && (!existsSync('out/fake/calib.mjpeg') || process.argv.includes('--force'))) makeCalibVideo();
  if ((which === 'all' || which === 'scan') && (!existsSync('out/fake/scan.mjpeg') || process.argv.includes('--force'))) makeScanVideo();
  console.log('vidéos simulées prêtes en', ((Date.now() - t) / 1000).toFixed(1), 's');
}
