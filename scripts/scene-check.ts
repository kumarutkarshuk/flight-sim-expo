/**
 * Builds the three.js world headlessly and flies it for a while. This cannot
 * catch shader problems, but it does catch scene-graph mistakes, NaNs leaking
 * out of the physics, and lattice wrapping bugs. Run: bun scripts/scene-check.ts
 */
import * as THREE from "three";

import { createWorld } from "../src/render/scene";
import { quatToEuler } from "../src/sim/mathx";
import { advance, createControls, createFlightState, readTelemetry } from "../src/sim/physics";

const world = createWorld(16 / 9);

let meshes = 0;
let instanced = 0;
let sprites = 0;
world.scene.traverse((o) => {
  if ((o as THREE.InstancedMesh).isInstancedMesh) instanced++;
  else if ((o as THREE.Mesh).isMesh) meshes++;
  else if ((o as THREE.Sprite).isSprite) sprites++;
});
console.log(`scene: ${meshes} meshes, ${instanced} instanced meshes, ${sprites} cloud sprites`);

const state = createFlightState();
const controls = createControls();
controls.throttle = 1;

const dt = 1 / 60;
let bad = 0;
const finite = (v: THREE.Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

for (let frame = 0; frame < 60 * 180; frame++) {
  const t = frame * dt;
  if (state.airspeed * 1.943844 > 55) controls.elevator = 0.45;
  if (!state.onGround) {
    // Gentle 1500 ft altitude hold with a speed guard, so the aircraft stays up
    // long enough to fly several kilometres and wrap the lattices many times.
    const climb = -state.velocity.z;
    const err = 460 - -state.position.z;
    let elevator = err * 0.002 - climb * 0.14;
    if (state.airspeed < 34) elevator -= (34 - state.airspeed) * 0.15;
    controls.elevator = Math.max(-0.5, Math.min(0.35, elevator));
  }
  if (t > 60 && t < 68) {
    controls.aileron = 0.3;
  } else {
    // An untended bank turns into a spiral dive, so roll the wings level again.
    const roll = quatToEuler(state.orientation).roll;
    controls.aileron = Math.max(-1, Math.min(1, -roll * 2.5 - state.omega.x * 0.8));
  }
  if (frame === 60 * 90) world.setViewMode("chase");
  if (frame === 60 * 120) world.setViewMode("cockpit");

  const wasFlying = !state.crashed;
  advance(state, controls, dt);
  world.update(state, dt);
  if (wasFlying && state.crashed) {
    const at = readTelemetry(state);
    console.log(
      `  crashed at t=${t.toFixed(1)}s: ${state.crashReason} (pitch ${at.pitchDeg.toFixed(0)}, roll ${at.rollDeg.toFixed(0)}, aoa ${at.alphaDeg.toFixed(1)})`
    );
  }

  if (!finite(world.camera.position) || !Number.isFinite(world.camera.quaternion.w)) bad++;
}

const tm = readTelemetry(state);
console.log(
  `after 3 minutes: ${tm.altitudeFt.toFixed(0)} ft, ${tm.airspeedKt.toFixed(0)} kt, heading ${tm.headingDeg.toFixed(0)}, ${tm.distanceToRunwayNm.toFixed(1)} nm out, crashed=${tm.crashed}`
);
console.log(
  `camera ${world.camera.position.toArray().map((n) => n.toFixed(0)).join(", ")}  view=${world.getViewMode()}  bad frames=${bad}`
);

world.dispose();
console.log(bad === 0 ? "Scene ran clean." : "SCENE PRODUCED INVALID CAMERA STATE");
process.exit(bad === 0 ? 0 : 1);
