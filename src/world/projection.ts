// Shared by the game and the bake script.
// World axes: x = metres east, z = metres south, y = up (Three.js style, so north is -z).
// The origin sits near Yonge St & King St.

export const ORIGIN = { lat: 43.6487, lon: -79.3817 };
export const CHUNK_SIZE = 500; // metres per streamed chunk

const R = 6378137;
const DEG = Math.PI / 180;
const COS_LAT = Math.cos(ORIGIN.lat * DEG);

export function project(lat: number, lon: number): [number, number] {
  const x = (lon - ORIGIN.lon) * DEG * R * COS_LAT;
  const z = -(lat - ORIGIN.lat) * DEG * R;
  return [x, z];
}

export function unproject(x: number, z: number): [number, number] {
  const lat = ORIGIN.lat - z / (DEG * R);
  const lon = ORIGIN.lon + x / (DEG * R * COS_LAT);
  return [lat, lon];
}

export function chunkOf(x: number, z: number): [number, number] {
  return [Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)];
}

export const chunkKey = (cx: number, cz: number) => `${cx}_${cz}`;

// Map areas (south, west, north, east)
export const AREAS = {
  downtown: [43.635, -79.405, 43.67, -79.37],
  full: [43.635, -79.55, 43.8, -79.3],
} as const;
