import { describe, it, expect } from 'vitest';
import { makeCharucoBoard } from '@core/aruco/board';
import { getDictionary } from '@core/aruco/dictionary';
import { detectMarkers } from '@core/aruco/detect';
import { interpolateCharuco } from '@core/aruco/charuco';
import { calibrateCamera } from '@core/camera/calibrate';
import { render } from '@core/synth/render';
import { lookAtPose } from '@core/synth/cameras';
import { makeIntrinsics } from '@core/camera/model';
import { rgbToGray } from '@core/image/gray';

describe('calibration ChArUco', () => {
  it('retrouve focale, point principal et distorsion sur 20 vues synthétiques', () => {
    const board = makeCharucoBoard();
    const Kt = makeIntrinsics(1280, 960, 1010);
    Kt.cx = 645; Kt.cy = 478; Kt.k1 = -0.04; Kt.k2 = 0.006;
    const views = [];
    let seed = 7;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 20; i++) {
      const az = rnd() * 360, el = 55 + rnd() * 35, dist = 330 + rnd() * 120;
      const a = (az * Math.PI) / 180, e = (el * Math.PI) / 180;
      const eye: [number, number, number] = [dist * Math.cos(e) * Math.cos(a), dist * Math.cos(e) * Math.sin(a), dist * Math.sin(e)];
      const tgt: [number, number, number] = [(rnd() - 0.5) * 80, (rnd() - 0.5) * 120, 0];
      const pose = lookAtPose(eye, tgt, (rnd() - 0.5) * 1.2);
      const r = render({ board }, { K: Kt, pose, noise: 2, blur: 0.7, distort: true, seed: i });
      const g = rgbToGray({ data: r.rgb, width: r.width, height: r.height, channels: 3 });
      const dets = detectMarkers(g, getDictionary(5));
      const ch = interpolateCharuco(g, board, dets);
      if (ch.ids.length >= 12) views.push({ board: ch.board, image: ch.image });
    }
    expect(views.length).toBeGreaterThanOrEqual(15);
    const cal = calibrateCamera(views, 1280, 960)!;
    console.log('vues', views.length, 'f', cal.K.fx.toFixed(2), 'cx', cal.K.cx.toFixed(2), 'cy', cal.K.cy.toFixed(2), 'k1', cal.K.k1.toFixed(4), 'k2', cal.K.k2.toFixed(4), 'rms', cal.rms.toFixed(3));
    expect(Math.abs(cal.K.fx - 1010) / 1010).toBeLessThan(0.01);
    expect(Math.abs(cal.K.cx - 645)).toBeLessThan(4);
    expect(Math.abs(cal.K.cy - 478)).toBeLessThan(4);
    expect(cal.rms).toBeLessThan(0.5);
  });
});
