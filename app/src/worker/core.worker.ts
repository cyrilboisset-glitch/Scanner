/// <reference lib="webworker" />
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { initManifold } from '@core/mesh/ops';
import { getBoard } from '@core/aruco/board';
import { detectMarkers } from '@core/aruco/detect';
import { getDictionary } from '@core/aruco/dictionary';
import { interpolateCharuco } from '@core/aruco/charuco';
import { calibrateCamera } from '@core/camera/calibrate';
import { scaleIntrinsics, type Intrinsics } from '@core/camera/model';
import { analyzeFrame, cleanPoseSequence, resizeRGB, toGrayFromRGB, type FrameInfo } from '@core/pipeline/frames';
import { domeCoverage, selectFrames } from '@core/pipeline/select';
import { scanFromViews } from '@core/pipeline/scan';
import type { InputView } from '@core/pipeline/reconstruct';
import type { Stroke } from '@core/seg/segment';
import { ZONE_TINT } from '@core/pdf/boardsPdf';
import type { AnalyzeArgs, AnalyzeResult, CalibArgs, DetectArgs, DetectResult, ReconArgs, ReconResult, Rep, Req, ViewArgs, ViewResult } from './protocol';

const ctxW = self as unknown as DedicatedWorkerGlobalScope;
const post = (r: Rep, tr: Transferable[] = []) => ctxW.postMessage(r, tr);

let manifoldInit: Promise<void> | null = null;
function ensureManifold() {
  if (!manifoldInit) manifoldInit = initManifold(() => (Module as unknown as (o: unknown) => Promise<unknown>)({ locateFile: () => wasmUrl }));
  return manifoldInit;
}

// ───────────── état de la session en cours de traitement ─────────────
interface FrameState { info: FrameInfo; view: InputView }
let state: { frames: Map<number, FrameState>; boardKind: 'ring' | 'a4'; K: Intrinsics } | null = null;
let lastRecon: { masks: Map<number, Uint8Array>; views: Map<number, { rgb: Uint8Array; w: number; h: number }> } | null = null;

async function decode(blob: Blob): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') throw new Error('Ce navigateur ne sait pas décoder les images en arrière-plan (OffscreenCanvas). Utilisez un Chrome/Edge/Safari récent.');
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close();
  return { rgba: d.data, w: d.width, h: d.height };
}
function rgbaToRGB(rgba: Uint8ClampedArray, n: number): Uint8Array {
  const o = new Uint8Array(n * 3);
  for (let i = 0, j = 0; i < n; i++, j += 3) { o[j] = rgba[4 * i]; o[j + 1] = rgba[4 * i + 1]; o[j + 2] = rgba[4 * i + 2]; }
  return o;
}
function grayFromRGBA(rgba: Uint8ClampedArray, w: number, h: number) { return toGrayFromRGB(rgba, w, h, 4); }

// ───────────── opérations ─────────────
function opDetect(a: DetectArgs): DetectResult {
  const t0 = performance.now();
  const board = getBoard(a.boardKind);
  const gray = grayFromRGBA(a.rgba, a.w, a.h);
  const out: DetectResult = { nMarkers: 0, ids: [], corners: [], ms: 0 };
  if (a.charuco || a.boardKind === 'charuco') {
    const markers = detectMarkers(gray, getDictionary(board.bits), { maxSide: a.maxSide ?? 1600 });
    const ch = interpolateCharuco(gray, board, markers);
    out.nMarkers = markers.length; out.ids = markers.map((m) => m.id); out.corners = markers.map((m) => Array.from(m.corners));
    out.charuco = { ids: ch.ids, board: Array.from(ch.board), image: Array.from(ch.image) };
  } else if (a.K) {
    const { info, markers } = analyzeFrame(gray, board, a.K, 0, { maxSide: a.maxSide });
    out.nMarkers = markers.length; out.ids = markers.map((m) => m.id); out.corners = markers.map((m) => Array.from(m.corners));
    out.info = { pose: info.pose, rms: info.rms, maxErr: info.maxErr, inliers: info.inliers, azimuth: info.azimuth, elevation: info.elevation, sharpness: info.sharpness, blurRatio: info.blurRatio, usable: info.usable, reason: info.reason, center: info.center };
  } else {
    const markers = detectMarkers(gray, getDictionary(board.bits), { maxSide: a.maxSide ?? 1600 });
    out.nMarkers = markers.length; out.ids = markers.map((m) => m.id); out.corners = markers.map((m) => Array.from(m.corners));
  }
  out.ms = performance.now() - t0;
  return out;
}

function opCalibrate(a: CalibArgs) {
  const r = calibrateCamera(a.views.map((v) => ({ board: Float64Array.from(v.board), image: Float64Array.from(v.image) })), a.w, a.h, {});
  if (!r) return null;
  return { K: r.K, rms: r.rms, perView: r.perView, usedViews: r.usedViews, warnings: r.warnings };
}

async function opAnalyze(id: number, a: AnalyzeArgs): Promise<AnalyzeResult> {
  const board = getBoard(a.boardKind);
  const frames = new Map<number, FrameState>();
  const infos: FrameInfo[] = [];
  for (let i = 0; i < a.frames.length; i++) {
    const f = a.frames[i];
    post({ id, type: 'progress', stage: 'Analyse des images', frac: i / a.frames.length });
    const { rgba, w, h } = await decode(f.blob);
    const K = a.K.width === w ? a.K : scaleIntrinsics(a.K, w / a.K.width);
    const gray = grayFromRGBA(rgba, w, h);
    const { info, markers } = analyzeFrame(gray, board, K, f.id);
    // image de travail réduite
    const s = Math.min(1, a.workingWidth / w);
    const ww = Math.round(w * s), hh = Math.round(h * s);
    let rgb = rgbaToRGB(rgba, w * h);
    if (s < 1) rgb = resizeRGB({ data: rgb, width: w, height: h, channels: 3 }, ww, hh).data as Uint8Array;
    const view: InputView = { id: f.id, rgb, width: ww, height: hh, pose: info.pose!, markers: markers.map((m) => Float64Array.from(m.corners, (v) => v * s)) };
    infos.push(info);
    frames.set(f.id, { info, view });
  }
  let rejected: number[] = [];
  if (a.sequential) rejected = cleanPoseSequence(infos).rejected;
  const selected = selectFrames(infos, { max: a.maxFrames });
  const cov = domeCoverage(infos);
  state = { frames, boardKind: a.boardKind, K: a.K };
  lastRecon = null;
  const sel = new Set(selected);
  return {
    reports: infos.map((info) => ({ id: info.id, info: { ...info, pose: undefined as never, hasPose: !!info.pose }, selected: sel.has(info.id) })),
    selected, rejected,
    coverage: { perLevel: cov.perLevel, overall: cov.overall, cells: Array.from(cov.cells), nAz: cov.nAz },
  };
}

async function opReconstruct(id: number, a: ReconArgs): Promise<{ value: ReconResult; transfer: Transferable[] }> {
  if (!state) throw new Error('Aucune analyse en mémoire : relancez le traitement.');
  await ensureManifold();
  const board = getBoard(a.boardKind);
  const views = a.selected.map((i) => state!.frames.get(i)).filter((f): f is FrameState => !!f && !!f.view.pose).map((f) => f.view);
  if (views.length < 6) throw new Error(`Seulement ${views.length} image(s) exploitable(s) : il en faut au moins 6 (idéalement 30 à 60) autour de la pièce.`);
  const w0 = views[0].width;
  const K = state.K.width === w0 ? state.K : scaleIntrinsics(state.K, w0 / state.K.width);
  const tint = a.tint ? (ZONE_TINT.map((v) => Math.round(v * 255)) as [number, number, number]) : undefined;
  const strokes = a.strokes ? new Map<number, Stroke[]>(a.strokes) : undefined;
  const res = scanFromViews(views, K, board, {
    workingWidth: a.workingWidth, voxels: a.voxels, maxHeight: a.maxHeight, tolerance: a.tolerance, photometric: a.photometric, tint, strokes,
    printScale: a.printScale, onProgress: (stage, frac) => post({ id, type: 'progress', stage, frac }),
  });
  lastRecon = { masks: new Map(), views: new Map() };
  res.raw.views.forEach((v, i) => { lastRecon!.masks.set(v.id, res.raw.masks[i]); lastRecon!.views.set(v.id, { rgb: v.rgb as Uint8Array, w: v.width, h: v.height }); });
  const value: ReconResult = {
    positions: res.mesh.positions, indices: res.mesh.indices, health: res.health, dims: res.dims, log: res.log, timings: res.timings,
    voxelMm: res.raw.stats.voxelMm, gridDims: res.raw.stats.gridDims, viewIds: res.raw.views.map((v) => v.id),
  };
  return { value, transfer: [res.mesh.positions.buffer, res.mesh.indices.buffer] };
}

function opView(a: ViewArgs): { value: ViewResult; transfer: Transferable[] } {
  const v = lastRecon?.views.get(a.id), m = lastRecon?.masks.get(a.id);
  if (!v || !m) throw new Error('Vue indisponible.');
  const rgba = new Uint8ClampedArray(v.w * v.h * 4);
  for (let i = 0; i < v.w * v.h; i++) { rgba[4 * i] = v.rgb[3 * i]; rgba[4 * i + 1] = v.rgb[3 * i + 1]; rgba[4 * i + 2] = v.rgb[3 * i + 2]; rgba[4 * i + 3] = 255; }
  return { value: { rgba, mask: new Uint8Array(m), w: v.w, h: v.h }, transfer: [rgba.buffer] };
}

ctxW.onmessage = async (e: MessageEvent<Req>) => {
  const { id, op, args } = e.data;
  try {
    let value: unknown, transfer: Transferable[] = [];
    switch (op) {
      case 'init': await ensureManifold(); value = true; break;
      case 'detect': value = opDetect(args as DetectArgs); break;
      case 'calibrate': value = opCalibrate(args as CalibArgs); break;
      case 'analyze': value = await opAnalyze(id, args as AnalyzeArgs); break;
      case 'reconstruct': { const r = await opReconstruct(id, args as ReconArgs); value = r.value; transfer = r.transfer; break; }
      case 'view': { const r = opView(args as ViewArgs); value = r.value; transfer = r.transfer; break; }
      case 'free': state = null; lastRecon = null; value = true; break;
      default: throw new Error('opération inconnue : ' + op);
    }
    post({ id, type: 'result', value }, transfer);
  } catch (err) {
    post({ id, type: 'error', message: (err as Error).message || String(err) });
  }
};
