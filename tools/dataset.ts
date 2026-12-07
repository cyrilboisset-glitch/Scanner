import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { makeSyntheticScan, SynthOptions, SynthFrame } from '../core/src/synth/dataset';
import { Pose } from '../core/src/camera/model';

/** Jeu de données synthétique mis en cache sur disque (out/datasets/<nom>). */
export function getDataset(name: string, opts: SynthOptions): SynthFrame[] {
  const dir = `out/datasets/${name}`;
  const meta = `${dir}/meta.json`;
  if (existsSync(meta)) {
    const m = JSON.parse(readFileSync(meta, 'utf8')) as { w: number; h: number; frames: { pose: { R: number[]; t: number[] }; az: number; el: number; th: number }[] };
    const rgbAll = readFileSync(`${dir}/rgb.bin`), maskAll = readFileSync(`${dir}/mask.bin`), depAll = readFileSync(`${dir}/depth.bin`);
    const n3 = m.w * m.h * 3, n1 = m.w * m.h;
    return m.frames.map((f, i) => ({
      rgb: new Uint8Array(rgbAll.buffer, rgbAll.byteOffset + i * n3, n3), width: m.w, height: m.h,
      mask: new Uint8Array(maskAll.buffer, maskAll.byteOffset + i * n1, n1),
      depth: new Float32Array(depAll.buffer.slice(depAll.byteOffset + i * n1 * 4, depAll.byteOffset + (i + 1) * n1 * 4)),
      pose: { R: Float64Array.from(f.pose.R), t: f.pose.t as [number, number, number] } as Pose, azimuth: f.az, elevation: f.el, theta: f.th,
    }));
  }
  const frames = makeSyntheticScan(opts);
  mkdirSync(dir, { recursive: true });
  writeFileSync(meta, JSON.stringify({ w: frames[0].width, h: frames[0].height, frames: frames.map((f) => ({ pose: { R: Array.from(f.pose.R), t: f.pose.t }, az: f.azimuth, el: f.elevation, th: f.theta })) }));
  writeFileSync(`${dir}/rgb.bin`, Buffer.concat(frames.map((f) => Buffer.from(f.rgb.buffer, f.rgb.byteOffset, f.rgb.byteLength))));
  writeFileSync(`${dir}/mask.bin`, Buffer.concat(frames.map((f) => Buffer.from(f.mask.buffer, f.mask.byteOffset, f.mask.byteLength))));
  writeFileSync(`${dir}/depth.bin`, Buffer.concat(frames.map((f) => Buffer.from(f.depth.buffer, f.depth.byteOffset, f.depth.byteLength))));
  return frames;
}
