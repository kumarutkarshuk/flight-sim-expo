/**
 * Dumps the procedural textures to PNG so the markings can be eyeballed without
 * launching the app. Run with: bun scripts/preview-textures.ts
 */
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

import { createGroundTexture, createRunwayTexture } from "../src/render/textures";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(body.length + 8, crc32(out.subarray(4, body.length + 8)));
  return out;
}

function writePng(path: string, rgba: Uint8Array, width: number, height: number) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(Buffer.from(raw)))),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const file = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    file.set(p, offset);
    offset += p.length;
  }
  writeFileSync(path, file);
  console.log(`wrote ${path} (${width}x${height})`);
}

/** PNG row 0 is the top; DataTexture row 0 is v=0, so flip while copying. */
function flipRows(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    out.set(src.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
  }
  return out;
}

/** Rotate 90 degrees so the long runway reads left-to-right in the preview. */
function rotateCW(src: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = height - 1 - y;
      const ny = x;
      for (let c = 0; c < 4; c++) out[(ny * height + nx) * 4 + c] = src[(y * width + x) * 4 + c];
    }
  }
  return { data: out, width: height, height: width };
}

const runway = createRunwayTexture();
const runwayData = runway.image.data as Uint8Array;
const rotated = rotateCW(runwayData, runway.image.width, runway.image.height);
writePng("scripts/preview-runway.png", rotated.data, rotated.width, rotated.height);

// The south threshold in close-up, resampled so metres are square on screen.
{
  const W = runway.image.width;
  const rows = 260;
  const crop = flipRows(runwayData.subarray(0, rows * W * 4), W, rows);
  const metresAcross = 45;
  const metresAlong = (rows / runway.image.height) * 1500;
  const scale = 4;
  const outW = Math.round(metresAcross * scale);
  const outH = Math.round(metresAlong * scale);
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    const sy = Math.min(rows - 1, Math.floor((y / outH) * rows));
    for (let x = 0; x < outW; x++) {
      const sx = Math.min(W - 1, Math.floor((x / outW) * W));
      for (let c = 0; c < 4; c++) out[(y * outW + x) * 4 + c] = crop[(sy * W + sx) * 4 + c];
    }
  }
  writePng("scripts/preview-runway-threshold.png", out, outW, outH);
}

const ground = createGroundTexture();
writePng(
  "scripts/preview-ground.png",
  flipRows(ground.image.data as Uint8Array, ground.image.width, ground.image.height),
  ground.image.width,
  ground.image.height
);
