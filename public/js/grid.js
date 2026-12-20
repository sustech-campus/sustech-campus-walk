import { MAX_ALTITUDE } from './drone.js';

// Shared by the projection shaders, the height sampler and the overview.
export const projection = { west: -1000, north: -1120, width: 2000, height: 2200, scale: 0.8 };
const { west, north, width, height, scale } = projection;
export const atlasWidth = width * scale,
  atlasHeight = height * scale;
export const atlasIndex = (x, z) =>
  Math.round((x - west) * scale) + atlasWidth * Math.round((z - north) * scale);

// Resolve in the local axes of each opening. dx,dz start at the centre
// of the facade and nx,nz point out towards the approach.
function inBay(dx, dz, nx, nz, halfWidth, back, front) {
  const depth = dx * nx + dz * nz;
  return depth >= back && depth <= front && Math.abs(dx * nz - dz * nx) <= halfWidth;
}

// A single top height closes the space under a skywalk. The modelled
// corridors use the lower storey only when entered from street level. A
// camera descending onto the roof still uses the ordinary roof clearance.
function passage(x, z) {
  // Yuehu, by the activity rooms. Deck ~39.4–40.3, lowest soffit 43.03.
  if (x >= -371.85 && x <= -368.15 && z >= 33 && z <= 130) return lake;
  // Small spans under the two elevated residential walks. Limit the
  // second lane to the road centre, clear of the projecting canopy.
  if (z < 0) {
    const dx = x + 530.728,
      dz = z + 135.555;
    const t = 0.983138 * dx - 0.182864 * dz;
    // Tower 8 to 7 now crosses the same road at local X = 34.95 m.
    // Leave the street open under the raster margin on both approaches.
    if (t >= 6.7 && t <= 18.8 && Math.abs(0.182864 * dx + 0.983138 * dz) < 1.55)
      return dormWest;
    // Enter 15 only within the 5.1 m clear bay below its slatted ceiling.
    if (inBay(x + 228.9815, z + 226.827, 0.32875218, -0.94441622, 1.77, -16.1, 16.7))
      return shuren;
    const rx = x + 376.721,
      rz = z + 195.237;
    if (
      0.439618 * rx + 0.898185 * rz > -12 &&
      0.439618 * rx + 0.898185 * rz < 8 &&
      Math.abs(0.898185 * rx - 0.439618 * rz) < 1.2
    )
      return dormEast;
    return null;
  }
  // Lynn's timber bridge slopes south-west towards the open north hall.
  // Follow its centre line up to the landing, then run straight under the gallery.
  if (z >= 516.5 && z <= 598.1) {
    const run = Math.max(0, Math.min(z - 518.98, 19.8));
    // Beyond the north bridge pass the light well on the west, cross the
    // gallery diagonally and follow the south bridge out.
    const across = Math.max(0, Math.min(1, (z - 560) / 18.56));
    const centre = -437.51 - run * 0.081 + 3.92 * across - Math.max(0, z - 578.56) * 0.1318;
    if (Math.abs(x - centre) < 1.35) return lynn;
    if (z >= 551 && z <= 561 && x >= -442.45 && x <= -437.9) return lynn;
  }
  // Faculty courtyard, aligned to the centre of the striped west entrance.
  // The two narrower walkways are offset from one another in plan.
  if (x >= -46 && x <= 62 && z >= 26 && z <= 134) {
    const u = 0.951056516 * (x - 25) - 0.309016994 * (z - 78.2);
    const d = -0.309016994 * (x - 25) - 0.951056516 * (z - 78.2);
    if (
      (u >= -64.4 && u <= 36.4 && Math.abs(d) <= 1.54) ||
      (d >= 15.5 && d <= 47 && Math.abs(u + 2.05) <= 1.12) ||
      (d >= -47 && d <= -14 && Math.abs(u + 0.55) <= 1.12)
    )
      return faculty;
  }
  // The open bay at the faculty podium is one storey below the
  // courtyard. Stop short of the planter, the piers and the back wall.
  if (x >= 35 && x < 52 && inBay(x - 41.616873, z - 156.970632, 0.282517, 0.9592623, 1.46, -9.87, 17.46))
    return podium;
  // The road beneath the west landing of the medical campus footbridge.
  if (x > 397 && x < 405 && inBay(x - 401.09, z - 118.45, 0.12277, -0.99243, 1.65, -6.3, 6.3))
    return medical;
  // The new curved roof extends to 8.62 m up the road on its west
  // margin. Include the raster clearance there, within the surveyed lane.
  if (x > 271 && x < 295 && inBay(x - 284.70717, z - 388.2303, -0.72412257, -0.6896713, 2.7, -8.85, 12.14))
    return hospital;
  if (x >= -656 && x <= -544 && z >= 435 && z <= 583) {
    // Lecture Hall 1, entrance B. Clear width 4.72 m, floor 29.85,
    // soffit 33.16. Leave space before the inner wall at 13.55 m.
    if (inBay(x + 557.61039, z - 441.18358, -0.905802, -0.423701, 1.91, -12.52, 4.45))
      return lectureB;
    // Walkways across the gaps between the two research buildings,
    // Biology and Taizhou. Stay in the open bays between the piers.
    if (
      inBay(x + 611.35754, z - 470.34574, 0.919093, 0.39404, 1.65, -7.4, 5.75) ||
      inBay(x + 637.86759, z - 518.62281, 0.997405, 0.072, 1.48, -11.2, 6.45) ||
      inBay(x + 642.93517, z - 579.56207, 0.9982, 0.05998, 1.04, -8.1, 4.3)
    )
      return research;
    return null;
  }
  if (x < -518 || x > -493 || z < 261 || z > 285) return null;
  // North arcade, local axes along the storefront and out to the street.
  const east = x + 471.8274,
    south = z - 242.3993;
  const u = -0.63174296 * east + 0.77517794 * south;
  const d = -0.77517794 * east - 0.63174296 * south;
  // The shop tables are in the first 2.3 m. Continue the lower route
  // along the open side of the arcade, outside both sets of chairs.
  if (u >= 33.5 && u < 45 && d >= 2.88 && d <= 10.5) return arcade;
  return u >= 45 &&
    u <= 53.25 &&
    d >= 0.95 &&
    d <= 12 &&
    (u - 48.84) ** 2 + (d - 4.365) ** 2 > 0.8 ** 2
    ? arcade
    : null;
}
const lynn = { low: 30.58, high: 32.08 };
const dormWest = { low: 45.5, high: 47.5 };
const shuren = { low: 46.12, high: 47.46 };
const dormEast = { low: 45.5, high: 47.1 };
const lake = { low: 41.84, high: 42.62 };
const arcade = { low: 33.25, high: 35.35 };
const podium = { low: 34.02, high: 35.94 };
const hospital = { low: 30.4, high: 33.25 };
const medical = { low: 36.25, high: 38.2 };
const faculty = { low: 37.4, high: 38.55 };
const lectureB = { low: 31.5, high: 32.65 };
const research = { low: 30.5, high: 32.25 };

// The raster cannot separate 30 cm treads from the parapet. Distances
// along the diagonal come from the individual risers of the stadium steps.
const trackCos = 1 / Math.hypot(1, 0.125);
const trackSteps = [1099, 1039.5, 980, 920.5, 861, 801.5, 727, 648].flatMap((row, i) =>
  Array.from({ length: i < 6 ? 3 : 4 }, (_, j) => (1117 - row) / (15 * trackCos) + 0.3 * j),
);
const westLanding = 43 + (18 * 4.2) / 26;

function runyang(x, north) {
  const dx = x - 128.14, dy = north - 148.82;
  const along = (0.125 * dx + dy) * trackCos;
  const side = (dx - 0.125 * dy) * trackCos;
  if (along >= -0.75 && along <= trackSteps[25] + 1.49 && Math.abs(side) < 0.8) {
    let step = 0;
    while (step < 26 && along >= trackSteps[step]) step++;
    return 43.021 + (step * 4.179) / 26;
  }
  if (north > 181.13 && north < 182.58 && x >= 132.1 && x < 133.75) return 47.2;
  if (north < 148.44 || north > 213.96) return;
  if (x >= 133.66 && x < 134.85) return 47.2;
  if (north >= 183.14 && x >= 130.49 && x < 131.23) return westLanding;
  if (x >= 131.23 && x < 133.66 &&
      ((north > 183.18 && north < 185.5) || (north > 200.6 && north < 203.38))) {
    const step = Math.min(8, Math.floor((x - 131.23) / 0.3) + 1);
    return westLanding + ((47.2 - westLanding) * step) / 8;
  }
  // Keep the centre rails and the two recessed entrances outside the lanes.
  if (x >= 134.85 && x < 140.62 &&
      ((north > 151.16 && north < 152.7) ||
       (north > 186.48 && north < 192.53 && Math.abs(north - 189.505) > 0.27) ||
       (north > 200.74 && north < 203.68 && Math.abs(north - 202.21) > 0.27))) {
    return 47.2 + Math.min(18, Math.floor((x - 134.85) / 0.3) + 1) / 6;
  }
}

// Two heights share the same cells under the Training Hall terrace.
// A high approach stays on the terrace; the first flight passes below.
function redStair(x, north, height) {
  if (height <= 48.95 && north > 137.91 && north < 139.34 && x > 123.5 && x < 133.9)
    return 43.035;
  if (x > 132.6 && x < 133.9 && north >= 125.06 && (north < 132.27 || height <= 48.95)) {
    if (north < 130.5) return 45.625 + (Math.ceil((130.5 - north) / 0.34) * 2.585) / 16;
    if (north < 132.11) return 45.625;
    if (north < 139.4) return 43.035 + (Math.max(0, Math.ceil((137.55 - north) / 0.34)) * 2.59) / 16;
  }
  if (north > 123.09 && north < 125.06 && x > 130.34 && x < 133.91) return 48.21;
  if (x > 130.34 && x < 131.58 && north >= 125.06 && north < 147.57) {
    if (north <= 128.73) return 48.21;
    if (north < 132.27) return 48.21 + (Math.ceil((north - 128.73) / 0.295) * 1.99) / 12;
    return 50.2;
  }
  if (north > 146.13 && north < 147.57 && x >= 131.58 && x < 146.22) return 50.2;
}

export const terrainFloor = (heights) => {
  const top = (x, z) => {
    if (x > 123.5 && x < 128.8 && z < -146.67 && z >= -148.09) return 44.5;
    if (x > 126.9 && x < 140.63 && z < -148 && z > -214) {
      const h = runyang(x, -z);
      if (h !== undefined) return h + 1.5;
    }
    // The 2.5 m roof margin reaches into the open-air path behind
    // Lakeside 6. Keep only the measured clear strip above the paving.
    if (x >= -324 && x <= -279.3 && Math.abs(z + 70.98 - 0.019 * (x + 300)) < 0.72)
      return 40.68 + Math.max(0, Math.min(0.82, (-x - 303) * 0.046));
    return (heights[atlasIndex(x, z)] || 174) + 1.5;
  };
  const floor = (x, z, y = Infinity) => {
    if (x > 123.5 && x < 146.23 && z < -123 && z > -148) {
      const h = redStair(x, -z, y);
      if (h !== undefined) return h + 1.5;
    }
    const span = y <= dormWest.high && passage(x, z);
    return span && y <= span.high ? span.low : top(x, z);
  };
  floor.ceiling = (x, z, y) => {
    if (x > 123.5 && x < 133.9 && z < -137.91 && z > -139.34 && y <= 48.95) return 48.95;
    if (x > 132.6 && x < 133.9 && z <= -132.27 && z > -139.4 && y <= 48.95) return 48.95;
    const span = passage(x, z);
    return span && y <= span.high && top(x, z) > span.high ? span.high : MAX_ALTITUDE;
  };
  return floor;
};
