import { h, button, toast, fmt, progressBar, promptDialog } from '../lib/dom';
import { heavyWorker } from '../lib/workerClient';
import { sessions, settings, scans, uid, type ScanRecord, type SessionRecord } from '../lib/storage';
import { findCalibration, type CalibLookup } from '../lib/calib';
import { makeIntrinsics } from '@core/camera/model';
import { writeSTL } from '@core/io/stl';
import { meshVolume } from '@core/mesh/mesh';
import { meshThumbnail } from '../lib/thumb';
import type { AnalyzeResult, ReconArgs, ReconResult, ViewResult } from '../worker/protocol';
import type { Stroke } from '@core/seg/segment';
import type { Mounted, Ctx } from '../main';

const PRESETS = { rapide: { voxels: 128, workingWidth: 640, label: 'Rapide (aperçu, ~1 min)' }, standard: { voxels: 192, workingWidth: 800, label: 'Standard' }, fin: { voxels: 256, workingWidth: 1024, label: 'Fin (plus long, plus de mémoire)' } } as const;

export default async function processScreen(ctx: Ctx): Promise<Mounted> {
  const id = ctx.params.id;
  const session = id ? await sessions.get(id) : undefined;
  if (!session) return { el: h('div', { class: 'card err' }, 'Capture introuvable. ', h('a', { href: '#/accueil' }, 'Accueil')) };
  const st = await settings.get();
  ctx.setTitle(session.name);
  const calib: CalibLookup = await findCalibration(session.width, session.height, session.mode);
  let useApprox = false;
  const strokes = new Map<number, Stroke[]>();
  let analysis: AnalyzeResult | null = null;
  let scanId: string | null = (await scans.list()).find((s) => s.sessionId === session.id)?.id ?? null;
  let running = false;

  const out = h('div'); const pb = progressBar(); pb.el.classList.add('hide');
  const stageEl = h('p', { class: 'muted' });
  const cancelBtn = button('Annuler', () => { heavyWorker.terminate('annulé'); }, 'danger hide');
  const presetSel = h('select', { class: 'input', 'aria-label': 'Qualité' }, (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => h('option', { value: k, selected: k === st.preset }, PRESETS[k].label))) as HTMLSelectElement;
  const photoBox = h('input', { type: 'checkbox', checked: st.photometric }) as HTMLInputElement;
  const tintBox = h('input', { type: 'checkbox', checked: session.tint }) as HTMLInputElement;
  const hInput = h('input', { type: 'number', class: 'input', min: '10', max: '300', value: String(st.maxHeight), 'aria-label': 'Hauteur maximale (mm)' }) as HTMLInputElement;
  const tolSel = h('select', { class: 'input', 'aria-label': 'Tolérance' }, h('option', { value: '0' }, 'Stricte (0)'), h('option', { value: '1', selected: true }, 'Normale (1 image peut se tromper)'), h('option', { value: '2' }, 'Tolérante (2 images)')) as HTMLSelectElement;
  const scaleNote = st.printScale !== 1 ? h('p', { class: 'muted' }, `Échelle d’impression corrigée : carré témoin mesuré ${fmt(st.printScale * 50, 2)} mm (×${fmt(1 / st.printScale, 4)}).`) : null;

  function K() { return calib.K ?? (useApprox ? makeIntrinsics(session!.width, session!.height, 0.8 * Math.max(session!.width, session!.height)) : null); }

  const startBtn = button('Lancer le traitement', () => run(), 'primary big');
  if (!calib.K) startBtn.disabled = true;
  const approxBox = h('input', { type: 'checkbox', on: { change: () => { useApprox = approxBox.checked; startBtn.disabled = !K(); } } }) as HTMLInputElement;

  async function run() {
    const Kc = K(); if (!Kc || running) return;
    running = true; startBtn.disabled = true; out.replaceChildren(); pb.el.classList.remove('hide'); cancelBtn.classList.remove('hide');
    await settings.set({ preset: presetSel.value as 'rapide', photometric: photoBox.checked, maxHeight: +hInput.value || 120 });
    try {
      const blobs: { id: number; blob: Blob }[] = [];
      for (const f of session!.frames) { const b = await sessions.frameBlob(session!.id, f.id); if (b) blobs.push({ id: f.id, blob: b }); }
      if (blobs.length < 8) throw new Error(`Seulement ${blobs.length} image(s) lisible(s) : il en faut au moins 8.`);
      const P = PRESETS[presetSel.value as keyof typeof PRESETS];
      const onProgress = (stage: string, frac: number) => { pb.set(frac, `${stage} — ${Math.round(frac * 100)} %`); stageEl.textContent = stage; };
      analysis = await heavyWorker.call<AnalyzeResult>('analyze', { frames: blobs, K: Kc, boardKind: session!.boardKind, workingWidth: P.workingWidth, sequential: session!.source !== 'photos', maxFrames: 60 }, { onProgress }).promise;
      renderReport(analysis);
      if (analysis.selected.length < 8) throw new Error(`Seulement ${analysis.selected.length} image(s) exploitable(s) sur ${blobs.length}. Causes fréquentes : planche partiellement cachée, images floues, étalonnage d’une autre résolution. Voir le tableau ci-dessous.`);
      await reconstruct(Kc);
    } catch (e) {
      const m = (e as Error).message;
      if (m !== 'annulé') out.append(h('div', { class: 'card err' }, h('h3', { style: 'margin-top:0' }, 'Le traitement n’a pas abouti'), h('p', null, m)));
      else toast('Traitement annulé', 'info');
    } finally { running = false; startBtn.disabled = !K(); pb.el.classList.add('hide'); cancelBtn.classList.add('hide'); stageEl.textContent = ''; }
  }

  async function reconstruct(Kc: NonNullable<ReturnType<typeof K>>) {
    const P = PRESETS[presetSel.value as keyof typeof PRESETS];
    const args: ReconArgs = { boardKind: session!.boardKind, selected: analysis!.selected, K: Kc, voxels: P.voxels, workingWidth: P.workingWidth, maxHeight: +hInput.value || 120, tolerance: +tolSel.value, photometric: photoBox.checked, tint: tintBox.checked, printScale: st.printScale, strokes: [...strokes.entries()] };
    pb.el.classList.remove('hide'); cancelBtn.classList.remove('hide');
    const r = await heavyWorker.call<ReconResult>('reconstruct', args, { onProgress: (stage, frac) => { pb.set(frac, `${stage} — ${Math.round(frac * 100)} %`); stageEl.textContent = stage; } }).promise;
    const mesh = { positions: r.positions, indices: r.indices };
    const rec: ScanRecord = { id: scanId ?? uid(), name: session!.name, created: Date.now(), sessionId: session!.id, dims: r.dims, triangles: r.health.triangles, watertight: r.health.watertight, volume: Math.abs(meshVolume(mesh)), thumb: meshThumbnail(mesh) };
    const old = scanId ? await scans.get(scanId) : undefined; if (old) rec.name = old.name;
    await scans.putMesh(rec.id, new Blob([writeSTL(mesh) as BlobPart], { type: 'model/stl' }));
    await scans.put(rec); scanId = rec.id;
    renderResult(r, rec);
    renderMaskReview(r.viewIds);
  }

  function renderReport(a: AnalyzeResult) {
    const usable = a.reports.filter((r) => r.info.usable).length;
    const reasons = new Map<string, number>(); a.reports.forEach((r) => { if (!r.info.usable) reasons.set(r.info.reason ?? 'inconnue', (reasons.get(r.info.reason ?? 'inconnue') ?? 0) + 1); });
    const els = a.reports.filter((r) => r.selected).map((r) => r.info.elevation);
    const maxEl = Math.max(...els), minEl = Math.min(...els);
    const advice: [string, 'err' | 'warn'][] = [];
    if (els.length && maxEl < 45) advice.push([`Aucune vue au-dessus de ${Math.round(maxEl)}° : le dessus de la pièce sera mal défini (forme aberrante possible). Refaites un tour à 60–70°.`, 'err']);
    if (els.length && minEl > 30) advice.push([`Aucune vue sous ${Math.round(minEl)}° : la hauteur de la pièce sera surestimée. Ajoutez un tour à 15–20°.`, 'warn']);
    out.append(h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Qualité des images'),
      ...advice.map(([t, k]) => h('p', { class: 'badge ' + k, style: 'display:block;white-space:normal' }, t)),
      h('p', null, `${usable} image(s) exploitable(s) sur ${a.reports.length} ; ${a.selected.length} retenue(s) pour la reconstruction. Couverture du dôme : ${Math.round(a.coverage.overall * 100)} %.`),
      reasons.size ? h('ul', { class: 'tight' }, [...reasons].map(([k, v]) => h('li', null, `${v} image(s) rejetée(s) : ${k}`))) : null,
      a.coverage.overall < 0.5 ? h('p', { class: 'badge warn' }, 'Couverture faible : refaites un tour à une autre hauteur pour de meilleurs résultats.') : null,
      h('details', null, h('summary', null, 'Détail image par image'), h('table', null,
        h('thead', null, h('tr', null, ['N°', 'Azimut', 'Élév.', 'Repères', 'RMS px', 'Netteté', 'État'].map((t) => h('th', { class: t === 'N°' ? '' : 'num' }, t)))),
        h('tbody', null, a.reports.map((r) => h('tr', null, h('td', null, String(r.id)), h('td', { class: 'num' }, r.info.hasPose ? String(Math.round(r.info.azimuth)) : '—'), h('td', { class: 'num' }, r.info.hasPose ? String(Math.round(r.info.elevation)) : '—'),
          h('td', { class: 'num' }, String(r.info.nMarkers)), h('td', { class: 'num' }, fmt(r.info.rms, 2)), h('td', { class: 'num' }, fmt(r.info.sharpness, 0)), h('td', null, r.selected ? 'retenue' : (r.info.reason ?? 'non retenue')))))))));
  }

  function renderResult(r: ReconResult, rec: ScanRecord) {
    const hl = r.health;
    out.append(h('div', { class: 'card ' + (hl.watertight ? 'okc' : 'warn') },
      h('h3', { style: 'margin-top:0' }, 'Résultat'),
      h('img', { src: rec.thumb, alt: 'Aperçu', style: 'width:140px;border-radius:10px;float:right;margin-left:10px' }),
      h('p', null, h('b', null, `${fmt(r.dims[0], 1)} × ${fmt(r.dims[1], 1)} × ${fmt(r.dims[2], 1)} mm`), ` — ${hl.triangles.toLocaleString('fr-FR')} triangles, `, h('span', { class: 'badge ' + (hl.watertight ? 'ok' : 'warn') }, hl.watertight ? 'étanche' : 'non étanche')),
      h('p', { class: 'muted' }, `Voxel ${fmt(r.voxelMm, 2)} mm (grille ${r.gridDims.join('×')}). Temps : ${fmt((r.timings.total ?? 0) / 1000, 1)} s.`),
      r.log.length ? h('ul', { class: 'tight muted' }, r.log.map((l) => h('li', null, l))) : null,
      h('div', { class: 'row', style: 'clear:both' }, h('a', { class: 'btn primary', href: `#/resultat/${rec.id}` }, 'Voir, éditer, exporter'), button('Refaire avec d’autres réglages', () => { startBtn.scrollIntoView(); }, 'ghost'))));
  }

  function renderMaskReview(viewIds: number[]) {
    const box = h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Contrôler le détourage'),
      h('p', { class: 'muted' }, 'Touchez une vue pour vérifier la silhouette (contour cyan). Peignez en vert ce qui appartient à la pièce, en rouge ce qui est du fond, puis recalculez.'));
    const grid = h('div', { class: 'row' });
    const editor = h('div');
    viewIds.forEach((vid, i) => grid.append(button(`Vue ${i + 1}`, () => openView(vid, editor), 'small')));
    box.append(grid, editor, button('Recalculer avec les retouches', async () => {
      if (running) return; running = true; startBtn.disabled = true;
      try { for (const e of [...out.querySelectorAll('.card')].slice(-2)) e.remove(); await reconstruct(K()!); } catch (e) { if ((e as Error).message !== 'annulé') toast((e as Error).message, 'error'); } finally { running = false; startBtn.disabled = false; pb.el.classList.add('hide'); cancelBtn.classList.add('hide'); }
    }, 'primary'));
    out.append(box);
  }

  async function openView(vid: number, editor: HTMLElement) {
    editor.replaceChildren(h('p', null, 'Chargement…'));
    let v: ViewResult;
    try { v = await heavyWorker.call<ViewResult>('view', { id: vid }).promise; } catch (e) { editor.replaceChildren(h('p', { class: 'badge err' }, (e as Error).message)); return; }
    const c = h('canvas', { width: v.w, height: v.h }) as HTMLCanvasElement; const g = c.getContext('2d')!;
    const base = new ImageData(new Uint8ClampedArray(v.rgba), v.w, v.h);
    let label: 0 | 1 = 1; let radius = Math.max(6, Math.round(v.w / 40));
    const list = strokes.get(vid) ?? []; strokes.set(vid, list);
    const draw = () => {
      g.putImageData(base, 0, 0);
      const o = g.getImageData(0, 0, v.w, v.h); const d = o.data;
      for (let y = 1; y < v.h - 1; y++) for (let x = 1; x < v.w - 1; x++) {
        const p = y * v.w + x; const m = v.mask[p];
        if (m !== v.mask[p - 1] || m !== v.mask[p + 1] || m !== v.mask[p - v.w] || m !== v.mask[p + v.w]) { d[4 * p] = 0; d[4 * p + 1] = 240; d[4 * p + 2] = 255; }
        else if (!m) { d[4 * p] = d[4 * p] * 0.6; d[4 * p + 1] = d[4 * p + 1] * 0.6; d[4 * p + 2] = d[4 * p + 2] * 0.6; }
      }
      g.putImageData(o, 0, 0);
      for (const s of list) { g.fillStyle = s.label ? 'rgba(61,220,132,.7)' : 'rgba(255,93,93,.7)'; g.beginPath(); g.arc(s.x, s.y, s.r, 0, 7); g.fill(); }
    };
    draw();
    let down = false;
    const pos = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * v.w, y: ((e.clientY - r.top) / r.height) * v.h }; };
    const add = (e: PointerEvent) => { const p = pos(e); list.push({ x: p.x, y: p.y, r: radius, label }); draw(); };
    c.addEventListener('pointerdown', (e) => { down = true; c.setPointerCapture(e.pointerId); add(e); });
    c.addEventListener('pointermove', (e) => { if (down) add(e); });
    c.addEventListener('pointerup', () => { down = false; });
    const modeBtn = button('Pinceau : objet (vert)', () => { label = label ? 0 : 1; modeBtn.textContent = label ? 'Pinceau : objet (vert)' : 'Pinceau : fond (rouge)'; }, 'small');
    const rad = h('input', { type: 'range', min: '3', max: String(Math.round(v.w / 8)), value: String(radius), 'aria-label': 'Taille du pinceau', on: { input: () => { radius = +rad.value; } } }) as HTMLInputElement;
    editor.replaceChildren(h('div', { class: 'maskwrap', style: 'touch-action:none' }, c), h('div', { class: 'row' }, modeBtn, button('Effacer les traits', () => { list.length = 0; draw(); }, 'small ghost')), rad,
      h('p', { class: 'muted' }, 'Bleu clair : contour calculé. Zones sombres : fond.'));
  }

  const el = h('div', null,
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, session.name),
      h('p', { class: 'muted' }, `${session.frames.length} image(s) ${session.width}×${session.height}, source : ${{ 'camera-podium': 'caméra (podium)', 'camera-main': 'caméra (main levée)', video: 'vidéo importée', photos: 'photos importées' }[session.source]}, ${session.mode === 'photo' ? 'photo' : 'vidéo'}.`),
      calib.match === 'exact' ? h('p', null, h('span', { class: 'badge ok' }, 'Étalonnage exact'), ` ${fmt(calib.record!.rms)} px`)
        : h('div', { class: 'card ' + (calib.match === 'aucune' ? 'err' : 'warn') }, h('b', null, calib.match === 'aucune' ? 'Pas d’étalonnage pour cette résolution' : 'Étalonnage approximatif'), h('p', null, calib.warning), h('a', { class: 'btn small', href: '#/calibration' }, 'Étalonner'),
          calib.match === 'aucune' ? h('label', { class: 'check' }, approxBox, 'Continuer avec une focale estimée (cotes NON fiables)') : null)),
    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Réglages'),
      h('label', { class: 'field' }, 'Qualité', presetSel),
      h('label', { class: 'field' }, 'Hauteur maximale de la pièce (mm)', hInput),
      h('label', { class: 'field' }, 'Tolérance de détourage', tolSel),
      h('label', { class: 'check' }, tintBox, 'La zone centrale de la planche est colorée'),
      h('label', { class: 'check' }, photoBox, 'Raffinement photométrique (expérimental : peut creuser les surfaces peu texturées)'),
      scaleNote),
    startBtn, pb.el, stageEl, cancelBtn, out,
    h('div', { class: 'row' }, h('a', { class: 'btn ghost', href: '#/bibliotheque' }, 'Bibliothèque'),
      button('Renommer', async () => { const n = await promptDialog('Renommer', 'Nouveau nom :', session.name); if (n) { session.name = n; await sessions.put(session as SessionRecord); ctx.setTitle(n); } }, 'ghost')));
  if (scanId) { const sc = await scans.get(scanId); if (sc) out.append(h('div', { class: 'card okc' }, `Un scan existe déjà pour cette capture (${fmt(sc.dims[0], 1)} × ${fmt(sc.dims[1], 1)} × ${fmt(sc.dims[2], 1)} mm). `, h('a', { href: `#/resultat/${sc.id}` }, 'Ouvrir'))); }
  return { el, destroy() { heavyWorker.terminate(); } };
}
