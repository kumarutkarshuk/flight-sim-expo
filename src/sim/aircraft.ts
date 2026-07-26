/**
 * Aerodynamic and geometric constants for a light single-engine trainer,
 * roughly a Cessna 172. All values SI.
 *
 * Derived performance targets these numbers were tuned to hit:
 *   stall ~48 kt, full-throttle level cruise ~120 kt, sea-level climb ~720 fpm.
 */

export const GRAVITY = 9.80665;
export const RHO_SEA_LEVEL = 1.225;

export const MASS = 1100;
export const WEIGHT = MASS * GRAVITY;

export const WING_AREA = 16.2;
export const WING_SPAN = 11.0;
export const ASPECT_RATIO = (WING_SPAN * WING_SPAN) / WING_AREA;
export const OSWALD_EFFICIENCY = 0.7;
/** Induced drag factor: CDi = k * CL^2 */
export const INDUCED_DRAG_K = 1 / (Math.PI * OSWALD_EFFICIENCY * ASPECT_RATIO);

export const CL_ZERO_ALPHA = 0.31;
/** Lift curve slope, per radian. */
export const CL_ALPHA = 5.1;
export const STALL_ALPHA = (16 * Math.PI) / 180;
/** Buffet and the stall horn start a little before the break. */
export const STALL_WARNING_ALPHA = (13 * Math.PI) / 180;
export const CD_ZERO_LIFT = 0.031;
/** Side force from sideslip: Y = qbar * S * CY_BETA * beta */
export const CY_BETA = -0.31;

/** Static thrust at full throttle, decaying linearly to zero at THRUST_ZERO_SPEED. */
export const STATIC_THRUST = 3000;
export const THRUST_ZERO_SPEED = 115;
/** Engine power lags the throttle lever by roughly this time constant. */
export const ENGINE_SPOOL_TIME = 0.7;

/** Dynamic pressure at which control authority is considered nominal (~50 m/s). */
export const REFERENCE_Q = 0.5 * RHO_SEA_LEVEL * 50 * 50;

export const ROLL_AUTHORITY = 3.6;
export const ROLL_DAMPING = 3.0;
export const PITCH_AUTHORITY = 4.0;
export const PITCH_DAMPING = 1.4;
/** Longitudinal static stability: the nose falls when the aircraft slows. */
export const PITCH_STIFFNESS = 12.0;
/** Trimmed for hands-off level flight at roughly 55 m/s (107 kt). */
export const TRIM_ALPHA = 0.0096;
export const YAW_AUTHORITY = 1.2;
export const YAW_DAMPING = 1.5;
/** Weathervane stability: the fin pulls the nose back into the relative wind. */
export const YAW_STIFFNESS = 3.0;
/** Dihedral effect: sideslip rolls the aircraft away from the slip. */
export const DIHEDRAL_ROLL = 1.5;
/** Partial auto-rudder so touch-only turns stay roughly coordinated. */
export const TURN_COORDINATION = 1.5;

/** Height of the CG above the ground with the gear compressed. */
export const GEAR_HEIGHT = 1.35;
export const ROLLING_FRICTION = 0.025;
export const BRAKING_FRICTION = 0.4;
export const GRASS_FRICTION = 0.09;
/** Tail strike limit and nosewheel-down limit during the ground roll. */
export const MAX_GROUND_PITCH = (12 * Math.PI) / 180;
export const MIN_GROUND_PITCH = (-1.5 * Math.PI) / 180;

/** Touchdown limits. Exceed any of these and the aircraft is wrecked. */
export const MAX_TOUCHDOWN_SINK_RATE = 3.6;
export const MAX_TOUCHDOWN_BANK = (15 * Math.PI) / 180;
export const MAX_TOUCHDOWN_YAW_ERROR = (20 * Math.PI) / 180;

/** The runway is centred on the origin and runs north-south along the NED x axis. */
export const RUNWAY_LENGTH = 1500;
export const RUNWAY_WIDTH = 45;
/** The aircraft starts near the south threshold, pointed north. */
export const RUNWAY_START_X = -RUNWAY_LENGTH / 2 + 90;
