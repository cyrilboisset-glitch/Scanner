import { h, button, toast, pickFiles, progressBar, promptDialog } from '../lib/dom';
import { sessions, settings, uid, type SessionRecord } from '../lib/storage';
import type { Mounted } from '../main';

async function extractVideoFrames(file: File, count: number, onProgress: (f: number) => void): Promise<{ blobs: Blob[]; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  const v = h('video', { muted: true, playsInline: true, preload: 'auto', src: url }) as HTMLVideoElement;
  try {
    await new Promise<void>((res, rej) => { v.onloadeddata = () => res(); v.onerror = () => rej(new Error('Vidéo illisible : ce format n’est pas pris en charge par le navigateur (essayez MP4/H.264 ou WebM).')); });
    // WebM produit par MediaRecorder : durée annoncée infinie → on force le calcul en cherchant très loin
    if (!Number.isFinite(v.duration)) {
      await new Promise<void>((res) => { const done = () => { v.removeEventListener('timeupdate', done); res(); }; v.addEventListener('timeupdate', done); v.currentTime = 1e9; });
      v.currentTime = 0;
    }
    const dur = v.duration;
    if (!Number.isFinite(dur) || dur <= 0) throw new Error('Durée de la vidéo inconnue.');
    const w = v.videoWidth, hh = v.videoHeight;
    const c = document.createElement('canvas'); c.width = w; c.height = hh; const g = c.getContext('2d')!;
    const out: Blob[] = [];
    const n = Math.max(6, Math.min(count, Math.floor(dur * 30)));
    for (let i = 0; i < n; i++) {
      const t = Math.min(dur - 0.01, ((i + 0.5) / n) * dur);
      await new Promise<void>((res) => { const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); v.currentTime = t; });
      g.drawImage(v, 0, 0, w, hh);
      out.push(await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encodage JPEG impossible'))), 'image/jpeg', 0.93)));
      onProgress((i + 1) / n);
    }
    return { blobs: out, w, h: hh };
  } finally { URL.revokeObjectURL(url); v.removeAttribute('src'); }
}

export default async function importer(): Promise<Mounted> {
  const st = await settings.get();
  const pb = progressBar(); pb.el.classList.add('hide');
  const countSel = h('select', { class: 'input', 'aria-label': 'Images à extraire' }, [60, 100, 150].map((n) => h('option', { value: n, selected: n === 100 }, `${n} images`))) as HTMLSelectElement;
  const kindSel = h('select', { class: 'input', 'aria-label': 'Planche' }, h('option', { value: 'ring', selected: st.boardKind === 'ring' }, 'Podium (disque Ø150)'), h('option', { value: 'a4', selected: st.boardKind === 'a4' }, 'Feuille A4')) as HTMLSelectElement;
  const tintBox = h('input', { type: 'checkbox', checked: st.tint }) as HTMLInputElement;
  const busy = (b: boolean) => { vBtn.disabled = pBtn.disabled = zBtn.disabled = b; pb.el.classList.toggle('hide', !b); };

  async function finish(source: SessionRecord['source'], mode: 'photo' | 'video', blobs: Blob[], w: number, hh: number, name: string) {
    const nm = (await promptDialog('Nom de la capture', 'Donnez un nom à cette pièce :', name)) ?? name;
    const rec: SessionRecord = { id: uid(), name: nm, created: Date.now(), source, mode, width: w, height: hh, boardKind: kindSel.value as 'ring' | 'a4', frames: [], tint: tintBox.checked };
    await sessions.put(rec);
    for (let i = 0; i < blobs.length; i++) { await sessions.putFrame(rec.id, i, blobs[i]); rec.frames.push({ id: i, w, h: hh }); pb.set(0.5 + 0.5 * (i + 1) / blobs.length, 'Enregistrement…'); }
    await sessions.put(rec);
    await settings.set({ boardKind: rec.boardKind, tint: rec.tint });
    location.hash = `#/traitement/${rec.id}`;
  }
  const vBtn = button('Choisir une vidéo', async () => {
    const [f] = await pickFiles('video/*'); if (!f) return;
    try { busy(true); pb.set(0, 'Extraction des images…'); const r = await extractVideoFrames(f, +countSel.value, (x) => pb.set(x * 0.5, `Extraction des images… ${Math.round(x * 100)} %`)); await finish('video', 'video', r.blobs, r.w, r.h, f.name.replace(/\.[^.]+$/, '')); }
    catch (e) { toast((e as Error).message, 'error'); busy(false); }
  }, 'primary big');
  const pBtn = button('Choisir des photos', async () => {
    const fs = await pickFiles('image/*', true); if (!fs.length) return;
    try {
      busy(true); pb.set(0, 'Lecture des photos…');
      fs.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
      let w = 0, hh = 0;
      for (let i = 0; i < fs.length; i++) {
        const bmp = await createImageBitmap(fs[i]);
        if (i === 0) { w = bmp.width; hh = bmp.height; } else if (bmp.width !== w || bmp.height !== hh) { bmp.close(); throw new Error(`Toutes les photos doivent avoir la même taille (${w}×${hh}) ; « ${fs[i].name} » fait ${bmp.width}×${bmp.height}.`); }
        bmp.close(); pb.set(0.5 * (i + 1) / fs.length, 'Lecture des photos…');
      }
      if (fs.length < 8) throw new Error('Il faut au moins 8 photos (idéalement 30 à 60) autour de la pièce.');
      await finish('photos', 'photo', fs, w, hh, 'Photos ' + new Date().toLocaleDateString('fr-FR'));
    } catch (e) { toast((e as Error).message, 'error'); busy(false); }
  }, 'big');
  const zBtn = button('Importer un paquet de capture (.zip)', async () => {
    const [f] = await pickFiles('.zip,application/zip'); if (!f) return;
    try { busy(true); pb.set(0.2, 'Lecture du paquet…'); const { importCapturePackage } = await import('../lib/package'); const id = await importCapturePackage(new Uint8Array(await f.arrayBuffer())); location.hash = `#/traitement/${id}`; }
    catch (e) { toast((e as Error).message, 'error'); busy(false); }
  }, 'ghost');
  const el = h('div', null,
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Réglages de l’import'),
      h('label', { class: 'field' }, 'Planche utilisée', kindSel), h('label', { class: 'check' }, tintBox, 'La planche a une zone centrale colorée'),
      h('label', { class: 'field' }, 'Pour une vidéo : nombre d’images à extraire', countSel),
      h('p', { class: 'muted' }, 'Vidéo : tournez autour de la pièce en gardant la planche visible. L’étalonnage « vidéo » de la même résolution sera utilisé. Photos : toutes de même taille, étalonnage « photo ».')),
    vBtn, h('div', { style: 'height:10px' }), pBtn, h('div', { style: 'height:10px' }), zBtn, pb.el);
  return { el };
}
