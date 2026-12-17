// Worker-side: turns baked building records into textured, roofed 3D geometry.
import earcut from 'earcut';

// Facade styles (index into the facade atlas, see facades.ts)
export const STYLE = { GLASS: 0, OFFICE: 1, BRICK: 2, HOUSE: 3, INDUSTRIAL: 4, STONE: 5, CONDO: 6, FLAT_ROOF: 254, SHINGLE_ROOF: 255 } as const;

type RGB = [number, number, number];
const hash01 = (x: number, z: number) => { const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return v - Math.floor(v); };
const hexRGB = (h: number): RGB => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

const PALETTES: Record<number, RGB[]> = {
  [STYLE.GLASS]: [[78, 118, 140], [96, 134, 150], [70, 104, 120], [120, 140, 146], [88, 122, 112], [128, 112, 92]],
  [STYLE.OFFICE]: [[200, 194, 180], [176, 172, 164], [214, 206, 188], [150, 148, 146], [188, 176, 156]],
  [STYLE.BRICK]: [[150, 74, 56], [172, 96, 70], [132, 66, 52], [186, 120, 88], [118, 84, 70], [204, 176, 138]],
  [STYLE.HOUSE]: [[160, 80, 60], [178, 104, 76], [196, 170, 136], [140, 72, 58], [210, 200, 182], [120, 116, 110], [168, 130, 100]],
  [STYLE.INDUSTRIAL]: [[170, 168, 160], [150, 154, 156], [184, 176, 160], [130, 126, 120]],
  [STYLE.STONE]: [[214, 198, 166], [200, 186, 156], [222, 214, 196]],
  [STYLE.CONDO]: [[226, 226, 222], [206, 210, 212], [190, 192, 196], [232, 226, 214]],
};
const FLAT_ROOF: RGB[] = [[120, 120, 118], [104, 106, 108], [138, 136, 130], [92, 94, 96]];
const SHINGLES: RGB[] = [[70, 70, 74], [88, 74, 66], [96, 96, 98], [60, 62, 68], [110, 84, 70]];

const hash = (x: number, z: number) => {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const pick = <T,>(a: T[], r: number) => a[Math.floor(r * a.length) % a.length];
const LIN = new Uint8Array(256).map((_, i) => {
  const c = i / 255;
  return Math.round((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 255);
});

export class BuildingBuilder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  sty: number[] = [];
  idx: number[] = [];
  get vcount() { return this.pos.length / 3; }
  v(x: number, y: number, z: number, n: number[], c: RGB, u: number, vv: number, s: number) {
    this.pos.push(x, y, z);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(LIN[c[0] | 0], LIN[c[1] | 0], LIN[c[2] | 0]);
    this.uv.push(u, vv);
    this.sty.push(s);
  }
  /** Flat-shaded polygon (convex or triangle fan) from 3D points. */
  face(pts: number[][], c: RGB, s: number, uvs?: number[][], outFrom?: number[]) {
    let [a, b, d] = [pts[0], pts[1], pts[2]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    if (outFrom && nx * (a[0] - outFrom[0]) + ny * (a[1] - outFrom[1]) + nz * (a[2] - outFrom[2]) < 0) {
      // facing inwards: flip
      pts = pts.slice().reverse();
      if (uvs) uvs = uvs.slice().reverse();
      nx = -nx; ny = -ny; nz = -nz;
      [a, b, d] = [pts[0], pts[1], pts[2]];
    }
    const v0 = this.vcount;
    pts.forEach((p, i) => this.v(p[0], p[1], p[2], [nx, ny, nz], c, uvs ? uvs[i][0] : p[0], uvs ? uvs[i][1] : p[2], s));
    for (let i = 1; i + 1 < pts.length; i++) this.idx.push(v0, v0 + i, v0 + i + 1);
  }
  out() {
    return {
      position: new Float32Array(this.pos), normal: new Float32Array(this.nor), color: new Uint8Array(this.col),
      uv: new Float32Array(this.uv), style: new Uint8Array(this.sty), index: new Uint32Array(this.idx),
    };
  }
}

function pickStyle(type: number, h: number, area: number, r: number): number {
  switch (type) {
    case 0: return h <= 11 ? STYLE.HOUSE : h < 28 ? STYLE.BRICK : STYLE.CONDO;
    case 1: return h >= 45 ? (r < 0.65 ? STYLE.GLASS : STYLE.OFFICE) : h >= 16 ? (r < 0.3 ? STYLE.GLASS : STYLE.OFFICE) : STYLE.BRICK;
    case 2: return STYLE.INDUSTRIAL;
    case 3: return STYLE.STONE;
    default:
      if (h >= 50) return r < 0.45 ? STYLE.GLASS : r < 0.8 ? STYLE.CONDO : STYLE.OFFICE;
      if (h >= 20) return r < 0.35 ? STYLE.CONDO : r < 0.7 ? STYLE.OFFICE : STYLE.BRICK;
      if (h <= 10 && area < 220) return STYLE.HOUSE;
      return area > 3000 && h < 14 ? STYLE.INDUSTRIAL : STYLE.BRICK;
  }
}

// Minimum-area oriented box of a ring: centre, unit long axis, half length/width, and fill ratio.
function obb(ring: number[]) {
  const n = ring.length / 2;
  let best = { area: Infinity, cx: 0, cz: 0, ux: 1, uz: 0, L: 0, W: 0 };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let ux = ring[j * 2] - ring[i * 2], uz = ring[j * 2 + 1] - ring[i * 2 + 1];
    const l = Math.hypot(ux, uz);
    if (l < 0.5) continue;
    ux /= l; uz /= l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const a = ring[k * 2] * ux + ring[k * 2 + 1] * uz, b = -ring[k * 2] * uz + ring[k * 2 + 1] * ux;
      if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b;
    }
    const area = (a1 - a0) * (b1 - b0);
    if (area < best.area) {
      const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
      let L = (a1 - a0) / 2, W = (b1 - b0) / 2, bx = ux, bz = uz;
      if (W > L) { [L, W] = [W, L]; [bx, bz] = [-uz, ux]; }
      best = { area, cx: ca * ux - cb * uz, cz: ca * uz + cb * ux, ux: bx, uz: bz, L, W };
    }
  }
  return best;
}

function ringArea(r: number[]) {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += (r[j * 2] - r[i * 2]) * (r[j * 2 + 1] + r[i * 2 + 1]);
  return a / 2;
}

/** One building (or building part). Returns whether it's "big" (kept in the distant LOD). */
export function addBuilding(B: BuildingBuilder, rec: number[], ring: number[], edges: number[]) {
  let h = rec[0] / 10;
  const type = rec[1], minH = rec[2] / 10;
  let roof = rec[3];
  let roofH = rec[4] / 10;
  if (ringArea(ring) < 0) {
    const r: number[] = [];
    for (let i = ring.length - 2; i >= 0; i -= 2) r.push(ring[i], ring[i + 1]);
    ring = r;
  }
  const n = ring.length / 2;
  const area = Math.abs(ringArea(ring));
  const r1 = hash(ring[0], ring[1]), r2 = hash(ring[1], ring[0]);
  const style = pickStyle(type, h, area, r1);
  const wall: RGB = rec[5] >= 0 ? hexRGB(rec[5]) : pick(PALETTES[style], r2);
  const tint = 0.92 + hash(ring[2] ?? 0, ring[0]) * 0.14;
  const wallC: RGB = [wall[0] * tint, wall[1] * tint, wall[2] * tint];

  // pitched roofs need a reasonably rectangular footprint
  const box = roof > 0 ? obb(ring) : null;
  if (box && area / (4 * box.L * box.W) < 0.72 && roof !== 5) roof = 0;
  if (roof > 0 && box) {
    if (!roofH) roofH = roof === 4 ? Math.min(2.5, box.W * 0.4) : roof === 5 ? box.W * 0.9 : Math.min(5.5, box.W * 0.75);
    roofH = Math.min(roofH, (h - minH) * 0.6);
  } else roofH = 0;
  const eave = h - roofH;

  // walls: u runs around the building so windows line up; v is height above ground
  let u = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x0 = ring[i * 2], z0 = ring[i * 2 + 1], x1 = ring[j * 2], z1 = ring[j * 2 + 1];
    const len = Math.hypot(x1 - x0, z1 - z0) || 1;
    // outward normal (the ring runs so that this side faces the street)
    const nx = (z1 - z0) / len, nz = -(x1 - x0) / len;
    const nn = [nx, 0, nz];
    const v = B.vcount;
    B.v(x0, minH, z0, nn, wallC, u, minH, style);
    B.v(x1, minH, z1, nn, wallC, u + len, minH, style);
    B.v(x1, eave, z1, nn, wallC, u + len, eave, style);
    B.v(x0, eave, z0, nn, wallC, u, eave, style);
    B.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
    u += len;
    if (minH < 2) edges.push(x0, z0, x1, z1);
  }
  if (minH > 2) {
    // underside of an overhang / floating part
    const tri = earcut(ring);
    const v0 = B.vcount;
    for (let i = 0; i < n; i++) B.v(ring[i * 2], minH, ring[i * 2 + 1], [0, -1, 0], [wallC[0] * 0.6, wallC[1] * 0.6, wallC[2] * 0.6], ring[i * 2], ring[i * 2 + 1], STYLE.FLAT_ROOF);
    for (let i = 0; i < tri.length; i += 3) B.idx.push(v0 + tri[i], v0 + tri[i + 1], v0 + tri[i + 2]);
  }

  const roofCol: RGB = rec[6] >= 0 ? hexRGB(rec[6]) : roof > 0 ? pick(SHINGLES, r1 * 7 % 1) : pick(FLAT_ROOF, r2 * 5 % 1);
  if (roof === 0 || !box) {
    const tri = earcut(ring);
    const v0 = B.vcount;
    for (let i = 0; i < n; i++) B.v(ring[i * 2], eave, ring[i * 2 + 1], [0, 1, 0], roofCol, ring[i * 2], ring[i * 2 + 1], STYLE.FLAT_ROOF);
    for (let i = 0; i < tri.length; i += 3) B.idx.push(v0 + tri[i], v0 + tri[i + 2], v0 + tri[i + 1]);
    if (style !== STYLE.HOUSE && style !== STYLE.GLASS && style !== STYLE.INDUSTRIAL && h - minH > 5) {
      // a projecting cornice under the roof line (stone-coloured on brick and stone buildings)
      const stoneish = style === STYLE.BRICK || style === STYLE.STONE;
      const cc: RGB = stoneish ? [206, 198, 182] : [wallC[0] * 0.95, wallC[1] * 0.95, wallC[2] * 0.95];
      const ch = stoneish ? 0.7 : 0.45;
      addBand(B, ring, eave - ch, eave, stoneish ? 0.35 : 0.22, cc);
      // a ledge over the ground-floor shopfronts
      if (minH < 1 && h > 8 && style !== STYLE.CONDO) addBand(B, ring, 4.45, 4.75, 0.18, cc);
    }
    if (style !== STYLE.HOUSE && h - minH > 5) {
      // a low parapet wall around the roof edge, and rooftop clutter (AC units, vents)
      let cx = 0, cz = 0;
      for (let i = 0; i < n; i++) { cx += ring[i * 2] / n; cz += ring[i * 2 + 1] / n; }
      const ph = 0.8 + r1 * 0.5, pc: RGB = [wallC[0] * 0.85, wallC[1] * 0.85, wallC[2] * 0.85];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.3) continue;
        const pts = [[ax, eave, az], [ax, eave + ph, az], [bx, eave + ph, bz], [bx, eave, bz]];
        const uv = [[0, eave], [0, eave + ph], [len, eave + ph], [len, eave]];
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        B.face(pts, pc, 248, uv, [cx, eave, cz]);
        B.face(pts, pc, 248, uv, [mx + (mx - cx) * 3, eave, mz + (mz - cz) * 3]);
      }
      if (area > 120) {
        const bb = obb(ring);
        const units = Math.min(6, 1 + Math.floor(area / 400));
        for (let k = 0; k < units; k++) {
          const a = (hash01(cx + k * 7.1, cz) - 0.5) * bb.L * 1.1, b = (hash01(cz + k * 3.3, cx) - 0.5) * bb.W * 1.1;
          const ux2 = bb.ux, uz2 = bb.uz, vx2 = -uz2, vz2 = ux2;
          const x = bb.cx + ux2 * a + vx2 * b, z = bb.cz + uz2 * a + vz2 * b;
          const big = hash01(x, z) > 0.7;
          addBox(B, x, z, ux2, uz2, big ? 1.6 : 0.8, big ? 1.1 : 0.6, eave, eave + (big ? 1.6 : 1.0), [172, 172, 168], 248);
        }
      }
    }
    // rooftop box (mechanical penthouse) on taller flat-roofed buildings
    if (h > 25 && area > 300 && style !== STYLE.HOUSE) {
      const bb = obb(ring);
      const s = 0.25 + r2 * 0.15, ph = 3 + r1 * 3;
      addBox(B, bb.cx, bb.cz, bb.ux, bb.uz, bb.L * s * 1.4, bb.W * s * 1.4, eave, eave + ph, [150, 150, 148]);
    }
  } else {
    addRoof(B, box, roof, eave, roofH, roofCol, wallC, style, ring);
  }
  return h >= 18 || area > 900;
}

// A horizontal band (cornice, ledge) standing out from the walls by `off` between heights y0 and y1.
function addBand(B: BuildingBuilder, ring: number[], y0: number, y1: number, off: number, c: RGB) {
  const n = ring.length / 2;
  const nrm: number[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1];
    const l = Math.hypot(dx, dz) || 1;
    nrm.push([dz / l, -dx / l, l]);
  }
  const o: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = nrm[(i + n - 1) % n], b = nrm[i];
    let mx = a[0] + b[0], mz = a[1] + b[1];
    const ml = Math.hypot(mx, mz) || 1;
    mx /= ml; mz /= ml;
    const d = off / Math.max(0.5, mx * b[0] + mz * b[1]);
    o.push([ring[i * 2] + mx * d, ring[i * 2 + 1] + mz * d]);
  }
  let u = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const len = nrm[i][2];
    if (len < 0.3) { u += len; continue; }
    const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    const mx = (ax + bx) / 2 - nrm[i][0], mz = (az + bz) / 2 - nrm[i][1];
    B.face([[o[i][0], y0, o[i][1]], [o[i][0], y1, o[i][1]], [o[j][0], y1, o[j][1]], [o[j][0], y0, o[j][1]]], c, 248,
      [[u, y0], [u, y1], [u + len, y1], [u + len, y0]], [mx, (y0 + y1) / 2, mz]);
    B.face([[ax, y0, az], [bx, y0, bz], [o[j][0], y0, o[j][1]], [o[i][0], y0, o[i][1]]], [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7], 248, undefined, [mx, y0 + 1, mz]);
    B.face([[ax, y1, az], [bx, y1, bz], [o[j][0], y1, o[j][1]], [o[i][0], y1, o[i][1]]], c, 248, undefined, [mx, y1 - 1, mz]);
    u += len;
  }
}

function addBox(B: BuildingBuilder, cx: number, cz: number, ux: number, uz: number, L: number, W: number, y0: number, y1: number, c: RGB, side: number = STYLE.INDUSTRIAL) {
  const vx = -uz, vz = ux;
  const p = (a: number, b: number, y: number) => [cx + ux * a + vx * b, y, cz + uz * a + vz * b];
  const corners = [[-L, -W], [L, -W], [L, W], [-L, W]];
  for (let i = 0; i < 4; i++) {
    const [a0, b0] = corners[i], [a1, b1] = corners[(i + 1) % 4];
    B.face([p(a0, b0, y0), p(a0, b0, y1), p(a1, b1, y1), p(a1, b1, y0)], c, side, [[0, y0], [0, y1], [4, y1], [4, y0]], [cx, (y0 + y1) / 2, cz]);
  }
  B.face([p(-L, -W, y1), p(-L, W, y1), p(L, W, y1), p(L, -W, y1)], c, STYLE.FLAT_ROOF, undefined, [cx, y0, cz]);
}

function addRoof(B: BuildingBuilder, box: ReturnType<typeof obb>, shape: number, e: number, rh: number, c: RGB, wallC: RGB, style: number, ring: number[]) {
  const { cx, cz, ux, uz } = box;
  const vx = -uz, vz = ux;
  const o = shape === 5 ? 0 : 0.35; // eave overhang
  const L = box.L + o, W = box.W + o, top = e + rh;
  const p = (a: number, b: number, y: number) => [cx + ux * a + vx * b, y, cz + uz * a + vz * b];
  const S = STYLE.SHINGLE_ROOF;
  const below = [cx, e - 200, cz], mid = [cx, e, cz];
  // close the top of the walls under the roof (non-rectangular footprints)
  const tri = earcut(ring);
  const v0 = B.vcount;
  for (let i = 0; i < ring.length / 2; i++) B.v(ring[i * 2], e - 0.02, ring[i * 2 + 1], [0, 1, 0], c, 0, 0, S);
  for (let i = 0; i < tri.length; i += 3) B.idx.push(v0 + tri[i], v0 + tri[i + 2], v0 + tri[i + 1]);
  if (shape === 1) {
    B.face([p(-L, W, e), p(L, W, e), p(L, 0, top), p(-L, 0, top)], c, S, undefined, below);
    B.face([p(L, -W, e), p(-L, -W, e), p(-L, 0, top), p(L, 0, top)], c, S, undefined, below);
    const gL = box.L, gW = box.W;
    B.face([p(gL, gW, e), p(gL, -gW, e), p(gL, 0, top)], wallC, style, [[0, e], [2 * gW, e], [gW, top]], mid);
    B.face([p(-gL, -gW, e), p(-gL, gW, e), p(-gL, 0, top)], wallC, style, [[0, e], [2 * gW, e], [gW, top]], mid);
  } else if (shape === 2) {
    const r = Math.max(0, L - W);
    B.face([p(-L, W, e), p(L, W, e), p(r, 0, top), p(-r, 0, top)], c, S, undefined, below);
    B.face([p(L, -W, e), p(-L, -W, e), p(-r, 0, top), p(r, 0, top)], c, S, undefined, below);
    B.face([p(L, W, e), p(L, -W, e), p(r, 0, top)], c, S, undefined, below);
    B.face([p(-L, -W, e), p(-L, W, e), p(-r, 0, top)], c, S, undefined, below);
  } else if (shape === 3) {
    const apex = p(0, 0, top);
    B.face([p(-L, W, e), p(L, W, e), apex], c, S, undefined, below);
    B.face([p(L, W, e), p(L, -W, e), apex], c, S, undefined, below);
    B.face([p(L, -W, e), p(-L, -W, e), apex], c, S, undefined, below);
    B.face([p(-L, -W, e), p(-L, W, e), apex], c, S, undefined, below);
  } else if (shape === 4) {
    B.face([p(-L, -W, e), p(-L, W, top), p(L, W, top), p(L, -W, e)], c, S, undefined, below);
    const gL = box.L, gW = box.W;
    B.face([p(gL, gW, e), p(gL, -gW, e), p(gL, gW, top)], wallC, style, [[0, e], [2 * gW, e], [0, top]], mid);
    B.face([p(-gL, -gW, e), p(-gL, gW, e), p(-gL, gW, top)], wallC, style, [[0, e], [2 * gW, e], [2 * gW, top]], mid);
  } else if (shape === 5) {
    const R = Math.min(box.L, box.W), seg = 10, rings = 4;
    const pt = (i: number, k: number) => {
      const a = (i / seg) * Math.PI * 2, t = (k / rings) * Math.PI / 2;
      return [cx + Math.cos(a) * Math.cos(t) * R, e + Math.sin(t) * rh, cz + Math.sin(a) * Math.cos(t) * R];
    };
    for (let k = 0; k < rings; k++) for (let i = 0; i < seg; i++) {
      if (k === rings - 1) B.face([pt(i, k), pt(i, k + 1), pt(i + 1, k)], c, S, undefined, below);
      else B.face([pt(i, k), pt(i, k + 1), pt(i + 1, k + 1), pt(i + 1, k)], c, S, undefined, below);
    }
  }
}
