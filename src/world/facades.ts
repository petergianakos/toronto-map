// Procedurally painted facade atlas (no image files). 4x2 cells, one per style:
// 0 glass curtain wall, 1 office, 2 brick, 3 house, 4 industrial, 5 stone, 6 condo balconies, 7 shopfront.
// Red = wall detail (brightness), green = how much of the pixel is window glass.
import * as THREE from 'three';

// size of one repeat of each style in metres (bay width, floor height)
export const FACADE_BAYS = [
  [1.6, 3.7], [3.0, 3.7], [3.3, 3.1], [3.8, 3.1], [6.0, 5.5], [3.6, 4.3], [3.4, 3.0], [5.2, 4.6],
];

const C = 256;

function rnd(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

export function createFacadeAtlas(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = C * 4;
  canvas.height = C * 2;
  const ctx = canvas.getContext('2d')!;
  const r = rnd(7);
  const fill = (cx: number, cy: number, x: number, y: number, w: number, h: number, red: number, green: number) => {
    ctx.fillStyle = `rgb(${red},${green},0)`;
    ctx.fillRect(cx * C + x * C, cy * C + y * C, w * C, h * C);
  };
  const noise = (cx: number, cy: number, base: number, amp: number, size = 4) => {
    for (let y = 0; y < C; y += size) for (let x = 0; x < C; x += size) {
      ctx.fillStyle = `rgb(${Math.round(base + (r() - 0.5) * amp)},0,0)`;
      ctx.fillRect(cx * C + x, cy * C + y, size, size);
    }
  };
  const windowFrame = (cx: number, cy: number, x: number, y: number, w: number, h: number, frame: number, frameRed = 235) => {
    fill(cx, cy, x - frame, y - frame, w + frame * 2, h + frame * 2, frameRed, 0);
    fill(cx, cy, x, y, w, h, 40, 255);
    fill(cx, cy, x + w / 2 - 0.008, y, 0.016, h, frameRed, 0); // mullion
  };

  // 0 glass curtain wall
  fill(0, 0, 0, 0, 1, 1, 150, 235);
  fill(0, 0, 0, 0, 0.035, 1, 170, 0);
  fill(0, 0, 0, 0.8, 1, 0.2, 120, 90); // spandrel (slightly see-through)
  fill(0, 0, 0, 0.8, 1, 0.025, 170, 0);
  // 1 office: punched windows in concrete
  noise(1, 0, 200, 30);
  fill(1, 0, 0, 0.82, 1, 0.04, 150, 0); // sill shadow line
  fill(1, 0, 0.14, 0.22, 0.72, 0.58, 50, 255);
  fill(1, 0, 0.495, 0.22, 0.01, 0.58, 190, 0);
  // 2 brick with white-trimmed windows
  for (let row = 0; row < 32; row++) for (let col = -1; col < 12; col++) {
    const x = (col * 24 + (row % 2) * 12) / C, y = (row * 8) / C;
    fill(2, 0, x, y, 22 / C, 6 / C, Math.round(150 + (r() - 0.5) * 60), 0);
  }
  windowFrame(2, 0, 0.3, 0.24, 0.4, 0.52, 0.025);
  fill(2, 0, 0.26, 0.77, 0.48, 0.04, 245, 0); // sill
  // 3 house: siding and a smaller window
  for (let y = 0; y < C; y += 10) { fill(3, 0, 0, y / C, 1, 8 / C, 205, 0); fill(3, 0, 0, (y + 8) / C, 1, 2 / C, 150, 0); }
  windowFrame(3, 0, 0.32, 0.3, 0.36, 0.42, 0.03, 245);
  // 4 industrial: ribbed metal with a high strip window
  for (let x = 0; x < C; x += 8) { fill(0, 1, x / C, 0, 4 / C, 1, 205, 0); fill(0, 1, (x + 4) / C, 0, 4 / C, 1, 165, 0); }
  fill(0, 1, 0.05, 0.12, 0.9, 0.12, 60, 200);
  // 5 stone: ashlar blocks and tall windows
  for (let row = 0; row < 8; row++) for (let col = -1; col < 5; col++) {
    const x = (col * 64 + (row % 2) * 32) / C, y = (row * 32) / C;
    fill(1, 1, x, y, 62 / C, 30 / C, Math.round(205 + (r() - 0.5) * 30), 0);
  }
  windowFrame(1, 1, 0.32, 0.14, 0.36, 0.66, 0.02, 230);
  // 6 condo: white balcony slabs and glass
  fill(2, 1, 0, 0, 1, 1, 120, 225);
  fill(2, 1, 0, 0.84, 1, 0.16, 245, 0); // slab edge
  fill(2, 1, 0, 0.62, 1, 0.22, 140, 150); // glass railing
  fill(2, 1, 0.0, 0, 0.02, 0.84, 200, 0);
  // 7 shopfront: big glass, sign band, pilasters
  fill(3, 1, 0, 0, 1, 1, 190, 0);
  fill(3, 1, 0.07, 0.28, 0.86, 0.72, 40, 255);
  fill(3, 1, 0, 0.0, 1, 0.22, 95, 0); // sign band
  fill(3, 1, 0.07, 0.28, 0.86, 0.025, 210, 0);
  fill(3, 1, 0.5, 0.28, 0.012, 0.72, 210, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace; // data, not colour
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.flipY = false;
  return tex;
}
