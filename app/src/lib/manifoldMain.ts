import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { initManifold } from '@core/mesh/ops';

let p: Promise<void> | null = null;
/** Charge manifold-3d (WASM) dans le fil principal, à la demande (édition, pièces de test). */
export function ensureManifold(): Promise<void> {
  if (!p) p = initManifold(() => (Module as unknown as (o: unknown) => Promise<unknown>)({ locateFile: () => wasmUrl }));
  return p;
}
