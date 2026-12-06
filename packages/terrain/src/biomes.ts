export interface BiomeInfo {
  name: string;
  /** Overlay colour, sRGB 0..255. */
  color: [number, number, number];
}

export const BIOMES: BiomeInfo[] = [
  { name: 'Deep sea', color: [38, 70, 128] },
  { name: 'Shallow sea', color: [96, 150, 190] },
  { name: 'Sea ice', color: [226, 236, 242] },
  { name: 'Ice sheet', color: [245, 246, 248] },
  { name: 'Tundra', color: [176, 178, 140] },
  { name: 'Taiga', color: [72, 110, 84] },
  { name: 'Cold steppe', color: [168, 170, 112] },
  { name: 'Temperate forest', color: [74, 128, 62] },
  { name: 'Grassland', color: [142, 168, 78] },
  { name: 'Dry steppe', color: [196, 180, 108] },
  { name: 'Jungle', color: [32, 98, 48] },
  { name: 'Savanna', color: [186, 166, 76] },
  { name: 'Desert', color: [222, 192, 126] },
  { name: 'Mountains', color: [134, 118, 102] },
  { name: 'High peaks', color: [250, 250, 252] },
];

/** Biome id for a cell from temperature, moisture and elevation. */
export function biomeOf(t: number, m: number, e: number): number {
  if (e <= 0) return t < 0.07 ? 2 : e < -0.35 ? 0 : 1;
  if (e > 0.72) return 14;
  if (t < 0.12) return 3;
  if (e > 0.45) return 13;
  if (t < 0.24) return 4;
  if (t < 0.42) return m > 0.45 ? 5 : 6;
  if (t < 0.68) return m > 0.55 ? 7 : m > 0.3 ? 8 : 9;
  return m > 0.6 ? 10 : m > 0.35 ? 11 : 12;
}
