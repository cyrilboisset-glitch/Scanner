import type { Pose } from '../camera/model';
export function cameraCenterFromPose(p: Pose): [number, number, number] {
  const R = p.R, t = p.t;
  return [-(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2])];
}
