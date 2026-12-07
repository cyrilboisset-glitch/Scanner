import { CameraController, type CameraReport, type ResolutionChoice } from './camera';
import { h, button, toast } from './dom';

/** Bloc caméra réutilisable : vidéo, calque de dessin, bandeau d'état, message, commandes (résolution, source, verrouillage, zoom). */
export class CamView {
  el: HTMLElement;
  video = h('video', { playsInline: true, muted: true, autoplay: true, 'aria-label': 'Aperçu de la caméra' }) as HTMLVideoElement;
  overlay = h('canvas', { class: 'overlay-c' }) as HTMLCanvasElement;
  hud = h('div', { class: 'hud' });
  msg = h('div', { class: 'msg hide' });
  cam: CameraController;
  controls: HTMLElement;
  report: CameraReport | null = null;
  private resSel: HTMLSelectElement; private modeSel: HTMLSelectElement;
  private lockBtn: HTMLButtonElement; private zoomWrap: HTMLElement; private zoomInput: HTMLInputElement; private info: HTMLElement;
  onStarted?: (r: CameraReport) => void;

  constructor(opts: { allowPhotoMode?: boolean } = {}) {
    this.cam = new CameraController(this.video);
    this.el = h('div', { class: 'cam' }, this.video, this.overlay, this.hud, this.msg);
    this.resSel = h('select', { class: 'input', 'aria-label': 'Résolution' },
      h('option', { value: 'max' }, 'Résolution maximale'), h('option', { value: '4k' }, '4K (3840×2160)'), h('option', { value: '1080' }, 'Full HD (1920×1080)'), h('option', { value: '720' }, 'HD (1280×720)')) as HTMLSelectElement;
    this.modeSel = h('select', { class: 'input', 'aria-label': 'Source des images' },
      h('option', { value: 'video' }, 'Images du flux vidéo'), opts.allowPhotoMode === false ? null : h('option', { value: 'photo' }, 'Photos haute résolution (si disponible)')) as HTMLSelectElement;
    this.lockBtn = button('Verrouiller mise au point / exposition', async () => {
      try { const r = await this.cam.lock(); this.report = r; this.renderInfo(); toast(r.locks.length ? `Verrouillé : ${r.locks.join(', ')}` : 'Verrouillage impossible sur ce navigateur (voir détails)', r.locks.length ? 'ok' : 'info'); }
      catch (e) { toast((e as Error).message, 'error'); }
    }, 'small');
    this.zoomInput = h('input', { type: 'range', 'aria-label': 'Zoom', on: { input: () => this.cam.setZoom(+this.zoomInput.value) } }) as HTMLInputElement;
    this.zoomWrap = h('label', { class: 'field hide' }, 'Zoom optique (laissez à 1× si possible)', this.zoomInput);
    this.info = h('p', { class: 'muted', style: 'font-size:.85rem' });
    this.controls = h('div', null,
      h('div', { class: 'grid2' }, h('label', { class: 'field' }, 'Résolution', this.resSel), h('label', { class: 'field' }, 'Source', this.modeSel)),
      h('div', { class: 'row' }, this.lockBtn), this.zoomWrap, this.info);
  }
  get choice(): { res: ResolutionChoice; mode: 'photo' | 'video' } { return { res: this.resSel.value as ResolutionChoice, mode: this.modeSel.value as 'photo' | 'video' }; }
  set choice(v: { res: ResolutionChoice; mode: 'photo' | 'video' }) { this.resSel.value = v.res; this.modeSel.value = v.mode; }
  async start(): Promise<CameraReport> {
    const { res, mode } = this.choice;
    const r = await this.cam.start(res, mode);
    this.report = r;
    this.overlay.width = r.width; this.overlay.height = r.height;
    this.renderInfo();
    this.onStarted?.(r);
    return r;
  }
  private renderInfo() {
    const r = this.report; if (!r) return;
    this.info.textContent = `${r.label} — ${r.width}×${r.height}${r.fps ? ` @ ${Math.round(r.fps)} i/s` : ''}, source : ${r.mode === 'photo' ? 'photo' : 'flux vidéo'}.` + (r.locks.length ? ` Verrouillé : ${r.locks.join(', ')}.` : '') + (r.unsupported.length ? ` Non disponible : ${r.unsupported.join(' ; ')}.` : '');
    if (r.zoom && r.zoom.max > r.zoom.min) { this.zoomWrap.classList.remove('hide'); this.zoomInput.min = String(r.zoom.min); this.zoomInput.max = String(r.zoom.max); this.zoomInput.step = String(r.zoom.step); this.zoomInput.value = String(r.zoom.value); }
  }
  badge(text: string, kind: '' | 'ok' | 'warn' | 'err' = '') { return h('span', { class: 'badge ' + kind }, text); }
  setHud(items: [string, '' | 'ok' | 'warn' | 'err'][]) { this.hud.replaceChildren(...items.map(([t, k]) => this.badge(t, k))); }
  say(text: string | null) { this.msg.textContent = text ?? ''; this.msg.classList.toggle('hide', !text); }
  /** Dessine des quadrilatères (coordonnées en pixels du flux) et des points. */
  draw(fn: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    const g = this.overlay.getContext('2d')!;
    if (this.overlay.width !== this.cam.width || this.overlay.height !== this.cam.height) { this.overlay.width = this.cam.width; this.overlay.height = this.cam.height; }
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    fn(g, this.overlay.width, this.overlay.height);
  }
  stop() { this.cam.stop(); }
}

/** Boucle de détection : un seul calcul à la fois, pas d'empilement. */
export class Loop {
  private running = false; private timer = 0;
  constructor(private fn: () => Promise<void>, private minGapMs = 120) {}
  start() { if (this.running) return; this.running = true; const step = async () => { if (!this.running) return; const t = performance.now(); try { await this.fn(); } catch (e) { console.warn(e); } if (this.running) this.timer = window.setTimeout(step, Math.max(10, this.minGapMs - (performance.now() - t))); }; step(); }
  stop() { this.running = false; clearTimeout(this.timer); }
}
