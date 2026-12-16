// Rotating minimap (corner) and full-screen map (M) with click-to-teleport.
import type { MapIndex, ChunkStreamer } from '../world/streaming';
import { CHUNK_SIZE } from '../world/projection';

interface Line { c: number; p: Float32Array; minX: number; minZ: number; maxX: number; maxZ: number }

const ROAD_STYLE: Record<number, [string, number]> = {
  0: ['#ffb347', 9], 1: ['#ffd27a', 8], 2: ['#ffffff', 7], 3: ['#f4f1ea', 6], 4: ['#ece8df', 5],
  5: ['#e2ddd2', 3.5], 6: ['#d8d2c4', 2], 7: ['#ffd27a', 4],
};

function decodeLine(a: number[], start: number): Float32Array {
  const out = new Float32Array(Math.floor((a.length - start) / 2) * 2);
  let x = 0, z = 0;
  for (let i = start, j = 0; i + 1 < a.length; i += 2, j += 2) { x += a[i]; z += a[i + 1]; out[j] = x; out[j + 1] = z; }
  return out;
}
function withBounds(c: number, p: Float32Array): Line {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 2) {
    if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
    if (p[i + 1] < minZ) minZ = p[i + 1]; if (p[i + 1] > maxZ) maxZ = p[i + 1];
  }
  return { c, p, minX, minZ, maxX, maxZ };
}

export class MapRenderer {
  readonly roads: Line[];
  readonly lake: Float32Array[];
  constructor(readonly index: MapIndex, private streamer: ChunkStreamer) {
    this.roads = index.roads.map((r) => withBounds(r[0], decodeLine(r, 1)));
    this.roads.sort((a, b) => b.c - a.c);
    this.lake = index.lake.map((r) => decodeLine(r, 0));
  }

  /** Draw the world centred on (x, z), scale in px per metre, rotated so `heading` points up. */
  draw(ctx: CanvasRenderingContext2D, w: number, h: number, x: number, z: number, scale: number, heading: number, detail: boolean) {
    ctx.save();
    ctx.fillStyle = '#b9b4a4';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-heading);
    ctx.scale(scale, scale);
    ctx.translate(-x, -z);
    const r = Math.hypot(w, h) / 2 / scale;
    const minX = x - r, maxX = x + r, minZ = z - r, maxZ = z + r;

    ctx.fillStyle = '#4f93c4';
    for (const ring of this.lake) {
      ctx.beginPath();
      for (let i = 0; i < ring.length; i += 2) i ? ctx.lineTo(ring[i], ring[i + 1]) : ctx.moveTo(ring[i], ring[i + 1]);
      ctx.fill();
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const px = 1 / scale;
    const stroke = (l: { c: number; p: Float32Array }, widthM: number) => {
      const [col, minPx] = ROAD_STYLE[l.c] ?? ROAD_STYLE[6];
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(widthM, minPx * px * (detail ? 0.6 : 0.35));
      ctx.beginPath();
      for (let i = 0; i < l.p.length; i += 2) i ? ctx.lineTo(l.p[i], l.p[i + 1]) : ctx.moveTo(l.p[i], l.p[i + 1]);
      ctx.stroke();
    };
    if (detail) {
      // detailed roads from the chunks around the player
      for (const c of this.streamer.loaded.values()) {
        const cx = c.cx * CHUNK_SIZE, cz = c.cz * CHUNK_SIZE;
        if (cx > maxX || cx + CHUNK_SIZE < minX || cz > maxZ || cz + CHUNK_SIZE < minZ) continue;
        for (const l of c.roads) if (l.c >= 5) stroke(l, 6);
      }
    }
    for (const l of this.roads) {
      if (l.minX > maxX || l.maxX < minX || l.minZ > maxZ || l.maxZ < minZ) continue;
      stroke(l, l.c <= 1 ? 20 : 12);
    }
    ctx.restore();
  }

  /** Snap a point to the nearest major road. Returns position and road direction (heading). */
  nearestRoad(x: number, z: number): { x: number; z: number; heading: number } | null {
    let best = Infinity, out: { x: number; z: number; heading: number } | null = null;
    for (const l of this.roads) {
      if (l.c === 0 || l.c === 7) continue; // not onto a highway
      if (x < l.minX - 400 || x > l.maxX + 400 || z < l.minZ - 400 || z > l.maxZ + 400) continue;
      for (let i = 0; i + 3 < l.p.length; i += 2) {
        const ax = l.p[i], az = l.p[i + 1], bx = l.p[i + 2], bz = l.p[i + 3];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const px = ax + dx * t, pz = az + dz * t;
        const d = (px - x) ** 2 + (pz - z) ** 2;
        if (d < best) { best = d; out = { x: px, z: pz, heading: Math.atan2(dx, -dz) }; }
      }
    }
    return out;
  }
}

export class Minimap {
  readonly canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private last = 0;
  constructor(private map: MapRenderer, parent: HTMLElement) {
    this.canvas.className = 'minimap';
    parent.appendChild(this.canvas);
  }
  update(now: number, x: number, z: number, heading: number) {
    if (now - this.last < 33) return; // ~30 fps is plenty
    this.last = now;
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = Math.round(c.clientWidth * dpr);
    if (c.width !== size) { c.width = size; c.height = size; }
    const scale = size / 700; // shows ~700 m across
    this.map.draw(this.ctx, size, size, x, z, scale, heading, true);
    // player arrow
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.fillStyle = '#e2482c';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, -9 * dpr); ctx.lineTo(7 * dpr, 8 * dpr); ctx.lineTo(0, 4 * dpr); ctx.lineTo(-7 * dpr, 8 * dpr); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }
}

export class FullMap {
  readonly el = document.createElement('div');
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  open = false;
  private cx = 0;
  private cz = 0;
  private scale = 0.05;
  private player = { x: 0, z: 0, heading: 0 };
  private drag: { x: number; y: number; moved: boolean } | null = null;

  constructor(private map: MapRenderer, parent: HTMLElement, private onTeleport: (x: number, z: number) => void) {
    this.el.className = 'fullmap hidden';
    const tip = document.createElement('div');
    tip.className = 'fullmap-tip';
    tip.textContent = 'Click / tap anywhere to teleport · M or ✕ to close';
    const close = document.createElement('button');
    close.className = 'fullmap-close';
    close.textContent = '✕';
    close.onclick = () => this.toggle();
    this.el.append(this.canvas, tip, close);
    parent.appendChild(this.el);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => { this.drag = { x: e.clientX, y: e.clientY, moved: false }; c.setPointerCapture(e.pointerId); });
    c.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) this.drag.moved = true;
      if (this.drag.moved) {
        const dpr = c.width / c.clientWidth;
        this.cx -= (dx * dpr) / this.scale;
        this.cz -= (dy * dpr) / this.scale;
        this.drag.x = e.clientX; this.drag.y = e.clientY;
        this.render();
      }
    });
    c.addEventListener('pointerup', (e) => {
      if (this.drag && !this.drag.moved) {
        const [x, z] = this.toWorld(e.clientX, e.clientY);
        this.onTeleport(x, z);
        this.toggle();
      }
      this.drag = null;
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [x, z] = this.toWorld(e.clientX, e.clientY);
      const f = Math.exp(-e.deltaY * 0.0015);
      this.scale = Math.min(2, Math.max(0.01, this.scale * f));
      // keep the point under the cursor fixed
      const [x2, z2] = this.toWorld(e.clientX, e.clientY);
      this.cx += x - x2; this.cz += z - z2;
      this.render();
    }, { passive: false });
    window.addEventListener('resize', () => this.open && this.render());
  }

  private toWorld(clientX: number, clientY: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const dpr = this.canvas.width / r.width;
    return [this.cx + ((clientX - r.left) * dpr - this.canvas.width / 2) / this.scale, this.cz + ((clientY - r.top) * dpr - this.canvas.height / 2) / this.scale];
  }

  toggle(player?: { x: number; z: number; heading: number }) {
    this.open = !this.open;
    this.el.classList.toggle('hidden', !this.open);
    if (this.open) {
      if (player) this.player = player;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
      this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
      const [x0, z0, x1, z1] = this.map.index.bounds;
      this.cx = (x0 + x1) / 2; this.cz = (z0 + z1) / 2;
      this.scale = Math.min(this.canvas.width / (x1 - x0), this.canvas.height / (z1 - z0)) * 0.95;
      this.render();
    }
    return this.open;
  }

  render() {
    const c = this.canvas, ctx = this.ctx;
    const dpr = c.width / (c.clientWidth || 1);
    this.map.draw(ctx, c.width, c.height, this.cx, this.cz, this.scale, 0, this.scale > 0.4);
    const toScreen = (x: number, z: number) => [(x - this.cx) * this.scale + c.width / 2, (z - this.cz) * this.scale + c.height / 2];
    // map edge
    const [x0, z0, x1, z1] = this.map.index.bounds;
    const [a, b] = toScreen(x0, z0), [d, e] = toScreen(x1, z1);
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.setLineDash([8 * dpr, 6 * dpr]);
    ctx.lineWidth = 2 * dpr;
    ctx.strokeRect(a, b, d - a, e - b);
    ctx.setLineDash([]);
    // place names
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const [name, x, z, type] of this.map.index.places as unknown as [string, number, number, number][]) {
      if (type === 0 && this.scale < 0.08) continue;
      const [sx, sy] = toScreen(x, z);
      if (sx < 0 || sy < 0 || sx > c.width || sy > c.height) continue;
      ctx.font = `${type === 1 ? 700 : 600} ${(type === 1 ? 15 : 11) * dpr}px system-ui, sans-serif`;
      ctx.lineWidth = 3 * dpr;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.strokeText(name, sx, sy);
      ctx.fillStyle = type === 1 ? '#3a2f28' : '#4a4038';
      ctx.fillText(name, sx, sy);
    }
    const [px, py] = toScreen(this.player.x, this.player.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(this.player.heading);
    ctx.fillStyle = '#e2482c';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, -12 * dpr); ctx.lineTo(9 * dpr, 10 * dpr); ctx.lineTo(0, 5 * dpr); ctx.lineTo(-9 * dpr, 10 * dpr); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }
}
