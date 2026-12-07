/**
 * Caméra : getUserMedia à la résolution maximale, verrouillage mise au point / exposition / balance des blancs
 * quand l'API le permet (détection de fonctionnalités, repli silencieux), zoom, prise de photo haute résolution.
 */
export interface CameraReport {
  width: number; height: number; label: string; fps: number;
  mode: 'photo' | 'video';
  locks: string[];          // verrous réellement appliqués
  unsupported: string[];    // verrous demandés mais indisponibles
  zoom?: { min: number; max: number; step: number; value: number };
  torch: boolean;
}
export type ResolutionChoice = 'max' | '4k' | '1080' | '720';
const RES: Record<ResolutionChoice, { w: number; h: number }> = { max: { w: 7680, h: 4320 }, '4k': { w: 3840, h: 2160 }, '1080': { w: 1920, h: 1080 }, '720': { w: 1280, h: 720 } };

type CapsExt = MediaTrackCapabilities & { focusMode?: string[]; exposureMode?: string[]; whiteBalanceMode?: string[]; zoom?: { min: number; max: number; step: number }; torch?: boolean; focusDistance?: { min: number; max: number }; exposureTime?: { min: number; max: number }; iso?: { min: number; max: number }; colorTemperature?: { min: number; max: number } };
type SettingsExt = MediaTrackSettings & { focusMode?: string; focusDistance?: number; exposureTime?: number; iso?: number; colorTemperature?: number; zoom?: number };

export class CameraController {
  stream: MediaStream | null = null;
  video: HTMLVideoElement;
  mode: 'photo' | 'video' = 'video';
  private imageCapture: { takePhoto(o?: unknown): Promise<Blob> } | null = null;
  private work = document.createElement('canvas');
  report: CameraReport | null = null;
  private locks: string[] = [];
  private unsupported: string[] = [];

  constructor(video: HTMLVideoElement) { this.video = video; video.playsInline = true; video.muted = true; video.autoplay = true; }

  static supported() { return !!navigator.mediaDevices?.getUserMedia; }

  async start(res: ResolutionChoice = 'max', mode: 'photo' | 'video' = 'video', deviceId?: string): Promise<CameraReport> {
    if (!CameraController.supported()) throw new Error('La caméra n’est pas disponible : ouvrez l’application en HTTPS (ou depuis l’écran d’accueil) et autorisez la caméra.');
    this.stop();
    const r = RES[res];
    const base: MediaTrackConstraints = deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } };
    const attempts: MediaStreamConstraints[] = [
      { audio: false, video: { ...base, width: { ideal: r.w }, height: { ideal: r.h }, frameRate: { ideal: 30 } } },
      { audio: false, video: { ...base, width: { ideal: r.w }, height: { ideal: r.h } } },
      { audio: false, video: true },
    ];
    let lastErr: unknown = null;
    for (const c of attempts) {
      try { this.stream = await navigator.mediaDevices.getUserMedia(c); break; } catch (e) { lastErr = e; if ((e as DOMException).name === 'NotAllowedError') break; }
    }
    if (!this.stream) throw new Error(explainCameraError(lastErr));
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => undefined);
    await new Promise<void>((ok) => { if (this.video.videoWidth) ok(); else this.video.addEventListener('loadedmetadata', () => ok(), { once: true }); });
    this.mode = mode;
    this.locks = []; this.unsupported = [];
    const track = this.stream.getVideoTracks()[0];
    const IC = (globalThis as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { takePhoto(o?: unknown): Promise<Blob>; getPhotoCapabilities?(): Promise<{ imageWidth?: { max: number }; imageHeight?: { max: number } }> } }).ImageCapture;
    this.imageCapture = null;
    if (mode === 'photo') {
      if (IC) { try { this.imageCapture = new IC(track); } catch { this.imageCapture = null; } }
      if (!this.imageCapture) { this.mode = 'video'; this.unsupported.push('photo haute résolution (ImageCapture indisponible : images du flux vidéo utilisées)'); }
    }
    this.report = this.buildReport();
    return this.report;
  }

  private buildReport(): CameraReport {
    const track = this.stream!.getVideoTracks()[0];
    const caps = (track.getCapabilities?.() ?? {}) as CapsExt;
    const st = (track.getSettings?.() ?? {}) as SettingsExt;
    return {
      width: this.video.videoWidth, height: this.video.videoHeight, label: track.label || 'caméra', fps: st.frameRate ?? 0, mode: this.mode,
      locks: [...this.locks], unsupported: [...this.unsupported],
      zoom: caps.zoom ? { min: caps.zoom.min, max: caps.zoom.max, step: caps.zoom.step || 0.1, value: st.zoom ?? caps.zoom.min } : undefined,
      torch: !!caps.torch,
    };
  }

  /** Verrouille mise au point, exposition et balance des blancs sur les valeurs actuelles (si l'API le permet). */
  async lock(): Promise<CameraReport> {
    const track = this.stream?.getVideoTracks()[0];
    if (!track) throw new Error('Caméra non démarrée.');
    this.locks = []; this.unsupported = [];
    const caps = (track.getCapabilities?.() ?? {}) as CapsExt;
    const st = (track.getSettings?.() ?? {}) as SettingsExt;
    const tryApply = async (name: string, adv: Record<string, unknown>) => {
      try { await track.applyConstraints({ advanced: [adv as MediaTrackConstraintSet] }); this.locks.push(name); }
      catch { this.unsupported.push(name); }
    };
    if (caps.focusMode?.includes('manual') && st.focusDistance !== undefined) await tryApply('mise au point', { focusMode: 'manual', focusDistance: st.focusDistance });
    else if (caps.focusMode?.includes('single-shot')) await tryApply('mise au point', { focusMode: 'single-shot' });
    else this.unsupported.push('mise au point (non verrouillable sur ce navigateur)');
    if (caps.exposureMode?.includes('manual') && st.exposureTime !== undefined) await tryApply('exposition', { exposureMode: 'manual', exposureTime: st.exposureTime, ...(st.iso !== undefined ? { iso: st.iso } : {}) });
    else this.unsupported.push('exposition (non verrouillable sur ce navigateur)');
    if (caps.whiteBalanceMode?.includes('manual') && st.colorTemperature !== undefined) await tryApply('balance des blancs', { whiteBalanceMode: 'manual', colorTemperature: st.colorTemperature });
    else this.unsupported.push('balance des blancs (non verrouillable sur ce navigateur)');
    this.report = this.buildReport();
    return this.report;
  }
  async setZoom(z: number) { try { await this.stream?.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] }); } catch { /* sans zoom */ } }
  async setTorch(on: boolean) { try { await this.stream?.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }); } catch { /* pas de torche */ } }

  get width() { return this.video.videoWidth; }
  get height() { return this.video.videoHeight; }

  /** Image réduite (côté max `maxSide`) pour la détection en direct. */
  grabSmall(maxSide = 960): { rgba: Uint8ClampedArray; w: number; h: number; scale: number } | null {
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    if (!vw || this.video.readyState < 2) return null;
    const s = Math.min(1, maxSide / Math.max(vw, vh));
    const w = Math.round(vw * s), h = Math.round(vh * s);
    this.work.width = w; this.work.height = h;
    const g = this.work.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(this.video, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h);
    return { rgba: d.data, w, h, scale: s };
  }
  /** Image pleine résolution encodée en JPEG (photo haute résolution si le mode « photo » est disponible). */
  async grabFull(quality = 0.93): Promise<{ blob: Blob; w: number; h: number }> {
    if (this.mode === 'photo' && this.imageCapture) {
      try { const b = await this.imageCapture.takePhoto(); const bmp = await createImageBitmap(b); const r = { blob: b, w: bmp.width, h: bmp.height }; bmp.close(); return r; } catch { /* repli flux */ }
    }
    const c = document.createElement('canvas');
    c.width = this.video.videoWidth; c.height = this.video.videoHeight;
    c.getContext('2d')!.drawImage(this.video, 0, 0);
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encodage JPEG impossible'))), 'image/jpeg', quality));
    return { blob, w: c.width, h: c.height };
  }
  /** Image pleine résolution brute (RGBA) : photo haute résolution si disponible, sinon image du flux. */
  async grabFullRGBA(): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
    if (this.mode === 'photo' && this.imageCapture) {
      try {
        const b = await this.imageCapture.takePhoto(); const bmp = await createImageBitmap(b);
        const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
        const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(bmp, 0, 0); bmp.close();
        const d = g.getImageData(0, 0, c.width, c.height); return { rgba: d.data, w: d.width, h: d.height };
      } catch { /* repli flux */ }
    }
    const c = document.createElement('canvas'); c.width = this.video.videoWidth; c.height = this.video.videoHeight;
    const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(this.video, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height); return { rgba: d.data, w: d.width, h: d.height };
  }
  stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null; this.video.srcObject = null; this.imageCapture = null;
  }
}

export function explainCameraError(e: unknown): string {
  const n = (e as DOMException | undefined)?.name;
  if (n === 'NotAllowedError') return 'Accès à la caméra refusé. Autorisez la caméra pour ce site dans les réglages du navigateur, puis rechargez la page.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Aucune caméra compatible n’a été trouvée sur cet appareil.';
  if (n === 'NotReadableError') return 'La caméra est utilisée par une autre application. Fermez-la puis réessayez.';
  return 'Impossible de démarrer la caméra' + (e ? ` (${(e as Error).message ?? e})` : '') + '.';
}

/** Annonces vocales françaises (facultatif, détecté). */
export class Voice {
  enabled = false;
  private last = '';
  private lastT = 0;
  static supported() { return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined'; }
  say(msg: string, minGapMs = 4000) {
    if (!this.enabled || !Voice.supported()) return;
    const now = Date.now();
    if (msg === this.last && now - this.lastT < minGapMs * 2) return;
    if (now - this.lastT < minGapMs) return;
    this.last = msg; this.lastT = now;
    const u = new SpeechSynthesisUtterance(msg); u.lang = 'fr-FR'; u.rate = 1.05;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
}
