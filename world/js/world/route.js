/**
 * The road: one shared helper for everything that needs to know where the
 * road is. Pure numbers, no three.js; every other system uses this instead of
 * reading layout.route directly. Also a system (`route`, ctx.route).
 *
 * The spine is a centripetal Catmull-Rom spline through layout.route.points,
 * resampled once at load every STEP metres of arc length (1 m), so every
 * query below is a table lookup or a short local search. Nothing allocates
 * unless you leave out the `out` argument.
 *
 * Conventions (see layout.js): metres, X east, Z south, Y up; heading 0 looks
 * along +Z and grows counter-clockwise, forward = (sin h, cos h); `s` is arc
 * length from the courtyard gate; a signed offset is positive on the RIGHT of
 * the direction of travel, negative on the left; right = (-cos h, sin h).
 *
 * API (getRoute(layout) or ctx.route):
 *   length                         arc length in metres (about 3456)
 *   step, count                    sample spacing (1 m) and number of samples
 *   xs, zs, ys, headings, banks    Float32Array samples at s = i * step (for builders)
 *   sample(s, out?)                { s, x, y, z, heading, tx, tz, bank, width } on the centre line
 *   poseAt(s, offset = 0, out?)    { x, y, z, heading } at a signed offset; y is the road surface at s
 *   pointAt(s, out?)               { x, z }
 *   heightAt(s)                    road surface height (the smoothed profile of 2.2)
 *   headingAt(s), bankAt(s), widthAt(s)   widths ease over 24 m at each change of layout.route.widths
 *   widthTapers                    [{ at, a, b, from, to }] those eases: the table's change at s `at`, run over [a, b]
 *   gradeAt(s)                     rise over run along the road
 *   nearest(x, z, out?)            { s, offset, distance, side: -1|1, x, z } the closest centre-line point
 *   sAt(x, z), offsetAt(x, z)      shorthands of nearest()
 *   sEff(x, z)                     s_nearest + 45 * n(x / 90, z / 90): the blend parameter of 3.1
 *   segmentAt(s)                   the layout.segments record that holds s
 *   segmentIndexAt(s)
 *   districts(s0, s1)              segments overlapping [s0, s1], in order
 *   weights(s, out?)               { light, sky, fog, grade, veg, arch, road, sign, sound, life, glow, finale }
 *                                  0 = India, 1 = USA (glow and finale are 0..1 leans); s may be sEff
 *   fogExtra(s)                    extra fog density from the sea-haze and river-mist bumps
 *   vegBands(s, out?)              { india, coast, usa } species weights of 3.3
 *   trafficSide(s)                 'left' before the Swap, 'right' after
 *   laneOffset(s, forward = true)  signed offset of the lane centre for traffic in (or against) the direction of s
 *   water(x, z)                    the layout.water record a point lies in, or null
 *   onBridge(s)                    the bridge record whose span holds s, or null
 *   inTunnel(s)                    the tunnel record whose span holds s, or null
 *   knots                          [{ index, x, z, sPlan, s }] the control points with their computed s
 */
import { createRng, hashSeed } from '../config.js'

const STEP = 1
const SUBDIVISIONS = 48
const SMOOTH_RADIUS = 12
const BANK_PER_CURVATURE = 3
const BANK_MAX = 0.06
const BUCKET = 16
const DEFAULT_SEED = 20261
/** A change of carriageway width eases over this many metres (a smoothstep), not in one step. */
const WIDTH_TAPER = 24

/**
 * Stretches where the road holds one height, eased into the profile over `ramp` m either side (or [before, after]):
 *  - Times Square: the TimesSquare model's floor plate carries its own street over s 2096-2166, at 4.844
 *    (landmarks.js stands the model 3 cm under this level), so the plate's street is the road surface there
 *    (the land + 3 cm) and meets the road at one height at both ends; the climb to it starts past the
 *    Times Square loop's first mouth (s 2070-2082), so that junction keeps the profile's gentle grade;
 *  - the Capitol's plaza (the capitol-loop spur's disc, ground.js): from 4 m before its rim to the end, at the
 *    height the profile has at the rim, so the road and the plaza's ring meet at one height.
 */
const LEVELS = [{ s0: 2095, s1: 2168, y: 4.814, ramp: [13, 20] }]
const PLAZA_LEVEL = { spur: 'capitol-loop', before: 4, ramp: 24 }
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const linear = (a, b, x) => Math.min(1, Math.max(0, (x - a) / (b - a)))
/** 0 outside [a, b], rising smoothly to 1 at the middle. */
const bump = (a, b, x) => (x <= a || x >= b ? 0 : 0.5 - 0.5 * Math.cos((2 * Math.PI * (x - a)) / (b - a)))

const cache = new WeakMap()

/**
 * The shared road of a layout (built once per layout object).
 * @param {object} layout the plan of layout.js
 * @param {number} [seed] the world seed, for the sEff noise
 */
export function getRoute(layout, seed = DEFAULT_SEED) {
  let road = cache.get(layout)
  if (!road) {
    road = buildRoute(layout, seed)
    cache.set(layout, road)
  }
  return road
}

/** System entry point: ctx.route. */
export async function create(ctx) {
  return getRoute(ctx.layout, ctx.config ? ctx.config.seed : DEFAULT_SEED)
}

// ------------------------------------------------------------- the spline

/** Centripetal Catmull-Rom (alpha 0.5) between p1 and p2, Barry-Goldman form. */
function catmull(p0, p1, p2, p3, u, out) {
  const knot = (a, b) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-4
  const t1 = knot(p0, p1)
  const t2 = t1 + knot(p1, p2)
  const t3 = t2 + knot(p2, p3)
  const t = t1 + (t2 - t1) * u
  for (let k = 0; k < 2; k++) {
    const a1 = ((t1 - t) / t1) * p0[k] + (t / t1) * p1[k]
    const a2 = ((t2 - t) / (t2 - t1)) * p1[k] + ((t - t1) / (t2 - t1)) * p2[k]
    const a3 = ((t3 - t) / (t3 - t2)) * p2[k] + ((t - t2) / (t3 - t2)) * p3[k]
    const b1 = ((t2 - t) / t2) * a1 + (t / t2) * a2
    const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3
    out[k] = ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2
  }
  return out
}

function buildRoute(layout, seed) {
  const control = layout.route.points
  const n = control.length
  const pts = control.map(p => [p[0], p[1]])
  const first = [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]]
  const last = [2 * pts[n - 1][0] - pts[n - 2][0], 2 * pts[n - 1][1] - pts[n - 2][1]]
  const ext = [first, ...pts, last]

  // Dense polyline with cumulative length, and the s of every knot.
  const dense = []
  const knotS = [0]
  let length = 0
  const p = [0, 0]
  dense.push([pts[0][0], pts[0][1], 0])
  for (let i = 0; i < n - 1; i++) {
    for (let j = 1; j <= SUBDIVISIONS; j++) {
      catmull(ext[i], ext[i + 1], ext[i + 2], ext[i + 3], j / SUBDIVISIONS, p)
      const prev = dense[dense.length - 1]
      length += Math.hypot(p[0] - prev[0], p[1] - prev[1])
      dense.push([p[0], p[1], length])
    }
    knotS.push(length)
  }

  // Uniform samples every STEP metres.
  const count = Math.floor(length / STEP) + 1
  const xs = new Float32Array(count)
  const zs = new Float32Array(count)
  let k = 1
  for (let i = 0; i < count; i++) {
    const s = i * STEP
    while (k < dense.length - 1 && dense[k][2] < s) k++
    const a = dense[k - 1]
    const b = dense[k]
    const u = b[2] > a[2] ? (s - a[2]) / (b[2] - a[2]) : 0
    xs[i] = a[0] + (b[0] - a[0]) * u
    zs[i] = a[1] + (b[1] - a[1]) * u
  }

  // The plan's s values (sPlan) map onto the computed s through the knots.
  const planS = control.map(c => c[2])
  const toS = sp => {
    if (sp <= planS[0]) return sp
    for (let i = 1; i < n; i++) {
      if (sp <= planS[i]) return knotS[i - 1] + ((sp - planS[i - 1]) / (planS[i] - planS[i - 1])) * (knotS[i] - knotS[i - 1])
    }
    return knotS[n - 1] + (sp - planS[n - 1])
  }

  // Headings from central differences, unwrapped, then curvature and bank.
  const headings = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 1)
    const b = Math.min(count - 1, i + 1)
    headings[i] = Math.atan2(xs[b] - xs[a], zs[b] - zs[a])
  }
  const unwrapped = new Float64Array(count)
  unwrapped[0] = headings[0]
  for (let i = 1; i < count; i++) {
    let d = headings[i] - headings[i - 1]
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI
    unwrapped[i] = unwrapped[i - 1] + d
  }
  const curvature = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const a = Math.max(0, i - 4)
    const b = Math.min(count - 1, i + 4)
    curvature[i] = (unwrapped[b] - unwrapped[a]) / ((b - a) * STEP)
  }
  const banks = new Float32Array(smooth(curvature.map(c => Math.max(-BANK_MAX, Math.min(BANK_MAX, c * BANK_PER_CURVATURE))), 10, 2))

  // Height profile: linear between the plan's points (moved onto computed s), smoothed.
  const profile = layout.route.heights.map(([sp, y]) => [toS(sp), y])
  const raw = new Float64Array(count)
  let h = 1
  for (let i = 0; i < count; i++) {
    const s = i * STEP
    while (h < profile.length - 1 && profile[h][0] < s) h++
    const a = profile[h - 1]
    const b = profile[h]
    raw[i] = s <= a[0] ? a[1] : s >= b[0] ? b[1] : a[1] + ((b[1] - a[1]) * (s - a[0])) / (b[0] - a[0])
  }
  const ys = new Float32Array(smooth(raw, SMOOTH_RADIUS / STEP, 2))
  const levels = [...LEVELS]
  const loop = (layout.spurs || []).find(spur => spur.id === PLAZA_LEVEL.spur && spur.points && spur.points.length)
  if (loop) {
    // the disc's radius as ground.js draws it: the loop's circle, half its width, and a 1.5 m walk
    const cx = loop.points.reduce((a, q) => a + q[0], 0) / loop.points.length
    const cz = loop.points.reduce((a, q) => a + q[1], 0) / loop.points.length
    const rim = length - (Math.hypot(loop.points[0][0] - cx, loop.points[0][1] - cz) + loop.width / 2 + 1.5)
    const i = Math.min(count - 2, Math.floor(rim / STEP))
    const y = ys[i] + (ys[i + 1] - ys[i]) * (rim / STEP - i)
    levels.push({ s0: rim - PLAZA_LEVEL.before, s1: length + PLAZA_LEVEL.ramp, y, ramp: PLAZA_LEVEL.ramp })
  }
  for (const { s0, s1, y, ramp } of levels) {
    const [r0, r1] = Array.isArray(ramp) ? ramp : [ramp, ramp]
    for (let i = Math.max(0, Math.floor((s0 - r0) / STEP)); i < count && i * STEP <= s1 + r1; i++) {
      const s = i * STEP
      ys[i] += (y - ys[i]) * smoothstep(s0 - r0, s0, s) * (1 - smoothstep(s1, s1 + r1, s))
    }
  }

  return finish({ layout, seed, length, count, xs, zs, ys, headings, banks, knotS, toS })
}

/** Box filter of radius r samples, applied `passes` times, ends clamped. */
function smooth(values, r, passes) {
  let src = Float64Array.from(values)
  const count = src.length
  r = Math.max(1, Math.round(r))
  for (let pass = 0; pass < passes; pass++) {
    const dst = new Float64Array(count)
    for (let i = 0; i < count; i++) {
      let sum = 0
      for (let j = -r; j <= r; j++) sum += src[Math.min(count - 1, Math.max(0, i + j))]
      dst[i] = sum / (2 * r + 1)
    }
    src = dst
  }
  return src
}

// ------------------------------------------------------------- the api

function finish({ layout, seed, length, count, xs, zs, ys, headings, banks, knotS, toS }) {
  const segments = layout.segments
  const widths = layout.route.widths
  const blend = layout.blend
  const swapS = layout.lanes.swapS
  const laneHalf = layout.lanes.offset
  const last = count - 1

  /** Fractional sample index for s, clamped to the road. */
  const index = s => Math.min(last, Math.max(0, s / STEP))
  const lerpAt = (array, s) => {
    const f = index(s)
    const i = Math.min(last - 1, Math.floor(f))
    const u = f - i
    return array[i] + (array[i + 1] - array[i]) * u
  }

  function headingAt(s) {
    const f = index(s)
    const i = Math.min(last - 1, Math.floor(f))
    const u = f - i
    let d = headings[i + 1] - headings[i]
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI
    return headings[i] + d * u
  }
  const heightAt = s => lerpAt(ys, s)
  const bankAt = s => lerpAt(banks, s)
  // Each change in the width table eases over WIDTH_TAPER metres centred on it, so the kerbs, footpaths
  // and lines of every reader run in a taper instead of a 0.75 m jog. A change at a tunnel's mouth
  // tapers outside it: the bore keeps one width. The table's changes must stand at least WIDTH_TAPER
  // apart (the closest stand 154 m apart): two overlapping tapers would jump where the first ends.
  const widthTapers = []
  for (let i = 0; i < widths.length - 1; i++) {
    const at = widths[i].to
    const portal = (layout.tunnels || []).find(t => Math.abs(t.from - at) < 1 || Math.abs(t.to - at) < 1)
    const a = !portal ? at - WIDTH_TAPER / 2 : Math.abs(portal.from - at) < 1 ? at - WIDTH_TAPER : at
    widthTapers.push({ at, a, b: a + WIDTH_TAPER, from: widths[i].width, to: widths[i + 1].width })
  }
  function widthAt(s) {
    for (const t of widthTapers) {
      if (s < t.a) return t.from
      if (s < t.b) return t.from + (t.to - t.from) * smoothstep(t.a, t.b, s)
    }
    return widths[widths.length - 1].width
  }
  const gradeAt = s => (heightAt(Math.min(length, s + 2)) - heightAt(Math.max(0, s - 2))) / 4

  function pointAt(s, out = { x: 0, z: 0 }) {
    out.x = lerpAt(xs, s)
    out.z = lerpAt(zs, s)
    return out
  }

  function sample(s, out = {}) {
    const clamped = Math.min(length, Math.max(0, s))
    out.s = clamped
    out.x = lerpAt(xs, clamped)
    out.z = lerpAt(zs, clamped)
    out.y = heightAt(clamped)
    out.heading = headingAt(clamped)
    out.tx = Math.sin(out.heading)
    out.tz = Math.cos(out.heading)
    out.bank = bankAt(clamped)
    out.width = widthAt(clamped)
    return out
  }

  function poseAt(s, offset = 0, out = {}) {
    const clamped = Math.min(length, Math.max(0, s))
    const heading = headingAt(clamped)
    // right = (-cos h, sin h)
    out.x = lerpAt(xs, clamped) - Math.cos(heading) * offset
    out.z = lerpAt(zs, clamped) + Math.sin(heading) * offset
    out.y = heightAt(clamped)
    out.heading = heading
    return out
  }

  // nearest(): every 16 m cell keeps, once asked, the few samples that can be
  // nearest to any point inside it (those within dmin + 2 half-diagonals of its centre).
  const cells = new Map()
  const HALF_DIAG = (BUCKET * Math.SQRT2) / 2
  function candidates(bx, bz) {
    const k = bx * 100003 + bz
    let list = cells.get(k)
    if (list) return list
    const cx = (bx + 0.5) * BUCKET
    const cz = (bz + 0.5) * BUCKET
    let dmin = Infinity
    for (let i = 0; i < count; i++) dmin = Math.min(dmin, (xs[i] - cx) ** 2 + (zs[i] - cz) ** 2)
    const limit = (Math.sqrt(dmin) + 2 * HALF_DIAG) ** 2
    const picked = []
    for (let i = 0; i < count; i++) if ((xs[i] - cx) ** 2 + (zs[i] - cz) ** 2 <= limit) picked.push(i)
    list = Int32Array.from(picked)
    cells.set(k, list)
    return list
  }

  function nearestSample(x, z) {
    const list = candidates(Math.floor(x / BUCKET), Math.floor(z / BUCKET))
    let best = list[0]
    let bestD = Infinity
    for (let j = 0; j < list.length; j++) {
      const i = list[j]
      const d = (xs[i] - x) ** 2 + (zs[i] - z) ** 2
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }

  function nearest(x, z, out = {}) {
    const i = nearestSample(x, z)
    // Refine on the two neighbouring pieces of the polyline.
    let bestS = i * STEP
    let bestD = Infinity
    let fx = xs[i]
    let fz = zs[i]
    for (const j of [i - 1, i]) {
      if (j < 0 || j >= last) continue
      const ax = xs[j]
      const az = zs[j]
      const dx = xs[j + 1] - ax
      const dz = zs[j + 1] - az
      const l2 = dx * dx + dz * dz || 1
      const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2))
      const px = ax + dx * u
      const pz = az + dz * u
      const d = (x - px) ** 2 + (z - pz) ** 2
      if (d < bestD) {
        bestD = d
        bestS = (j + u) * STEP
        fx = px
        fz = pz
      }
    }
    const heading = headingAt(bestS)
    const offset = (x - fx) * -Math.cos(heading) + (z - fz) * Math.sin(heading)
    out.s = bestS
    out.offset = offset
    out.distance = Math.sqrt(bestD)
    out.side = offset >= 0 ? 1 : -1
    out.x = fx
    out.z = fz
    return out
  }
  const scratch = {}
  const sAt = (x, z) => nearest(x, z, scratch).s
  const offsetAt = (x, z) => nearest(x, z, scratch).offset

  // Seeded value noise for s_eff (3.1).
  const random = createRng(hashSeed(seed, 'blend'))
  const LATTICE = 64
  const lattice = new Float32Array(LATTICE * LATTICE)
  for (let i = 0; i < lattice.length; i++) lattice[i] = random() * 2 - 1
  const at = (ix, iz) => lattice[(iz & (LATTICE - 1)) * LATTICE + (ix & (LATTICE - 1))]
  function noise(x, z) {
    const ix = Math.floor(x)
    const iz = Math.floor(z)
    const u = smoothstep(0, 1, x - ix)
    const v = smoothstep(0, 1, z - iz)
    const a = at(ix, iz) + (at(ix + 1, iz) - at(ix, iz)) * u
    const b = at(ix, iz + 1) + (at(ix + 1, iz + 1) - at(ix, iz + 1)) * u
    return a + (b - a) * v
  }
  const sEff = (x, z) => sAt(x, z) + blend.noise.amplitude * noise(x / blend.noise.scale, z / blend.noise.scale)

  function segmentIndexAt(s) {
    for (let i = 0; i < segments.length; i++) if (s < segments[i].to) return i
    return segments.length - 1
  }
  const segmentAt = s => segments[segmentIndexAt(s)]
  const districts = (s0, s1) => segments.filter(seg => seg.to > Math.min(s0, s1) && seg.from < Math.max(s0, s1))

  function weights(s, out = {}) {
    out.light = smoothstep(blend.light.a, blend.light.b, s)
    out.sky = smoothstep(blend.sky.a, blend.sky.b, s)
    out.fog = smoothstep(blend.fog.a, blend.fog.b, s)
    out.grade = smoothstep(blend.grade.a, blend.grade.b, s)
    out.veg = smoothstep(blend.veg.bands.usa[0], blend.veg.bands.usa[1], s)
    const seg = segmentAt(s)
    out.arch = seg.country === 'us' ? 1 : seg.country === 'seam' ? (s >= swapS ? 1 : 0) : 0
    out.road = linear(blend.road.a, blend.road.b, s)
    out.sign = s < blend.sign.a ? 0 : s >= blend.sign.b ? 1 : 0.5
    out.sound = smoothstep(blend.sound.a, blend.sound.b, s)
    out.life = smoothstep(blend.life.bands.india[1], blend.life.bands.usa[0], s)
    out.glow = smoothstep(blend.glow.rise[0], blend.glow.rise[1], s) * (1 - smoothstep(blend.glow.fall[0], blend.glow.fall[1], s))
    out.finale = smoothstep(blend.finale.a, blend.finale.b, s)
    return out
  }

  const fogExtra = s => blend.fog.bumps.reduce((sum, b) => sum + b.density * bump(b.centre - b.width / 2, b.centre + b.width / 2, s), 0)

  function vegBands(s, out = {}) {
    const bands = blend.veg.bands
    out.india = 1 - smoothstep(bands.india[0], bands.india[1], s)
    out.coast = bands.coast.reduce((sum, [a, b]) => sum + bump(a, b, s), 0)
    out.usa = smoothstep(bands.usa[0], bands.usa[1], s)
    return out
  }

  const trafficSide = s => (s < swapS ? layout.lanes.before : layout.lanes.after)
  /** Lane centre for traffic heading along +s (forward) or against it. */
  const laneOffset = (s, forward = true) => (trafficSide(s) === 'left' ? -1 : 1) * (forward ? 1 : -1) * laneHalf

  // Water polygons with bounding boxes.
  const pools = layout.water.map(w => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (const [x, z] of w.polygon) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z)
    }
    return { record: w, x0, z0, x1, z1 }
  })
  function water(x, z) {
    for (const pool of pools) {
      if (x < pool.x0 || x > pool.x1 || z < pool.z0 || z > pool.z1) continue
      if (insidePolygon(pool.record.polygon, x, z)) return pool.record
    }
    return null
  }
  const onBridge = s => layout.bridges.find(b => b.from !== undefined && s >= b.from && s <= b.to) || null
  const inTunnel = s => layout.tunnels.find(t => s >= t.from && s <= t.to) || null

  const knots = layout.route.points.map((p, i) => ({ index: i, x: p[0], z: p[1], sPlan: p[2], s: knotS[i] }))

  return {
    length, step: STEP, count, xs, zs, ys, headings, banks, knots, toS,
    sample, poseAt, pointAt, heightAt, headingAt, bankAt, widthAt, widthTapers, gradeAt,
    nearest, sAt, offsetAt, sEff, segmentAt, segmentIndexAt, districts,
    weights, fogExtra, vegBands, trafficSide, laneOffset, water, onBridge, inTunnel,
  }
}

/** Even-odd rule. */
export function insidePolygon(polygon, x, z) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, zi] = polygon[i]
    const [xj, zj] = polygon[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}
