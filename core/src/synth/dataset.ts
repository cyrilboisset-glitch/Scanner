import type { Board } from '../aruco/board';
import { Intrinsics, Pose } from '../camera/model';
import type { TriMesh } from '../mesh/mesh';
import { render, RenderScene } from './render';
import { lookAtPose, orbitEye } from './cameras';

export interface SynthFrame { rgb: Uint8Array; width: number; height: number; mask: Uint8Array; depth: Float32Array; pose: Pose; azimuth: number; elevation: number; theta: number }
export interface SynthOptions {
  board: Board; mesh: TriMesh; K: Intrinsics;
  turns: { elevation: number; frames: number }[];
  distance?: number; targetZ?: number;
  noise?: number; blur?: number; speckle?: number; albedo?: [number, number, number];
  shadows?: boolean; distort?: boolean; seed?: number;
  /** probabilité de frames floues (flou de bougé) */
  blurryFraction?: number;
  scene?: Partial<RenderScene>;
  ss?: number;
  /** mode : podium (caméra fixe, plateau tourne) ou main levée (planche fixe, caméra orbite avec bruit de trajectoire) */
  mode?: 'podium' | 'hand';
  onFrame?: (i: number, n: number) => void;
}

export function makeSyntheticScan(o: SynthOptions): SynthFrame[] {
  const out: SynthFrame[] = [];
  const total = o.turns.reduce((a, t) => a + t.frames, 0);
  let seed = o.seed ?? 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const dist = o.distance ?? 300;
  const tz = o.targetZ ?? 12;
  let n = 0;
  for (const turn of o.turns) {
    for (let i = 0; i < turn.frames; i++, n++) {
      const frac = i / turn.frames;
      const hand = o.mode === 'hand';
      const az = hand ? frac * 360 + (rnd() - 0.5) * 6 : 90 - frac * 360;
      const theta = hand ? 0 : frac * 360 * Math.PI / 180;
      const el = turn.elevation + (hand ? (rnd() - 0.5) * 6 : 0);
      const d = dist * (hand ? 1 + (rnd() - 0.5) * 0.08 : 1);
      const eye = orbitEye(az, el, d, [0, 0, tz]);
      const pose = lookAtPose(eye, [(hand ? (rnd() - 0.5) * 6 : 0), 0, tz], hand ? (rnd() - 0.5) * 0.15 : 0);
      const blurry = rnd() < (o.blurryFraction ?? 0);
      const r = render({ board: o.board, mesh: o.mesh, albedo: o.albedo, speckle: o.speckle ?? 0.15, worldRotZ: theta, ...o.scene },
        { K: o.K, pose, noise: o.noise ?? 2, blur: o.blur ?? 0.7, shadows: o.shadows ?? true, distort: o.distort, seed: n + 1, ss: o.ss ?? 2,
          motion: blurry ? [(rnd() - 0.5) * 20, (rnd() - 0.5) * 20] : undefined });
      out.push({ rgb: r.rgb, width: r.width, height: r.height, mask: r.mask, depth: r.depth, pose, azimuth: az, elevation: el, theta });
      o.onFrame?.(n + 1, total);
    }
  }
  return out;
}
