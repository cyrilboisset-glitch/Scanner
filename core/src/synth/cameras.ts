import { Intrinsics, Pose, makeIntrinsics } from '../camera/model';
import { Vec3, mat3Identity, v3cross, v3norm } from '../math/linalg';

/** Pose d'une caméra qui regarde `target` depuis la position `eye` (repère planche, Z vers le haut). */
export function lookAtPose(eye: Vec3, target: Vec3, rollRad = 0): Pose {
  const z = v3norm([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]); // avant
  let up: Vec3 = [0, 0, 1];
  if (Math.abs(z[2]) > 0.999) up = [0, 1, 0];
  // y caméra = vers le bas de l'image
  let x = v3norm(v3cross(z, up)); // droite
  let y = v3cross(z, x);          // bas
  if (rollRad) {
    const c = Math.cos(rollRad), s = Math.sin(rollRad);
    const nx: Vec3 = [c * x[0] + s * y[0], c * x[1] + s * y[1], c * x[2] + s * y[2]];
    const ny: Vec3 = [-s * x[0] + c * y[0], -s * x[1] + c * y[1], -s * x[2] + c * y[2]];
    x = nx; y = ny;
  }
  const R = mat3Identity();
  R[0] = x[0]; R[1] = x[1]; R[2] = x[2]; R[3] = y[0]; R[4] = y[1]; R[5] = y[2]; R[6] = z[0]; R[7] = z[1]; R[8] = z[2];
  const t: Vec3 = [-(R[0] * eye[0] + R[1] * eye[1] + R[2] * eye[2]), -(R[3] * eye[0] + R[4] * eye[1] + R[5] * eye[2]), -(R[6] * eye[0] + R[7] * eye[1] + R[8] * eye[2])];
  return { R, t };
}

/** Position orbitale (azimut/élévation en degrés, distance mm). */
export function orbitEye(azDeg: number, elDeg: number, dist: number, target: Vec3 = [0, 0, 0]): Vec3 {
  const a = (azDeg * Math.PI) / 180, e = (elDeg * Math.PI) / 180;
  return [target[0] + dist * Math.cos(e) * Math.cos(a), target[1] + dist * Math.cos(e) * Math.sin(a), target[2] + dist * Math.sin(e)];
}

/** Caméra de téléphone simulée (hypothèse de simulation, à vérifier : fx ≈ 0,8 × largeur). */
export function phoneCamera(width = 960, height = 720, fxRel = 0.8, dist = false): Intrinsics {
  const K = makeIntrinsics(width, height, fxRel * width);
  if (dist) { K.k1 = -0.03; K.k2 = 0.004; K.p1 = 0.0004; K.p2 = -0.0003; }
  K.cx += 3.2; K.cy -= 2.1;
  return K;
}
