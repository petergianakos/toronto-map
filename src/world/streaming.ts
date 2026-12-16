// Keeps a ring of chunks loaded around the player, built in Web Workers.
import * as THREE from 'three';
import { CHUNK_SIZE, chunkKey } from './projection';
import type { BuiltChunk, GeomArrays } from './chunk-types';
import { addChunkCollision, removeChunkCollision } from './collision';
import { buildingMaterial } from './buildings';
import { flatMaterial } from './roads';

export interface MapIndex {
  v: number;
  chunkSize: number;
  bounds: [number, number, number, number];
  chunks: [number, number, number][];
  roads: number[][];
  lake: number[][];
  places: [string, number, number, number][];
}

interface LoadedChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  buildings: THREE.Mesh;
  flat: THREE.Mesh;
  bLod: number;
  fLod: number;
  bFull: number;
  fFull: number;
  roads: { c: number; p: Float32Array }[];
  props: BuiltChunk["props"];
  trams: Float32Array[];
}

function toGeometry(g: GeomArrays): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.position, 3));
  if (g.normal) geo.setAttribute('normal', new THREE.BufferAttribute(g.normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(g.color, 3, true));
  if (g.uv) geo.setAttribute('fuv', new THREE.BufferAttribute(g.uv, 2));
  if (g.style) geo.setAttribute('style', new THREE.BufferAttribute(g.style, 1));
  geo.setIndex(new THREE.BufferAttribute(g.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

export class ChunkStreamer {
  readonly loaded = new Map<string, LoadedChunk>();
  /** bumps whenever a chunk is added or removed */
  version = 0;
  private pending = new Set<string>();
  private queue: string[] = [];
  private available: Set<string>;
  private workers: Worker[] = [];
  private busy: boolean[] = [];
  private lastCenter = '';
  private failures = new Map<string, number>();
  radius = 2; // 2 => 5x5, 1 => 3x3
  lodFrom = 2; // ring distance where the cheap version starts
  bytesLoaded = 0;
  onChunk?: () => void;
  visible = true;

  setVisible(v: boolean) {
    this.visible = v;
    for (const c of this.loaded.values()) c.group.visible = v;
  }

  constructor(private scene: THREE.Scene, index: MapIndex, private baseUrl: string) {
    this.available = new Set(index.chunks.map(([x, z]) => chunkKey(x, z)));
    const n = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./chunk-worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.onBuilt(i, e.data);
      this.workers.push(w);
      this.busy.push(false);
    }
  }

  /** Chunks the current ring wants that exist in the map. */
  wanted(x: number, z: number): string[] {
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const list: [string, number][] = [];
    for (let dx = -this.radius; dx <= this.radius; dx++)
      for (let dz = -this.radius; dz <= this.radius; dz++) {
        const k = chunkKey(cx + dx, cz + dz);
        if (this.available.has(k)) list.push([k, dx * dx + dz * dz]);
      }
    return list.sort((a, b) => a[1] - b[1]).map((a) => a[0]);
  }

  update(x: number, z: number, force = false) {
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    const center = chunkKey(cx, cz);
    if (center === this.lastCenter && !force) return;
    this.lastCenter = center;
    const want = this.wanted(x, z);
    this.queue = want.filter((k) => !this.loaded.has(k) && !this.pending.has(k));
    // unload what's well out of range (one chunk of slack so we don't thrash on borders)
    for (const [k, c] of this.loaded) {
      const d = Math.max(Math.abs(c.cx - cx), Math.abs(c.cz - cz));
      if (d > this.radius + 1) this.unload(k);
      else this.applyLod(c, d);
    }
    this.pump();
  }

  private applyLod(c: LoadedChunk, d: number) {
    const far = d >= this.lodFrom;
    c.buildings.geometry.setDrawRange(0, far ? c.bLod : c.bFull);
    c.flat.geometry.setDrawRange(0, far ? c.fLod : c.fFull);
  }

  private pump() {
    for (let i = 0; i < this.workers.length; i++) {
      if (this.busy[i] || !this.queue.length) continue;
      const key = this.queue.shift()!;
      this.pending.add(key);
      this.busy[i] = true;
      this.workers[i].postMessage({ key, url: `${this.baseUrl}tiles/${key}.json` });
    }
  }

  private onBuilt(worker: number, data: BuiltChunk & { error?: string }) {
    this.busy[worker] = false;
    this.pending.delete(data.key);
    if (!data.ok) {
      // flaky mobile connection? try again a few times, backing off
      const n = (this.failures.get(data.key) ?? 0) + 1;
      this.failures.set(data.key, n);
      console.warn('chunk failed', data.key, data.error, `(attempt ${n})`);
      if (n < 4) setTimeout(() => { if (!this.loaded.has(data.key)) { this.queue.push(data.key); this.pump(); } }, 1000 * n * n);
    } else {
      this.failures.delete(data.key);
      this.add(data);
    }
    this.pump();
    this.onChunk?.();
  }

  private add(d: BuiltChunk) {
    const [cx, cz] = d.key.split('_').map(Number);
    const [ccx, ccz] = this.lastCenter.split('_').map(Number);
    const dist = Math.max(Math.abs(cx - ccx), Math.abs(cz - ccz));
    if (dist > this.radius + 1) return; // player moved on while this was building
    const group = new THREE.Group();
    group.name = `chunk ${d.key}`;
    const buildings = new THREE.Mesh(toGeometry(d.buildings), buildingMaterial);
    buildings.renderOrder = 2;
    buildings.castShadow = buildings.receiveShadow = true;
    const flat = new THREE.Mesh(toGeometry(d.flat), flatMaterial);
    flat.renderOrder = 1;
    flat.receiveShadow = true;
    group.add(flat, buildings);
    group.matrixAutoUpdate = false;
    group.visible = this.visible;
    buildings.matrixAutoUpdate = flat.matrixAutoUpdate = false;
    this.scene.add(group);
    addChunkCollision(d.key, d.cellKeys, d.cellStarts, d.cellEdges, d.water);
    const c: LoadedChunk = {
      key: d.key, cx, cz, group, buildings, flat,
      bLod: d.buildingsLodCount, fLod: d.flatLodCount, bFull: d.buildings.index.length, fFull: d.flat.index.length,
      roads: d.roads, props: d.props, trams: d.trams,
    };
    this.loaded.set(d.key, c);
    this.version++;
    this.bytesLoaded += d.bytes;
    this.applyLod(c, dist);
  }

  private unload(key: string) {
    const c = this.loaded.get(key);
    if (!c) return;
    this.scene.remove(c.group);
    c.buildings.geometry.dispose();
    c.flat.geometry.dispose();
    removeChunkCollision(key);
    this.loaded.delete(key);
    this.version++;
  }

  get busyCount() {
    return this.pending.size + this.queue.length;
  }

  /** Drop everything, e.g. after a teleport. */
  reset() {
    for (const k of [...this.loaded.keys()]) this.unload(k);
    this.queue = [];
    this.lastCenter = '';
  }
}
