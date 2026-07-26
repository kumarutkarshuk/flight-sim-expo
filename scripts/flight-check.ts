/**
 * Headless sanity checks for the flight model. Run with: bun scripts/flight-check.ts
 */
import * as A from "../src/sim/aircraft";
import { clamp, quatFromEuler, quatToEuler } from "../src/sim/mathx";
import {
  advance,
  createControls,
  createFlightState,
  liftCoefficient,
  readTelemetry,
  resetToAir,
  type Controls,
  type FlightState,
} from "../src/sim/physics";

const KT = 1.943844;
const FPM = 196.8504;

type Tick = (s: FlightState, c: Controls, t: number) => void;

function fly(setup: (s: FlightState, c: Controls) => void, seconds: number, tick?: Tick) {
  const s = createFlightState();
  const c = createControls();
  resetToAir(s);
  setup(s, c);
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    tick?.(s, c, t);
    advance(s, c, dt);
  }
  return { s, c, tm: readTelemetry(s) };
}

/** Average a value over the tail of a run, so phugoid oscillation is averaged out. */
function tailAverage(samples: number[], fraction = 0.3): number {
  const start = Math.floor(samples.length * (1 - fraction));
  const tail = samples.slice(start);
  return tail.reduce((a, b) => a + b, 0) / Math.max(1, tail.length);
}

const wingsLevel: Tick = (s, c) => {
  const e = quatToEuler(s.orientation);
  c.aileron = clamp(-e.roll * 2.5 - s.omega.x * 0.8, -1, 1);
};

/** Hold an altitude with a damped elevator loop. */
const holdAltitude =
  (target: number): Tick =>
  (s, c) => {
    const climb = -s.velocity.z;
    const err = target - -s.position.z;
    c.elevator = clamp(err * 0.006 - climb * 0.12, -1, 1);
  };

console.log("=== Static numbers ===");
const clMax = liftCoefficient(A.STALL_ALPHA);
console.log(
  `CLmax ${clMax.toFixed(2)}   1g stall ${(Math.sqrt((2 * A.WEIGHT) / (A.RHO_SEA_LEVEL * A.WING_AREA * clMax)) * KT).toFixed(1)} kt`
);

console.log("\n=== Hands off at 55 m/s, 60 s ===");
{
  const { tm } = fly((s, c) => {
    s.velocity.x = 55;
    c.throttle = 0.72;
  }, 60);
  console.log(
    `IAS ${tm.airspeedKt.toFixed(0)} kt   alt ${tm.altitudeFt.toFixed(0)} ft   vs ${tm.verticalSpeedFpm.toFixed(0)} fpm   pitch ${tm.pitchDeg.toFixed(1)} deg`
  );
}

console.log("\n=== Max level speed, full throttle at 1500 ft ===");
{
  // Analytic equilibrium: thrust available equals drag required.
  const rho = A.RHO_SEA_LEVEL * Math.pow(1 - 2.2557e-5 * 457, 4.2559);
  let best = 0;
  for (let V = 20; V < 120; V += 0.1) {
    const qbar = 0.5 * rho * V * V;
    const cl = A.WEIGHT / (qbar * A.WING_AREA);
    const drag = qbar * A.WING_AREA * (A.CD_ZERO_LIFT + A.INDUCED_DRAG_K * cl * cl);
    const thrust =
      A.STATIC_THRUST *
      Math.pow(rho / A.RHO_SEA_LEVEL, 0.85) *
      Math.max(0, 1 - V / A.THRUST_ZERO_SPEED);
    if (thrust >= drag) best = V;
  }

  // Probe the force model directly: place the aircraft in trimmed level flight at
  // each speed and read the along-track acceleration out of a single step.
  let simulated = 0;
  for (let V = 20; V < 120; V += 0.25) {
    const s = createFlightState();
    const c = createControls();
    resetToAir(s);
    const qbar = 0.5 * rho * V * V;
    const clNeeded = A.WEIGHT / (qbar * A.WING_AREA);
    const alpha = (clNeeded - A.CL_ZERO_ALPHA) / A.CL_ALPHA;
    s.position.z = -457;
    s.velocity.x = V;
    s.velocity.y = 0;
    s.velocity.z = 0;
    const q = quatFromEuler(0, alpha, 0);
    Object.assign(s.orientation, q);
    s.enginePower = 1;
    c.throttle = 1;
    const before = s.velocity.x;
    advance(s, c, 1 / 120);
    if ((s.velocity.x - before) * 120 > 0) simulated = V;
  }
  console.log(`analytic ${(best * KT).toFixed(0)} kt   force-balance ${(simulated * KT).toFixed(0)} kt`);
}

console.log("\n=== Best-rate climb, full throttle holding ~68 kt ===");
{
  const climbs: number[] = [];
  const speeds: number[] = [];
  const { tm } = fly(
    (s, c) => {
      s.velocity.x = 35;
      c.throttle = 1;
    },
    240,
    (s, c) => {
      wingsLevel(s, c, 0);
      c.elevator = clamp((s.airspeed - 35) * 0.08, -0.6, 0.9);
      climbs.push(-s.velocity.z);
      speeds.push(s.airspeed);
    }
  );
  console.log(
    `IAS ${(tailAverage(speeds) * KT).toFixed(0)} kt   climb ${(tailAverage(climbs) * FPM).toFixed(0)} fpm at ~${tm.altitudeFt.toFixed(0)} ft`
  );
}

console.log("\n=== Power-off glide at best L/D (fixed elevator) ===");
{
  let markAlt = 0;
  let markDist = 0;
  const speeds: number[] = [];
  const { s } = fly(
    (s, c) => {
      s.position.z = -2000;
      s.velocity.x = 34;
      c.throttle = 0;
      c.elevator = 0.21;
    },
    120,
    (s, c, t) => {
      wingsLevel(s, c, t);
      c.elevator = 0.21;
      speeds.push(s.airspeed);
      if (t >= 60 && markAlt === 0) {
        markAlt = -s.position.z;
        markDist = Math.hypot(s.position.x, s.position.y);
      }
    }
  );
  const dropped = markAlt - -s.position.z;
  const travelled = Math.hypot(s.position.x, s.position.y) - markDist;
  console.log(
    `IAS ${(tailAverage(speeds) * KT).toFixed(0)} kt   L/D ${(travelled / Math.max(0.01, dropped)).toFixed(1)}   sink ${((dropped / 60) * FPM).toFixed(0)} fpm`
  );
}

console.log("\n=== 30 degree banked level turn ===");
{
  const gs: number[] = [];
  const slips: number[] = [];
  const rates: number[] = [];
  const hold = holdAltitude(457);
  let lastHeading = 0;
  const { tm } = fly(
    (s, c) => {
      s.position.z = -457;
      s.velocity.x = 50;
      c.throttle = 0.85;
    },
    60,
    (s, c, t) => {
      hold(s, c, t);
      const e = quatToEuler(s.orientation);
      c.aileron = clamp(((30 * Math.PI) / 180 - e.roll) * 2.5 - s.omega.x * 0.8, -1, 1);
      if (t > 20) {
        gs.push(s.loadFactor);
        slips.push((s.beta * 180) / Math.PI);
        const h = readTelemetry(s).headingDeg;
        let d = h - lastHeading;
        if (d < -180) d += 360;
        if (d > 180) d -= 360;
        rates.push(d * 60);
        lastHeading = h;
      } else {
        lastHeading = readTelemetry(s).headingDeg;
      }
    }
  );
  console.log(
    `bank ${tm.rollDeg.toFixed(0)} deg   g ${tailAverage(gs, 0.8).toFixed(2)} (ideal 1.15)   slip ${tailAverage(slips, 0.8).toFixed(1)} deg   turn rate ${tailAverage(rates, 0.8).toFixed(1)} deg/s`
  );
}

console.log("\n=== Power-off stall, wings held level ===");
{
  let minSpeed = 999;
  let maxAlpha = 0;
  let brokeAt = 0;
  const { tm, s } = fly(
    (s, c) => {
      s.position.z = -900;
      s.velocity.x = 45;
      c.throttle = 0;
    },
    40,
    (s, c, t) => {
      wingsLevel(s, c, t);
      c.elevator = 1;
      if (!s.stalled) minSpeed = Math.min(minSpeed, s.airspeed);
      maxAlpha = Math.max(maxAlpha, s.alpha);
      if (s.stalled && brokeAt === 0) brokeAt = t;
    }
  );
  console.log(
    `stall break at ${brokeAt.toFixed(1)}s, ${(minSpeed * KT).toFixed(0)} kt   peak aoa ${((maxAlpha * 180) / Math.PI).toFixed(1)} deg   now ${tm.airspeedKt.toFixed(0)} kt / ${tm.verticalSpeedFpm.toFixed(0)} fpm / bank ${tm.rollDeg.toFixed(0)} deg   stalled=${s.stalled}`
  );
}

console.log("\n=== Takeoff roll from the runway ===");
{
  const s = createFlightState();
  const c = createControls();
  c.throttle = 1;
  const dt = 1 / 60;
  let liftoffAt: number | null = null;
  for (let t = 0; t < 90; t += dt) {
    if (s.airspeed * KT > 55) c.elevator = 0.5;
    if (!s.onGround && s.airspeed * KT > 70) c.elevator = 0.1;
    advance(s, c, dt);
    if (!s.onGround && liftoffAt === null) {
      liftoffAt = t;
      console.log(
        `airborne at ${t.toFixed(1)}s   ${(s.airspeed * KT).toFixed(0)} kt   ground roll ${(s.position.x - A.RUNWAY_START_X).toFixed(0)} m`
      );
    }
  }
  const tm = readTelemetry(s);
  console.log(
    `after 90 s: ${tm.altitudeFt.toFixed(0)} ft   ${tm.airspeedKt.toFixed(0)} kt   crashed=${tm.crashed} ${tm.crashReason ?? ""}`
  );
}

console.log("\n=== Touchdown grading ===");
{
  for (const sink of [0.4, 1.5, 2.5, 5.0]) {
    const s = createFlightState();
    const c = createControls();
    resetToAir(s);
    s.position.x = 0;
    s.position.y = 0;
    s.position.z = -(A.GEAR_HEIGHT + 0.02);
    s.velocity.x = 30;
    s.velocity.z = sink;
    s.airborneTime = 10;
    advance(s, c, 1 / 60);
    const tm = readTelemetry(s);
    console.log(
      `  ${(sink * FPM).toFixed(0).padStart(4)} fpm -> ${tm.crashed ? `CRASH (${tm.crashReason})` : (tm.landingGrade ?? "no grade")}`
    );
  }
}

console.log("\n=== Service ceiling probe (full throttle climb, 20 min) ===");
{
  const { tm } = fly(
    (s, c) => {
      s.velocity.x = 35;
      c.throttle = 1;
    },
    1200,
    (s, c) => {
      wingsLevel(s, c, 0);
      c.elevator = clamp((s.airspeed - 33) * 0.08, -0.6, 0.9);
    }
  );
  console.log(`levelled off near ${tm.altitudeFt.toFixed(0)} ft at ${tm.verticalSpeedFpm.toFixed(0)} fpm`);
}
