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
 * createGround(layout, road, seed) -> {
 *   sample(x, z, out)  -> out { y, s, offset, distance, yRoad, road (0..1 road weight), water (record|null), sd }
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
const STRETCH = 1500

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
  const count = road.count
  const step = road.step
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
   */
  function sample(x, z, out = {}, coarse = false) {
    if (coarse) nearestCoarse(x, z, near)
    else road.nearest(x, z, near)
    const s = near.s
    const d = Math.abs(near.offset)
    const yRoad = road.heightAt(s)
    const half = road.widthAt(s) / 2 + SHOULDER

    // natural land: rolling near, hills far
    const grow = smoothstep(half + 1, half + 45, d)
    let y = yRoad + grow * at(amp, s) * 2 * fbm(x / 70, z / 70)
    y += smoothstep(70, 280, d) * at(hills, s) * (0.55 + 0.45 * noise(x / 230 + 40, z / 230 - 12))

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

    // the road, cut and banked into the land
    const reach = Math.min(30, 6 + 1.2 * Math.abs(y - yRoad))
    let t = 1 - smoothstep(half + FLAT, half + FLAT + reach, d)
    if (bridge && s > bridge.from && s < bridge.to) t *= 1 - smoothstep(bridge.from, bridge.from + 10, s) * (1 - smoothstep(bridge.to - 10, bridge.to, s))
    y += (yRoad - y) * t

    // the side roads, flattened the same way
    out.spur = null
    if (spurLines.length) {
      const hit = spurAt(x, z)
      if (hit) {
        // the main road keeps its own strip, except inside the Capitol's plaza, where the road stops
        const mainRoad = hit.line.disc && s > road.length - hit.line.disc.r + 1.5 ? 0 : t
        const k = (1 - smoothstep(hit.half + 1.5, hit.half + 1.5 + Math.min(20, 5 + Math.abs(y - hit.y)), hit.d)) * (1 - mainRoad)
        y += (hit.y - y) * k
        if (k > 0.5) out.spur = hit.line
      }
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

  // ---- side roads (spurs with points; the plaza at the Capitol's loop): resampled every 2 m and
  // smoothed, heights from the land along them, then smoothed again so they never kink.
  const SPURS = ['qutub-court', 'delhi-ring', 'village-track', 'indiagate-avenue', 'timessquare-loop', 'quad-loop', 'pentagon-overlook', 'monument-loop', 'capitol-loop']
  const spurLines = []
  const spurHit = { line: null, d: Infinity, y: 0, half: 0 }
  function spurAt(x, z) {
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
        }
      }
    }
    return spurHit.line && spurHit.d < spurHit.half + 30 ? spurHit : null
  }
  for (const spur of layout.spurs) {
    if (!SPURS.includes(spur.id) || !spur.points) continue
    const closed = spur.id.endsWith('loop') && spur.points.length > 8
    const pts = chaikin(spur.points.map(p => [p[0], p[1]]), closed, 2)
    const xs = [], zs = []
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i]
      const [bx, bz] = pts[i + 1]
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 2))
      for (let k = 0; k < n; k++) {
        xs.push(ax + ((bx - ax) * k) / n)
        zs.push(az + ((bz - az) * k) / n)
      }
    }
    xs.push(pts[pts.length - 1][0])
    zs.push(pts[pts.length - 1][1])
    const ys = Float32Array.from(xs, (x, i) => sample(x, zs[i], {}).y)
    boxSmooth(ys, 6)
    // The Capitol's turn-round loop is a round paved plaza, level with the road where it enters.
    let disc = null
    if (spur.id === 'capitol-loop') {
      const cx = spur.points.reduce((a, p) => a + p[0], 0) / spur.points.length
      const cz = spur.points.reduce((a, p) => a + p[1], 0) / spur.points.length
      const r = Math.hypot(spur.points[0][0] - cx, spur.points[0][1] - cz) + spur.width / 2 + 1.5
      disc = { cx, cz, r, y: road.heightAt(road.length - r) }
      ys.fill(disc.y)
    }
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (let i = 0; i < xs.length; i++) {
      x0 = Math.min(x0, xs[i]); x1 = Math.max(x1, xs[i]); z0 = Math.min(z0, zs[i]); z1 = Math.max(z1, zs[i])
    }
    const M = 30
    spurLines.push({ id: spur.id, disc, name: spur.name, width: spur.width, half: spur.width / 2, closed, xs: Float32Array.from(xs), zs: Float32Array.from(zs), ys, x0: x0 - M, z0: z0 - M, x1: x1 + M, z1: z1 + M, from: spur.from })
  }

  return { sample, height, colour, biome, waterAt, levelAt, pools, noise, spurs: spurLines, spurAt, GROUND_A, GROUND_B }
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
