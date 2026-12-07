import type { TriMesh } from '../mesh/mesh';
import { readGLTF } from './gltf';
import { readOBJ } from './obj';
import { readPLY } from './ply';
import { readSTL } from './stl';

export * from './stl';
export * from './obj';
export * from './ply';
export * from './threemf';
export * from './gltf';
export * from './zip';

export const IMPORT_EXTENSIONS = ['stl', 'obj', 'ply', 'glb', 'gltf'];

export function readMeshFile(fileName: string, bytes: Uint8Array, resolve?: (uri: string) => Uint8Array | undefined): TriMesh {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'stl': return readSTL(bytes);
    case 'obj': return readOBJ(bytes);
    case 'ply': return readPLY(bytes);
    case 'glb': case 'gltf': return readGLTF(bytes, resolve);
    default: throw new Error(`Format « .${ext} » non pris en charge (STL, OBJ, PLY, GLB, glTF).`);
  }
}

/** Nom de fichier sûr : lettres, chiffres, espace, point, tiret, souligné. */
export function safeFileName(name: string, ext: string): string {
  const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 ._-]/g, '_').replace(/_+/g, '_').replace(/^[ ._-]+|[ ._-]+$/g, '').slice(0, 80) || 'scan';
  return `${base}.${ext.replace(/[^a-z0-9]/gi, '')}`;
}
