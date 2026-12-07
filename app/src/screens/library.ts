import { h, button, toast, fmt, confirmDialog, promptDialog, shareOrDownload, pickFiles } from '../lib/dom';
import { scans, sessions, uid, type ScanRecord } from '../lib/storage';
import { exportCapturePackage, importCapturePackage } from '../lib/package';
import { readMeshFile, writeSTL, safeFileName } from '@core/io';
import { boundingBox, meshVolume } from '@core/mesh/mesh';
import { meshHealth } from '@core/mesh/clean';
import { meshThumbnail } from '../lib/thumb';
import type { Mounted } from '../main';

export default async function library(): Promise<Mounted> {
  const root = h('div');
  async function render() {
    const [sc, ses] = await Promise.all([scans.list(), sessions.list()]);
    root.replaceChildren(
      h('div', { class: 'row' },
        button('Importer un modèle 3D', async () => {
          const [f] = await pickFiles('.stl,.obj,.ply,.glb,.gltf'); if (!f) return;
          try {
            const m = readMeshFile(f.name, new Uint8Array(await f.arrayBuffer())); const bb = boundingBox(m);
            const rec: ScanRecord = { id: uid(), name: f.name.replace(/\.[^.]+$/, ''), created: Date.now(), dims: [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]], triangles: m.indices.length / 3, watertight: meshHealth(m).watertight, volume: Math.abs(meshVolume(m)), thumb: meshThumbnail(m) };
            await scans.putMesh(rec.id, new Blob([writeSTL(m) as BlobPart], { type: 'model/stl' })); await scans.put(rec); toast('Modèle importé (unités supposées en mm : utilisez le convertisseur sinon)', 'ok'); await render();
          } catch (e) { toast((e as Error).message, 'error'); }
        }, 'small'),
        button('Importer un paquet de capture', async () => {
          const [f] = await pickFiles('.zip'); if (!f) return;
          try { await importCapturePackage(new Uint8Array(await f.arrayBuffer())); toast('Capture importée', 'ok'); await render(); } catch (e) { toast((e as Error).message, 'error'); }
        }, 'small')),
      h('h2', null, `Scans (${sc.length})`),
      sc.length ? h('div', { class: 'thumbs' }, sc.map((s) => h('div', { class: 'thumb' },
        s.thumb ? h('img', { src: s.thumb, alt: s.name }) : h('div', { class: 'ph' }, '▣'),
        h('div', { class: 'meta' }, h('b', null, s.name), h('div', { class: 'muted' }, `${fmt(s.dims[0], 1)}×${fmt(s.dims[1], 1)}×${fmt(s.dims[2], 1)} mm`), h('span', { class: 'badge ' + (s.watertight ? 'ok' : 'warn') }, s.watertight ? 'étanche' : 'à réparer'),
          h('div', { class: 'row', style: 'margin:6px 0 0' },
            h('a', { class: 'btn small primary', href: `#/resultat/${s.id}` }, 'Ouvrir'),
            button('STL', async () => { const b = await scans.mesh(s.id); if (b) toast(await shareOrDownload(safeFileName(s.name, 'stl'), b, 'model/stl'), 'ok'); }, 'small'),
            button('✎', async () => { const n = await promptDialog('Renommer', 'Nouveau nom :', s.name); if (n) { s.name = n; await scans.put(s); await render(); } }, 'small ghost'),
            button('🗑', async () => { if (await confirmDialog('Supprimer ce scan ?', `« ${s.name} » sera supprimé définitivement.`, 'Supprimer')) { await scans.del(s.id); await render(); } }, 'small danger'))))))
        : h('p', { class: 'muted' }, 'Aucun scan pour l’instant. Capturez ou importez une pièce depuis l’accueil.'),
      h('h2', null, `Captures (${ses.length})`),
      ...(ses.length ? ses.map((s) => { const done = sc.find((x) => x.sessionId === s.id); return h('div', { class: 'card' },
        h('b', null, s.name), h('div', { class: 'muted' }, `${s.frames.length} image(s) ${s.width}×${s.height} — ${new Date(s.created).toLocaleString('fr-FR')} — ${s.mode === 'photo' ? 'photo' : 'vidéo'}${s.hasBackupVideo ? ' — vidéo de secours' : ''}`),
        done ? h('span', { class: 'badge ok' }, 'traitée') : h('span', { class: 'badge warn' }, 'à traiter'),
        h('div', { class: 'row' },
          h('a', { class: 'btn small primary', href: `#/traitement/${s.id}` }, done ? 'Retraiter' : 'Traiter'),
          s.source.startsWith('camera') ? h('a', { class: 'btn small', href: `#/capture?session=${s.id}` }, 'Reprendre') : null,
          button('Exporter le paquet', async () => { try { const p = await exportCapturePackage(s.id); toast(await shareOrDownload(safeFileName(p.name, 'zip'), p.data, 'application/zip'), 'ok'); } catch (e) { toast((e as Error).message, 'error'); } }, 'small'),
          s.hasBackupVideo ? button('Vidéo de secours', async () => { const v = await sessions.backupVideo(s.id); if (v) toast(await shareOrDownload(safeFileName(s.name, 'webm'), v, v.type || 'video/webm'), 'ok'); }, 'small ghost') : null,
          button('🗑', async () => { if (await confirmDialog('Supprimer cette capture ?', 'Les images seront supprimées (le scan associé est conservé).', 'Supprimer')) { await sessions.del(s.id); await render(); } }, 'small danger'))); })
        : [h('p', { class: 'muted' }, 'Aucune capture enregistrée.')]));
  }
  await render();
  return { el: root };
}
