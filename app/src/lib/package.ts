import { zipRead, zipStore } from '@core/io/zip';
import { scans, sessions, uid, type SessionRecord } from './storage';

/** Paquet de capture : session.json + frames/*.jpg (+ backup.webm) dans un ZIP (sans compression). */
export async function exportCapturePackage(id: string): Promise<{ name: string; data: Uint8Array }> {
  const s = await sessions.get(id); if (!s) throw new Error('Capture introuvable.');
  const files: { name: string; data: Uint8Array }[] = [{ name: 'session.json', data: new TextEncoder().encode(JSON.stringify({ format: 'scanner3d-capture/1', session: s })) }];
  for (const f of s.frames) { const b = await sessions.frameBlob(id, f.id); if (b) files.push({ name: `frames/f${String(f.id).padStart(4, '0')}.jpg`, data: new Uint8Array(await b.arrayBuffer()) }); }
  if (s.hasBackupVideo) { const v = await sessions.backupVideo(id); if (v) files.push({ name: 'backup.webm', data: new Uint8Array(await v.arrayBuffer()) }); }
  return { name: s.name, data: zipStore(files) };
}
export async function importCapturePackage(bytes: Uint8Array): Promise<string> {
  const z = await zipRead(bytes);
  const meta = z.get('session.json'); if (!meta) throw new Error('Paquet invalide : session.json absent.');
  const parsed = JSON.parse(new TextDecoder().decode(meta)) as { format?: string; session?: SessionRecord };
  if (parsed.format !== 'scanner3d-capture/1' || !parsed.session) throw new Error('Paquet invalide ou d’une version inconnue.');
  const s = parsed.session; const id = uid();
  const rec: SessionRecord = { ...s, id, name: s.name + ' (importé)', created: Date.now() };
  for (const f of rec.frames) { const d = z.get(`frames/f${String(f.id).padStart(4, '0')}.jpg`); if (!d) throw new Error(`Image ${f.id} absente du paquet.`); await sessions.putFrame(id, f.id, new Blob([d as BlobPart], { type: 'image/jpeg' })); }
  const v = z.get('backup.webm'); if (v) await sessions.putBackupVideo(id, new Blob([v as BlobPart], { type: 'video/webm' })); else rec.hasBackupVideo = false;
  await sessions.put(rec);
  return id;
}
export { scans };
