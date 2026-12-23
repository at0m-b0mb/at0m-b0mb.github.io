/**
 * The shape and the colour of the land along the road: pure numbers, no
 * three.js. terrain.js samples it into chunk grids; everything else asks
 * terrain.heightAt(), which reads those grids.
 *
 * Height (plan 2.2 and 7.2): the road's own profile is the district base;
 * away from the road seeded value noise rolls the land (gently in towns,
 * more in the fields and on the parkway) and low hills rise in the haze. The
 * water polygons of layout.water are carved as beds with sloping shores, the
 * tunnel's ridge is raised round the cut, and last the road is cut and
 * banked into all of it: flat across the carriageway and its footpaths, then
 * an embankment or a cutting whose width grows with the height it bridges.
 * Under the bridge span the land is left alone (the deck is its own surface).
 *
 * Colour (biome): Indian ground (dust, fields, courtyard brick, sandstone
 * paving, sand) blends into American ground (lawn, sidewalk, brick, cobble,
 * gravel, autumn leaves) by w = smoothstep(GROUND_A, GROUND_B, sEff).
 *
 * Side roads are pinned to the road where they leave it and ease into the
 * land beyond; the land is laid flat under each one, its footpaths and a verge.
 * A grid (terrain.js passes its cell) keeps every vertex within a cell's
 * diagonal of a road's edge at or under that road, so no triangle that
 * carries a road rises through it; under a side road the land keeps to that
 * road, so the car never sinks into it. A far grid lowers a hillside by a
 * metre at most, and leaves the cut's bore to the hill over it.
 *
 * createGround(layout, road, seed) -> {
 *   sample(x, z, out, coarse, cell) -> out { y, s, offset, distance, yRoad, road (0..1 road weight), water (record|null), sd }
 *                      coarse: the uncached nearest-point search; cell: the spacing of the grid being sampled (0: none)
 *   height(x, z)       -> y (analytic, the grids interpolate it)
 *   colour(x, z, y, slope, near, out) -> out { r, g, b } linear RGB, near = sample()'s result
 *   biome(x, z, near, out) -> out { w, kind, india, us }   kind: the dominant ground name
 *   waterAt(x, z) -> { record, sd } the water polygon a point is in or nearest to (sd < 0 inside)
 *   pools            the water polygons, outer ones stretched past the world edge
 *   GROUND_A, GROUND_B
 * }
 */
import { createRng, hashSeed } from '../config.js'

export const GROUND_A = 1450
export const GROUND_B = 1950
const SHOULDER = 2.5
/** Flat ground beyond the footpath before the embankment begins. */
const FLAT = 2
/** The same beside a side road's footpaths. */
const VERGE = 2
/** Over how many metres past the main road's footpath a side road eases from the road's height into its own line. */
const PIN = 16
/**
 * The main road runs on this far past the Capitol plaza's rim, through the gap in its outer kerb and gravel
 * walk, onto the loop's asphalt ring (roadmesh.js plaza(): the ring's outer kerb at r - 1.85).
 */
export const PLAZA_ENTRY = 1.85
/**
 * Model floors that carry their own street over the road (landmarks.js): Times Square's plate, in the model's
 * axes (u across, v along; its pose as placed). Under each the land keeps at or under the road's level there
 * (route.js holds it level), and roadmesh.js leaves the road out, so the model's street is the road.
 */
const FLOORS = [{ asset: 'TimesSquare', x: 783.56, z: -242.38, facingDeg: 351.6, u: 14.65, v0: -34, v1: 34 }]
const STRETCH = 1500
/**
 * Level sites: the land under a site (or a field) laid flat at one level, so its models stand on it without
 * pads. Each is a rectangle in its own axes (centre x, z; yaw `facingDeg` as the models turn; u across, v
 * along: u0..u1, v0..v1), the level y, and its batter: outside the rectangle the land eases back to its own
 * height over BATTER + 3 x the height it bridges (about 1:2 at the steepest), never wider than a side's `cap`
 * ('-u', '+u', '-v', '+v'). The level never reaches into water and fades out over a shore's first metres.
 * After the water beds and shores, before the road's cut, so the roads and their banks keep their own ground.
 *   - taj (owner's note 2026-12-20: the tomb, the mosques and the garden stood on three pads at three
 *     levels): x -62..52, z -59..86, at the tomb's own level (it stands where it stood, y 7.15); the level
 *     stops short of the Taj spur's line (layout.js, x 55-62; not built) and its east batter is at most 8 m.
 *     `ref`: within r0 of the site the land takes its district from the river road's s (two stretches of
 *     the road lie about 270 m off, and where the nearest switched from one to the other the land stepped
 *     3 m, west of the garden), handing back to the usual by r1.
 *   - lincoln, empire: they stood up to 0.4 m into the land on their uphill side; laid at their footprint's
 *     middle height, 1 m round the model.
 *   - the BaseballField, Park01 and Park03 (props.js frontage; their footprints as the scatter plans them):
 *     the ground fell up to 6.3 m under them; laid at their corners' mean, 1.5 m round the footprint.
 *     Park01's batter is 4 m on its +u side: the brick warehouse 2.8 m beyond it needs its land within 1.6 m.
 *   - cinema-avenue (old bugs 2026-12-23): the Cinema of the avenue's left row (props.js CIVIC_ROWS; its footprint as
 *     the scatter plans it) is 26.5 m deep where the row's midrise blocks are 16, so its back reached the harbour's
 *     shore and the land fell 3.3 m under it, twice what its 1.5 m skirt covers: its doors stood 0.8-1.3 m into the
 *     pavement and the back of its skirt 0.6 m over the land. Laid at the land at the middle of its front (the seat
 *     puts its doors there), 1 m round the model and 0.3 m in front; the batter is at most 1.5 m toward the road and
 *     2 m toward the midrise block 3 m beside it, and the shore's first metres keep their own fall to the water.
 */
const SITE_LEVELS = [
  { id: 'taj', x: -5, z: 13.5, facingDeg: 0, u0: -57, u1: 57, v0: -72.5, v1: 72.5, y: 7.21, cap: { '+u': 8 }, ref: { r0: 130, r1: 210 } },
  { id: 'lincoln', x: 1431.7, z: -86.9, facingDeg: 264, u0: -21.5, u1: 21.5, v0: -13.5, v1: 24.55, y: 4.27 },
  { id: 'empire', x: 773.6, z: -76.9, facingDeg: 225, u0: -15.1, u1: 15.1, v0: -8.1, v1: 9.43, y: 2.33 },
  { id: 'baseball', x: 1442.56, z: -200.54, yaw: -1.573, u0: -29.91, u1: 29.91, v0: -26.25, v1: 26.25, y: 7.1 },
  { id: 'park-1', x: 1190.36, z: -301.74, yaw: 3.683, u0: -18.5, u1: 18.5, v0: -14.5, v1: 14.5, y: 7.4, cap: { '+u': 4 } },
  { id: 'park-3', x: 1439.87, z: 156.15, yaw: -1.406, u0: -18.5, u1: 18.5, v0: -14.5, v1: 14.5, y: 5.2 },
  { id: 'cinema-avenue', x: 746.9, z: -175.02, yaw: 1.4222, u0: -11.7, u1: 10.91, v0: -18.29, v1: 9.5, y: 3.74, cap: { '-u': 2, '+v': 1.5 } },
]
/** A level's batter: at least this wide (m). */
const BATTER = 4
/**
 * The bridge's abutments (bridge.js builds them from these): one under each deck end, `inset` metres in
 * from the span's end, the face `front` metres toward the sea, the back `back` metres inland, `half` wide.
 */
export const ABUTMENT = { inset: 1, front: 3.4, back: 4, half: 9.4 }

/** Per district: rolling amplitude near the road, height of the far hills. */
const DISTRICT = {
  delhi: { amp: 0.35, hills: 2 },
  market: { amp: 0.35, hills: 2.5 },
  countryside: { amp: 1.6, hills: 7 },
  river: { amp: 0.8, hills: 4 },
  coast: { amp: 0.5, hills: 3 },
  crossing: { amp: 0.4, hills: 3 },
  newyork: { amp: 0.5, hills: 5 },
  timessquare: { amp: 0.25, hills: 6 },
  cut: { amp: 1.2, hills: 8 },
  harbour: { amp: 0.35, hills: 5 },
  rowhouses: { amp: 0.5, hills: 6 },
  campus: { amp: 0.7, hills: 6 },
  parkway: { amp: 1.4, hills: 8 },
  mall: { amp: 0.25, hills: 3 },
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const bumpIn = (a, b, ramp, s) => smoothstep(a - ramp, a, s) * (1 - smoothstep(b, b + ramp, s))

/** sRGB hex to linear [r, g, b]. */
function lin(hex) {
  const v = parseInt(hex.slice(1), 16)
  const f = c => {
    c /= 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return [f((v >> 16) & 255), f((v >> 8) & 255), f(v & 255)]
}

/** The ground palette (gouache, warm; palette v2 where it has an entry). */
export const GROUND = {
  dust: lin('#d6bb8c'),
  dustShoulder: lin('#c8ad82'),
  court: lin('#d0a588'),
  paving: lin('#d8b394'),
  mustard: lin('#d9be62'),
  wheat: lin('#b3bd68'),
  green: lin('#9cb267'),
  fallow: lin('#c9a777'),
  bund: lin('#a99567'),
  bank: lin('#a2b46a'),
  sand: lin('#e6d3a3'),
  earth: lin('#b49a72'),
  bed: lin('#b9b08a'),
  lawn: lin('#8cab5a'),
  lawnAutumn: lin('#a3a95a'),
  leaves: lin('#c48a3c'),
  russet: lin('#b06a3a'),
  sidewalk: lin('#dbcfba'), // art pass: warmer paving, the US side read grey
  brickWalk: lin('#bf9a86'),
  cobble: lin('#a89482'),
  setts: lin('#c6b9a5'),
  gravel: lin('#e2d5bb'),
  forest: lin('#8e8a55'),
}

/**
 * @param {object} layout
 * @param {object} road route.js api
 * @param {number} seed
 */
export function createGround(layout, road, seed) {
  const floors = FLOORS.map(f => {
    const a = (f.facingDeg * Math.PI) / 180
    return { ...f, cos: Math.cos(a), sin: Math.sin(a), y: road.heightAt(road.nearest(f.x, f.z).s) }
  })
  const count = road.count
  const step = road.step
  const levels = SITE_LEVELS.map(l => {
    const a = l.yaw ?? (l.facingDeg * Math.PI) / 180
    const reach = 30 + Math.max(-l.u0, l.u1, -l.v0, l.v1)
    return { ...l, cos: Math.cos(a), sin: Math.sin(a), reach, ref: l.ref ? { ...l.ref, s: road.nearest(l.x, l.z).s } : null }
  })
  const bounds = layout.bounds

  // ---- per-s tables, smoothed so districts hand over over about 80 m
  const amp = new Float32Array(count)
  const hills = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const d = DISTRICT[road.segmentAt(i * step).id] || DISTRICT.countryside
    amp[i] = d.amp
    hills[i] = d.hills
  }
  boxSmooth(amp, 40)
  boxSmooth(hills, 60)
  const at = (table, s) => table[Math.min(count - 1, Math.max(0, Math.round(s / step)))]

  // ---- seeded value noise
  const random = createRng(hashSeed(seed, 'ground'))
  const N = 256
  const lattice = new Float32Array(N * N)
  for (let i = 0; i < lattice.length; i++) lattice[i] = random() * 2 - 1
  const L = (ix, iz) => lattice[(iz & (N - 1)) * N + (ix & (N - 1))]
  function noise(x, z) {
    const ix = Math.floor(x)
    const iz = Math.floor(z)
    let u = x - ix
    let v = z - iz
    u = u * u * (3 - 2 * u)
    v = v * v * (3 - 2 * v)
    const a = L(ix, iz) + (L(ix + 1, iz) - L(ix, iz)) * u
    const b = L(ix, iz + 1) + (L(ix + 1, iz + 1) - L(ix, iz + 1)) * u
    return a + (b - a) * v
  }
  const fbm = (x, z) => noise(x, z) * 0.62 + noise(x * 2.1 + 17.3, z * 2.1 - 9.1) * 0.27 + noise(x * 4.3 - 5.2, z * 4.3 + 31.7) * 0.11
  /** 0..1 hash of two integers. */
  const hash2 = (a, b) => {
    let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ seed
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  // ---- water: polygons with boxes; a vertex on the world's edge is pushed outwards so the sea runs on past it
  const pools = layout.water.map(record => {
    const polygon = record.polygon.map(([x, z]) => [
      x <= bounds.minX ? x - STRETCH : x >= bounds.maxX ? x + STRETCH : x,
      z <= bounds.minZ ? z - STRETCH : z >= bounds.maxZ ? z + STRETCH : z,
    ])
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const [x, z] of polygon) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
    }
    return { record, polygon, level: record.level, x0, z0, x1, z1 }
  })
  // A river that runs into the sea falls to the sea's level over its last MOUTH metres.
  const MOUTH = 90
  const seas = pools.filter(pool => pool.record.kind === 'sea')
  for (const pool of pools) {
    pool.mouth = pool.record.kind === 'river' && seas.length && pool.level > seas[0].level ? seas : null
  }
  /** The surface level of a water body at a point. */
  function levelAt(pool, x, z) {
    if (!pool.mouth) return pool.level
    let d = Infinity
    for (const sea of pool.mouth) d = Math.min(d, signedDistance(sea.polygon, x, z))
    return pool.level + (pool.mouth[0].level - pool.level) * (1 - smoothstep(0, MOUTH, d))
  }

  const SHORE = 40
  const wet = { record: null, pool: null, sd: Infinity }
  /** The nearest water within SHORE metres: sd < 0 inside, > 0 outside. */
  function waterAt(x, z) {
    wet.record = null
    wet.pool = null
    wet.sd = Infinity
    for (const pool of pools) {
      if (x < pool.x0 - SHORE || x > pool.x1 + SHORE || z < pool.z0 - SHORE || z > pool.z1 + SHORE) continue
      const sd = signedDistance(pool.polygon, x, z)
      if (sd < wet.sd) {
        wet.sd = sd
        wet.record = pool.record
        wet.pool = pool
      }
    }
    return wet
  }

  const tunnel = layout.tunnels[0]
  const tunnelMid = tunnel ? (tunnel.from + tunnel.to) / 2 : 0
  const tunnelHalf = tunnel ? (tunnel.to - tunnel.from) / 2 : 0
  const bridge = layout.bridges.find(b => b.from !== undefined)
  // The abutments' faces and backs (the sea lies on the +s side of the west one, the -s side of the east one).
  const west = bridge ? { front: bridge.from + ABUTMENT.inset + ABUTMENT.front, back: bridge.from + ABUTMENT.inset - ABUTMENT.back } : null
  const east = bridge ? { front: bridge.to - ABUTMENT.inset - ABUTMENT.front, back: bridge.to - ABUTMENT.inset + ABUTMENT.back } : null

  // A decimated spine for far points: route.nearest() caches a list per 16 m cell, which is
  // right near the road and wasteful for a coarse grid that touches a new cell at every vertex.
  const DEC = 8
  const decimated = Math.floor((count - 1) / DEC) + 1
  /** route.nearest() without the cache: the nearest of every DEC-th sample, refined on the 1 m samples round it. */
  function nearestCoarse(x, z, out) {
    const xs = road.xs
    const zs = road.zs
    let best = 0
    let bestD = Infinity
    for (let k = 0; k < decimated; k++) {
      const i = k * DEC
      const d = (xs[i] - x) ** 2 + (zs[i] - z) ** 2
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    const lo = Math.max(0, best - DEC)
    const hi = Math.min(count - 2, best + DEC)
    bestD = Infinity
    let fx = 0, fz = 0, bestS = 0
    for (let j = lo; j <= hi; j++) {
      const ax = xs[j], az = zs[j]
      const dx = xs[j + 1] - ax, dz = zs[j + 1] - az
      const l2 = dx * dx + dz * dz || 1
      const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2))
      const px = ax + dx * u, pz = az + dz * u
      const d = (x - px) ** 2 + (z - pz) ** 2
      if (d < bestD) {
        bestD = d
        bestS = (j + u) * step
        fx = px
        fz = pz
      }
    }
    const heading = road.headingAt(bestS)
    out.s = bestS
    out.offset = (x - fx) * -Math.cos(heading) + (z - fz) * Math.sin(heading)
    out.distance = Math.sqrt(bestD)
    return out
  }

  const near = {}
  /**
   * Everything about the land under a point.
   * @param {boolean} [coarse] use the uncached nearest-point search (coarse grids, far land)
   * @param {number} [cell] the spacing of the grid this point is a vertex of (0: the land itself)
   */
  function sample(x, z, out = {}, coarse = false, cell = 0) {
    if (coarse) nearestCoarse(x, z, near)
    else road.nearest(x, z, near)
    const s = near.s
    const d = Math.abs(near.offset)
    const yRoad = road.heightAt(s)
    const half = road.widthAt(s) / 2 + SHOULDER

    // natural land: rolling near, hills far
    const grow = smoothstep(half + 1, half + 45, d)
    const rolling = fbm(x / 70, z / 70)
    const distant = smoothstep(70, 280, d) * (0.55 + 0.45 * noise(x / 230 + 40, z / 230 - 12))
    let y = yRoad + grow * at(amp, s) * 2 * rolling + distant * at(hills, s)
    // round a level site with a `ref`, the district's terms come from the site's own stretch of road
    for (const l of levels) {
      if (!l.ref) continue
      const r = Math.hypot(x - l.x, z - l.z)
      if (r >= l.ref.r1) continue
      // (only well away from the road: the land along it keeps its own district)
      const k = (1 - smoothstep(l.ref.r0, l.ref.r1, r)) * smoothstep(60, 110, d)
      if (k <= 0) continue
      const yRef = road.heightAt(l.ref.s) + grow * at(amp, l.ref.s) * 2 * rolling + distant * at(hills, l.ref.s)
      y += (yRef - y) * k
    }

    // the ridge the cut goes through
    if (tunnel) {
      const along = 1 - smoothstep(tunnelHalf, tunnelHalf + 40, Math.abs(s - tunnelMid))
      if (along > 0) y += tunnel.ridge.height * along * smoothstep(half + 1, half + 12, d) * (1 - smoothstep(70, 140, d))
    }

    // water beds and shores
    waterAt(x, z)
    out.water = null
    out.sd = wet.sd
    out.level = 0
    if (wet.record) {
      const level = levelAt(wet.pool, x, z)
      out.level = level
      if (wet.sd < 0) {
        y = level - Math.min(wet.record.kind === 'pond' ? 1.4 : 4, 0.5 + -wet.sd * 0.14)
        out.water = wet.record
      } else {
        const shore = level + 0.3 + wet.sd * 0.09
        if (y > shore) y = shore + (y - shore) * smoothstep(4, SHORE, wet.sd)
      }
    }

    // the level sites (SITE_LEVELS), off the water
    if (!out.water) {
      for (const l of levels) {
        const dx = x - l.x
        const dz = z - l.z
        if (Math.abs(dx) > l.reach || Math.abs(dz) > l.reach) continue
        const u = dx * l.cos - dz * l.sin
        const v = dx * l.sin + dz * l.cos
        const eu = u < l.u0 ? l.u0 - u : u > l.u1 ? u - l.u1 : 0
        const ev = v < l.v0 ? l.v0 - v : v > l.v1 ? v - l.v1 : 0
        let k = 1
        if (eu > 0 || ev > 0) {
          // each axis eases over its own side's width, so where one side is capped and its neighbour is not,
          // the land still runs on without a step at the rectangle's corner line
          const w = BATTER + 3 * Math.abs(y - l.y)
          const cu = l.cap && l.cap[u < l.u0 ? '-u' : '+u']
          const cv = l.cap && l.cap[v < l.v0 ? '-v' : '+v']
          const wu = cu !== undefined && cu !== null ? Math.min(w, cu) : w
          const wv = cv !== undefined && cv !== null ? Math.min(w, cv) : w
          k = (1 - smoothstep(0, wu, eu)) * (1 - smoothstep(0, wv, ev))
        }
        if (wet.record) k *= smoothstep(0, 3, wet.sd)
        if (k > 0) y += (l.y - y) * k
      }
    }

    // the road, cut and banked into the land
    const reach = Math.min(30, 6 + 1.2 * Math.abs(y - yRoad))
    let flat = half + FLAT
    let t = 1
    if (bridge && s > west.back - 12 && s < east.back + 12) {
      // At each end of the bridge the approach's fill is as wide as the abutment under the deck's end, so the
      // abutment's back and the deck's fascia are buried in it; seaward of the abutments' faces the land is left alone.
      flat += Math.max(0, ABUTMENT.half + 1.5 - flat) * Math.max(bumpIn(west.back, west.front, 10, s), bumpIn(east.front, east.back, 10, s))
      if (s > west.front - 2 && s < east.front + 2) t = 1 - smoothstep(west.front - 2, west.front, s) * (1 - smoothstep(east.front, east.front + 2, s))
    }
    t *= 1 - smoothstep(flat, flat + reach, d)
    y += (yRoad - y) * t
    const yMain = y

    // the side roads, flattened the same way
    out.spur = null
    const within = cell * Math.SQRT2
    const hit = spurLines.length ? spurAt(x, z, within, yRoad) : null
    // The main road keeps only its own strip (out to its verge), so a side road's own flat wins on the
    // main road's banks; inside the Capitol's plaza, where the road stops, the plaza wins outright.
    const pastEnd = Boolean(hit && hit.line.disc && s > hit.line.disc.end)
    const own = pastEnd ? 0 : 1 - smoothstep(half, half + FLAT, d)
    if (hit) {
      const edge = hit.half + 1.5 + VERGE
      const k = (1 - smoothstep(edge, edge + Math.min(24, 6 + 1.2 * Math.abs(y - hit.y)), hit.d)) * (1 - own)
      y += (hit.y - y) * k
      if (k > 0.5) out.spur = hit.line
    }
    // round a junction (its kerb returns and their footpaths) the land lies at the road's surface there
    const zone = mouths.length ? mouthZone(x, z, near.offset, within) : 0
    const zoneY = zone > 0 ? (hit && hit.line === zoneHit.line ? hit.y : yRoad) : 0
    if (zone > 0) y += (zoneY - y) * zone * (1 - own)

    // under a model's floor the land keeps to the road's level there, lower still where no road runs
    for (const f of floors) {
      const dx = x - f.x
      const dz = z - f.z
      const u = dx * f.cos - dz * f.sin
      const v = dx * f.sin + dz * f.cos
      const m = 0.5 + within
      if (Math.abs(u) < f.u + m && v > f.v0 - m && v < f.v1 + m) y = Math.min(y, f.y - 0.12 * (1 - own) - (cell >= 8 ? 0.05 : 0))
    }

    // A grid's vertex whose triangles reach a road's outer edge stays at or under that road, so they never
    // rise through it (the far grids a little lower still: only seen from afar). The triangles round a vertex
    // (cells split from (x+1, z) to (x, z+1)) reach a cell toward the road along an axis, more or less across.
    if (cell > 0) {
      const far = cell >= 8
      const sink = far ? 0.05 : 0
      const before = y
      let main = false
      // (the far grids leave the cut's bore to the hill over it)
      if (d < half + within && !pastEnd && !(far && tunnel && s > tunnel.from && s < tunnel.to)) {
        const h = road.headingAt(s)
        const across = cell * Math.max(Math.abs(Math.cos(h)), Math.abs(Math.sin(h)), Math.abs(Math.cos(h) + Math.sin(h)))
        main = d < half + across + 0.5
      }
      if (main) {
        // where its triangles carry the main road's footpath the main road wins: a side road may lift the land
        // there (onto its own flat) but never pull it lower than the main road left it
        y = Math.min(Math.max(y, yMain), yRoad - sink)
      } else if (hit && hit.d < hit.half + 1.5 + within) {
        // under a side road's own band the land keeps to that road (it carries the car), whatever lies near
        const low = hit.d <= hit.half + 1.5 ? Math.max(hit.low, hit.y - 0.02) : hit.low
        // where it bends more than a grid's flat triangles do (held to the main road's grade in its first PIN
        // metres, or steep), the land keeps a little lower, so they never show through it
        let slack = 0
        if (!hit.line.disc) {
          const { pw, ys, arc } = hit.line
          const j = Math.min(pw.length - 1, hit.i + 1)
          const grade = Math.abs(ys[j] - ys[hit.i]) / Math.max(0.5, arc[j] - arc[hit.i])
          slack = 0.015 * (1 - (pw[hit.i] + (pw[j] - pw[hit.i]) * (hit.u || 0))) + 0.025 * Math.min(1, grade / 0.08)
          // under the carriageway and its kerbs; it fades out over the footpath, whose outer edge keeps to the land
          slack *= 1 - smoothstep(hit.half + 0.35, hit.half + 1.5, hit.d)
        }
        y = Math.min(y, low - sink - slack)
      } else if (zoneHit.core) {
        // and under a junction's kerb returns and footpaths
        y = Math.min(y, zoneY - sink)
      }
      // a far grid never lowers a hillside by more than a metre: from afar a buried verge reads better than a scar
      if (far) y = Math.max(y, before - 1)
    }

    out.y = y
    out.s = s
    out.offset = near.offset
    out.distance = near.distance
    out.yRoad = yRoad
    out.road = t
    out.half = half
    return out
  }
  const scratch = {}
  const height = (x, z) => sample(x, z, scratch).y

  // ---- biome and colour
  const segments = layout.segments
  const swatch = [0, 0, 0]
  const mix = (a, b, t, o = swatch) => {
    o[0] = a[0] + (b[0] - a[0]) * t
    o[1] = a[1] + (b[1] - a[1]) * t
    o[2] = a[2] + (b[2] - a[2]) * t
    return o
  }
  const india = [0, 0, 0]
  const usa = [0, 0, 0]

  /**
   * The monuments' gardens (owner's note, 2026-12-13: the Qutub and the Taj stood
   * on bare earth): lawn round the Qutub's court and round the Taj, with a softly
   * wavering edge, and on the Taj's near bank between the road and the river.
   */
  const GARDENS = [['qutub', 26.5, 64], ['taj', 0, 92]]
    .map(([id, r0, r1]) => {
      const site = layout.sites.find(entry => entry.id === id)
      return site ? { x: site.x, z: site.z, r0, r1 } : null
    })
    .filter(Boolean)
  const TAJ_BANK = { from: 1130, to: 1305 }
  /** 0..1: how much of a monument garden's lawn lies at a point. */
  function gardenAt(x, z, s, off, half) {
    let g = 0
    for (const c of GARDENS) {
      const dx = x - c.x
      const dz = z - c.z
      if (Math.abs(dx) > c.r1 + 10 || Math.abs(dz) > c.r1 + 10) continue
      const d = Math.sqrt(dx * dx + dz * dz)
      const edge = c.r1 + noise(x / 17 + 90, z / 17 - 40) * 6
      const t = (1 - smoothstep(edge - 3, edge + 3, d)) * (c.r0 > 0 ? smoothstep(c.r0, c.r0 + 1.5, d) : 1)
      if (t > g) g = t
    }
    if (off > 0 && s > TAJ_BANK.from && s < TAJ_BANK.to) {
      // from the verge to the river (about 35 m out); the Taj's own circle takes the far bank
      const t = smoothstep(TAJ_BANK.from, TAJ_BANK.from + 20, s) * (1 - smoothstep(TAJ_BANK.to - 20, TAJ_BANK.to, s)) * smoothstep(half + 0.5, half + 3, off) * (1 - smoothstep(half + 40, half + 48, off))
      if (t > g) g = t
    }
    return g
  }

  /** Indian ground at a point, written into india; returns the kind. */
  function indianGround(x, z, s, off, half, seg) {
    const d = Math.abs(off)
    const n = noise(x / 23, z / 23)
    // Open land: dust and dry grass in patches.
    // (art pass: the town's dust turns to green scrub and gardens past the first rows, so the land behind is not a bare plain)
    const scrub = smoothstep(-0.3, 0.3, n)
    const town = seg === 'delhi' || seg === 'market'
    const far = smoothstep(35, 90, d)
    const green = town ? 0.35 * scrub + (0.5 + 0.15 * scrub) * far : scrub + (0.45 - 0.45 * scrub) * far
    mix(GROUND.dust, GROUND.bank, green, india)
    let kind = 'dust'
    // Fields laid out along the highway: strips 28 m long, 22 m deep, crops by hash, bunds between;
    // they fade out toward the haze and at both ends of the countryside.
    const fields = d > half + 6 ? (1 - smoothstep(110, 170, d)) * smoothstep(640, 690, s) * (1 - smoothstep(1035, 1080, s)) : 0
    if (fields > 0) {
      const fs = Math.floor(s / 28)
      const fd = Math.floor((d - half - 6) / 22)
      const h = hash2(fs * 2 + (off > 0 ? 1 : 0), fd)
      const crop = h < 0.3 ? GROUND.mustard : h < 0.62 ? GROUND.wheat : h < 0.85 ? GROUND.green : GROUND.fallow
      const u = (s / 28) % 1
      const v = ((d - half - 6) / 22) % 1
      const edge = Math.min(u, 1 - u, v, 1 - v)
      mix(GROUND.bund, crop, smoothstep(0.02, 0.06, edge), swatch)
      mix(india, swatch, fields, india)
      if (fields > 0.5) kind = 'field'
    }
    // Courtyard brick and sandstone paving close to the town streets.
    if ((seg === 'delhi' || seg === 'market') && n > 0.18 && d < 45) {
      mix(india, seg === 'market' ? GROUND.paving : GROUND.court, smoothstep(0.18, 0.35, n) * (1 - smoothstep(30, 45, d)), india)
      kind = seg === 'market' ? 'paving' : 'court'
    }
    const garden = gardenAt(x, z, s, off, half)
    if (garden > 0) {
      mix(india, GROUND.lawn, garden * 0.85, india)
      if (garden > 0.5) kind = 'lawn'
    }
    return kind
  }

  /** American ground at a point, written into usa; returns the kind. */
  function americanGround(x, z, s, d, half, seg) {
    const n = noise(x / 19, z / 19)
    const leaf = smoothstep(0.25, 0.55, noise(x / 9 + 50, z / 9 - 20))
    const walk = d < half + 5
    if ((seg === 'timessquare' && d < half + 24) || (walk && seg === 'newyork')) {
      mix(GROUND.sidewalk, GROUND.setts, smoothstep(-0.2, 0.4, n) * 0.5, usa)
      return 'sidewalk'
    }
    if (seg === 'harbour' && d < half + 18) {
      mix(GROUND.cobble, GROUND.setts, smoothstep(0, 0.6, n) * 0.4, usa)
      return 'cobble'
    }
    if (walk && (seg === 'rowhouses' || seg === 'harbour' || seg === 'campus')) {
      mix(GROUND.brickWalk, GROUND.court, 0.25 + 0.25 * n, usa)
      return 'brick'
    }
    if (walk || (seg === 'mall' && d < half + 12)) {
      mix(seg === 'mall' ? GROUND.gravel : GROUND.sidewalk, GROUND.gravel, 0.3, usa)
      return seg === 'mall' ? 'gravel' : 'sidewalk'
    }
    if (seg === 'parkway' || seg === 'cut') {
      mix(GROUND.lawnAutumn, GROUND.forest, smoothstep(-0.2, 0.5, n), usa)
      mix(usa, GROUND.russet, leaf * 0.2, usa)
      return 'lawn'
    }
    mix(GROUND.lawn, GROUND.lawnAutumn, smoothstep(-0.3, 0.5, n), usa)
    // (art pass: leaf litter is a hint at the kerbs, not brown blotches on the lawn)
    mix(usa, GROUND.leaves, leaf * (seg === 'rowhouses' || seg === 'campus' ? 0.25 : 0.1), usa)
    return 'lawn'
  }

  const biomeOut = { w: 0, kind: 'dust', india: 'dust', us: 'lawn' }
  /** Which ground lies at a point (near: a sample() result for it). */
  function biome(x, z, nearInfo = sample(x, z, {}), out = biomeOut) {
    const s = nearInfo.s
    const d = Math.abs(nearInfo.offset)
    const seg = segments[road.segmentIndexAt(s)].id
    // The ground's own bent boundary (the same amplitude and scale as route.sEff, without its nearest-point search).
    const sEff = s + layout.blend.noise.amplitude * noise(x / layout.blend.noise.scale + 300, z / layout.blend.noise.scale + 300)
    out.w = smoothstep(GROUND_A, GROUND_B, sEff)
    out.india = indianGround(x, z, s, nearInfo.offset, nearInfo.half, seg)
    out.us = americanGround(x, z, s, d, nearInfo.half, seg)
    out.kind = nearInfo.water ? 'water' : nearInfo.sd < 4 ? 'sand' : out.w < 0.5 ? out.india : out.us
    return out
  }

  /** Vertex colour of the land (linear RGB). */
  function colour(x, z, y, slope, nearInfo, out) {
    const b = biome(x, z, nearInfo)
    const c = mix(india, usa, b.w)
    // shores, beds and steep banks
    if (nearInfo.water) mix(GROUND.bed, GROUND.sand, smoothstep(-6, 0, nearInfo.sd), c)
    else if (nearInfo.sd < 6) mix(GROUND.sand, c, smoothstep(1.5, 6, nearInfo.sd), c)
    if (slope > 0.35) mix(c, GROUND.earth, smoothstep(0.35, 0.8, slope) * 0.8, c)
    // the footpath strip beside the road reads as one band
    if (Math.abs(nearInfo.offset) < nearInfo.half + 0.5 && !nearInfo.water) mix(c, b.w < 0.5 ? GROUND.dustShoulder : GROUND.sidewalk, 0.6, c)
    // a little value jitter so no stretch looks stamped
    const j = 1 + (hash2(Math.round(x * 0.5), Math.round(z * 0.5)) - 0.5) * 0.06
    out.r = c[0] * j
    out.g = c[1] * j
    out.b = c[2] * j
    return out
  }

  // ---- side roads (spurs with points; the plaza at the Capitol's loop): smoothed and resampled every 2 m,
  // heights from the land along them, then smoothed again so they never kink, and pinned to
  // the road's own height where they leave it (easing into their own line over PIN metres beyond its footpath).
  const SPURS = ['qutub-court', 'delhi-ring', 'village-track', 'indiagate-avenue', 'timessquare-loop', 'quad-loop', 'pentagon-overlook', 'monument-loop', 'capitol-loop']
  const spurLines = []
  const spurHit = { line: null, d: Infinity, y: 0, half: 0, i: 0, u: 0, arc: 0, low: 0 }
  let reachD2 = new Float32Array(256)
  const pinAt = {}
  /**
   * A side road's surface (under its ribbon) at a point of its sample i + u, where the main road's own
   * surface at that point is yP: near the main road it is the road's (so a mouth follows the road's grade
   * across its width), easing into the side road's own smoothed line as its centre leaves the road.
   */
  function spurHeight(line, i, u, yP) {
    const j = Math.min(line.raw.length - 1, i + 1)
    const raw = line.raw[i] + (line.raw[j] - line.raw[i]) * u
    const w = line.pw[i] + (line.pw[j] - line.pw[i]) * u
    return yP + (raw - yP) * w
  }

  // ---- the junctions: every side road starts (or ends) on the main carriageway's edge
  /** Kerb return radius round a junction's corners. */
  const RETURN = 3.5
  /** The mouths (roadmesh.js builds the junctions from them; the land round them lies at the road's surface). */
  const mouths = []
  const zoneHit = { line: null, core: false, mouth: null }
  /** 0..1: how much a point lies in a junction's own ground (its corners and their footpaths, on its side of the road). */
  function mouthZone(x, z, offset, within) {
    zoneHit.line = null
    zoneHit.core = false
    zoneHit.mouth = null
    let best = 0
    for (const m of mouths) {
      const dx = x - m.x
      const dz = z - m.z
      const r = m.zone + 6
      if (dx > r || dx < -r || dz > r || dz < -r || offset * m.side <= 0) continue
      const d = Math.sqrt(dx * dx + dz * dz)
      const w = 1 - smoothstep(m.zone, m.zone + 6, d)
      if (w > best) {
        best = w
        zoneHit.line = m.line
        zoneHit.mouth = m
        zoneHit.core = d < m.zone + within
      }
    }
    return best
  }
  /** Distance from a point to the main carriageway's edge (negative on the carriageway). */
  const edgeOf = (x, z) => road.nearest(x, z, pinAt).distance - road.widthAt(pinAt.s) / 2
  /**
   * A side road's line cut where it meets the main road, so that it starts (and ends) on the main
   * carriageway's edge; a loop that crosses the road keeps its longest stretch, on one side (the monument
   * loop is a D on the monument's side). Returns { xs, zs, closed, ends } (ends: which of 0, 1 are mouths).
   */
  function meetRoad(xs, zs, closed) {
    const m = closed ? xs.length - 1 : xs.length
    const e = new Float32Array(m)
    for (let i = 0; i < m; i++) e[i] = edgeOf(xs[i], zs[i])
    if (!e.some(v => v <= 0)) return { xs, zs, closed, ends: [] }
    let best = null
    const k0 = closed ? e.findIndex(v => v <= 0) : 0
    for (let i = 0; i < m; ) {
      const a = (k0 + i) % m
      if (e[a] <= 0 || (!closed && k0 + i >= m)) {
        i++
        continue
      }
      let len = 0
      while (i + len < m && e[(k0 + i + len) % m] > 0) len++
      if (!best || len > best.len) best = { from: (k0 + i) % m, len }
      i += len
    }
    if (!best) return { xs: [], zs: [], closed: false, ends: [] }
    const at = k => ((best.from + k) % m + m) % m
    const startIn = closed || best.from > 0
    const endIn = closed || best.from + best.len < m
    /** The point on the carriageway's edge between sample a (on it) and sample b (off it). */
    const crossing = (a, b) => {
      let lo = 0
      let hi = 1
      for (let it = 0; it < 16; it++) {
        const t = (lo + hi) / 2
        if (edgeOf(xs[a] + (xs[b] - xs[a]) * t, zs[a] + (zs[b] - zs[a]) * t) > 0) hi = t
        else lo = t
      }
      return [xs[a] + (xs[b] - xs[a]) * hi, zs[a] + (zs[b] - zs[a]) * hi]
    }
    const head = startIn ? crossing(at(-1), at(0)) : null
    const tail = endIn ? crossing(at(best.len), at(best.len - 1)) : null
    const X = []
    const Z = []
    if (head) {
      X.push(head[0])
      Z.push(head[1])
    }
    for (let k = 0; k < best.len; k++) {
      const i = at(k)
      // no sliver of a segment next to a cut
      if (head && Math.hypot(xs[i] - head[0], zs[i] - head[1]) < 0.6) continue
      if (tail && Math.hypot(xs[i] - tail[0], zs[i] - tail[1]) < 0.6) continue
      X.push(xs[i])
      Z.push(zs[i])
    }
    if (tail) {
      X.push(tail[0])
      Z.push(tail[1])
    }
    const ends = []
    if (startIn) ends.push(0)
    if (endIn) ends.push(1)
    return { xs: X, zs: Z, closed: false, ends }
  }
  /** The right-hand normal of a line at its sample i (central differences). */
  function lineNormal(xs, zs, i) {
    const n = xs.length
    const a = Math.max(0, i - 1)
    const b = Math.min(n - 1, i + 1)
    const dx = xs[b] - xs[a]
    const dz = zs[b] - zs[a]
    const l = Math.hypot(dx, dz) || 1
    return [-dz / l, dx / l]
  }
  /**
   * The point at arc length A along a line (straight on beyond its ends), o metres to its right, with its
   * segment i and u: the side road exactly as roadmesh.js draws it (each band's edge runs straight between
   * the samples' offset points).
   */
  function linePoint(xs, zs, arc, A, o, out = {}) {
    const n = xs.length
    let i = 0
    if (A >= arc[n - 1]) i = n - 2
    else if (A > 0) {
      let lo = 0
      let hi = n - 1
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (arc[mid] <= A) lo = mid
        else hi = mid
      }
      i = lo
    }
    const u = (A - arc[i]) / (arc[i + 1] - arc[i] || 1)
    const [r0x, r0z] = lineNormal(xs, zs, i)
    const [r1x, r1z] = lineNormal(xs, zs, i + 1)
    out.x = xs[i] + r0x * o + (xs[i + 1] + r1x * o - xs[i] - r0x * o) * u
    out.z = zs[i] + r0z * o + (zs[i + 1] + r1z * o - zs[i] - r0z * o) * u
    out.i = i
    out.u = Math.min(1, Math.max(0, u))
    return out
  }
  const arcOf = (xs, zs) => {
    const arc = new Float32Array(xs.length)
    for (let i = 1; i < xs.length; i++) arc[i] = arc[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1])
    return arc
  }
  /**
   * A junction's shape, where a side road (half width a) meets the main carriageway's edge at its start
   * (end 0) or its end (end 1). For each corner (k -1 on its left, 1 on its right, looking away from the
   * road): V, where its drawn edge crosses the main carriageway's edge (aV metres along it from the mouth),
   * and the kerb return of radius R from T0 on the main edge to T1 on its edge, each L from V
   * (L = R / tan(corner / 2)), T1 aT1 = aV + L along it. The main road's kerb opens from lo to hi.
   */
  function mouthShape(xs, zs, end, a, R = RETURN) {
    const n = xs.length
    const arc = arcOf(xs, zs)
    const total = arc[n - 1]
    const at = d => (end ? total - d : d)
    const px = xs[end ? n - 1 : 0]
    const pz = zs[end ? n - 1 : 0]
    road.nearest(px, pz, pinAt)
    const s = pinAt.s
    const side = pinAt.offset >= 0 ? 1 : -1
    const e = {}
    linePoint(xs, zs, arc, at(3), 0, e)
    let ux = e.x - px
    let uz = e.z - pz
    const ul = Math.hypot(ux, uz) || 1
    ux /= ul
    uz /= ul
    const corners = []
    for (const k of [-1, 1]) {
      const o = (end ? -k : k) * a
      const out = d => {
        linePoint(xs, zs, arc, at(d), o, e)
        return edgeOf(e.x, e.z)
      }
      // V: coming in from beyond the mouth, the first step onto the carriageway, then halving
      let hi = 12
      while (hi > -12 && out(hi - 0.25) > 0) hi -= 0.25
      let lo = hi - 0.25
      if (hi <= -12) lo = hi = 0
      for (let it = 0; it < 30 && hi - lo > 1e-4; it++) {
        const mid = (lo + hi) / 2
        if (out(mid) > 0) hi = mid
        else lo = mid
      }
      const aV = hi
      linePoint(xs, zs, arc, at(aV), o, e)
      const V = [e.x, e.z]
      road.nearest(V[0], V[1], pinAt)
      const sv = pinAt.s
      // the corner lies between the main edge running on away from the side road and the side road's edge
      const away = Math.sign(sv - s) || k
      linePoint(xs, zs, arc, at(aV + 1), o, e)
      let ex = e.x - V[0]
      let ez = e.z - V[1]
      const el = Math.hypot(ex, ez) || 1
      ex /= el
      ez /= el
      const h = road.headingAt(sv)
      const phi = Math.acos(Math.max(-1, Math.min(1, away * (Math.sin(h) * ex + Math.cos(h) * ez))))
      const L = Math.min(9, R / Math.tan(Math.max(0.2, phi) / 2))
      const sT0 = sv + away * L
      const T0 = road.poseAt(sT0, side * road.widthAt(sT0) / 2)
      linePoint(xs, zs, arc, at(aV + L), o, e)
      corners.push({ k, away, phi, L, sv, sT0, V, T0: [T0.x, T0.z], T1: [e.x, e.z], aV, aT1: aV + L })
    }
    const lo = Math.min(corners[0].sT0, corners[1].sT0)
    const hi = Math.max(corners[0].sT0, corners[1].sT0)
    let zone = 0
    for (const c of corners) {
      zone = Math.max(zone, Math.hypot(c.T0[0] - px, c.T0[1] - pz), Math.hypot(c.T1[0] - px, c.T1[1] - pz), Math.hypot(c.V[0] - px, c.V[1] - pz) + c.L)
    }
    return { end, s, side, x: px, z: pz, u: [ux, uz], a, R, corners, lo, hi, zone: zone + SHOULDER }
  }
  /**
   * A line cut to the road (meetRoad) with its junctions' shapes. Two junctions of one line that would share
   * a stretch of kerb (the quad loop's two arms leave the road from one point) are eased apart along the
   * road first: each arm, as laid out, slides along the road up to where it leaves the carriageway and bends
   * back into its own course over the next 20 m, until a metre and a half of kerb stands between them.
   */
  function cutToRoad(xs, zs, closed, a) {
    let cut = meetRoad(xs, zs, closed)
    let shapes = cut.ends.map(end => mouthShape(cut.xs, cut.zs, end, a))
    for (let pass = 0; pass < 6 && shapes.length === 2; pass++) {
      const [p, q] = shapes[0].s < shapes[1].s ? shapes : [shapes[1], shapes[0]]
      if (p.side !== q.side || p.hi + 1 <= q.lo) break
      const need = (p.hi + 1 - q.lo) / 2 + 0.25
      const n = xs.length
      for (const [m, shift] of [[p, -need], [q, need]]) {
        const h = road.headingAt(m.s)
        // along the arm from its own end of the line, as laid out; the cut lies where it is nearest the mouth
        const order = m.end ? [...Array(n).keys()].reverse() : [...Array(n).keys()]
        let run = 0
        let at = 0
        let best = Infinity
        const runs = []
        for (let k = 0; k < n; k++) {
          const i = order[k]
          if (k > 0) run += Math.hypot(xs[i] - xs[order[k - 1]], zs[i] - zs[order[k - 1]])
          runs.push(run)
          const d = Math.hypot(xs[i] - m.x, zs[i] - m.z)
          if (d < best && run < 40) {
            best = d
            at = run
          }
        }
        for (let k = 0; k < n && runs[k] < at + 20; k++) {
          const w = shift * (1 - smoothstep(at, at + 20, runs[k]))
          xs[order[k]] += Math.sin(h) * w
          zs[order[k]] += Math.cos(h) * w
        }
      }
      cut = meetRoad(xs, zs, closed)
      shapes = cut.ends.map(end => mouthShape(cut.xs, cut.zs, end, a))
    }
    return { ...cut, shapes }
  }
  /**
   * The side road nearest a point (null beyond 30 m): its line, distance, height there and half width.
   * With `reach` (a grid's cell diagonal), `low` is what a grid's vertex there may stand at, so that the
   * ribbons its triangles carry are neither covered nor left in the air: the nearest ribbon's height, pulled
   * toward any lower ribbon within reach (a loop's other arm, a neighbour; not the nearest one's own stretch,
   * the unbroken run of it within reach, so a corner's far side counts as its own) as far as the two lie
   * from the vertex warrant: all the way when the vertex is a reach or more from its own ribbon, not at all
   * when the other is a reach away. A triangle spanning the two then errs by about as much on either side.
   */
  function spurAt(x, z, reach = 0, yP = null) {
    spurHit.line = null
    spurHit.d = Infinity
    for (const line of spurLines) {
      if (x < line.x0 || x > line.x1 || z < line.z0 || z > line.z1) continue
      if (line.disc) {
        const d = Math.max(0, Math.hypot(x - line.disc.cx, z - line.disc.cz) - line.disc.r + line.half + 1.5)
        if (d < spurHit.d) {
          spurHit.d = d
          spurHit.y = line.disc.y
          spurHit.half = line.half
          spurHit.line = line
          spurHit.i = 0
          spurHit.arc = 0
        }
        continue
      }
      const { xs, zs, ys } = line
      for (let i = 0; i < xs.length - 1; i++) {
        const ax = xs[i], az = zs[i]
        const dx = xs[i + 1] - ax, dz = zs[i + 1] - az
        const l2 = dx * dx + dz * dz || 1
        const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2))
        const ex = ax + dx * u - x, ez = az + dz * u - z
        const d = Math.sqrt(ex * ex + ez * ez)
        if (d < spurHit.d) {
          spurHit.d = d
          spurHit.y = ys[i] + (ys[i + 1] - ys[i]) * u
          spurHit.half = line.half
          spurHit.line = line
          spurHit.i = i
          spurHit.u = u
          spurHit.arc = line.arc[i] + (line.arc[i + 1] - line.arc[i]) * u
        }
      }
    }
    // near the main road a side road takes the road's own height at the point, not at its centre line:
    // its mouth is warped to the road's grade and eases into its own line (spurHeight)
    if (spurHit.line && !spurHit.line.disc) {
      if (yP === null) yP = road.heightAt(road.nearest(x, z, pinAt).s)
      spurHit.y = spurHeight(spurHit.line, spurHit.i, spurHit.u, yP)
    }
    spurHit.low = spurHit.y
    if (reach > 0 && spurHit.line) {
      for (const line of spurLines) {
        if (x < line.x0 || x > line.x1 || z < line.z0 || z > line.z1) continue
        const near = line.half + 1.5 + reach
        if (line.disc) {
          if (line !== spurHit.line) share(line.disc.y, Math.hypot(x - line.disc.cx, z - line.disc.cz) - line.disc.r, reach)
          continue
        }
        const { xs, zs, ys } = line
        const m = xs.length - 1
        const near2 = near * near
        if (reachD2.length < m) reachD2 = new Float32Array(m)
        for (let i = 0; i < m; i++) {
          const ax = xs[i], az = zs[i]
          const dx = xs[i + 1] - ax, dz = zs[i + 1] - az
          const l2 = dx * dx + dz * dz || 1
          const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2))
          const ex = ax + dx * u - x, ez = az + dz * u - z
          reachD2[i] = ex * ex + ez * ez
        }
        // the nearest one's own stretch: the segments within reach either side of the nearest, unbroken
        // (round the join on a closed line)
        let lo = m, hi = -1
        if (line === spurHit.line && reachD2[spurHit.i] < near2) {
          lo = hi = spurHit.i
          for (let k = 1; k < m && reachD2[(spurHit.i + k) % m] < near2; k++) {
            if (!line.closed && spurHit.i + k >= m) break
            hi = spurHit.i + k
          }
          for (let k = 1; k < m && reachD2[(spurHit.i - k + m) % m] < near2; k++) {
            if (!line.closed && spurHit.i - k < 0) break
            lo = spurHit.i - k
          }
        }
        for (let i = 0; i < m; i++) {
          if (reachD2[i] >= near2) continue
          if ((i >= lo && i <= hi) || i + m <= hi || i - m >= lo) continue
          const ax = xs[i], az = zs[i]
          const dx = xs[i + 1] - ax, dz = zs[i + 1] - az
          const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
          share(ys[i] + (ys[i + 1] - ys[i]) * u, Math.sqrt(reachD2[i]) - line.half - 1.5, reach)
        }
      }
    }
    return spurHit.line && spurHit.d < spurHit.half + 30 ? spurHit : null
  }
  /** Lower spurHit.low toward a ribbon at height yo whose band lies `a` metres off (see spurAt). */
  function share(yo, a, reach) {
    if (yo >= spurHit.y || a >= reach) return
    const own = 1 - Math.min(1, Math.max(0, spurHit.d - spurHit.half - 1.5) / reach)
    const other = 1 - Math.max(0, a) / reach
    const y = yo + ((spurHit.y - yo) * own) / (own + other)
    if (y < spurHit.low) spurHit.low = y
  }
  const pin = {}
  const found = []
  for (const spur of layout.spurs) {
    if (!SPURS.includes(spur.id) || !spur.points) continue
    let closed = spur.id.endsWith('loop') && spur.points.length > 8
    // Four passes round every corner wider than the ribbon is wide (the tightest were 3 m against bands
    // 4.25 m out, so the bands folded over themselves); then evenly every 2 m of its length.
    const pts = chaikin(spur.points.map(p => [p[0], p[1]]), closed, 4)
    const along = [0]
    for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    const total = along[along.length - 1]
    const count = Math.max(1, Math.round(total / 2))
    let xs = [], zs = []
    for (let k = 0, j = 0; k <= count; k++) {
      const at = (total * k) / count
      while (j < pts.length - 2 && along[j + 1] < at) j++
      const u = Math.min(1, (at - along[j]) / (along[j + 1] - along[j] || 1))
      xs.push(pts[j][0] + (pts[j + 1][0] - pts[j][0]) * u)
      zs.push(pts[j][1] + (pts[j + 1][1] - pts[j][1]) * u)
    }
    // The Capitol's turn-round loop is a round paved plaza, level with the road where the road meets its
    // asphalt ring (route.js runs the road level from the plaza's rim).
    let disc = null
    let shapes = []
    if (spur.id === 'capitol-loop') {
      const cx = spur.points.reduce((a, p) => a + p[0], 0) / spur.points.length
      const cz = spur.points.reduce((a, p) => a + p[1], 0) / spur.points.length
      const r = Math.hypot(spur.points[0][0] - cx, spur.points[0][1] - cz) + spur.width / 2 + 1.5
      const end = road.length - r + PLAZA_ENTRY
      disc = { cx, cz, r, end, y: road.heightAt(end) }
    } else {
      // cut where it meets the main road; its mouths, eased apart where two would share a kerb
      const cut = cutToRoad(xs, zs, closed, spur.width / 2)
      if (cut.xs.length < 2) continue
      xs = cut.xs
      zs = cut.zs
      closed = cut.closed
      shapes = cut.shapes
    }
    // Heights: the land along it, smoothed (raw); pinned to the main road's height where it leaves it,
    // easing into the raw line over PIN metres beyond the footpath (pw, spurHeight()).
    const raw = Float32Array.from(xs, (x, i) => sample(x, zs[i], {}).y)
    boxSmooth(raw, 6)
    const pw = new Float32Array(xs.length)
    const ys = new Float32Array(xs.length)
    for (let i = 0; i < ys.length; i++) {
      road.nearest(xs[i], zs[i], pin)
      const yRoad = road.heightAt(pin.s)
      pw[i] = smoothstep(0, PIN, pin.distance - (road.widthAt(pin.s) / 2 + SHOULDER))
      ys[i] = yRoad + (raw[i] - yRoad) * pw[i]
    }
    if (disc) {
      ys.fill(disc.y)
      raw.fill(disc.y)
      pw.fill(1)
    }
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (let i = 0; i < xs.length; i++) {
      x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); z0 = Math.min(z0, zs[i]); z1 = Math.max(z1, zs[i])
    }
    const M = 30
    const arc = new Float32Array(xs.length)
    for (let i = 1; i < xs.length; i++) arc[i] = arc[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1])
    const line = { id: spur.id, disc, name: spur.name, width: spur.width, half: spur.width / 2, closed, xs: Float32Array.from(xs), zs: Float32Array.from(zs), ys, raw, pw, arc, x0: x0 - M, z0: z0 - M, x1: x1 + M, z1: z1 + M, from: spur.from, mouths: [] }
    spurLines.push(line)
    for (const shape of shapes) {
      const m = { id: `${spur.id}:${shape.end ? 'end' : 'start'}`, line, ...shape }
      line.mouths.push(m)
      found.push(m)
    }
  }
  // the land round the junctions follows them once every line is laid (so no line's heights read another's mouths)
  mouths.push(...found)

  /** A side road's point at arc A, o metres to its right, as drawn (see linePoint). */
  const sidePoint = (line, A, o, out = {}) => linePoint(line.xs, line.zs, line.arc, A, o, out)

  return { sample, height, colour, biome, waterAt, levelAt, pools, noise, spurs: spurLines, spurAt, spurHeight, sidePoint, mouths, floors, GROUND_A, GROUND_B }
}

/** Corner cutting: each pass replaces every corner by two points at a quarter and three quarters. */
function chaikin(points, closed, passes) {
  let pts = points
  for (let p = 0; p < passes; p++) {
    const next = closed ? [] : [pts[0]]
    const n = closed ? pts.length : pts.length - 1
    for (let i = 0; i < n; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75])
    }
    if (closed) next.push(next[0])
    else next.push(pts[pts.length - 1])
    pts = next
  }
  return pts
}

/** In-place box filter of radius r, two passes, ends clamped. */
function boxSmooth(values, r) {
  const n = values.length
  const tmp = new Float32Array(n)
  for (let pass = 0; pass < 2; pass++) {
    let sum = 0
    for (let j = -r; j <= r; j++) sum += values[Math.min(n - 1, Math.max(0, j))]
    for (let i = 0; i < n; i++) {
      tmp[i] = sum / (2 * r + 1)
      sum += values[Math.min(n - 1, i + r + 1)] - values[Math.max(0, i - r)]
    }
    values.set(tmp)
  }
}

/** Signed distance from a point to a polygon's outline: negative inside. */
export function signedDistance(polygon, x, z) {
  let best = Infinity
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const ax = polygon[j][0], az = polygon[j][1]
    const bx = polygon[i][0], bz = polygon[i][1]
    if (bz > z !== az > z && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside
    const dx = bx - ax, dz = bz - az
    const l2 = dx * dx + dz * dz || 1
    const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2))
    const ex = ax + dx * u - x, ez = az + dz * u - z
    const d2 = ex * ex + ez * ez
    if (d2 < best) best = d2
  }
  const d = Math.sqrt(best)
  return inside ? -d : d
}
