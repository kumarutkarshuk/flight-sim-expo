/** Minimal vector/quaternion helpers so the flight model stays free of three.js. */

export type Vec3 = { x: number; y: number; z: number };
/** Hamilton quaternion, w-first. */
export type Quat = { w: number; x: number; y: number; z: number };

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const lengthOf = (v: Vec3): number => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);

export const quatIdentity = (): Quat => ({ w: 1, x: 0, y: 0, z: 0 });

/** Body -> NED quaternion from aerospace Euler angles (yaw, then pitch, then roll). */
export function quatFromEuler(roll: number, pitch: number, yaw: number): Quat {
  const cr = Math.cos(roll / 2);
  const sr = Math.sin(roll / 2);
  const cp = Math.cos(pitch / 2);
  const sp = Math.sin(pitch / 2);
  const cy = Math.cos(yaw / 2);
  const sy = Math.sin(yaw / 2);
  return {
    w: cr * cp * cy + sr * sp * sy,
    x: sr * cp * cy - cr * sp * sy,
    y: cr * sp * cy + sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
  };
}

export type Euler = { roll: number; pitch: number; yaw: number };

export function quatToEuler(q: Quat): Euler {
  const sinPitch = clamp(2 * (q.w * q.y - q.z * q.x), -1, 1);
  return {
    roll: Math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)),
    pitch: Math.asin(sinPitch),
    yaw: Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z)),
  };
}

export function quatNormalize(q: Quat): void {
  const n = Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z);
  if (n === 0) {
    q.w = 1;
    q.x = q.y = q.z = 0;
    return;
  }
  q.w /= n;
  q.x /= n;
  q.y /= n;
  q.z /= n;
}

/** Rotate a body-frame vector into the world frame. */
export function rotateByQuat(q: Quat, v: Vec3, out: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  out.x = v.x + q.w * tx + (q.y * tz - q.z * ty);
  out.y = v.y + q.w * ty + (q.z * tx - q.x * tz);
  out.z = v.z + q.w * tz + (q.x * ty - q.y * tx);
  return out;
}

/** Rotate a world-frame vector into the body frame (inverse rotation). */
export function rotateByQuatInverse(q: Quat, v: Vec3, out: Vec3): Vec3 {
  const ix = -q.x;
  const iy = -q.y;
  const iz = -q.z;
  const tx = 2 * (iy * v.z - iz * v.y);
  const ty = 2 * (iz * v.x - ix * v.z);
  const tz = 2 * (ix * v.y - iy * v.x);
  out.x = v.x + q.w * tx + (iy * tz - iz * ty);
  out.y = v.y + q.w * ty + (iz * tx - ix * tz);
  out.z = v.z + q.w * tz + (ix * ty - iy * tx);
  return out;
}

/**
 * Integrate a body -> world quaternion by body angular rates (p, q, r) over dt.
 * qdot = 0.5 * q (x) omega
 */
export function integrateQuat(q: Quat, p: number, qr: number, r: number, dt: number): void {
  const half = dt * 0.5;
  const dw = -q.x * p - q.y * qr - q.z * r;
  const dx = q.w * p + q.y * r - q.z * qr;
  const dy = q.w * qr - q.x * r + q.z * p;
  const dz = q.w * r + q.x * qr - q.y * p;
  q.w += dw * half;
  q.x += dx * half;
  q.y += dy * half;
  q.z += dz * half;
  quatNormalize(q);
}

/** Shortest signed difference between two angles, in (-pi, pi]. */
export function wrapAngle(a: number): number {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
}
