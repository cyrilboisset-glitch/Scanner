import { describe, it, expect, beforeAll } from 'vitest';
import Module from 'manifold-3d';
import { makeRingBoard, makeA4Board, makeCharucoBoard } from '@core/aruco/board';
import { makeBoardPdf } from '@core/pdf';
import { boxMesh, cylinderMesh, meshVolume, mergeMeshes, transformMesh, triCount, boundingBox } from '@core/mesh/mesh';
import { meshHealth, weldMesh, fillHoles, largestComponent, taubinSmooth } from '@core/mesh/clean';
import { readSTL, writeSTL, readOBJ, writeOBJ, readPLY, writePLY, write3MF, zipRead, readGLTF, readMeshFile, safeFileName } from '@core/io';
import { initManifold, drillHole, cutByPlane, mirrorMesh, offsetMesh, simplifyMesh } from '@core/mesh/ops';
import { marchingTetrahedra } from '@core/recon/marching';
import { orientForPrinting } from '@core/mesh/orient';
import { compareMeshes } from '@core/mesh/metrics';
import { solvePlanarPose } from '@core/camera/pnp';
import { makeIntrinsics, projectPoint, rodrigues } from '@core/index';

beforeAll(async () => { await initManifold(() => Module()); });

describe('PDF des planches', () => {
  const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
  it.each([['podium', makeRingBoard()], ['a4', makeA4Board()], ['charuco', makeCharucoBoard()]] as const)('%s : 2 pages, carré témoin de 50 mm exact', (_n, board) => {
    const pdf = makeBoardPdf(board);
    const t = text(pdf);
    expect(t.startsWith('%PDF-1.4')).toBe(true);
    expect(t).toContain('/Count 2');
    expect(t).toContain('/PrintScaling /None');
    // 50 mm = 141.732 pt
    expect(t).toMatch(/141\.732 141\.732 re S/);
    expect(t.trimEnd().endsWith('%%EOF')).toBe(true);
  });
  it('la planche podium tient dans un disque Ø150 (anneau de repères)', () => {
    const b = makeRingBoard();
    expect(b.markers.length).toBe(16);
    for (const m of b.markers) expect(Math.hypot(m.cx, m.cy) + m.size).toBeLessThan(75);
  });
});

describe('E/S de maillages', () => {
  const cube = weldMesh(boxMesh(30, 20, 10));
  it('STL binaire aller-retour', () => {
    const r = readSTL(writeSTL(cube));
    expect(meshVolume(r)).toBeCloseTo(6000, 3);
    expect(triCount(r)).toBe(12);
  });
  it('STL ASCII', () => {
    const asc = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n';
    expect(triCount(readSTL(new TextEncoder().encode(asc)))).toBe(1);
  });
  it('OBJ et PLY aller-retour', () => {
    expect(meshVolume(readOBJ(writeOBJ(cube)))).toBeCloseTo(6000, 3);
    expect(meshVolume(readPLY(writePLY(cube)))).toBeCloseTo(6000, 3);
    expect(meshVolume(readMeshFile('x.PLY', writePLY(cube)))).toBeCloseTo(6000, 3);
  });
  it('3MF : zip valide avec modèle en millimètres', async () => {
    const files = await zipRead(write3MF(cube));
    expect([...files.keys()]).toContain('3D/3dmodel.model');
    expect(new TextDecoder().decode(files.get('3D/3dmodel.model')!)).toContain('unit="millimeter"');
  });
  it('GLB minimal (1 triangle, nœud mis à l\'échelle)', () => {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const idx = new Uint16Array([0, 1, 2, 0]);
    const bin = new Uint8Array(pos.byteLength + idx.byteLength); bin.set(new Uint8Array(pos.buffer), 0); bin.set(new Uint8Array(idx.buffer), pos.byteLength);
    const json = JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, scale: [2, 2, 2] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }] });
    const jb = new TextEncoder().encode(json + ' '.repeat((4 - (json.length % 4)) % 4));
    const total = 12 + 8 + jb.length + 8 + bin.length;
    const out = new Uint8Array(total), dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, jb.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jb, 20);
    dv.setUint32(20 + jb.length, bin.length, true); dv.setUint32(24 + jb.length, 0x004e4942, true); out.set(bin, 28 + jb.length);
    const m = readGLTF(out);
    expect(triCount(m)).toBe(1);
    expect(boundingBox(m).max[0]).toBeCloseTo(2, 6);
  });
  it('noms de fichiers sûrs', () => {
    expect(safeFileName('Clé à molette (n°2)/test', 'stl')).toBe('Cle a molette _n_2_test.stl');
    expect(safeFileName('///', 'stl')).toBe('scan.stl');
  });
});

describe('maillage : nettoyage et santé', () => {
  it('cube étanche ; retrait d\'une face = trou, puis bouché', () => {
    const c = weldMesh(boxMesh(10, 10, 10));
    expect(meshHealth(c).watertight).toBe(true);
    const open = { positions: c.positions, indices: c.indices.slice(0, c.indices.length - 6) };
    const h = meshHealth(open);
    expect(h.watertight).toBe(false);
    expect(h.boundaryEdges).toBeGreaterThan(0);
    const f = fillHoles(open);
    expect(f.filled).toBe(1);
    expect(meshHealth(f.mesh).watertight).toBe(true);
  });
  it('plus grande composante', () => {
    const a = boxMesh(10, 10, 10), b = transformMesh(boxMesh(2, 2, 2), (p) => [p[0] + 50, p[1], p[2]]);
    const r = largestComponent(mergeMeshes([a, b]));
    expect(r.removed).toBe(1);
    expect(meshVolume(r.mesh)).toBeCloseTo(1000, 3);
  });
  it('marching tetrahedra sur une sphère : étanche, volume ±1 %', () => {
    const n = 48, h = 0.5, g = { nx: n, ny: n, nz: n, ox: -12, oy: -12, oz: -12, h };
    const f = new Float32Array(n * n * n);
    let i = 0;
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let ii = 0; ii < n; ii++, i++) f[i] = 8 - Math.hypot(g.ox + ii * h, g.oy + j * h, g.oz + k * h);
    const m = marchingTetrahedra(f, g);
    expect(meshHealth(m).watertight).toBe(true);
    const v = (4 / 3) * Math.PI * 512;
    expect(Math.abs(meshVolume(m) - v) / v).toBeLessThan(0.01);
    // Taubin : volume préservé (±2 %) sur une surface issue du marching
    expect(Math.abs(meshVolume(taubinSmooth(m, 10)) - meshVolume(m)) / meshVolume(m)).toBeLessThan(0.02);
  });
});

describe('opérations manifold', () => {
  it('trou, coupe, miroir, décalage, décimation', () => {
    const b = weldMesh(boxMesh(30, 30, 30));
    expect(meshVolume(drillHole(b, [0, 0, 30], [0, 0, 1], 8, 10))).toBeCloseTo(27000 - Math.PI * 16 * 10, -1);
    expect(meshVolume(cutByPlane(b, [0, 0, 1], 10))).toBeCloseTo(18000, 0);
    expect(meshVolume(mirrorMesh(boxMesh(10, 10, 10), [1, 0, 0], true, 5))).toBeCloseTo(2000, 0);
    const cyl = weldMesh(cylinderMesh(10, 20, 64));
    expect(meshVolume(offsetMesh(cyl, 0.5))).toBeGreaterThan(meshVolume(cyl));
    expect(meshVolume(offsetMesh(cyl, -0.5))).toBeLessThan(meshVolume(cyl));
    const big = weldMesh(cylinderMesh(10, 20, 720));
    const s = simplifyMesh(big, 0.02);
    expect(triCount(s)).toBeLessThan(triCount(big));
    expect(meshHealth(s).watertight).toBe(true);
  });
  it('orientation : un cube incliné est reposé sur une face', () => {
    const R = rodrigues([0.6, 0.4, 0.2]);
    const tilted = transformMesh(weldMesh(boxMesh(20, 20, 20)), (p) => [R[0] * p[0] + R[1] * p[1] + R[2] * p[2], R[3] * p[0] + R[4] * p[1] + R[5] * p[2], R[6] * p[0] + R[7] * p[1] + R[8] * p[2]]);
    const o = orientForPrinting(tilted);
    expect(o.overhangArea).toBeLessThan(1);
    const bb = boundingBox(o.mesh);
    expect(bb.max[2] - bb.min[2]).toBeCloseTo(20, 3);
    expect(bb.min[2]).toBeCloseTo(0, 4);
  });
  it('métriques : maillage identique → distance nulle', () => {
    const c = weldMesh(boxMesh(10, 10, 10));
    const r = compareMeshes(c, c, 2000);
    expect(r.hausdorff).toBeLessThan(1e-4);
  });
});

describe('PnP planaire', () => {
  it('retrouve la pose exacte sans bruit et avec bruit sous-pixel', () => {
    const K = makeIntrinsics(1280, 960, 1000);
    const R = rodrigues([0.9, -0.3, 0.2]);
    const pose = { R, t: [10, -20, 300] as [number, number, number] };
    const pts: number[] = [], img: number[] = [];
    let s = 1;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
    for (let i = 0; i < 40; i++) { const X = (rnd()) * 120, Y = rnd() * 120; pts.push(X, Y); const [u, v] = projectPoint(K, pose, [X, Y, 0]); img.push(u + rnd() * 0.4, v + rnd() * 0.4); }
    const r = solvePlanarPose(K, { board: Float64Array.from(pts), image: Float64Array.from(img) })!;
    expect(Math.hypot(r.pose.t[0] - 10, r.pose.t[1] + 20, r.pose.t[2] - 300)).toBeLessThan(0.3);
    expect(r.rms).toBeLessThan(0.4);
  });
});

import { footprintRect, sliceDiameter, makeTestCube, makeSteppedCylinder, TEST_STEPPED, meshVolume as mvol, meshHealth as mhealth } from '@core/index';
describe('mesures et pièces de test', () => {
  it('rectangle minimal d’un cube tourné et diamètres de coupe du cylindre étagé', async () => {
    const a = 0.4;
    const cube = makeTestCube(30);
    const rot = { positions: new Float32Array(cube.positions), indices: cube.indices };
    for (let i = 0; i < rot.positions.length; i += 3) { const x = rot.positions[i], y = rot.positions[i + 1]; rot.positions[i] = x * Math.cos(a) - y * Math.sin(a); rot.positions[i + 1] = x * Math.sin(a) + y * Math.cos(a); }
    const r = footprintRect(rot);
    expect(r.length).toBeCloseTo(30, 3); expect(r.width).toBeCloseTo(30, 3); expect(r.height).toBeCloseTo(30, 3);
    const wasm = (await import('manifold-3d')).default; await initManifold(() => wasm());
    const cyl = makeSteppedCylinder();
    expect(mhealth(cyl).watertight).toBe(true);
    for (const s of TEST_STEPPED.slices) { const d = sliceDiameter(cyl, s.z)!; expect(Math.abs(d.diameter - s.d)).toBeLessThan(0.08); }
    expect(mvol(cyl)).toBeGreaterThan(20000);
  });
});
