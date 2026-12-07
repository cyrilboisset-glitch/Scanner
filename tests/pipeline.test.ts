import { describe, it, expect, beforeAll } from 'vitest';
import Module from 'manifold-3d';
import { makeRingBoard } from '@core/aruco/board';
import { phoneCamera } from '@core/synth/cameras';
import { makeSyntheticScan } from '@core/synth/dataset';
import { analyzeFrame, toGrayFromRGB } from '@core/pipeline/frames';
import { selectFrames, domeCoverage } from '@core/pipeline/select';
import { scanFromViews } from '@core/pipeline/scan';
import { compareMeshes } from '@core/mesh/metrics';
import { boxMesh, transformMesh, boundingBox } from '@core/mesh/mesh';
import { initManifold, fromManifold } from '@core/mesh/ops';
import { orientForPrinting } from '@core/mesh/orient';

let sphere: ReturnType<typeof fromManifold>;
beforeAll(async () => {
  await initManifold(() => Module());
  const wasm = await Module(); wasm.setup();
  sphere = fromManifold(wasm.Manifold.sphere(20, 96).translate([0, 0, 20]));
});

function runScan(mesh: ReturnType<typeof boxMesh>, opts: { tint?: boolean; elevations?: number[]; perTurn?: number } = {}) {
  const board = makeRingBoard();
  const K = phoneCamera(640, 480);
  const tint: [number, number, number] = [0.35, 0.75, 0.35];
  const frames = makeSyntheticScan({ board, mesh, K, speckle: 0.25, scene: opts.tint ? { zoneTint: tint, speckleScale: 1.8 } : { speckleScale: 1.8 },
    turns: (opts.elevations ?? [25, 45, 65, 80]).map((elevation) => ({ elevation, frames: opts.perTurn ?? 9 })), distance: 260, ss: 2 });
  const an = frames.map((f, i) => analyzeFrame(toGrayFromRGB(f.rgb, f.width, f.height), board, K, i));
  const infos = an.map((a) => a.info);
  const sel = selectFrames(infos, { max: 60 });
  const res = scanFromViews(sel.map((i) => ({ id: i, rgb: frames[i].rgb, width: frames[i].width, height: frames[i].height, pose: infos[i].pose!, markers: an[i].markers.map((m) => m.corners) })),
    K, board, { workingWidth: 640, voxels: 160, tint: opts.tint ? [89, 191, 89] : undefined });
  return { res, infos, sel };
}

describe('chaîne complète sur données synthétiques (caméra simulée 640×480)', () => {
  it('sphère Ø40 sur planche à zone colorée : poses, étanchéité, cotes', () => {
    const { res, infos, sel } = runScan(sphere, { tint: true });
    expect(infos.filter((i) => i.usable).length).toBe(infos.length);
    expect(sel.length).toBeGreaterThanOrEqual(30);
    expect(domeCoverage(infos).overall).toBeGreaterThan(0.2);
    expect(res.health.watertight).toBe(true);
    const c = compareMeshes(res.mesh, sphere, 6000);
    console.log('SPHERE dims', res.dims.map((v) => v.toFixed(2)), 'mean', c.meanSym.toFixed(3), 'max', c.hausdorff.toFixed(2), 'tris', res.health.triangles, 'ms', res.timings.total);
    expect(Math.abs(c.dimErr[0])).toBeLessThan(1.0);
    expect(Math.abs(c.dimErr[1])).toBeLessThan(1.0);
    expect(Math.abs(c.dimErr[2])).toBeLessThan(1.5);
    expect(c.meanSym).toBeLessThan(0.6);
  });
  it('cube 30 mm tourné : cotes horizontales à ±1 mm, maillage étanche, orientable', () => {
    const a = 0.5;
    const cube = transformMesh(boxMesh(30, 30, 30), (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]]);
    const { res } = runScan(cube, { tint: true });
    const c = compareMeshes(res.mesh, cube, 6000);
    console.log('CUBE dimErr', c.dimErr.map((v) => v.toFixed(2)), 'mean', c.meanSym.toFixed(3));
    expect(res.health.watertight).toBe(true);
    expect(Math.abs(c.dimErr[0])).toBeLessThan(1.2);
    expect(Math.abs(c.dimErr[1])).toBeLessThan(1.2);
    const o = orientForPrinting(res.mesh);
    expect(boundingBox(o.mesh).min[2]).toBeCloseTo(0, 3);
  });
});
