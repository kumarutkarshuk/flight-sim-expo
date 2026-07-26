/**
 * Verifies the NED (aerospace) to three.js (Y-up) frame conversion.
 * Run with: bun scripts/frame-check.ts
 */
import * as THREE from "three";

import { aeroQuatToThree, nedToThree } from "../src/render/renderer";
import { quatFromEuler } from "../src/sim/mathx";

const deg = (d: number) => (d * Math.PI) / 180;
const fmt = (v: THREE.Vector3) => `(${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)})`;

let failures = 0;
function expect(label: string, actual: THREE.Vector3, want: [number, number, number]) {
  const target = new THREE.Vector3(...want);
  const ok = actual.distanceTo(target) < 1e-6;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${label.padEnd(42)} ${fmt(actual)} want ${fmt(target)}`);
}

console.log("=== Position mapping ===");
expect("100 m north", nedToThree({ x: 100, y: 0, z: 0 }, new THREE.Vector3()), [0, 0, -100]);
expect("100 m east", nedToThree({ x: 0, y: 100, z: 0 }, new THREE.Vector3()), [100, 0, 0]);
expect("100 m up (z = -100)", nedToThree({ x: 0, y: 0, z: -100 }, new THREE.Vector3()), [0, 100, 0]);

console.log("\n=== Orientation mapping ===");
const forward = new THREE.Vector3();
const up = new THREE.Vector3();
const right = new THREE.Vector3();

function axes(roll: number, pitch: number, yaw: number) {
  const q = aeroQuatToThree(quatFromEuler(roll, pitch, yaw), new THREE.Quaternion());
  // In three.js an object's nose is -z, its right is +x and its up is +y.
  forward.set(0, 0, -1).applyQuaternion(q);
  up.set(0, 1, 0).applyQuaternion(q);
  right.set(1, 0, 0).applyQuaternion(q);
}

axes(0, 0, 0);
expect("level, heading 360: nose", forward, [0, 0, -1]);
expect("level, heading 360: up", up, [0, 1, 0]);
expect("level, heading 360: right wing", right, [1, 0, 0]);

axes(0, 0, deg(90));
expect("heading 090: nose points east", forward, [1, 0, 0]);
expect("heading 090: right wing points south", right, [0, 0, 1]);

axes(0, deg(90), 0);
expect("pitch +90: nose points straight up", forward, [0, 1, 0]);

axes(deg(90), 0, 0);
expect("roll +90: right wing points down", right, [0, -1, 0]);
expect("roll +90: canopy points east", up, [1, 0, 0]);

axes(0, deg(30), 0);
expect("pitch +30: nose above horizon", forward, [0, Math.sin(deg(30)), -Math.cos(deg(30))]);

axes(deg(30), 0, 0);
expect("roll +30: right wing below horizon", right, [Math.cos(deg(30)), -Math.sin(deg(30)), 0]);

console.log(failures === 0 ? "\nAll frame conversions correct." : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
