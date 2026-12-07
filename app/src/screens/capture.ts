import { h, button, toast, fmt, confirmDialog, promptDialog } from '../lib/dom';
import { CamView, Loop } from '../lib/camview';
import { liveWorker } from '../lib/workerClient';
import { sessions, settings, uid, type SessionRecord } from '../lib/storage';
import { findCalibration, type CalibLookup } from '../lib/calib';
import { Voice } from '../lib/camera';
import { domeCoverage } from '@core/pipeline/select';
import type { FrameInfo } from '@core/pipeline/frames';
import type { DetectResult } from '../worker/protocol';
import type { Mounted, Ctx } from '../main';

const MAX_CANDIDATES = 160;        // images enregistrées (la sélection finale garde ≤ 60)
const MIN_STEP_DEG = 6;            // écart d'azimut entre deux prises (podium)
const TARGET_RATE = [15, 20];      // °/s recommandés

function domeCanvas(infos: Pick<FrameInfo, 'azimuth' | 'elevation' | 'usable'>[], cur?: { az: number; el: number }) {
  const c = document.createElement('canvas'); c.width = c.height = 240; c.className = 'dome';
  const g = c.getContext('2d')!;
  const cx = 120, cy = 120, R = 112;
  g.fillStyle = 'rgba(255,255,255,.05)'; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  const cov = domeCoverage(infos as FrameInfo[]);
  const el = cov.elBins;
  for (let k = 0; k < el.length - 1; k++) for (let a = 0; a < cov.nAz; a++) {
    // rayon : élévation haute au centre
    const r0 = R * (1 - el[k + 1] / 90), r1 = R * (1 - el[k] / 90);
    const a0 = ((a * 360) / cov.nAz - 90) * Math.PI / 180, a1 = (((a + 1) * 360) / cov.nAz - 90) * Math.PI / 180;
    g.beginPath(); g.arc(cx, cy, r1, a0, a1); g.arc(cx, cy, r0, a1, a0, true); g.closePath();
    g.fillStyle = cov.cells[k * cov.nAz + a] ? 'rgba(61,220,132,.85)' : 'rgba(255,255,255,.08)'; g.fill();
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1; g.stroke();
  }
  if (cur) { const r = R * (1 - Math.max(0, Math.min(90, cur.el)) / 90), a = (cur.az - 90) * Math.PI / 180; g.fillStyle = '#4cc3ff'; g.beginPath(); g.arc(cx + r * Math.cos(a), cy + r * Math.sin(a), 8, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
  return c;
}

export default async function capture(ctx: Ctx): Promise<Mounted> {
  const st = await settings.get();
  const cv = new CamView();
  const voice = new Voice(); voice.enabled = st.voice;
  let session: SessionRecord | null = null;
  let resumed = false;
  if (ctx.params.session) { session = (await sessions.get(ctx.params.session)) ?? null; resumed = !!session; }
  let mode: 'podium' | 'main' = session?.source === 'camera-main' ? 'main' : 'podium';
  let calib: CalibLookup | null = null;
  const infos: FrameInfo[] = [];
  const frames: SessionRecord['frames'] = session ? [...session.frames] : [];
  if (session) for (const f of session.frames) infos.push({ id: f.id, width: f.w, height: f.h, nMarkers: 0, pose: null, rms: 0, inliers: 0, center: null, azimuth: f.az ?? 0, elevation: f.el ?? 0, sharpness: 0, blurRatio: 1, usable: !!f.ok, maxErr: 0 });
  let recording = false, backup = true;
  let recorder: MediaRecorder | null = null; const chunks: Blob[] = [];
  let busy = false, started = false;
  let nextId = frames.length ? Math.max(...frames.map((f) => f.id)) + 1 : 0;
  let lastAz: number | null = null, lastAzT = 0, rate = 0, lastCapAz: number | null = null, lastCapEl = 0, lastCapT = 0;
  const sharpHist: number[] = [];
  let cur: { az: number; el: number } | undefined;

  const domeHolder = h('div', { style: 'flex:none' });
  const countEl = h('b', null, String(frames.length));
  const status = h('p', { class: 'muted' }, '');
  const calibBox = h('div');
  const redrawDome = () => domeHolder.replaceChildren(domeCanvas(infos, cur));

  const modeSel = h('select', { class: 'input', 'aria-label': 'Mode de capture', on: { change: () => { mode = modeSel.value as 'podium' | 'main'; help.textContent = helpText(); } } },
    h('option', { value: 'podium', selected: mode === 'podium' }, 'Podium (plateau qui tourne, caméra fixe sur trépied)'), h('option', { value: 'main', selected: mode === 'main' }, 'Main levée (je tourne autour de la pièce)')) as HTMLSelectElement;
  const helpText = () => mode === 'podium'
    ? 'Posez la caméra sur un trépied, la planche entière visible. Faites tourner le plateau régulièrement (15–20 °/s ≈ un tour en 20 s). Après chaque tour, changez la hauteur de la caméra.'
    : 'Tournez lentement autour de la planche, 3 repères au moins visibles en permanence. Variez la hauteur : bas, milieu, haut.';
  const help = h('p', { class: 'muted' }, helpText());
  const backupBox = h('input', { type: 'checkbox', checked: true, on: { change: () => { backup = backupBox.checked; } } }) as HTMLInputElement;
  const voiceBox = h('input', { type: 'checkbox', checked: st.voice, disabled: !Voice.supported(), on: { change: () => { voice.enabled = voiceBox.checked; settings.set({ voice: voiceBox.checked }); } } }) as HTMLInputElement;
  const startBtn = button('Démarrer la caméra', async () => {
    try {
      startBtn.disabled = true;
      const r = await cv.start();
      started = true; startBtn.classList.add('hide'); ctrl.classList.remove('hide');
      calib = await findCalibration(r.width, r.height, r.mode);
      renderCalib();
      loop.start();
    } catch (e) { toast((e as Error).message, 'error'); startBtn.disabled = false; }
  }, 'primary big');
  const recBtn = button('● Démarrer la capture', () => toggleRecording(), 'primary big');
  const shotBtn = button('Prendre une image', () => grab('manuel'), '');
  const finishBtn = button('Terminer et traiter', () => finish(), 'primary');
  const ctrl = h('div', { class: 'hide' }, recBtn, h('div', { class: 'row' }, shotBtn, finishBtn));

  function renderCalib() {
    if (!calib) return;
    calibBox.replaceChildren(calib.match === 'exact' ? h('p', { class: 'muted' }, `Étalonnage : ${calib.record!.width}×${calib.record!.height} (${calib.record!.mode === 'photo' ? 'photo' : 'vidéo'}), erreur ${fmt(calib.record!.rms)} px ✓`)
      : h('div', { class: 'card ' + (calib.match === 'aucune' ? 'err' : 'warn') }, h('b', null, calib.match === 'aucune' ? 'Pas d’étalonnage' : 'Étalonnage approximatif'), h('p', null, calib.warning), h('a', { class: 'btn small', href: '#/calibration' }, 'Étalonner maintenant')));
  }

  async function ensureSession(w: number, hgt: number) {
    if (session) return session;
    session = { id: uid(), name: 'Capture ' + new Date().toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }), created: Date.now(), source: mode === 'podium' ? 'camera-podium' : 'camera-main', mode: cv.cam.mode, width: w, height: hgt, boardKind: st.boardKind, frames: [], tint: st.tint };
    await sessions.put(session);
    return session;
  }
  async function saveSession() { if (session) { session.frames = frames; await sessions.put(session); } }

  async function grab(reason: string, info?: DetectResult['info']) {
    if (busy || !started) return;
    if (frames.length >= MAX_CANDIDATES) { toast('Nombre maximal d’images atteint : terminez et traitez.', 'info'); return; }
    busy = true;
    try {
      const { blob, w, h: hh } = await cv.cam.grabFull(0.93);
      const s = await ensureSession(w, hh);
      const id = nextId++;
      await sessions.putFrame(s.id, id, blob);
      const f = { id, w, h: hh, t: Date.now(), az: info?.azimuth, el: info?.elevation, ok: info ? info.usable : undefined };
      frames.push(f);
      infos.push({ id, width: w, height: hh, nMarkers: 0, pose: null, rms: info?.rms ?? 0, inliers: info?.inliers ?? 0, center: null, azimuth: info?.azimuth ?? 0, elevation: info?.elevation ?? 0, sharpness: info?.sharpness ?? 0, blurRatio: info?.blurRatio ?? 1, usable: info ? info.usable : false, maxErr: 0 });
      countEl.textContent = String(frames.length);
      if (frames.length % 5 === 0 || reason === 'manuel') await saveSession();
      redrawDome();
    } catch (e) { toast('Enregistrement impossible : ' + (e as Error).message + ' (stockage plein ?)', 'error'); } finally { busy = false; }
  }

  function toggleRecording() {
    recording = !recording;
    recBtn.textContent = recording ? '■ Pause' : frames.length ? '● Reprendre la capture' : '● Démarrer la capture';
    if (recording) {
      lastAz = null; lastCapAz = null;
      if (backup && !recorder && cv.cam.stream && typeof MediaRecorder !== 'undefined') {
        try { const mt = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m)); recorder = new MediaRecorder(cv.cam.stream, mt ? { mimeType: mt, videoBitsPerSecond: 12_000_000 } : undefined); recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); }; recorder.start(2000); } catch { recorder = null; }
      } else if (recorder?.state === 'paused') recorder.resume();
      voice.say('C’est parti. Tournez doucement.', 1000);
    } else { if (recorder?.state === 'recording') recorder.pause(); saveSession(); }
  }

  function guidance(): { text: string; kind: '' | 'ok' | 'warn' | 'err' } | null {
    if (!frames.length) return null;
    const cov = domeCoverage(infos);
    const filled = cov.perLevel.filter((v) => v >= 0.6).length;
    if (filled >= 2 && frames.length >= 30 && cov.overall >= 0.6) return { text: 'Couverture suffisante : vous pouvez terminer', kind: 'ok' };
    const names = ['très bas (10–30°)', 'moyen (30–50°)', 'haut (50–65°)', 'quasi vertical (65–85°)'];
    const bins = cov.elBins;
    const level = cur ? bins.findIndex((b, i) => i < bins.length - 1 && cur!.el >= b && cur!.el < bins[i + 1]) : -1;
    if (level >= 0 && cov.perLevel[level] >= 0.85) {
      const missing = cov.perLevel.map((v, i) => [v, i] as const).filter(([v]) => v < 0.5).map(([, i]) => i);
      if (missing.length) return { text: `Tour terminé : changez la hauteur de la caméra (niveau ${names[missing[0]]})`, kind: 'warn' };
    }
    return null;
  }

  const loop = new Loop(async () => {
    if (!calib?.K || !cv.cam.width) return void cv.setHud([['Étalonnage manquant', 'err']]);
    const f = cv.cam.grabSmall(960); if (!f) return;
    const K = { ...calib.K }; const s = f.w / K.width;
    const Ks = { ...K, width: f.w, height: f.h, fx: K.fx * s, fy: K.fy * s, cx: (K.cx + 0.5) * s - 0.5, cy: (K.cy + 0.5) * s - 0.5 };
    const res = await liveWorker.call<DetectResult>('detect', { rgba: f.rgba, w: f.w, h: f.h, boardKind: st.boardKind, K: Ks, maxSide: 960 }, { transfer: [f.rgba.buffer] }).promise;
    const sc = 1 / f.scale; const info = res.info;
    cv.draw((g) => {
      g.lineWidth = Math.max(2, cv.cam.width / 500); g.strokeStyle = info?.usable ? '#3ddc84' : '#ffb020';
      for (const c of res.corners) { g.beginPath(); for (let i = 0; i < 4; i++) { const x = c[2 * i] * sc, y = c[2 * i + 1] * sc; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); g.stroke(); }
    });
    const hud: [string, '' | 'ok' | 'warn' | 'err'][] = [[`${res.nMarkers} repères`, res.nMarkers >= 6 ? 'ok' : res.nMarkers >= 3 ? 'warn' : 'err']];
    if (info) {
      hud.push([`reproj. ${fmt(info.rms, 2)} px`, info.rms < 0.6 ? 'ok' : info.rms < 1.2 ? 'warn' : 'err']);
      hud.push([`élév. ${Math.round(info.elevation)}°`, '']);
    }
    hud.push([`${frames.length} img`, frames.length >= 30 ? 'ok' : '']);
    let msg: string | null = null;
    if (!info?.usable) { cur = undefined; msg = res.nMarkers < 3 ? 'Planche non vue : reculez, vérifiez la lumière' : 'Pose instable : plus de repères visibles svp'; if (recording) voice.say('Planche perdue', 3000); }
    else {
      const az = info.azimuth; cur = { az, el: info.elevation };
      const now = performance.now();
      if (lastAz !== null) { let d = az - lastAz; if (d > 180) d -= 360; if (d < -180) d += 360; const dt = (now - lastAzT) / 1000; if (dt > 0.02) rate = rate * 0.6 + 0.4 * (Math.abs(d) / dt); }
      lastAz = az; lastAzT = now;
      hud.push([`${Math.round(rate)} °/s`, rate > 28 ? 'err' : rate > TARGET_RATE[1] + 4 ? 'warn' : rate < 5 && mode === 'podium' ? 'warn' : 'ok']);
      sharpHist.push(info.sharpness); if (sharpHist.length > 40) sharpHist.shift();
      const med = [...sharpHist].sort((a, b) => a - b)[sharpHist.length >> 1] || 1;
      const sharpOK = info.sharpness >= 0.7 * med && info.blurRatio > 0.5;
      hud.push([sharpOK ? 'net' : 'flou', sharpOK ? 'ok' : 'warn']);
      if (rate > TARGET_RATE[1] + 8) { msg = 'Trop vite : ralentissez'; voice.say('Ralentissez', 3000); }
      else if (rate < 4 && recording && mode === 'podium' && frames.length) msg = 'Continuez à tourner';
      if (recording && !busy) {
        let dAz = 999; if (lastCapAz !== null) { dAz = Math.abs(az - lastCapAz); if (dAz > 180) dAz = 360 - dAz; }
        const dEl = Math.abs(info.elevation - lastCapEl);
        const timeOK = now - lastCapT > 250;
        if (sharpOK && timeOK && rate <= TARGET_RATE[1] + 10 && (dAz >= MIN_STEP_DEG || dEl >= 5 || lastCapAz === null)) {
          lastCapAz = az; lastCapEl = info.elevation; lastCapT = now;
          await grab('auto', info);
        }
      }
    }
    const g = guidance();
    if (g && !msg) { msg = g.text; voice.say(g.text, 6000); }
    cv.setHud(hud); cv.say(msg);
    status.textContent = `Image ${frames.length} — azimut ${cur ? Math.round(cur.az) : '—'}°, élévation ${cur ? Math.round(cur.el) : '—'}°.`;
    redrawDome();
  }, 120);

  async function finish() {
    if (recording) toggleRecording();
    if (frames.length < 10) { if (!(await confirmDialog('Peu d’images', `Seulement ${frames.length} image(s). Il en faut 30 à 60 bien réparties pour un bon résultat. Traiter quand même ?`, 'Traiter'))) return; }
    loop.stop();
    if (recorder && recorder.state !== 'inactive') { await new Promise<void>((res) => { recorder!.onstop = () => res(); recorder!.stop(); }); }
    if (!session) { toast('Aucune image enregistrée.', 'error'); return; }
    if (chunks.length) { try { await sessions.putBackupVideo(session.id, new Blob(chunks, { type: chunks[0].type || 'video/webm' })); session.hasBackupVideo = true; } catch { toast('Vidéo de secours non enregistrée (stockage).', 'info'); } }
    const name = await promptDialog('Nom de la capture', 'Donnez un nom à cette pièce :', session.name);
    if (name) session.name = name;
    await saveSession();
    cv.stop();
    location.hash = `#/traitement/${session.id}`;
  }

  redrawDome();
  const el = h('div', null,
    resumed ? h('div', { class: 'card okc' }, `Reprise de « ${session!.name} » : ${frames.length} image(s) déjà enregistrée(s).`) : null,
    h('label', { class: 'field' }, 'Mode', modeSel), help,
    cv.el, cv.controls, calibBox,
    h('div', { class: 'row' }, h('label', { class: 'check' }, backupBox, 'Vidéo de secours'), h('label', { class: 'check' }, voiceBox, 'Guidage vocal')),
    startBtn, ctrl,
    h('div', { class: 'row' }, domeHolder, h('div', { class: 'grow' }, h('p', { style: 'margin:0' }, 'Images : ', countEl, ' (cible 30–60, jusqu’à ' + MAX_CANDIDATES + ' enregistrées, les plus nettes sont retenues)'), status, h('p', { class: 'muted', style: 'margin:0' }, 'Jauge dôme : vert = angles couverts (anneaux = hauteurs, tour = azimut).'))),
    h('p', null, h('a', { href: '#/conseils' }, 'Conseils lumière et fond')));
  return { el, destroy() { loop.stop(); cv.stop(); liveWorker.terminate(); if (recording && session) { recording = false; saveSession(); } } };
}
