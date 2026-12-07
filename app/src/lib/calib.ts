import { calibrationKey, scaleIntrinsics, type CaptureMode, type Intrinsics } from '@core/camera/model';
import { calibrations, type CalibRecord } from './storage';

export interface CalibLookup {
  K: Intrinsics | null; record: CalibRecord | null;
  /** 'exact' : même résolution et même mode ; 'mise à l'échelle' : même format d'image, autre résolution ; 'mode différent' : photo/vidéo inversé ; 'aucune' */
  match: 'exact' | 'mise à l’échelle' | 'mode différent' | 'aucune';
  warning?: string;
}

/** Adapte un étalonnage à une taille d'image (orientation paysage/portrait, échelle). */
export function adaptIntrinsics(K: Intrinsics, w: number, h: number): Intrinsics {
  const kl = K.width >= K.height;
  const k = kl === (w >= h) ? K : { ...K, width: K.height, height: K.width, cx: K.cy, cy: K.cx };
  const o = scaleIntrinsics(k, w / k.width);
  o.width = w; o.height = h;
  return o;
}

/** Retrouve l'étalonnage adapté à une résolution + un mode, avec avertissement si ce n'est pas exact. */
export async function findCalibration(w: number, h: number, mode: CaptureMode): Promise<CalibLookup> {
  const exact = await calibrations.get(calibrationKey(w, h, mode));
  if (exact) return { K: adaptIntrinsics(exact.K, w, h), record: exact, match: 'exact' };
  const all = await calibrations.list();
  const ar = Math.max(w, h) / Math.min(w, h);
  const same = all.filter((c) => Math.abs(Math.max(c.width, c.height) / Math.min(c.width, c.height) - ar) / ar < 0.02);
  const sameMode = same.find((c) => c.mode === mode);
  if (sameMode) return { K: adaptIntrinsics(sameMode.K, w, h), record: sameMode, match: 'mise à l’échelle', warning: `Étalonnage réalisé à ${sameMode.width}×${sameMode.height} (${sameMode.mode === 'photo' ? 'photo' : 'vidéo'}) ; images en ${w}×${h}. Les dimensions sont déduites par mise à l’échelle : refaites l’étalonnage à cette résolution pour une précision maximale.` };
  const other = same[0];
  if (other) return { K: adaptIntrinsics(other.K, w, h), record: other, match: 'mode différent', warning: `L’étalonnage disponible a été fait en mode « ${other.mode === 'photo' ? 'photo' : 'vidéo'} » alors que ces images viennent du mode « ${mode === 'photo' ? 'photo' : 'vidéo'} » : la focale et la distorsion peuvent différer (recadrage, stabilisation). Refaites l’étalonnage dans ce mode.` };
  return { K: null, record: null, match: 'aucune', warning: 'Aucun étalonnage enregistré pour cet appareil. Faites d’abord l’étalonnage (étape 1) : sans lui, les dimensions seront fausses.' };
}
