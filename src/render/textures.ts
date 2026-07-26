/**
 * Every texture in the sim is generated in code. That keeps the app free of
 * binary assets and sidesteps image decoding on the expo-gl bridge entirely.
 */
import * as THREE from "three";

import { RUNWAY_LENGTH, RUNWAY_WIDTH } from "../sim/aircraft";

function hash2(x: number, y: number, seed = 0): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const fade = (t: number) => t * t * (3 - 2 * t);

/** Value noise on a wrapping lattice, so the tile repeats seamlessly. */
function noise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);
  const wrap = (n: number) => ((n % period) + period) % period;
  const a = hash2(wrap(x0), wrap(y0), seed);
  const b = hash2(wrap(x0 + 1), wrap(y0), seed);
  const c = hash2(wrap(x0), wrap(y0 + 1), seed);
  const d = hash2(wrap(x0 + 1), wrap(y0 + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function finishTexture(tex: THREE.DataTexture, repeat: number): THREE.DataTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const FIELD_PALETTE: [number, number, number][] = [
  [63, 92, 45],
  [78, 104, 48],
  [92, 112, 55],
  [110, 118, 62],
  [131, 128, 74],
  [86, 106, 51],
  [54, 82, 42],
  [122, 134, 78],
];

/**
 * Farmland seen from altitude: a patchwork of fields divided by hedgerows.
 * The patchwork is what gives the ground a readable sense of scale and motion.
 */
export function createGroundTexture(size = 256, cells = 8): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const u = col / size;
      const v = row / size;
      const cy = Math.floor(v * cells);
      // Offsetting each row of fields breaks up the regularity of the lattice.
      // The offset wraps with the tile, so the texture still repeats seamlessly.
      const rowOffset = hash2(0, cy, 17) * 0.8;
      const cxRaw = Math.floor(u * cells + rowOffset);
      const cx = ((cxRaw % cells) + cells) % cells;
      const palette = FIELD_PALETTE[Math.floor(hash2(cx, cy, 7) * FIELD_PALETTE.length) % FIELD_PALETTE.length];

      const detail = noise(u, v, 32, 3) * 0.25 + noise(u, v, 96, 11) * 0.15;
      let shade = 0.86 + detail * 0.5;

      // Hedgerows along the field boundaries.
      const fx = u * cells + rowOffset;
      const edgeX = Math.min(fx - cxRaw, cxRaw + 1 - fx);
      const edgeY = Math.min(v * cells - cy, cy + 1 - v * cells);
      const edge = Math.min(edgeX, edgeY);
      if (edge < 0.045) shade *= 0.62 + (edge / 0.045) * 0.38;

      const i = (row * size + col) * 4;
      data[i] = Math.min(255, palette[0] * shade);
      data[i + 1] = Math.min(255, palette[1] * shade);
      data[i + 2] = Math.min(255, palette[2] * shade);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  return finishTexture(tex, 1);
}

/** 5x7 block font, only the digits the runway markings need. */
const DIGIT_GLYPHS: Record<string, string[]> = {
  "1": ["..X..", ".XX..", "..X..", "..X..", "..X..", "..X..", ".XXX."],
  "3": ["XXXXX", "....X", "...X.", "..XX.", "....X", "X...X", ".XXX."],
  "6": ["..XX.", ".X...", "X....", "XXXX.", "X...X", "X...X", ".XXX."],
  "8": [".XXX.", "X...X", "X...X", ".XXX.", "X...X", "X...X", ".XXX."],
};

type Painter = {
  /** Paint a rectangle given in metres: across the runway (x) and along it (y). */
  rect: (xM: number, yM: number, wM: number, hM: number, level: number) => void;
};

/**
 * Runway markings for a 1500 m strip aligned north-south: runway 36 approached
 * from the south, runway 18 from the north.
 */
export function createRunwayTexture(across = 128, along = 2048): THREE.DataTexture {
  const data = new Uint8Array(across * along * 4);

  for (let row = 0; row < along; row++) {
    for (let col = 0; col < across; col++) {
      const grain = noise(col / across, row / along, 64, 21);
      const wear = noise(col / across, row / along, 8, 5);
      const base = 52 + grain * 26 + wear * 12;
      const i = (row * across + col) * 4;
      data[i] = base * 0.98;
      data[i + 1] = base;
      data[i + 2] = base * 1.06;
      data[i + 3] = 255;
    }
  }

  const paint: Painter = {
    rect(xM, yM, wM, hM, level) {
      const c0 = Math.max(0, Math.round(((xM - wM / 2) / RUNWAY_WIDTH) * across));
      const c1 = Math.min(across, Math.round(((xM + wM / 2) / RUNWAY_WIDTH) * across));
      const r0 = Math.max(0, Math.round(((yM - hM / 2) / RUNWAY_LENGTH) * along));
      const r1 = Math.min(along, Math.round(((yM + hM / 2) / RUNWAY_LENGTH) * along));
      for (let row = r0; row < r1; row++) {
        for (let col = c0; col < c1; col++) {
          const i = (row * across + col) * 4;
          const dirt = noise(col / across, row / along, 48, 33) * 22;
          data[i] = level - dirt;
          data[i + 1] = level - dirt;
          data[i + 2] = level - dirt * 0.9;
        }
      }
    },
  };

  const WHITE = 232;
  const half = RUNWAY_WIDTH / 2;

  // Edge lines.
  paint.rect(1.4, RUNWAY_LENGTH / 2, 0.9, RUNWAY_LENGTH, WHITE);
  paint.rect(RUNWAY_WIDTH - 1.4, RUNWAY_LENGTH / 2, 0.9, RUNWAY_LENGTH, WHITE);

  // Dashed centreline: 30 m stripe, 20 m gap, starting clear of the designators.
  for (let y = 170; y < RUNWAY_LENGTH - 170; y += 50) {
    paint.rect(half, y + 15, 0.9, 30, WHITE);
  }

  // Threshold piano keys and aiming point bars at both ends.
  for (const fromSouth of [true, false]) {
    const at = (m: number) => (fromSouth ? m : RUNWAY_LENGTH - m);
    for (let k = 0; k < 8; k++) {
      const offset = (k - 3.5) * 2.9;
      paint.rect(half + offset, at(21), 1.8, 30, WHITE);
    }
    paint.rect(half - 5.5, at(310), 3.5, 45, WHITE);
    paint.rect(half + 5.5, at(310), 3.5, 45, WHITE);
  }

  // Runway designators: "36" at the south end, "18" at the north.
  const paintDigit = (glyph: string, centreX: number, centreY: number, flipped: boolean) => {
    const rows = DIGIT_GLYPHS[glyph];
    const cellW = 1.9;
    const cellH = 2.1;
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < 5; c++) {
        if (rows[r][c] !== "X") continue;
        // Glyph row 0 is the top, which faces away from the approaching pilot.
        const dx = (c - 2) * cellW;
        const dy = (3 - r) * cellH;
        const x = centreX + (flipped ? -dx : dx);
        const y = centreY + (flipped ? -dy : dy);
        paint.rect(x, y, cellW + 0.15, cellH + 0.15, WHITE);
      }
    }
  };

  paintDigit("3", half - 6, 95, false);
  paintDigit("6", half + 6, 95, false);
  paintDigit("1", half + 6, RUNWAY_LENGTH - 95, true);
  paintDigit("8", half - 6, RUNWAY_LENGTH - 95, true);

  const tex = new THREE.DataTexture(data, across, along, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Soft puffy blob used as a billboarded cloud. */
export function createCloudTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const u = col / (size - 1);
      const v = row / (size - 1);
      const dx = (u - 0.5) * 2;
      const dy = (v - 0.5) * 2;
      const r = Math.sqrt(dx * dx + dy * dy);
      const lumps = noise(u, v, 5, 91) * 0.55 + noise(u, v, 11, 17) * 0.3;
      const alpha = Math.max(0, 1 - r / Math.max(0.35, 0.55 + lumps * 0.7));
      const soft = alpha * alpha * (3 - 2 * alpha);
      const shade = 232 + (1 - v) * 18 - lumps * 22;
      const i = (row * size + col) * 4;
      data[i] = shade;
      data[i + 1] = shade;
      data[i + 2] = Math.min(255, shade + 8);
      data[i + 3] = Math.min(255, soft * 235);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
