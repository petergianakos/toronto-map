export interface ChunkData {
  t?: number[];
  k?: number[];
  s?: number[];
  b: number[][];
  r: number[][];
  l: number[][];
  w: number[][][];
  g: (number | number[])[][];
}

export interface GeomArrays {
  position: Float32Array;
  normal?: Float32Array;
  color: Uint8Array;
  index: Uint32Array;
  uv?: Float32Array; // facade coordinates in metres
  style?: Uint8Array; // facade style per vertex
}

export interface BuiltChunk {
  key: string;
  ok: boolean;
  bytes: number;
  buildings: GeomArrays;
  buildingsLodCount: number; // index count to draw for the cheap distant version
  flat: GeomArrays;
  flatLodCount: number;
  // collision: global cell keys, start offsets into edges (in floats), and edges x0,z0,x1,z1
  cellKeys: Int32Array;
  cellStarts: Uint32Array;
  cellEdges: Float32Array;
  water: Uint8Array; // WATER_RES x WATER_RES, 1 = water you can't drive on
  roads: { c: number; p: Float32Array }[]; // for the minimap, world coords
  // street furniture, world coords: trees [x, z, scale, variant], lamps and signals [x, z, angle]
  props: { trees: Float32Array; lamps: Float32Array; signals: Float32Array; furniture: Float32Array; parked: Float32Array };
  trams: Float32Array[]; // streetcar track centrelines, world coords
}

export const COLLISION_CELL = 20;
export const WATER_RES = 100; // 5 m cells
export const cellKey = (gx: number, gz: number) => (gx + 5000) * 10000 + (gz + 5000);
