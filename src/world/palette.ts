// Colours (0-255 RGB). Warm, saturated, slightly stylised.
export type RGB = [number, number, number];

export const BUILDING_COLORS: RGB[][] = [
  // 0 residential: brick, cream, terracotta, sand
  [[176, 98, 74], [214, 186, 150], [196, 128, 92], [226, 208, 176], [160, 84, 66], [205, 160, 120]],
  // 1 commercial: glass blues, teal, warm grey
  [[112, 150, 178], [92, 132, 160], [150, 172, 186], [120, 160, 164], [180, 176, 168]],
  // 2 industrial: concrete, tan, rust
  [[168, 164, 156], [186, 170, 140], [150, 140, 128], [170, 120, 96]],
  // 3 civic: limestone, sandstone
  [[222, 206, 172], [204, 184, 150], [232, 222, 200]],
  // 4 generic: mix
  [[200, 170, 140], [180, 120, 96], [214, 200, 180], [168, 160, 156], [190, 150, 120]],
];
export const TOWER_COLORS: RGB[] = [[96, 138, 170], [124, 160, 184], [80, 116, 146], [150, 170, 180], [110, 150, 150], [190, 186, 176]];
export const ROOF_TINT = 0.72;

// road classes: motorway, trunk, primary, secondary, tertiary, residential, service, link, pedestrian
export const ROAD_WIDTH = [24, 18, 15, 13, 11, 8.5, 5, 7.5, 6];
export const ROAD_COLOR: RGB[] = [
  [92, 92, 100], [88, 88, 96], [78, 78, 86], [80, 80, 88], [84, 84, 90], [90, 90, 94], [104, 104, 106], [92, 92, 100], [176, 160, 140],
];
export const LINE_YELLOW: RGB = [236, 196, 70];
export const LINE_WHITE: RGB = [228, 228, 220];

// green kinds: park, forest, grass, golf, pitch
export const GREEN_COLOR: RGB[] = [[118, 168, 86], [74, 126, 64], [136, 176, 96], [128, 184, 94], [112, 160, 90]];
export const WATER_COLOR: RGB = [52, 120, 168];
export const RAIL_COLOR: RGB[] = [[120, 106, 96], [120, 106, 96], [140, 126, 110]];
export const GROUND_COLOR: RGB = [138, 140, 132];

// surface types of flat ground (stored per vertex; chooses the photo texture in roads.ts)
export const SURF = { PLAIN: 0, ASPHALT: 1, SIDEWALK: 2, KERB: 3, GRASS: 4, WATER: 5, RAIL: 6, PAINT: 7, GROUND: 8 } as const;
