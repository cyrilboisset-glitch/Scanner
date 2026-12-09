// Pont natif (Capacitor / Android) : enregistrement et partage de fichiers.
// Dans une WebView, les liens « download » sur des blobs ne fonctionnent pas : on écrit le fichier dans le cache
// de l'appli puis on ouvre la feuille de partage d'Android (Enregistrer dans Fichiers, Drive, slicer, e-mail…).
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export const isNative = (): boolean => { try { return Capacitor.isNativePlatform(); } catch { return false; } };

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve((r.result as string).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/** Écrit le fichier en morceaux (le pont natif supporte mal les très grosses chaînes) et renvoie son URI. */
async function writeCacheFile(name: string, blob: Blob): Promise<string> {
  const CHUNK = 768 * 1024; // multiple de 3 → les morceaux base64 se concatènent sans remplissage
  try { await Filesystem.deleteFile({ path: name, directory: Directory.Cache }); } catch { /* absent */ }
  for (let off = 0; off === 0 || off < blob.size; off += CHUNK) {
    const data = await blobToBase64(blob.slice(off, off + CHUNK));
    if (off === 0) await Filesystem.writeFile({ path: name, data, directory: Directory.Cache });
    else await Filesystem.appendFile({ path: name, data, directory: Directory.Cache });
    if (blob.size === 0) break;
  }
  return (await Filesystem.getUri({ path: name, directory: Directory.Cache })).uri;
}

/** Ouvre la feuille de partage d'Android avec le fichier. Renvoie false si l'utilisateur ferme sans choisir. */
export async function nativeShareFile(name: string, blob: Blob): Promise<void> {
  const uri = await writeCacheFile(name, blob);
  try { await Share.share({ title: name, dialogTitle: `Enregistrer ou partager ${name}`, url: uri }); }
  catch (e) { if (!/cancel/i.test((e as Error).message)) throw e; }
}
