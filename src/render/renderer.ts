import type { ExpoWebGLRenderingContext } from "expo-gl";
import * as THREE from "three";

import type { Quat, Vec3 } from "../sim/mathx";

/**
 * three.js expects a DOM canvas. expo-gl has no DOM, so hand the renderer a
 * minimal object with the handful of properties three actually reads.
 */
export function createRenderer(
  gl: ExpoWebGLRenderingContext,
  widthPx: number,
  heightPx: number
): THREE.WebGLRenderer {
  const fakeCanvas = {
    width: widthPx,
    height: heightPx,
    clientWidth: widthPx,
    clientHeight: heightPx,
    style: {},
    addEventListener: () => {},
    removeEventListener: () => {},
    getContext: () => gl,
  };

  const renderer = new THREE.WebGLRenderer({
    canvas: fakeCanvas as unknown as HTMLCanvasElement,
    context: gl as unknown as WebGLRenderingContext,
    antialias: true,
  });
  // expo-gl's drawing buffer is already at native device resolution; letting
  // three apply a pixel ratio on top of that breaks the viewport maths.
  renderer.setPixelRatio(1);
  renderer.setSize(widthPx, heightPx, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x87b8de, 1);
  return renderer;
}

/**
 * The simulation works in NED (x north, y east, z down) while three.js is Y-up.
 * Both the world frame and the body frame use the same change of basis:
 *   three.x = ned.y,  three.y = -ned.z,  three.z = -ned.x
 * so converting an orientation is a similarity transform by this one rotation.
 */
export const NED_TO_THREE_BASIS = new THREE.Matrix4().set(
  0, 1, 0, 0,
  0, 0, -1, 0,
  -1, 0, 0, 0,
  0, 0, 0, 1
);

const BASIS_QUAT = new THREE.Quaternion().setFromRotationMatrix(NED_TO_THREE_BASIS);
const BASIS_QUAT_INV = BASIS_QUAT.clone().invert();
const scratchQuat = new THREE.Quaternion();

/** Convert a NED position (or any NED vector) into three.js world space. */
export function nedToThree(v: Vec3, out: THREE.Vector3): THREE.Vector3 {
  return out.set(v.y, -v.z, -v.x);
}

/** Convert a body -> NED quaternion into a three.js object quaternion. */
export function aeroQuatToThree(q: Quat, out: THREE.Quaternion): THREE.Quaternion {
  scratchQuat.set(q.x, q.y, q.z, q.w);
  return out.copy(BASIS_QUAT).multiply(scratchQuat).multiply(BASIS_QUAT_INV);
}
