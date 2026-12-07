import type { FrameInfo } from '@core/pipeline/frames';
import type { Intrinsics } from '@core/camera/model';
import type { MeshHealth } from '@core/mesh/clean';
import type { Stroke } from '@core/seg/segment';

export interface Req { id: number; op: string; args: unknown }
export type Rep =
  | { id: number; type: 'result'; value: unknown }
  | { id: number; type: 'progress'; stage: string; frac: number }
  | { id: number; type: 'error'; message: string };

export interface DetectArgs { rgba: Uint8ClampedArray; w: number; h: number; boardKind: 'ring' | 'a4' | 'charuco'; K?: Intrinsics; maxSide?: number; charuco?: boolean }
export interface DetectResult {
  nMarkers: number; ids: number[]; corners: number[][];
  info?: Pick<FrameInfo, 'pose' | 'rms' | 'maxErr' | 'inliers' | 'azimuth' | 'elevation' | 'sharpness' | 'blurRatio' | 'usable' | 'reason' | 'center'>;
  charuco?: { ids: number[]; board: number[]; image: number[] };
  ms: number;
}
export interface CalibArgs { views: { board: number[]; image: number[] }[]; w: number; h: number }
export interface AnalyzeArgs {
  frames: { id: number; blob: Blob }[];
  K: Intrinsics; boardKind: 'ring' | 'a4'; workingWidth: number; sequential: boolean; maxFrames: number;
}
export interface FrameReport { id: number; info: Omit<FrameInfo, 'pose'> & { hasPose: boolean }; selected: boolean }
export interface AnalyzeResult { reports: FrameReport[]; selected: number[]; coverage: { perLevel: number[]; overall: number; cells: number[]; nAz: number }; rejected: number[] }
export interface ReconArgs {
  boardKind: 'ring' | 'a4'; selected: number[]; K: Intrinsics;
  voxels: number; workingWidth: number; maxHeight: number; tolerance: number; photometric: boolean;
  tint: boolean; printScale: number;
  strokes?: [number, Stroke[]][];
}
export interface ReconResult {
  positions: Float32Array; indices: Uint32Array; health: MeshHealth; dims: [number, number, number];
  log: string[]; timings: Record<string, number>; voxelMm: number; gridDims: [number, number, number];
  /** vignettes d'enveloppe par vue (id → angle) pour contrôle */
  viewIds: number[];
}
export interface ViewArgs { id: number }
export interface ViewResult { rgba: Uint8ClampedArray; mask: Uint8Array; w: number; h: number }
