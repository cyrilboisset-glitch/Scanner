import type { TriMesh } from './mesh';
import { boxMesh } from './mesh';
import { fromManifold, manifoldModule } from './ops';

/** Cotes nominales des pièces de test (mm) : référence de l'assistant de précision. */
export const TEST_CUBE = { side: 30 };
export const TEST_STEPPED = {
  steps: [{ d: 40, z0: 0, z1: 10 }, { d: 30, z0: 10, z1: 20 }, { d: 20, z0: 20, z1: 30 }],
  height: 30,
  /** diamètres mesurables (coupe horizontale à z) hors trous */
  slices: [{ z: 5, d: 40 }, { z: 11, d: 30 }, { z: 21, d: 20 }],
  throughHole: { d: 6, z: 15, axis: 'X' },
  blindHole: { d: 5, depth: 8, from: 'dessus' },
};

/** Cube 30 mm posé sur le plan (z ≥ 0), centré en XY. */
export function makeTestCube(side = TEST_CUBE.side): TriMesh {
  return boxMesh(side, side, side);
}
/** Cylindre étagé Ø40/Ø30/Ø20 (hauteur 30), trou traversant Ø6 en X à z = 15, trou borgne Ø5 × 8 par le dessus. Nécessite initManifold. */
export function makeSteppedCylinder(): TriMesh {
  const { Manifold } = manifoldModule();
  const seg = 128;
  let body = Manifold.cylinder(10, 20, 20, seg);
  body = body.add(Manifold.cylinder(10, 15, 15, seg).translate([0, 0, 10]));
  body = body.add(Manifold.cylinder(10, 10, 10, seg).translate([0, 0, 20]));
  const through = Manifold.cylinder(60, 3, 3, 64).rotate([0, 90, 0]).translate([-30, 0, 15]);
  const blind = Manifold.cylinder(8 + 2, 2.5, 2.5, 64).translate([0, 0, 30 - 8]);
  return fromManifold(body.subtract(through).subtract(blind));
}
