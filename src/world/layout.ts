/** World layout shared by the offline terrain bake and the runtime. Metres; +x east, +z south, +y up. */
export const MAP_N = 2048;
export const MAP_CELL = 20;
export const MAP_SIZE = MAP_N * MAP_CELL;
export const MAT_N = 1024;
export const H_MIN = -200;
export const H_RANGE = 3200;

export const RUNWAY = { elev: 24, halfLen: 800, halfWidth: 18 };
export const TOWNS = [
  { x: -2700, z: 1900, r: 750, n: 260 },
  { x: 3300, z: -1500, r: 550, n: 150 },
  { x: -5600, z: -3300, r: 420, n: 90 },
];
