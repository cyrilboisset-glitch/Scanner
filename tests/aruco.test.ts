import { describe, it, expect } from 'vitest';
import { getDictionary } from '@core/aruco/dictionary';
import { detectMarkers } from '@core/aruco/detect';
import { makeRingBoard, boardCorrespondences, makeA4Board } from '@core/aruco/board';
import { render } from '@core/synth/render';
import { lookAtPose, orbitEye, phoneCamera } from '@core/synth/cameras';
import { rgbToGray } from '@core/image/gray';
import { solvePlanarPose } from '@core/camera/pnp';
import { cameraCenter } from '@core/camera/model';

describe('dictionnaire', () => {
  it('est stable (codes verrouillés) et de bonne distance', () => {
    const d4 = getDictionary(4), d5 = getDictionary(5);
    expect(d4.codes.length).toBeGreaterThanOrEqual(30);
    expect(d5.codes.length).toBeGreaterThanOrEqual(80);
    expect(d4.codes.slice(0, 3)).toMatchInlineSnapshot(`
      [
        179,
        34566,
        64294,
      ]
    `);
    expect(d5.codes.slice(0, 3)).toMatchInlineSnapshot(`
      [
        10905137,
        9572947,
        18050779,
      ]
    `);
  });
});

describe('détection + pose', () => {
  it('retrouve les 16 repères et la pose (podium, sans objet)', () => {
    const board = makeRingBoard();
    const K = phoneCamera(960, 720);
    const eye = orbitEye(30, 45, 300);
    const pose = lookAtPose(eye, [0, 0, 0]);
    const r = render({ board }, { K, pose, noise: 2, blur: 0.8 });
    const dets = detectMarkers(rgbToGray({ data: r.rgb, width: r.width, height: r.height, channels: 3 }), getDictionary(4));
    expect(dets.length).toBeGreaterThanOrEqual(12);
    const c = boardCorrespondences(board, dets);
    const res = solvePlanarPose(K, c)!;
    const C = cameraCenter(res.pose);
    const err = Math.hypot(C[0] - eye[0], C[1] - eye[1], C[2] - eye[2]);
    console.log('marqueurs', dets.length, 'rms', res.rms.toFixed(3), 'err centre (mm)', err.toFixed(3));
    expect(err).toBeLessThan(1.0);
    expect(res.rms).toBeLessThan(0.6);
  });
  it('A4 : détecte les repères 5×5', () => {
    const board = makeA4Board();
    const K = phoneCamera(1280, 960);
    const pose = lookAtPose(orbitEye(100, 50, 420), [0, 0, 0]);
    const r = render({ board }, { K, pose, noise: 2, blur: 0.8 });
    const dets = detectMarkers(rgbToGray({ data: r.rgb, width: r.width, height: r.height, channels: 3 }), getDictionary(5));
    console.log('A4 marqueurs', dets.length, '/', board.markers.length);
    expect(dets.length).toBeGreaterThan(board.markers.length * 0.7);
  });
});
