/**
 * Flight dynamics model.
 *
 * Frames follow the aerospace convention:
 *   World (NED): x north, y east, z down. Altitude is therefore -z.
 *   Body:        x out the nose, y out the right wing, z down through the floor.
 *
 * Translational motion uses real lift/drag/thrust/gravity, which is what makes
 * stalls, glides and climb performance behave like an aeroplane. Rotation uses a
 * damped rate-command model rather than full moment-of-inertia aerodynamics:
 * control deflections produce angular accelerations scaled by dynamic pressure,
 * opposed by damping, with static stability terms layered on top.
 */

import * as A from "./aircraft";
import {
  clamp,
  integrateQuat,
  quatFromEuler,
  quatToEuler,
  rotateByQuat,
  rotateByQuatInverse,
  vec3,
  wrapAngle,
  type Quat,
  type Vec3,
} from "./mathx";

export const SIM_DT = 1 / 120;
/** Never simulate more than this much wall time in one frame. */
const MAX_FRAME_TIME = 0.25;

export type Controls = {
  /** -1 nose down .. +1 nose up */
  elevator: number;
  /** -1 roll left .. +1 roll right */
  aileron: number;
  /** -1 yaw left .. +1 yaw right */
  rudder: number;
  /** 0 .. 1 */
  throttle: number;
  brakes: boolean;
};

export const createControls = (): Controls => ({
  elevator: 0,
  aileron: 0,
  rudder: 0,
  throttle: 0,
  brakes: false,
});

export type FlightState = {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  /** Body angular rates p (roll), q (pitch), r (yaw), rad/s. */
  omega: Vec3;
  enginePower: number;
  onGround: boolean;
  crashed: boolean;
  crashReason: string | null;
  /** Sink rate at the last touchdown, m/s. */
  lastTouchdownRate: number;
  landingGrade: string | null;
  airborneTime: number;
  /** Derived each step, read by the HUD and the renderer. */
  airspeed: number;
  alpha: number;
  beta: number;
  loadFactor: number;
  stalled: boolean;
  stallWarning: boolean;
  buffet: number;
};

export function createFlightState(): FlightState {
  const s: FlightState = {
    position: vec3(),
    velocity: vec3(),
    orientation: { w: 1, x: 0, y: 0, z: 0 },
    omega: vec3(),
    enginePower: 0,
    onGround: true,
    crashed: false,
    crashReason: null,
    lastTouchdownRate: 0,
    landingGrade: null,
    airborneTime: 0,
    airspeed: 0,
    alpha: 0,
    beta: 0,
    loadFactor: 1,
    stalled: false,
    stallWarning: false,
    buffet: 0,
  };
  resetToRunway(s);
  return s;
}

export function resetToRunway(s: FlightState): void {
  s.position.x = A.RUNWAY_START_X;
  s.position.y = 0;
  s.position.z = -A.GEAR_HEIGHT;
  s.velocity.x = s.velocity.y = s.velocity.z = 0;
  const q = quatFromEuler(0, 0, 0);
  s.orientation.w = q.w;
  s.orientation.x = q.x;
  s.orientation.y = q.y;
  s.orientation.z = q.z;
  s.omega.x = s.omega.y = s.omega.z = 0;
  s.enginePower = 0;
  s.onGround = true;
  s.crashed = false;
  s.crashReason = null;
  s.landingGrade = null;
  s.lastTouchdownRate = 0;
  s.airborneTime = 0;
  s.airspeed = 0;
  s.alpha = 0;
  s.beta = 0;
  s.loadFactor = 1;
  s.stalled = false;
  s.stallWarning = false;
  s.buffet = 0;
}

/** Start airborne on a downwind leg, for when you would rather skip the takeoff. */
export function resetToAir(s: FlightState): void {
  resetToRunway(s);
  s.position.x = -2500;
  s.position.z = -450;
  s.velocity.x = 50;
  const q = quatFromEuler(0, A.TRIM_ALPHA, 0);
  s.orientation.w = q.w;
  s.orientation.x = q.x;
  s.orientation.y = q.y;
  s.orientation.z = q.z;
  s.enginePower = 0.7;
  s.onGround = false;
}

/** ISA density approximation. Climb performance decays with altitude because of this. */
export function airDensity(altitude: number): number {
  const h = Math.max(0, altitude);
  return A.RHO_SEA_LEVEL * Math.pow(Math.max(0.05, 1 - 2.2557e-5 * h), 4.2559);
}

/** Lift coefficient including the post-stall break. */
export function liftCoefficient(alpha: number): number {
  const sign = alpha < 0 ? -1 : 1;
  const a = Math.abs(alpha);
  if (a <= A.STALL_ALPHA) {
    return A.CL_ZERO_ALPHA + A.CL_ALPHA * alpha;
  }
  // Past the break lift collapses toward flat-plate behaviour.
  const clPeak = A.CL_ZERO_ALPHA + A.CL_ALPHA * A.STALL_ALPHA;
  const excess = a - A.STALL_ALPHA;
  const collapsed = Math.max(clPeak * (1 - 2.4 * excess), 1.1 * Math.sin(2 * a));
  return sign * collapsed;
}

function dragCoefficient(cl: number, alpha: number): number {
  const separated = Math.max(0, Math.abs(alpha) - A.STALL_ALPHA);
  const separationDrag = 2.0 * Math.sin(separated) * Math.sin(separated);
  return A.CD_ZERO_LIFT + A.INDUCED_DRAG_K * cl * cl + separationDrag;
}

export function isOverPavement(x: number, y: number): boolean {
  return (
    Math.abs(x) < A.RUNWAY_LENGTH / 2 && Math.abs(y) < A.RUNWAY_WIDTH / 2
  );
}

/** Scratch vectors, reused every step to keep the 120 Hz loop allocation-free. */
const bodyVel = vec3();
const bodyForce = vec3();
const worldForce = vec3();

function updateAero(s: FlightState, c: Controls, dt: number): void {
  const altitude = -s.position.z;
  const rho = airDensity(altitude);

  rotateByQuatInverse(s.orientation, s.velocity, bodyVel);
  const u = bodyVel.x;
  const v = bodyVel.y;
  const w = bodyVel.z;
  const V = Math.sqrt(u * u + v * v + w * w);
  s.airspeed = V;

  const flying = V > 1;
  const alpha = flying ? Math.atan2(w, Math.max(u, 0.1)) : 0;
  const beta = flying ? Math.asin(clamp(v / V, -1, 1)) : 0;
  s.alpha = alpha;
  s.beta = beta;

  const qbar = 0.5 * rho * V * V;
  const cl = liftCoefficient(alpha);
  const cd = dragCoefficient(cl, alpha);
  const lift = qbar * A.WING_AREA * cl;
  const drag = qbar * A.WING_AREA * cd;
  const side = qbar * A.WING_AREA * A.CY_BETA * beta;

  s.loadFactor = lift / A.WEIGHT;
  s.stalled = Math.abs(alpha) > A.STALL_ALPHA && V > 5;
  s.stallWarning = Math.abs(alpha) > A.STALL_WARNING_ALPHA && V > 5;
  s.buffet = s.stallWarning
    ? clamp((Math.abs(alpha) - A.STALL_WARNING_ALPHA) / (A.STALL_ALPHA * 0.5), 0, 1)
    : 0;

  s.enginePower += (c.throttle - s.enginePower) * Math.min(1, dt / A.ENGINE_SPOOL_TIME);
  // A normally aspirated engine loses power with density, which is what gives
  // the aircraft a service ceiling.
  const densityRatio = Math.pow(rho / A.RHO_SEA_LEVEL, 0.85);
  const thrust =
    s.enginePower *
    A.STATIC_THRUST *
    densityRatio *
    Math.max(0, 1 - V / A.THRUST_ZERO_SPEED);

  const sinA = Math.sin(alpha);
  const cosA = Math.cos(alpha);
  bodyForce.x = thrust - drag * cosA + lift * sinA;
  bodyForce.y = side;
  bodyForce.z = -drag * sinA - lift * cosA;

  rotateByQuat(s.orientation, bodyForce, worldForce);
  worldForce.z += A.WEIGHT;

  // --- Angular accelerations -------------------------------------------------
  const qRatio = clamp(qbar / A.REFERENCE_Q, 0, 2);
  const p = s.omega.x;
  const qRate = s.omega.y;
  const r = s.omega.z;

  let pDot =
    qRatio * A.ROLL_AUTHORITY * c.aileron -
    A.ROLL_DAMPING * p -
    qRatio * A.DIHEDRAL_ROLL * beta;

  let qDot =
    qRatio * A.PITCH_AUTHORITY * c.elevator -
    A.PITCH_DAMPING * qRate -
    qRatio * A.PITCH_STIFFNESS * (alpha - A.TRIM_ALPHA);

  const euler = quatToEuler(s.orientation);
  const desiredYawRate = flying
    ? (A.GRAVITY * Math.sin(euler.roll) * Math.cos(euler.pitch)) / Math.max(V, 15)
    : 0;
  const rDot =
    qRatio * A.YAW_AUTHORITY * c.rudder +
    qRatio * A.YAW_STIFFNESS * beta -
    A.YAW_DAMPING * r +
    A.TURN_COORDINATION * (desiredYawRate - r);

  if (s.stalled) {
    // A stalled wing drops; which one depends on how the aircraft entered the stall.
    const severity = clamp((Math.abs(alpha) - A.STALL_ALPHA) / 0.2, 0, 1);
    const dropSign = beta >= 0 ? 1 : -1;
    pDot += dropSign * severity * 1.8;
    qDot -= severity * 0.6;
  }

  if (s.onGround) {
    updateGroundRoll(s, c, dt, qDot, thrust, drag, lift, euler);
    return;
  }

  s.omega.x = p + pDot * dt;
  s.omega.y = qRate + qDot * dt;
  s.omega.z = r + rDot * dt;
  integrateQuat(s.orientation, s.omega.x, s.omega.y, s.omega.z, dt);

  s.velocity.x += (worldForce.x / A.MASS) * dt;
  s.velocity.y += (worldForce.y / A.MASS) * dt;
  s.velocity.z += (worldForce.z / A.MASS) * dt;

  s.position.x += s.velocity.x * dt;
  s.position.y += s.velocity.y * dt;
  s.position.z += s.velocity.z * dt;

  s.airborneTime += dt;

  if (-s.position.z <= A.GEAR_HEIGHT) {
    touchDown(s, euler);
  }
}

/**
 * On the ground the aircraft is constrained: it rolls along its heading, cannot
 * bank, and can only rotate within the tail-strike limits. Attitude is rebuilt
 * from Euler angles each step, which keeps the constrained case rock stable.
 */
function updateGroundRoll(
  s: FlightState,
  c: Controls,
  dt: number,
  qDot: number,
  thrust: number,
  drag: number,
  lift: number,
  euler: { roll: number; pitch: number; yaw: number }
): void {
  const speed = Math.hypot(s.velocity.x, s.velocity.y);

  // Weight on wheels determines how hard the tyres bite.
  const normalForce = Math.max(0, A.WEIGHT * Math.cos(euler.pitch) - lift);
  const surfaceMu = isOverPavement(s.position.x, s.position.y)
    ? c.brakes
      ? A.BRAKING_FRICTION
      : A.ROLLING_FRICTION
    : c.brakes
      ? A.BRAKING_FRICTION + 0.1
      : A.GRASS_FRICTION;
  const friction = surfaceMu * normalForce;

  const alongTrack =
    thrust - drag - A.WEIGHT * Math.sin(euler.pitch) - (speed > 0.05 ? friction : 0);
  let newSpeed = speed + (alongTrack / A.MASS) * dt;
  if (newSpeed < 0) newSpeed = 0;

  // Nosewheel steering, fading out as the rudder takes over at speed.
  const steerAuthority = clamp(newSpeed / 15, 0, 1);
  const yawRate = c.rudder * 0.5 * steerAuthority;
  const yaw = wrapAngle(euler.yaw + yawRate * dt);

  let pitchRate = s.omega.y + qDot * dt;
  let pitch = euler.pitch + pitchRate * dt;
  if (pitch >= A.MAX_GROUND_PITCH) {
    pitch = A.MAX_GROUND_PITCH;
    pitchRate = Math.min(pitchRate, 0);
  } else if (pitch <= A.MIN_GROUND_PITCH) {
    pitch = A.MIN_GROUND_PITCH;
    pitchRate = Math.max(pitchRate, 0);
  }

  // Wings level themselves on the gear.
  const roll = euler.roll * Math.max(0, 1 - 6 * dt);

  const q = quatFromEuler(roll, pitch, yaw);
  s.orientation.w = q.w;
  s.orientation.x = q.x;
  s.orientation.y = q.y;
  s.orientation.z = q.z;
  s.omega.x = 0;
  s.omega.y = pitchRate;
  s.omega.z = yawRate;

  s.velocity.x = Math.cos(yaw) * newSpeed;
  s.velocity.y = Math.sin(yaw) * newSpeed;
  s.velocity.z = 0;

  s.position.x += s.velocity.x * dt;
  s.position.y += s.velocity.y * dt;
  s.position.z = -A.GEAR_HEIGHT;

  // Lift exceeding weight is what actually gets the wheels off the ground.
  if (lift * Math.cos(euler.roll) > A.WEIGHT * Math.cos(euler.pitch)) {
    s.onGround = false;
    s.airborneTime = 0;
    s.landingGrade = null;
    s.velocity.z = -0.2;
  }
}

function touchDown(s: FlightState, euler: { roll: number; pitch: number; yaw: number }): void {
  const sinkRate = Math.max(0, s.velocity.z);
  const track = Math.atan2(s.velocity.y, s.velocity.x);
  const yawError = Math.abs(wrapAngle(track - euler.yaw));

  s.position.z = -A.GEAR_HEIGHT;
  s.lastTouchdownRate = sinkRate;
  s.onGround = true;
  s.velocity.z = 0;
  s.omega.x = 0;
  s.omega.z = 0;

  if (s.airborneTime < 0.5) {
    // Gear bounce during the takeoff roll, not a real landing.
    return;
  }

  if (sinkRate > A.MAX_TOUCHDOWN_SINK_RATE) {
    crash(s, `Hard landing: ${(sinkRate * 196.85).toFixed(0)} fpm sink rate`);
  } else if (Math.abs(euler.roll) > A.MAX_TOUCHDOWN_BANK) {
    crash(s, `Wing strike: ${((Math.abs(euler.roll) * 180) / Math.PI).toFixed(0)} degrees of bank`);
  } else if (yawError > A.MAX_TOUCHDOWN_YAW_ERROR) {
    crash(s, "Gear collapse: landed sideways");
  } else if (euler.pitch < (-6 * Math.PI) / 180 && s.airspeed > 25) {
    crash(s, "Nosewheel first: nose gear collapsed");
  } else {
    s.landingGrade =
      sinkRate < 0.9 ? "GREASED IT" : sinkRate < 2.0 ? "GOOD LANDING" : "FIRM LANDING";
  }
}

function crash(s: FlightState, reason: string): void {
  s.crashed = true;
  s.crashReason = reason;
  s.landingGrade = null;
  s.velocity.x = s.velocity.y = s.velocity.z = 0;
  s.omega.x = s.omega.y = s.omega.z = 0;
}

export function step(s: FlightState, c: Controls, dt: number): void {
  if (s.crashed) {
    s.enginePower += (0 - s.enginePower) * Math.min(1, dt / 1.5);
    s.airspeed = 0;
    return;
  }
  updateAero(s, c, dt);
}

/**
 * Advance the simulation by wall-clock time using a fixed internal step, so the
 * physics behaves identically whatever the frame rate happens to be.
 */
export function advance(s: FlightState, c: Controls, elapsed: number): void {
  let remaining = Math.min(elapsed, MAX_FRAME_TIME);
  while (remaining > 0) {
    const dt = Math.min(SIM_DT, remaining);
    step(s, c, dt);
    remaining -= dt;
  }
}

const MPS_TO_KNOTS = 1.943844;
const M_TO_FEET = 3.28084;
const MPS_TO_FPM = 196.8504;

export type Telemetry = {
  airspeedKt: number;
  groundSpeedKt: number;
  altitudeFt: number;
  verticalSpeedFpm: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  alphaDeg: number;
  throttlePct: number;
  rpm: number;
  gLoad: number;
  stallWarning: boolean;
  onGround: boolean;
  crashed: boolean;
  crashReason: string | null;
  landingGrade: string | null;
  distanceToRunwayNm: number;
};

export function readTelemetry(s: FlightState): Telemetry {
  const e = quatToEuler(s.orientation);
  const headingDeg = (((e.yaw * 180) / Math.PI) % 360 + 360) % 360;
  const groundSpeed = Math.hypot(s.velocity.x, s.velocity.y);
  return {
    airspeedKt: s.airspeed * MPS_TO_KNOTS,
    groundSpeedKt: groundSpeed * MPS_TO_KNOTS,
    altitudeFt: Math.max(0, -s.position.z) * M_TO_FEET,
    verticalSpeedFpm: -s.velocity.z * MPS_TO_FPM,
    headingDeg,
    pitchDeg: (e.pitch * 180) / Math.PI,
    rollDeg: (e.roll * 180) / Math.PI,
    alphaDeg: (s.alpha * 180) / Math.PI,
    throttlePct: s.enginePower * 100,
    rpm: 700 + s.enginePower * 1900,
    gLoad: s.loadFactor,
    stallWarning: s.stallWarning,
    onGround: s.onGround,
    crashed: s.crashed,
    crashReason: s.crashReason,
    landingGrade: s.landingGrade,
    distanceToRunwayNm: Math.hypot(s.position.x, s.position.y) / 1852,
  };
}
