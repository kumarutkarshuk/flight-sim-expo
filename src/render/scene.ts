/**
 * The out-the-window world: sky, farmland, an airport, and enough scenery
 * around the aircraft to give motion parallax without unbounded geometry.
 *
 * Everything that scrolls (ground, trees, buildings, clouds, distant hills) is
 * laid out on a lattice that re-wraps around the aircraft, so the world is
 * effectively endless at a fixed draw-call cost.
 */
import * as THREE from "three";

import * as A from "../sim/aircraft";
import type { FlightState } from "../sim/physics";
import { aeroQuatToThree, nedToThree } from "./renderer";
import { createCloudTexture, createGroundTexture, createRunwayTexture } from "./textures";

export type ViewMode = "cockpit" | "chase";

const SKY_TOP = 0x2f6fb5;
const SKY_HORIZON = 0xa8c4d8;
const HAZE = 0xa8c4d8;

const GROUND_SIZE = 44000;
const GROUND_TILE = 480;

const BUILDING_CELL = 460;
const BUILDING_GRID = 13;
const TREE_CELL = 150;
const TREE_GRID = 25;
const CLOUD_CELL = 1700;
const CLOUD_GRID = 5;

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Keep scenery off the runway and its immediate surroundings. */
function nearAirport(worldX: number, worldZ: number, margin: number): boolean {
  return Math.abs(worldX) < A.RUNWAY_WIDTH * 2 + margin && Math.abs(worldZ) < A.RUNWAY_LENGTH / 2 + margin;
}

type Lattice = {
  mesh: THREE.Object3D;
  cell: number;
  grid: number;
  lastCellX: number;
  lastCellZ: number;
  place: (index: number, worldX: number, worldZ: number, cellX: number, cellZ: number) => void;
};

export type World = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  setViewMode: (mode: ViewMode) => void;
  getViewMode: () => ViewMode;
  setAspect: (aspect: number) => void;
  update: (state: FlightState, dt: number) => void;
  dispose: () => void;
};

export function createWorld(aspect: number): World {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(HAZE, 0.00008);

  const camera = new THREE.PerspectiveCamera(68, aspect, 0.5, 40000);
  scene.add(camera);

  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // --- Lighting --------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xbfd8f2, 0x50652f, 1.5);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3df, 1.9);
  sun.position.set(-0.45, 0.8, 0.35).normalize();
  scene.add(sun);

  // --- Sky dome --------------------------------------------------------------
  const skyGeo = track(new THREE.SphereGeometry(18000, 24, 16));
  const skyMat = track(
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(SKY_TOP) },
        horizonColor: { value: new THREE.Color(SKY_HORIZON) },
        groundColor: { value: new THREE.Color(0x6e7d63) },
      },
      vertexShader: /* glsl */ `
        varying float vH;
        void main() {
          vH = normalize(position).y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 groundColor;
        varying float vH;
        void main() {
          vec3 c = vH > 0.0
            ? mix(horizonColor, topColor, pow(clamp(vH, 0.0, 1.0), 0.55))
            : mix(horizonColor, groundColor, pow(clamp(-vH, 0.0, 1.0), 0.35));
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }
      `,
    })
  );
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -1;
  scene.add(sky);

  // --- Ground ----------------------------------------------------------------
  const groundTex = track(createGroundTexture());
  groundTex.repeat.set(GROUND_SIZE / GROUND_TILE, GROUND_SIZE / GROUND_TILE);
  const groundGeo = track(new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE));
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = track(new THREE.MeshLambertMaterial({ map: groundTex }));
  const ground = new THREE.Mesh(groundGeo, groundMat);
  scene.add(ground);

  // --- Runway ----------------------------------------------------------------
  const runwayTex = track(createRunwayTexture());
  const runwayGeo = track(new THREE.PlaneGeometry(A.RUNWAY_WIDTH, A.RUNWAY_LENGTH));
  runwayGeo.rotateX(-Math.PI / 2);
  const runwayMat = track(new THREE.MeshLambertMaterial({ map: runwayTex }));
  const runway = new THREE.Mesh(runwayGeo, runwayMat);
  runway.position.y = 0.05;
  scene.add(runway);

  // Grass shoulder so the runway does not float on the farmland texture.
  const shoulderGeo = track(new THREE.PlaneGeometry(A.RUNWAY_WIDTH + 70, A.RUNWAY_LENGTH + 140));
  shoulderGeo.rotateX(-Math.PI / 2);
  const shoulderMat = track(new THREE.MeshLambertMaterial({ color: 0x4e6b34 }));
  const shoulder = new THREE.Mesh(shoulderGeo, shoulderMat);
  shoulder.position.y = 0.02;
  scene.add(shoulder);

  scene.add(createAirportBuildings(track));

  // --- Scenery lattices ------------------------------------------------------
  const lattices: Lattice[] = [];
  const dummy = new THREE.Object3D();

  const buildingGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const buildingMat = track(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const buildings = new THREE.InstancedMesh(buildingGeo, buildingMat, BUILDING_GRID * BUILDING_GRID);
  buildings.frustumCulled = false;
  scene.add(buildings);
  const buildingColor = new THREE.Color();
  lattices.push({
    mesh: buildings,
    cell: BUILDING_CELL,
    grid: BUILDING_GRID,
    lastCellX: NaN,
    lastCellZ: NaN,
    place(index, worldX, worldZ, cellX, cellZ) {
      const present = hash(cellX, cellZ, 1) > 0.45 && !nearAirport(worldX, worldZ, 220);
      if (!present) {
        dummy.position.set(0, -5000, 0);
        dummy.scale.setScalar(0.001);
        dummy.rotation.set(0, 0, 0);
      } else {
        const w = 12 + hash(cellX, cellZ, 2) * 26;
        const d = 12 + hash(cellX, cellZ, 3) * 26;
        const h = 6 + Math.pow(hash(cellX, cellZ, 4), 2.4) * 52;
        dummy.position.set(worldX, h / 2, worldZ);
        dummy.scale.set(w, h, d);
        dummy.rotation.set(0, hash(cellX, cellZ, 5) * Math.PI, 0);
        const tone = 0.45 + hash(cellX, cellZ, 6) * 0.4;
        buildingColor.setRGB(tone * 0.95, tone * 0.9, tone * 0.85);
        buildings.setColorAt(index, buildingColor);
      }
      dummy.updateMatrix();
      buildings.setMatrixAt(index, dummy.matrix);
    },
  });

  const treeGeo = track(new THREE.ConeGeometry(1, 1, 6));
  treeGeo.translate(0, 0.5, 0);
  const treeMat = track(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const trees = new THREE.InstancedMesh(treeGeo, treeMat, TREE_GRID * TREE_GRID);
  trees.frustumCulled = false;
  scene.add(trees);
  const treeColor = new THREE.Color();
  lattices.push({
    mesh: trees,
    cell: TREE_CELL,
    grid: TREE_GRID,
    lastCellX: NaN,
    lastCellZ: NaN,
    place(index, worldX, worldZ, cellX, cellZ) {
      const present = hash(cellX, cellZ, 11) > 0.3 && !nearAirport(worldX, worldZ, 120);
      if (!present) {
        dummy.position.set(0, -5000, 0);
        dummy.scale.setScalar(0.001);
      } else {
        const h = 7 + hash(cellX, cellZ, 12) * 11;
        dummy.position.set(worldX, 0, worldZ);
        dummy.scale.set(h * 0.42, h, h * 0.42);
        const tone = 0.28 + hash(cellX, cellZ, 13) * 0.22;
        treeColor.setRGB(tone * 0.55, tone, tone * 0.4);
        trees.setColorAt(index, treeColor);
      }
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      trees.setMatrixAt(index, dummy.matrix);
    },
  });

  // --- Clouds ----------------------------------------------------------------
  const cloudTex = track(createCloudTexture());
  const cloudMat = track(
    new THREE.SpriteMaterial({
      map: cloudTex,
      transparent: true,
      depthWrite: false,
      fog: true,
      opacity: 0.92,
    })
  );
  const clouds = new THREE.Group();
  scene.add(clouds);
  for (let i = 0; i < CLOUD_GRID * CLOUD_GRID; i++) {
    const sprite = new THREE.Sprite(cloudMat);
    sprite.renderOrder = 2;
    clouds.add(sprite);
  }
  lattices.push({
    mesh: clouds,
    cell: CLOUD_CELL,
    grid: CLOUD_GRID,
    lastCellX: NaN,
    lastCellZ: NaN,
    place(index, worldX, worldZ, cellX, cellZ) {
      const sprite = clouds.children[index] as THREE.Sprite;
      const present = hash(cellX, cellZ, 21) > 0.42;
      sprite.visible = present;
      if (!present) return;
      const size = 420 + hash(cellX, cellZ, 22) * 700;
      const altitude = 900 + hash(cellX, cellZ, 23) * 700;
      sprite.position.set(worldX, altitude, worldZ);
      sprite.scale.set(size, size * (0.42 + hash(cellX, cellZ, 24) * 0.2), 1);
    },
  });

  // --- Distant hills ---------------------------------------------------------
  const hillGeo = track(new THREE.ConeGeometry(1, 1, 7));
  hillGeo.translate(0, 0.5, 0);
  const hillMat = track(new THREE.MeshLambertMaterial({ color: 0x6b7f6a }));
  const HILL_COUNT = 90;
  const hills = new THREE.InstancedMesh(hillGeo, hillMat, HILL_COUNT);
  hills.frustumCulled = false;
  for (let i = 0; i < HILL_COUNT; i++) {
    const angle = (i / HILL_COUNT) * Math.PI * 2 + hash(i, 0, 31) * 0.06;
    const radius = 9000 + hash(i, 0, 32) * 4500;
    const height = 260 + hash(i, 0, 33) * 620;
    dummy.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    dummy.scale.set(height * (2.2 + hash(i, 0, 34) * 1.8), height, height * (2.2 + hash(i, 0, 35) * 1.8));
    dummy.rotation.set(0, hash(i, 0, 36) * Math.PI, 0);
    dummy.updateMatrix();
    hills.setMatrixAt(i, dummy.matrix);
  }
  hills.instanceMatrix.needsUpdate = true;
  const hillAnchor = new THREE.Group();
  hillAnchor.add(hills);
  scene.add(hillAnchor);

  // --- The aeroplane itself (chase view only) --------------------------------
  const aircraft = createAircraftModel(track);
  scene.add(aircraft.group);

  // --- Per-frame state -------------------------------------------------------
  let viewMode: ViewMode = "cockpit";
  const aircraftPos = new THREE.Vector3();
  const aircraftQuat = new THREE.Quaternion();
  const headingQuat = new THREE.Quaternion();
  const desiredCamPos = new THREE.Vector3();
  const camOffset = new THREE.Vector3();
  const upVector = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const euler = new THREE.Euler(0, 0, 0, "YXZ");
  let propSpin = 0;
  let shakeSeed = 0;

  function refreshLattices(x: number, z: number, force: boolean) {
    for (const lattice of lattices) {
      const cellX = Math.round(x / lattice.cell);
      const cellZ = Math.round(z / lattice.cell);
      if (!force && cellX === lattice.lastCellX && cellZ === lattice.lastCellZ) continue;
      lattice.lastCellX = cellX;
      lattice.lastCellZ = cellZ;
      const half = (lattice.grid - 1) / 2;
      let index = 0;
      for (let i = 0; i < lattice.grid; i++) {
        for (let j = 0; j < lattice.grid; j++) {
          const cx = cellX + i - half;
          const cz = cellZ + j - half;
          // Jitter within the cell so the lattice never reads as a grid.
          const wx = (cx + (hash(cx, cz, 41) - 0.5) * 0.85) * lattice.cell;
          const wz = (cz + (hash(cx, cz, 42) - 0.5) * 0.85) * lattice.cell;
          lattice.place(index, wx, wz, cx, cz);
          index++;
        }
      }
      const instanced = lattice.mesh as THREE.InstancedMesh;
      if (instanced.isInstancedMesh) {
        instanced.instanceMatrix.needsUpdate = true;
        if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
      }
    }
  }

  refreshLattices(0, 0, true);

  function update(state: FlightState, dt: number) {
    nedToThree(state.position, aircraftPos);
    aeroQuatToThree(state.orientation, aircraftQuat);

    aircraft.group.position.copy(aircraftPos);
    aircraft.group.quaternion.copy(aircraftQuat);
    aircraft.group.visible = viewMode === "chase";
    propSpin += (0.6 + state.enginePower * 9) * dt * 60;
    aircraft.propeller.rotation.z = propSpin;

    if (viewMode === "cockpit") {
      // Eye point: slightly forward of and above the CG, on the left seat.
      camOffset.set(-0.42, 0.62, -1.1).applyQuaternion(aircraftQuat);
      camera.position.copy(aircraftPos).add(camOffset);
      camera.quaternion.copy(aircraftQuat);
      camera.fov = 72;
    } else {
      euler.setFromQuaternion(aircraftQuat);
      headingQuat.setFromEuler(new THREE.Euler(euler.x * 0.55, euler.y, 0, "YXZ"));
      camOffset.set(0, 5.5, 21).applyQuaternion(headingQuat);
      desiredCamPos.copy(aircraftPos).add(camOffset);
      // A little lag makes the chase view feel attached rather than welded.
      camera.position.lerp(desiredCamPos, Math.min(1, dt * 6));
      if (camera.position.y < 1.2) camera.position.y = 1.2;
      upVector.set(0, 1, 0).applyQuaternion(aircraftQuat).lerp(worldUp, 0.45).normalize();
      camera.up.copy(upVector);
      camera.lookAt(aircraftPos);
      camera.fov = 60;
    }

    // Airframe buffet close to the stall, and a hard jolt on impact.
    if (state.buffet > 0.01 || state.crashed) {
      shakeSeed += dt * 47;
      const amount = state.crashed ? 0.06 : state.buffet * 0.035;
      camera.position.x += Math.sin(shakeSeed * 6.1) * amount;
      camera.position.y += Math.sin(shakeSeed * 8.7 + 1.3) * amount;
    }
    camera.updateProjectionMatrix();

    sky.position.copy(camera.position);
    hillAnchor.position.set(camera.position.x, 0, camera.position.z);
    ground.position.set(
      Math.round(camera.position.x / GROUND_TILE) * GROUND_TILE,
      0,
      Math.round(camera.position.z / GROUND_TILE) * GROUND_TILE
    );
    refreshLattices(aircraftPos.x, aircraftPos.z, false);
  }

  return {
    scene,
    camera,
    setViewMode: (mode) => {
      viewMode = mode;
      camera.up.copy(worldUp);
    },
    getViewMode: () => viewMode,
    setAspect: (next) => {
      camera.aspect = next;
      camera.updateProjectionMatrix();
    },
    update,
    dispose: () => {
      for (const item of disposables) item.dispose();
    },
  };
}

function createAirportBuildings(track: <T extends { dispose: () => void }>(item: T) => T): THREE.Group {
  const group = new THREE.Group();
  const boxGeo = track(new THREE.BoxGeometry(1, 1, 1));
  const hangarMat = track(new THREE.MeshLambertMaterial({ color: 0x9aa3a8 }));
  const towerMat = track(new THREE.MeshLambertMaterial({ color: 0xd8d2c4 }));
  const glassMat = track(new THREE.MeshLambertMaterial({ color: 0x3d5a6b }));

  // Hangars along the west side of the runway.
  for (let i = 0; i < 3; i++) {
    const hangar = new THREE.Mesh(boxGeo, hangarMat);
    hangar.scale.set(34, 11, 26);
    hangar.position.set(-A.RUNWAY_WIDTH / 2 - 60, 5.5, -180 + i * 60);
    group.add(hangar);
  }

  const towerBase = new THREE.Mesh(boxGeo, towerMat);
  towerBase.scale.set(9, 22, 9);
  towerBase.position.set(-A.RUNWAY_WIDTH / 2 - 45, 11, 40);
  group.add(towerBase);

  const towerCab = new THREE.Mesh(boxGeo, glassMat);
  towerCab.scale.set(14, 5, 14);
  towerCab.position.set(-A.RUNWAY_WIDTH / 2 - 45, 24.5, 40);
  group.add(towerCab);

  return group;
}

type AircraftModel = { group: THREE.Group; propeller: THREE.Mesh };

/** A blocky high-wing single, built so the nose points down -z like a three.js object. */
function createAircraftModel(track: <T extends { dispose: () => void }>(item: T) => T): AircraftModel {
  const group = new THREE.Group();
  const bodyMat = track(new THREE.MeshLambertMaterial({ color: 0xf2f4f7 }));
  const trimMat = track(new THREE.MeshLambertMaterial({ color: 0x1f4f8f }));
  const darkMat = track(new THREE.MeshLambertMaterial({ color: 0x2a2f36 }));

  const fuselageGeo = track(new THREE.BoxGeometry(1.15, 1.3, 7.4));
  const fuselage = new THREE.Mesh(fuselageGeo, bodyMat);
  fuselage.position.z = 0.5;
  group.add(fuselage);

  const noseGeo = track(new THREE.BoxGeometry(0.95, 0.95, 1.6));
  const nose = new THREE.Mesh(noseGeo, trimMat);
  nose.position.set(0, 0.05, -3.6);
  group.add(nose);

  const wingGeo = track(new THREE.BoxGeometry(A.WING_SPAN, 0.22, 1.65));
  const wing = new THREE.Mesh(wingGeo, bodyMat);
  wing.position.set(0, 0.85, -0.4);
  group.add(wing);

  const stripeGeo = track(new THREE.BoxGeometry(A.WING_SPAN, 0.06, 0.35));
  const stripe = new THREE.Mesh(stripeGeo, trimMat);
  stripe.position.set(0, 0.97, -0.4);
  group.add(stripe);

  const stabGeo = track(new THREE.BoxGeometry(3.8, 0.16, 1.0));
  const stab = new THREE.Mesh(stabGeo, bodyMat);
  stab.position.set(0, 0.25, 3.7);
  group.add(stab);

  const finGeo = track(new THREE.BoxGeometry(0.16, 1.5, 1.3));
  const fin = new THREE.Mesh(finGeo, trimMat);
  fin.position.set(0, 1.05, 3.8);
  group.add(fin);

  const strutGeo = track(new THREE.BoxGeometry(0.12, 0.9, 0.12));
  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(strutGeo, darkMat);
    strut.position.set(side * 2.4, 0.35, -0.3);
    strut.rotation.z = side * 0.35;
    group.add(strut);

    const gearGeo = track(new THREE.CylinderGeometry(0.34, 0.34, 0.2, 10));
    gearGeo.rotateZ(Math.PI / 2);
    const wheel = new THREE.Mesh(gearGeo, darkMat);
    wheel.position.set(side * 1.5, -1.0, -0.2);
    group.add(wheel);
  }

  const noseGearGeo = track(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 10));
  noseGearGeo.rotateZ(Math.PI / 2);
  const noseWheel = new THREE.Mesh(noseGearGeo, darkMat);
  noseWheel.position.set(0, -1.05, -2.6);
  group.add(noseWheel);

  const propGeo = track(new THREE.BoxGeometry(0.18, 3.5, 0.05));
  const propeller = new THREE.Mesh(propGeo, darkMat);
  propeller.position.set(0, 0.05, -4.45);
  group.add(propeller);

  return { group, propeller };
}
