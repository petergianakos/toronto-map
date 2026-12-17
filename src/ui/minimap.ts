// The radar (corner, turns with the car, zooms out with speed, shows the GPS route) and the full-screen
// map (M): drag and zoom, street and place names, search, click to set a waypoint, teleport.
import { MapData, polyLength, type SearchHit } from './mapdata';

const BG = '#2a2f35', PARK = '#2f4a37', WATER = '#21415c', ROUTE = '#b45cff', WAYPOINT = '#ffcf3a';
// per class: colour, real width (m), minimum width (CSS px)
const ROADS: [string, number, number][] = [
  ['#e8b55c', 22, 3.2], ['#e0c27e', 18, 3], ['#e9ecef', 16, 2.6], ['#d0d5da', 14, 2.2],
  ['#b9bfc5', 12, 1.9], ['#8d959d', 9, 1.2], ['#6c737a', 6, 0.8], ['#d8b26a', 9, 1.6],
];
const ORDER = [6, 5, 4, 3, 7, 2, 1, 0];

/** The waypoint and the GPS route to it. */
export class Nav {
  waypoint: { x: number; z: number } | null = null;
  route: Float32Array | null = null;
  routeLen = 0;
  private lastRoute = -1e9;
  private from = { x: 0, z: 0 };
  onChange: () => void = () => {};

  constructor(private data: MapData) {
    try {
      const w = JSON.parse(localStorage.getItem('waypoint') ?? 'null');
      if (w && typeof w.x === 'number') this.waypoint = w;
    } catch { /* ignore */ }
  }
  set(x: number, z: number, px: number, pz: number) {
    const s = this.data.nearest(x, z, 200, (s) => s.cls !== 6);
    this.waypoint = s ? { x: s.x, z: s.z } : { x, z };
    localStorage.setItem('waypoint', JSON.stringify(this.waypoint));
    this.reroute(px, pz);
    this.onChange();
  }
  clear() {
    this.waypoint = null; this.route = null; this.routeLen = 0;
    localStorage.removeItem('waypoint');
    this.onChange();
  }
  reroute(px: number, pz: number) {
    if (!this.waypoint) return;
    this.route = this.data.route(px, pz, this.waypoint.x, this.waypoint.z);
    this.routeLen = this.route ? polyLength(this.route) : Math.hypot(this.waypoint.x - px, this.waypoint.z - pz);
    this.lastRoute = performance.now();
    this.from = { x: px, z: pz };
  }
  /** Keep the route current as the player drives: trim what's behind, re-plan after a wrong turn. Returns true on arrival. */
  update(px: number, pz: number): boolean {
    if (!this.waypoint) return false;
    if (Math.hypot(this.waypoint.x - px, this.waypoint.z - pz) < 25) { this.clear(); return true; }
    const now = performance.now();
    const r = this.route;
    if (!r) { if (now - this.lastRoute > 3000) this.reroute(px, pz); return false; }
    // distance from the route
    let bd = Infinity, bi = 0;
    for (let i = 0; i + 3 < r.length && i < 80; i += 2) {
      const ax = r[i], az = r[i + 1], dx = r[i + 2] - ax, dz = r[i + 3] - az;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(ax + dx * t - px, az + dz * t - pz);
      if (d < bd) { bd = d; bi = i; }
    }
    if (bd > 35 && now - this.lastRoute > 1000) this.reroute(px, pz);
    else if (bi > 0 || Math.hypot(px - this.from.x, pz - this.from.z) > 5) {
      // drop the part already driven; start the line at the car
      const out = new Float32Array(r.length - bi);
      out.set(r.subarray(bi));
      out[0] = px; out[1] = pz;
      this.route = out;
      this.routeLen = polyLength(out);
      this.from = { x: px, z: pz };
    }
    return false;
  }
}

interface View { cx: number; cz: number; scale: number; rot: number; w: number; h: number; dpr: number; ox: number; oy: number }

/** Draws the map into a canvas: scale is device px per metre; the view centre sits at (ox, oy) px. */
export class MapPainter {
  private lake: Float32Array[];
  constructor(readonly data: MapData, lake: number[][]) {
    this.lake = lake.map((r) => {
      const out = new Float32Array(r.length);
      let x = 0, z = 0;
      for (let i = 0; i + 1 < r.length; i += 2) { x += r[i]; z += r[i + 1]; out[i] = x; out[i + 1] = z; }
      return out;
    });
  }

  toScreen(v: View, x: number, z: number): [number, number] {
    const dx = (x - v.cx) * v.scale, dz = (z - v.cz) * v.scale;
    const c = Math.cos(-v.rot), s = Math.sin(-v.rot);
    return [v.ox + dx * c - dz * s, v.oy + dx * s + dz * c];
  }
  toWorld(v: View, sx: number, sy: number): [number, number] {
    const dx = (sx - v.ox) / v.scale, dz = (sy - v.oy) / v.scale;
    const c = Math.cos(v.rot), s = Math.sin(v.rot);
    return [v.cx + dx * c - dz * s, v.cz + dx * s + dz * c];
  }

  draw(ctx: CanvasRenderingContext2D, v: View, opts: { labels: boolean; route: Float32Array | null }) {
    const d = this.data;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, v.w, v.h);
    ctx.setTransform(1, 0, 0, 1, v.ox, v.oy);
    ctx.rotate(-v.rot);
    ctx.scale(v.scale, v.scale);
    ctx.translate(-v.cx, -v.cz);
    const r = Math.hypot(Math.max(v.ox, v.w - v.ox), Math.max(v.oy, v.h - v.oy)) / v.scale;
    const minX = v.cx - r, maxX = v.cx + r, minZ = v.cz - r, maxZ = v.cz + r;
    const cssScale = v.scale / v.dpr; // CSS px per metre

    const poly = (p: Float32Array) => {
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    };
    // parks, then water and the lake
    ctx.fillStyle = PARK;
    ctx.beginPath();
    for (const a of d.areas) if (a.kind === 0 && a.maxX > minX && a.minX < maxX && a.maxZ > minZ && a.minZ < maxZ && a.size * cssScale > 1.5) { poly(a.pts); ctx.closePath(); }
    ctx.fill();
    ctx.fillStyle = WATER;
    ctx.beginPath();
    for (const a of d.areas) if (a.kind === 1 && a.maxX > minX && a.minX < maxX && a.maxZ > minZ && a.minZ < maxZ && a.size * cssScale > 1) { poly(a.pts); ctx.closePath(); }
    for (const p of this.lake) { poly(p); ctx.closePath(); }
    ctx.fill();

    // streets, minor first
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const vis = d.query(minX, minZ, maxX, maxZ);
    const byClass: number[][] = ROADS.map(() => []);
    for (const si of vis) {
      const s = d.streets[si];
      if (s.maxX < minX || s.minX > maxX || s.maxZ < minZ || s.minZ > maxZ) continue;
      byClass[s.cls]?.push(si);
    }
    for (const c of ORDER) {
      if ((c === 6 && cssScale < 0.25) || (c === 5 && cssScale < 0.05)) continue;
      const [col, wm, minPx] = ROADS[c];
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(wm * v.scale, minPx * v.dpr * (cssScale < 0.08 && c >= 4 ? 0.6 : 1)) / v.scale;
      ctx.beginPath();
      for (const si of byClass[c]) poly(d.streets[si].pts);
      ctx.stroke();
    }

    // GPS route
    if (opts.route && opts.route.length >= 4) {
      ctx.beginPath();
      poly(opts.route);
      ctx.strokeStyle = 'rgba(40,10,70,0.7)';
      ctx.lineWidth = Math.max(9 * v.scale, 7.5 * v.dpr) / v.scale;
      ctx.stroke();
      ctx.strokeStyle = ROUTE;
      ctx.lineWidth = Math.max(6 * v.scale, 4.5 * v.dpr) / v.scale;
      ctx.stroke();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (opts.labels) this.labels(ctx, v, cssScale);
  }

  private labels(ctx: CanvasRenderingContext2D, v: View, cssScale: number) {
    const d = this.data, dpr = v.dpr;
    const boxes: [number, number, number, number][] = [];
    const free = (x0: number, y0: number, x1: number, y1: number) => {
      for (const b of boxes) if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false;
      boxes.push([x0, y0, x1, y1]);
      return true;
    };
    const halo = (text: string, x: number, y: number, fill: string, width = 3) => {
      ctx.lineWidth = width * dpr;
      ctx.strokeStyle = 'rgba(15,18,22,0.9)';
      ctx.strokeText(text, x, y);
      ctx.fillStyle = fill;
      ctx.fillText(text, x, y);
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // landmarks
    ctx.font = `700 ${12 * dpr}px system-ui, sans-serif`;
    for (const [name, x, z] of d.pois) {
      if (cssScale < 0.06) break;
      const [sx, sy] = this.toScreen(v, x, z);
      if (sx < 0 || sy < 0 || sx > v.w || sy > v.h) continue;
      const tw = ctx.measureText(name).width;
      if (!free(sx - tw / 2 - 12 * dpr, sy - 10 * dpr, sx + tw / 2 + 4 * dpr, sy + 10 * dpr)) continue;
      ctx.fillStyle = '#ffcf3a';
      ctx.beginPath(); ctx.arc(sx - tw / 2 - 5 * dpr, sy, 4.5 * dpr, 0, Math.PI * 2); ctx.fill();
      halo(name, sx + 3 * dpr, sy, '#ffe9a8');
    }
    // neighbourhoods and districts
    for (const [name, x, z, type] of d.places) {
      if (type === 0 && (cssScale < 0.035 || cssScale > 1.2)) continue;
      if (type === 1 && cssScale > 0.25) continue;
      const [sx, sy] = this.toScreen(v, x, z);
      if (sx < 0 || sy < 0 || sx > v.w || sy > v.h) continue;
      const label = name.toUpperCase();
      ctx.font = `800 ${(type === 1 ? 15 : 11.5) * dpr}px system-ui, sans-serif`;
      const tw = ctx.measureText(label).width;
      if (!free(sx - tw / 2, sy - 9 * dpr, sx + tw / 2, sy + 9 * dpr)) continue;
      halo(label, sx, sy, type === 1 ? '#ffffff' : 'rgba(235,238,242,0.85)', 3.5);
    }
    // parks and water
    ctx.font = `italic 600 ${11 * dpr}px system-ui, sans-serif`;
    for (const a of d.areas) {
      if (a.name < 0 || a.size * cssScale < 70) continue;
      const [sx, sy] = this.toScreen(v, a.cx, a.cz);
      if (sx < 0 || sy < 0 || sx > v.w || sy > v.h) continue;
      const name = d.names[a.name];
      const tw = ctx.measureText(name).width;
      if (!free(sx - tw / 2, sy - 8 * dpr, sx + tw / 2, sy + 8 * dpr)) continue;
      halo(name, sx, sy, a.kind ? '#9cc8ea' : '#a9d7a0');
    }
    // street names along the streets, the bigger streets first: find a fairly straight stretch of the
    // street on screen long enough for the name, and write the name along it
    const seen = new Map<number, [number, number][]>();
    const minX = Math.min(...[0, v.w].flatMap((x) => [0, v.h].map((y) => this.toWorld(v, x, y)[0])));
    const maxX = Math.max(...[0, v.w].flatMap((x) => [0, v.h].map((y) => this.toWorld(v, x, y)[0])));
    const minZ = Math.min(...[0, v.w].flatMap((x) => [0, v.h].map((y) => this.toWorld(v, x, y)[1])));
    const maxZ = Math.max(...[0, v.w].flatMap((x) => [0, v.h].map((y) => this.toWorld(v, x, y)[1])));
    const sx: number[] = [], sy: number[] = [];
    for (const ch of d.chains) {
      const c = ch.cls;
      if ((c >= 5 && cssScale < 0.4) || (c === 4 && cssScale < 0.13) || (c <= 3 && cssScale < 0.045) || (c === 7 && cssScale < 0.6)) continue;
      if (ch.maxX < minX || ch.minX > maxX || ch.maxZ < minZ || ch.minZ > maxZ) continue;
      const name = d.names[ch.name];
      ctx.font = `${c <= 2 ? 700 : 600} ${(c <= 3 ? 11.5 : 10.5) * dpr}px system-ui, sans-serif`;
      const tw = ctx.measureText(name).width + 14 * dpr;
      const n = ch.pts.length / 2;
      sx.length = sy.length = 0;
      for (let i = 0; i < n; i++) { const [a, b] = this.toScreen(v, ch.pts[i * 2], ch.pts[i * 2 + 1]); sx.push(a); sy.push(b); }
      const spacing = (c <= 3 ? 420 : 300) * dpr;
      let i = 0;
      while (i < n - 1) {
        // grow a stretch from i while it stays straight-ish and on screen
        let j = i, len = 0;
        const a0 = Math.atan2(sy[i + 1] - sy[i], sx[i + 1] - sx[i]);
        while (j < n - 1) {
          const seg = Math.hypot(sx[j + 1] - sx[j], sy[j + 1] - sy[j]);
          const a = Math.atan2(sy[j + 1] - sy[j], sx[j + 1] - sx[j]);
          let da = Math.abs(a - a0); if (da > Math.PI) da = 2 * Math.PI - da;
          if (seg > 0.5 && da > 0.35) break;
          len += seg; j++;
          if (len >= tw) break;
        }
        if (len >= tw) {
          const mx = (sx[i] + sx[j]) / 2, my = (sy[i] + sy[j]) / 2;
          const prevs = seen.get(ch.name) ?? [];
          if (mx > 0 && my > 0 && mx < v.w && my < v.h && !prevs.some(([px, py]) => Math.hypot(px - mx, py - my) < spacing)) {
            let ang = Math.atan2(sy[j] - sy[i], sx[j] - sx[i]);
            if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
            const hw = (Math.abs(Math.cos(ang)) * tw + Math.abs(Math.sin(ang)) * 12 * dpr) / 2;
            const hh = (Math.abs(Math.sin(ang)) * tw + Math.abs(Math.cos(ang)) * 12 * dpr) / 2;
            if (free(mx - hw, my - hh, mx + hw, my + hh)) {
              prevs.push([mx, my]);
              seen.set(ch.name, prevs);
              ctx.save();
              ctx.translate(mx, my);
              ctx.rotate(ang);
              halo(name, 0, 0, '#ffffff', 3);
              ctx.restore();
            }
          }
        }
        i = Math.max(i + 1, j);
      }
    }
  }
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = size * 0.18;
  ctx.beginPath();
  ctx.moveTo(0, -size); ctx.lineTo(size * 0.75, size * 0.8); ctx.lineTo(0, size * 0.4); ctx.lineTo(-size * 0.75, size * 0.8); ctx.closePath();
  ctx.stroke(); ctx.fill();
  ctx.restore();
}
function pin(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = WAYPOINT;
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  ctx.lineWidth = size * 0.16;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-size * 0.2, -size * 0.45, -size * 0.7, -size * 0.75, -size * 0.7, -size * 1.25);
  ctx.arc(0, -size * 1.25, size * 0.7, Math.PI, 0);
  ctx.bezierCurveTo(size * 0.7, -size * 0.75, size * 0.2, -size * 0.45, 0, 0);
  ctx.closePath();
  ctx.stroke(); ctx.fill();
  ctx.fillStyle = '#3a2a00';
  ctx.beginPath(); ctx.arc(0, -size * 1.25, size * 0.25, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
export function formatDist(m: number) { return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m / 10) * 10} m`; }

/** The radar in the corner. */
export class Minimap {
  readonly el = document.createElement('div');
  readonly canvas = document.createElement('canvas');
  private info = document.createElement('div');
  private ctx = this.canvas.getContext('2d')!;
  private last = 0;
  private span = 650;
  private street = '';
  private streetTimer = 0;

  constructor(private painter: MapPainter, private nav: Nav, parent: HTMLElement) {
    this.el.className = 'radar';
    this.info.className = 'radar-info';
    this.el.append(this.canvas, this.info);
    parent.appendChild(this.el);
  }

  update(now: number, x: number, z: number, heading: number, speed: number, clock: string) {
    if (now - this.last < 33) return; // ~30 fps is plenty
    this.last = now;
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    // zoom out as the car speeds up, like looking further ahead
    const want = 600 + Math.min(700, Math.max(0, speed - 8) * 14);
    this.span += (want - this.span) * 0.05;
    const v: View = { cx: x, cz: z, scale: w / this.span, rot: heading, w, h, dpr, ox: w / 2, oy: h * 0.62 };
    this.painter.draw(this.ctx, v, { labels: false, route: this.nav.route });
    const ctx = this.ctx;
    // north marker on the rim
    {
      const [nx, ny] = this.edge(v, x, z - 1e5, 12 * dpr);
      ctx.fillStyle = 'rgba(15,18,22,0.85)';
      ctx.beginPath(); ctx.arc(nx, ny, 9 * dpr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `800 ${11 * dpr}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('N', nx, ny + 0.5 * dpr);
    }
    // waypoint (held on the rim when it's off the radar)
    if (this.nav.waypoint) {
      const [px, py] = this.edge(v, this.nav.waypoint.x, this.nav.waypoint.z, 16 * dpr);
      pin(ctx, px, py + 8 * dpr, 13 * dpr);
    }
    arrow(ctx, v.ox, v.oy, 0, 9 * dpr);

    // street name below the radar (changes settle for a moment so it doesn't flicker at junctions)
    this.streetTimer -= 33;
    if (this.streetTimer <= 0) {
      this.streetTimer = 400;
      this.street = this.painter.data.streetName(x, z, 25) || this.street;
    }
    const area = this.painter.data.placeName(x, z);
    const dist = this.nav.waypoint ? `<div class="dist">${formatDist(this.nav.routeLen)} to waypoint</div>` : '';
    const html = `<div class="street">${this.street || '&nbsp;'}</div><div class="sub">${area}${area ? ' · ' : ''}${clock}</div>${dist}`;
    if (this.info.innerHTML !== html) this.info.innerHTML = html;
  }

  /** Screen point for a world point, pulled in to stay inside the radar's border. */
  private edge(v: View, x: number, z: number, inset: number): [number, number] {
    const [sx, sy] = this.painter.toScreen(v, x, z);
    const dx = sx - v.ox, dy = sy - v.oy;
    const lim = Math.max(Math.abs(dx) / (dx > 0 ? v.w - v.ox - inset : v.ox - inset), Math.abs(dy) / (dy > 0 ? v.h - v.oy - inset : v.oy - inset), 1);
    return [v.ox + dx / lim, v.oy + dy / lim];
  }
}

/** The full-screen map. */
export class FullMap {
  readonly el = document.createElement('div');
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private card = document.createElement('div');
  private searchBox: HTMLInputElement;
  private results = document.createElement('div');
  open = false;
  private v: View = { cx: 0, cz: 0, scale: 0.3, rot: 0, w: 1, h: 1, dpr: 1, ox: 0, oy: 0 };
  private player = { x: 0, z: 0, heading: 0 };
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { moved: boolean; pinch: number } | null = null;
  private raf = 0;

  constructor(private painter: MapPainter, private nav: Nav, parent: HTMLElement, private onTeleport: (x: number, z: number) => void) {
    this.el.className = 'fullmap hidden';
    this.el.innerHTML = `
      <div class="fm-top">
        <div class="fm-search"><input type="search" placeholder="Search streets, places, landmarks" autocomplete="off" spellcheck="false"></div>
        <button class="fm-close" title="Close (M)">✕</button>
      </div>
      <div class="fm-zoom"><button data-z="1.6">+</button><button data-z="0.625">−</button><button class="fm-me" title="Centre on me">◎</button></div>
      <div class="fm-tip">Drag to move · Scroll or pinch to zoom · Tap a street to set a waypoint · Map data © OpenStreetMap contributors</div>`;
    this.el.prepend(this.canvas);
    this.card.className = 'fm-card hidden';
    this.results.className = 'fm-results';
    this.el.querySelector('.fm-search')!.appendChild(this.results);
    this.el.appendChild(this.card);
    parent.appendChild(this.el);
    this.searchBox = this.el.querySelector('input')!;

    this.el.querySelector('.fm-close')!.addEventListener('click', () => this.toggle());
    this.el.querySelectorAll<HTMLButtonElement>('[data-z]').forEach((b) => b.addEventListener('click', () => this.zoomAt(this.v.w / 2, this.v.h / 2, Number(b.dataset.z))));
    this.el.querySelector('.fm-me')!.addEventListener('click', () => { this.v.cx = this.player.x; this.v.cz = this.player.z; this.render(); });
    // typing in the search box mustn't drive the car or close the map
    this.searchBox.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { this.searchBox.value = ''; this.showResults([]); this.searchBox.blur(); }
      if (e.key === 'Enter') (this.results.querySelector('button') as HTMLButtonElement | null)?.click();
    });
    this.searchBox.addEventListener('keyup', (e) => e.stopPropagation());
    this.searchBox.addEventListener('input', () => this.showResults(this.painter.data.search(this.searchBox.value)));

    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) this.drag = { moved: false, pinch: 0 };
      else if (this.drag) { this.drag.moved = true; this.drag.pinch = this.pinchDist(); }
      this.searchBox.blur();
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p || !this.drag) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (this.pointers.size === 1) {
        if (!this.drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
        this.drag.moved = true;
        this.v.cx -= (dx * this.v.dpr) / this.v.scale;
        this.v.cz -= (dy * this.v.dpr) / this.v.scale;
        p.x = e.clientX; p.y = e.clientY;
      } else {
        p.x = e.clientX; p.y = e.clientY;
        const d = this.pinchDist();
        if (this.drag.pinch > 0 && d > 0) {
          const pts = [...this.pointers.values()];
          const r = c.getBoundingClientRect();
          const mx = ((pts[0].x + pts[1].x) / 2 - r.left) * this.v.dpr, my = ((pts[0].y + pts[1].y) / 2 - r.top) * this.v.dpr;
          this.zoomAt(mx, my, d / this.drag.pinch, false);
        }
        this.drag.pinch = d;
      }
      this.schedule();
    });
    const up = (e: PointerEvent) => {
      if (this.drag && !this.drag.moved && this.pointers.size === 1) this.tap(e.clientX, e.clientY);
      this.pointers.delete(e.pointerId);
      if (!this.pointers.size) this.drag = null;
      else if (this.drag) this.drag.pinch = this.pinchDist();
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', (e) => { this.pointers.delete(e.pointerId); if (!this.pointers.size) this.drag = null; });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      this.zoomAt((e.clientX - r.left) * this.v.dpr, (e.clientY - r.top) * this.v.dpr, Math.exp(-e.deltaY * 0.0018));
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (!this.open || e.target === this.searchBox) return;
      const step = 120 / this.v.scale;
      if (e.key === '+' || e.key === '=') this.zoomAt(this.v.w / 2, this.v.h / 2, 1.4);
      else if (e.key === '-' || e.key === '_') this.zoomAt(this.v.w / 2, this.v.h / 2, 1 / 1.4);
      else if (e.key === 'ArrowLeft') this.v.cx -= step;
      else if (e.key === 'ArrowRight') this.v.cx += step;
      else if (e.key === 'ArrowUp') this.v.cz -= step;
      else if (e.key === 'ArrowDown') this.v.cz += step;
      else if (e.key === 'Delete' || e.key === 'Backspace') this.nav.clear();
      else if (e.key === '/') { e.preventDefault(); this.searchBox.focus(); }
      else return;
      this.schedule();
    });
    window.addEventListener('resize', () => this.open && this.resize());
    this.nav.onChange = () => { if (this.open) { this.showCard(); this.schedule(); } };
  }

  private pinchDist() {
    const p = [...this.pointers.values()];
    return p.length >= 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0;
  }

  private zoomAt(sx: number, sy: number, f: number, now = true) {
    const [x, z] = this.painter.toWorld(this.v, sx, sy);
    this.v.scale = Math.min(6 * this.v.dpr, Math.max(0.012 * this.v.dpr, this.v.scale * f));
    const [x2, z2] = this.painter.toWorld(this.v, sx, sy);
    this.v.cx += x - x2; this.v.cz += z - z2;
    if (now) this.schedule();
  }

  private tap(clientX: number, clientY: number) {
    const r = this.canvas.getBoundingClientRect();
    const sx = (clientX - r.left) * this.v.dpr, sy = (clientY - r.top) * this.v.dpr;
    const wp = this.nav.waypoint;
    if (wp) {
      const [wx, wy] = this.painter.toScreen(this.v, wp.x, wp.z);
      if (Math.hypot(wx - sx, wy - 10 * this.v.dpr - sy) < 22 * this.v.dpr) { this.nav.clear(); return; }
    }
    const [x, z] = this.painter.toWorld(this.v, sx, sy);
    this.nav.set(x, z, this.player.x, this.player.z);
  }

  private showResults(hits: SearchHit[]) {
    this.results.innerHTML = '';
    for (const h of hits) {
      const b = document.createElement('button');
      b.innerHTML = `<b></b><span></span>`;
      b.querySelector('b')!.textContent = h.label;
      b.querySelector('span')!.textContent = h.sub;
      b.addEventListener('click', () => {
        this.v.cx = h.x; this.v.cz = h.z;
        this.v.scale = Math.max(this.v.scale, 0.6 * this.v.dpr);
        this.nav.set(h.x, h.z, this.player.x, this.player.z);
        this.searchBox.value = '';
        this.showResults([]);
        this.searchBox.blur();
        this.schedule();
      });
      this.results.appendChild(b);
    }
  }

  private showCard() {
    const wp = this.nav.waypoint;
    this.card.classList.toggle('hidden', !wp);
    if (!wp) return;
    const d = this.painter.data;
    const street = d.streetName(wp.x, wp.z, 60) || 'Waypoint';
    const area = d.placeName(wp.x, wp.z);
    const mins = Math.max(1, Math.round(this.nav.routeLen / 1000 / 45 * 60));
    this.card.innerHTML = `
      <div class="fm-card-text"><div class="t"></div><div class="s"></div></div>
      <div class="fm-card-btns"><button class="go">Teleport here</button><button class="rm">Remove</button></div>`;
    this.card.querySelector('.t')!.textContent = street;
    this.card.querySelector('.s')!.textContent = `${area ? area + ' · ' : ''}${formatDist(this.nav.routeLen)}${this.nav.route ? ` · about ${mins} min drive` : ''}`;
    this.card.querySelector('.go')!.addEventListener('click', () => { this.onTeleport(wp.x, wp.z); this.toggle(); });
    this.card.querySelector('.rm')!.addEventListener('click', () => this.nav.clear());
  }

  private resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ratio = dpr / this.v.dpr;
    this.v.dpr = dpr;
    this.v.scale *= ratio;
    this.canvas.width = Math.round(this.canvas.clientWidth * dpr);
    this.canvas.height = Math.round(this.canvas.clientHeight * dpr);
    this.v.w = this.canvas.width; this.v.h = this.canvas.height;
    this.v.ox = this.v.w / 2; this.v.oy = this.v.h / 2;
    this.render();
  }

  toggle(player?: { x: number; z: number; heading: number }) {
    this.open = !this.open;
    this.el.classList.toggle('hidden', !this.open);
    if (this.open) {
      if (player) this.player = player;
      // open on the player, at neighbourhood scale
      this.v.cx = this.player.x; this.v.cz = this.player.z;
      this.resize();
      this.v.scale = 0.35 * this.v.dpr;
      this.showCard();
      this.render();
    } else {
      this.searchBox.blur();
      this.showResults([]);
    }
    return this.open;
  }

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
  }

  render() {
    if (!this.open) return;
    const ctx = this.ctx, v = this.v, dpr = v.dpr;
    this.painter.draw(ctx, v, { labels: true, route: this.nav.route });
    if (this.nav.waypoint) {
      const [wx, wy] = this.painter.toScreen(v, this.nav.waypoint.x, this.nav.waypoint.z);
      pin(ctx, wx, wy, 16 * dpr);
    }
    const [px, py] = this.painter.toScreen(v, this.player.x, this.player.z);
    arrow(ctx, px, py, this.player.heading, 11 * dpr);
    // scale bar
    const target = 110 * dpr / v.scale;
    const nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find((n) => n >= target * 0.6) ?? 10000;
    const len = nice * v.scale;
    const x0 = 22 * dpr, y0 = v.h - 26 * dpr;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.moveTo(x0, y0 - 5 * dpr); ctx.lineTo(x0, y0); ctx.lineTo(x0 + len, y0); ctx.lineTo(x0 + len, y0 - 5 * dpr); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    ctx.fillText(formatDist(nice), x0 + 4 * dpr, y0 - 6 * dpr);
  }
}
