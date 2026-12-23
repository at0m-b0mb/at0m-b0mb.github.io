/**
 * The sea crossing's bridge (plan 2.2 and 3.6), in place of the blockout's ten
 * deck slabs and nine piers (hide('crossing')). The hinge of the drive, so it
 * is the one cable-stayed structure on the road:
 *
 *   deck      a box girder swept along the road from abutment to abutment,
 *             following its rise and fall and the lens's widening at 1 to 2 m
 *             steps: a concrete parapet with a capping and a slim steel
 *             handrail, a crisp cornice band on the fascia, the wing soffit
 *             and inclined webs underneath; pilasters on the parapet over
 *             every pier, and at both ends of the secret's gap (s 1652-1668
 *             on the south side, kept open as roadmesh.js keeps it)
 *   piers     twin chamfered columns with a crosshead under the girder, on a
 *             pointed pile cap at the waterline
 *   pylons    at the two tips of the lens (s 1634 and 1686, on the pier
 *             lines), an inverted Y over the road: legs from pile caps in the
 *             sea, a strut under the deck, the legs leaning in to a single
 *             head 30 m above the deck with a small gold cap; seven stays per
 *             fan to anchor outriggers on the deck edges, the main-span fans
 *             stopping short of the Swap so the median tip stands in the open
 *   ends      a plain abutment on each shore
 *
 * The car still drives on the road's own collider (roadmesh.js's deck
 * trimesh): nothing here touches the carriageway. The parapets have their own
 * cuboid colliders along the deck edge, in short chords through the lens's
 * curves; the piers, pylon feet and abutments have colliders for anything that
 * falls in. One merged mesh on the shared Matte material, plus the gold caps.
 *
 * ctx.systems.bridge: { object, pylons, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { getScatter } from './scatter.js'
import { ABUTMENT as ABUTMENT_SIZE } from './ground.js'

const GROUP = 'crossing'
const PYLONS = [1634, 1686]
/** The south parapet's gap at the secret pier (roadmesh.js SECRET_GAP); the south side is +offset. */
const GAP = [1652, 1668]
const GAP_SIDE = 1
/** Where the parapet and the swept deck begin and end, a little onto each shore. */
const ENDS = [1527.2, 1792.8]
/** The abutments, one under each end of the span (1530 to 1790): their size is ground.js ABUTMENT, which widens the approach's fill round them. */
const ABUTMENT = [{ s: 1530 + ABUTMENT_SIZE.inset, toSea: 1 }, { s: 1790 - ABUTMENT_SIZE.inset, toSea: -1 }]

const LIGHT = '#ede6d8'
const CAP = '#f5f0e6'
const SHADE = '#d6cab4'
const DEEP = '#c8bba4'
const DAMP = '#b4a78f'
const STEEL = '#3a3530'
const CABLE = '#2d2926'

/** The deck girder below the road: a wing soffit to the webs, the webs to a flat bottom. */
const GIRDER = { webTop: 4.7, webTopV: -1.4, webFoot: 3.5, bottom: -2.25 }
const CROSSHEAD = { depth: 1.2, top: 5.0, bottom: 4.1, along: 2.4 }
const COLUMN = { u: 3.3, top: [1.6, 2.1], base: [2.0, 2.5], chamfer: 0.3 }
const PYLON = { knee: 15, kneeV: -2.95, foot: 15.6, apex: 0.9, apexV: 18, headFrom: 16.8, headTo: 28.6, cap: 1.8 }
const STAYS = { n: 7, lowV: 19.5, stepV: 1.3, near: 5.5, step: 2.0, out: 1.0, head: 0.75 }

/** One section side, outward from the road: [measured from 'e' (the deck edge) or 'c' (the centre line), distance, height over the road, colour of the face that follows]. */
const PARAPET = [
  ['e', -0.48, -0.04, LIGHT],
  ['e', -0.48, 0.3, LIGHT],
  ['e', -0.38, 0.92, CAP],
  ['e', -0.44, 0.96, CAP],
  ['e', -0.44, 1.06, CAP],
  ['e', 0.16, 1.06, CAP],
  ['e', 0.16, 0.94, SHADE],
  ['e', 0.1, 0.94, LIGHT],
  ['e', 0.1, 0.0, null],
]
const GIRDER_SECTION = [
  ['e', 0.1, 0.0, LIGHT],
  ['e', 0.1, -0.28, LIGHT],
  ['e', 0.24, -0.32, CAP],
  ['e', 0.24, -0.66, SHADE],
  ['e', 0.1, -0.7, SHADE],
  ['e', 0.1, -1.16, SHADE],
  ['e', -0.25, -1.24, DEEP],
  ['c', GIRDER.webTop, GIRDER.webTopV, DEEP],
  ['c', GIRDER.webFoot, GIRDER.bottom, DEEP],
  ['c', 0, GIRDER.bottom, null],
]
const GAP_TOP = [
  ['e', -0.48, -0.04, SHADE],
  ['e', 0.1, 0.0, null],
]
const RAIL = { at: -0.14, v: 1.34, size: 0.08, postEvery: 2.6, post: 0.07 }

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const bumpIn = (a, b, ramp, s) => smoothstep(a - ramp, a, s) * (1 - smoothstep(b, b + ramp, s))

// ---- small vector helpers on [x, y, z]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const addv = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = a => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const UP = [0, 1, 0]

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  const road = ctx.route
  const layout = ctx.layout
  const bridge = layout && layout.bridges ? layout.bridges.find(b => b.id === GROUP && b.from !== undefined) : null
  if (!road || !bridge) return {}
  const sea = ctx.config && ctx.config.world && Number.isFinite(ctx.config.world.seaLevel) ? ctx.config.world.seaLevel : 0

  /** The deck edge (the footpath's outer edge) at s: the road builder's own, so the parapet meets its ribbon exactly. */
  const roadApi = ctx.terrain && ctx.terrain.road
  const outer =
    roadApi && typeof roadApi.outerAt === 'function'
      ? s => roadApi.outerAt(s)
      : s => {
          let o = road.widthAt(s) / 2 + 2.5
          o += (bridge.width / 2 - o) * bumpIn(bridge.from, bridge.to, 6, s)
          if (bridge.lens) o += (bridge.lens.width / 2 - bridge.width / 2) * bumpIn(bridge.lens.from, bridge.lens.to, 14, s)
          return o
        }
  const lens = bridge.lens || { from: 1640, to: 1680 }
  const inTurn = s => (s > lens.from - 15 && s < lens.from + 1) || (s > lens.to - 1 && s < lens.to + 15)

  /** The road's frame at s: centre, forward and right (+offset) vectors, height. */
  const _pose = {}
  function frame(s) {
    const p = road.poseAt(s, 0, _pose)
    const h = p.heading
    return { x: p.x, z: p.z, y: road.heightAt(s), F: [Math.sin(h), 0, Math.cos(h)], R: [-Math.cos(h), 0, Math.sin(h)] }
  }
  /** A point u across (signed, +offset), at absolute height y, ds along, in the frame f. */
  const at = (f, u, y, ds = 0) => [f.x + f.R[0] * u + f.F[0] * ds, y, f.z + f.R[2] * u + f.F[2] * ds]
  /** The deck edge's horizontal direction at s on side sign, and the vector across it (outward). */
  function edgeFrame(s, sign) {
    const f = frame(s)
    const de = (outer(s + 0.5) - outer(s - 0.5)) * sign
    const T = unit([f.F[0] + f.R[0] * de, 0, f.F[2] + f.R[2] * de])
    const W = [-T[2] * sign, 0, T[0] * sign] // perpendicular, pointing outward
    if (dot(W, f.R) * sign < 0) W[0] = -W[0], W[2] = -W[2]
    return { f, T, W }
  }

  // ---- triangle buffers: matte (concrete, steel, stays) and gold (the pylon caps)
  const matte = { p: [], c: [] }
  const gold = { p: [], c: [] }
  const _col = new THREE.Color()
  function tri(buf, a, b, c, color, expect) {
    if (expect) {
      const n = cross(sub(b, a), sub(c, a))
      if (dot(n, expect) < 0) {
        const t = b
        b = c
        c = t
      }
    }
    _col.set(color)
    buf.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
    for (let i = 0; i < 3; i++) buf.c.push(_col.r, _col.g, _col.b)
  }
  function quad(buf, a, b, c, d, color, expect) {
    tri(buf, a, b, c, color, expect)
    tri(buf, a, c, d, color, expect)
  }
  /** A solid between two rings: poly (2D, convex) at A and polyB at B, laid out on the W and D axes. */
  function loft(A, B, W, D, poly, polyB, color, { caps = true, buf = matte, capColor = color } = {}) {
    const ringA = poly.map(([pw, pd]) => addv(A, addv(scale(W, pw), scale(D, pd))))
    const ringB = polyB.map(([pw, pd]) => addv(B, addv(scale(W, pw), scale(D, pd))))
    const mid = scale(addv(A, B), 0.5)
    const n = poly.length
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const centre = scale(addv(addv(ringA[i], ringA[j]), addv(ringB[i], ringB[j])), 0.25)
      quad(buf, ringA[i], ringA[j], ringB[j], ringB[i], color, sub(centre, mid))
    }
    if (caps) {
      const axis = sub(B, A)
      for (let i = 1; i < n - 1; i++) {
        tri(buf, ringA[0], ringA[i], ringA[i + 1], capColor, scale(axis, -1))
        tri(buf, ringB[0], ringB[i], ringB[i + 1], capColor, axis)
      }
    }
  }
  const rect = (w, d) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  const chamfered = (w, d, c) => [
    [-w / 2 + c, -d / 2], [w / 2 - c, -d / 2], [w / 2, -d / 2 + c], [w / 2, d / 2 - c],
    [w / 2 - c, d / 2], [-w / 2 + c, d / 2], [-w / 2, d / 2 - c], [-w / 2, -d / 2 + c],
  ]
  /** A pointed pile cap: a hexagon long across the road. */
  const pointed = (w, d) => [[-w / 2, 0], [-w / 2 + d * 0.45, -d / 2], [w / 2 - d * 0.45, -d / 2], [w / 2, 0], [w / 2 - d * 0.45, d / 2], [-w / 2 + d * 0.45, d / 2]]
  /** A vertical prism (or a tapered one) at u, ds in frame f, from y0 to y1. */
  function column(f, u, ds, y0, y1, poly, polyTop, color, options) {
    loft(at(f, u, y0, ds), at(f, u, y1, ds), f.R, f.F, poly, polyTop || poly, color, options)
  }
  /** A tapered member from a to b whose D axis is the road's forward direction. */
  function member(f, a, b, [w0, d0], [w1, d1], color, chamfer = 0) {
    const t = unit(sub(b, a))
    const W = unit(cross(f.F, t))
    const pa = chamfer ? chamfered(w0, d0, chamfer) : rect(w0, d0)
    const pb = chamfer ? chamfered(w1, d1, chamfer * (w1 / w0)) : rect(w1, d1)
    loft(a, b, W, f.F, pa, pb, color)
  }
  /** A stay: a thin square bar from a to b, no end caps (both ends are buried). */
  function stay(a, b, size = 0.14) {
    const t = unit(sub(b, a))
    const W = unit(cross(t, UP))
    const D = cross(W, t)
    loft(a, b, W, D, rect(size, size), rect(size, size), CABLE, { caps: false })
  }

  // ---- the deck: stations along the road, 1 m through the lens's curves, 2 m elsewhere
  const stations = []
  for (let s = ENDS[0]; s < ENDS[1] - 1e-6; s += inTurn(s) ? 1 : 2) stations.push(s)
  stations.push(ENDS[1])
  for (const s of GAP) if (!stations.some(v => Math.abs(v - s) < 1e-6)) stations.push(s)
  stations.sort((a, b) => a - b)
  const frames = stations.map(s => ({ s, f: frame(s), e: outer(s) }))

  /** Sweep one section (a list of profile points) along stations i0..i1 on one side. */
  function sweep(profile, sign, i0, i1) {
    const point = (k, j) => {
      const { f, e } = frames[k]
      const [ref, d, v] = profile[j]
      return at(f, sign * (ref === 'e' ? e + d : d), f.y + v)
    }
    for (let k = i0; k < i1; k++) {
      const f = frames[k].f
      for (let j = 0; j < profile.length - 1; j++) {
        const color = profile[j][3]
        const a = point(k, j)
        const b = point(k, j + 1)
        const c = point(k + 1, j + 1)
        const d = point(k + 1, j)
        // outward normal of the section edge (a -> b), turned into world space
        const ua = dot(sub(a, [f.x, 0, f.z]), f.R)
        const ub = dot(sub(b, [f.x, 0, f.z]), f.R)
        const du = ub - ua
        const dv = b[1] - a[1]
        const nu = sign * -dv
        const nv = sign * du
        quad(matte, a, b, c, d, color, [f.R[0] * nu, nv, f.R[2] * nu])
      }
    }
  }
  const inGap = s => s > GAP[0] - 1e-6 && s < GAP[1] + 1e-6
  const last = frames.length - 1
  for (const sign of [-1, 1]) {
    sweep(GIRDER_SECTION, sign, 0, last)
    if (sign !== GAP_SIDE) {
      sweep(PARAPET, sign, 0, last)
      continue
    }
    // the south side: parapet, then the gap's bare deck edge, then parapet again
    const g0 = frames.findIndex(fr => Math.abs(fr.s - GAP[0]) < 1e-6)
    const g1 = frames.findIndex(fr => Math.abs(fr.s - GAP[1]) < 1e-6)
    sweep(PARAPET, sign, 0, g0)
    sweep(GAP_TOP, sign, g0, g1)
    sweep(PARAPET, sign, g1, last)
  }

  // the handrail on the parapet's capping: a square bar on posts
  for (const sign of [-1, 1]) {
    const runs = sign === GAP_SIDE ? [[0, frames.findIndex(fr => Math.abs(fr.s - GAP[0]) < 1e-6)], [frames.findIndex(fr => Math.abs(fr.s - GAP[1]) < 1e-6), last]] : [[0, last]]
    const h = RAIL.size / 2
    const bar = [['e', RAIL.at - h, RAIL.v, STEEL], ['e', RAIL.at - h, RAIL.v + 2 * h, STEEL], ['e', RAIL.at + h, RAIL.v + 2 * h, STEEL], ['e', RAIL.at + h, RAIL.v, STEEL], ['e', RAIL.at - h, RAIL.v, null]]
    for (const [i0, i1] of runs) sweep(bar, sign, i0, i1)
  }
  {
    const first = Math.ceil((ENDS[0] + 1 - PYLONS[0]) / RAIL.postEvery)
    for (let k = first; PYLONS[0] + k * RAIL.postEvery < ENDS[1] - 1; k++) {
      if (k % 10 === 0) continue // a pilaster stands there
      const s = PYLONS[0] + k * RAIL.postEvery
      for (const sign of [-1, 1]) {
        if (sign === GAP_SIDE && s > GAP[0] - 0.6 && s < GAP[1] + 0.6) continue
        const f = frame(s)
        column(f, sign * (outer(s) + RAIL.at), 0, f.y + 1.05, f.y + RAIL.v, rect(RAIL.post, RAIL.post), null, STEEL, { caps: false })
      }
    }
  }

  // ---- pilasters on the parapet: over every pier, at both ends, either side of the secret's gap
  function pilaster(s, sign, { low = -0.15, ds = 0 } = {}) {
    const { f, T, W } = edgeFrame(s, sign)
    const e = outer(s)
    const centre = at(f, sign * (e - 0.17), 0, ds)
    const A = [centre[0], f.y + low, centre[2]]
    const B = [centre[0], f.y + 1.46, centre[2]]
    loft(A, B, W, T, rect(0.78, 0.72), rect(0.78, 0.72), LIGHT, { capColor: CAP })
    loft(B, [B[0], B[1] + 0.09, B[2]], W, T, rect(0.9, 0.84), rect(0.86, 0.8), CAP)
  }
  for (const s of bridge.piers) {
    for (const sign of [-1, 1]) if (!(sign === GAP_SIDE && inGap(s))) pilaster(s, sign)
  }
  pilaster(GAP[0] - 0.36, GAP_SIDE)
  pilaster(GAP[1] + 0.36, GAP_SIDE)
  for (const sign of [-1, 1]) {
    pilaster(ENDS[0] + 0.36, sign, { low: -0.9 })
    pilaster(ENDS[1] - 0.36, sign, { low: -0.9 })
  }

  // ---- piers: twin chamfered columns, a crosshead under the girder, a pointed pile cap
  const pierCount = { piers: 0, pylons: 0 }
  const solid = [] // collider boxes: { f, u, ds, y0, y1, w, d }
  for (const s of bridge.piers) {
    if (PYLONS.includes(s)) continue
    const f = frame(s)
    const headTop = f.y + GIRDER.bottom
    const headBottom = headTop - CROSSHEAD.depth
    // crosshead: a trapezoid across the road, extruded along it
    const half = CROSSHEAD.along / 2
    const ch = [
      [-CROSSHEAD.bottom, headBottom], [CROSSHEAD.bottom, headBottom], [CROSSHEAD.top, headBottom + CROSSHEAD.depth * 0.55],
      [CROSSHEAD.top, headTop], [-CROSSHEAD.top, headTop], [-CROSSHEAD.top, headBottom + CROSSHEAD.depth * 0.55],
    ]
    const ringA = ch.map(([u, y]) => at(f, u, y, -half))
    const ringB = ch.map(([u, y]) => at(f, u, y, half))
    const mid = at(f, 0, (headTop + headBottom) / 2, 0)
    for (let i = 0; i < ch.length; i++) {
      const j = (i + 1) % ch.length
      const centre = scale(addv(addv(ringA[i], ringA[j]), addv(ringB[i], ringB[j])), 0.25)
      quad(matte, ringA[i], ringA[j], ringB[j], ringB[i], i === 3 ? SHADE : LIGHT, sub(centre, mid))
    }
    for (let i = 1; i < ch.length - 1; i++) {
      tri(matte, ringA[0], ringA[i], ringA[i + 1], SHADE, scale(f.F, -1))
      tri(matte, ringB[0], ringB[i], ringB[i + 1], SHADE, f.F)
    }
    // bearings between the crosshead and the girder
    for (const u of [-GIRDER.webFoot + 0.5, GIRDER.webFoot - 0.5]) column(f, u, 0, headTop - 0.02, headTop + 0.18, rect(0.7, 0.9), null, DEEP)
    // the columns, from the pile cap to the crosshead
    const capTop = sea + 0.75
    for (const u of [-COLUMN.u, COLUMN.u]) {
      column(f, u, 0, capTop - 0.1, headBottom + 0.05, chamfered(COLUMN.base[0], COLUMN.base[1], COLUMN.chamfer), chamfered(COLUMN.top[0], COLUMN.top[1], COLUMN.chamfer), LIGHT, { capColor: SHADE })
    }
    column(f, 0, 0, sea - 3, capTop, pointed(11.4, 4.2), null, DAMP, { capColor: DEEP })
    column(f, 0, 0, capTop, capTop + 0.12, pointed(11.0, 3.9), pointed(10.8, 3.7), DEEP)
    solid.push({ f, u: 0, ds: 0, y0: sea - 3, y1: capTop + 0.12, w: 11.4, d: 4.2 })
    for (const u of [-COLUMN.u, COLUMN.u]) solid.push({ f, u, ds: 0, y0: capTop, y1: headTop, w: COLUMN.base[0], d: COLUMN.base[1] })
    pierCount.piers++
  }

  // ---- the two pylons: an inverted Y over the road at each tip of the lens
  const pylonTops = []
  for (const s of PYLONS) {
    const f = frame(s)
    const Y = f.y
    const capTop = sea + 1.0
    for (const sign of [-1, 1]) {
      // pile cap and the leg up to the knee under the deck
      column(f, sign * PYLON.foot, 0, sea - 3, capTop, pointed(6.6, 5.0), null, DAMP, { capColor: DEEP })
      column(f, sign * PYLON.foot, 0, capTop, capTop + 0.14, pointed(6.2, 4.6), pointed(6.0, 4.4), DEEP)
      const foot = at(f, sign * PYLON.foot, capTop - 0.2)
      const knee = at(f, sign * PYLON.knee, Y + PYLON.kneeV)
      const apex = at(f, sign * PYLON.apex, Y + PYLON.apexV)
      member(f, foot, knee, [2.4, 2.9], [2.1, 2.6], LIGHT, 0.32)
      member(f, knee, apex, [2.1, 2.6], [1.5, 2.1], LIGHT, 0.28)
      solid.push({ f, u: sign * PYLON.foot, ds: 0, y0: sea - 3, y1: capTop + 0.14, w: 6.6, d: 5.0 })
      solid.push({ f, u: sign * PYLON.foot, ds: 0, y0: capTop, y1: Y + PYLON.kneeV, w: 2.4, d: 2.9 })
    }
    // the strut that carries the girder between the legs
    column(f, 0, 0, Y + PYLON.kneeV - 0.75, Y + GIRDER.bottom, rect(2 * PYLON.knee + 1.4, 2.9), rect(2 * PYLON.knee + 1.4, 2.9), SHADE)
    // the head, where the stays meet
    column(f, 0, 0, Y + PYLON.headFrom, Y + PYLON.headTo, chamfered(3.0, 2.9, 0.35), chamfered(2.3, 2.3, 0.3), LIGHT, { capColor: CAP })
    // a shallow cornice under the gold cap
    column(f, 0, 0, Y + PYLON.headTo, Y + PYLON.headTo + 0.22, chamfered(2.6, 2.6, 0.32), chamfered(2.6, 2.6, 0.32), CAP)
    // the gold cap: a low pyramid
    {
      const base = Y + PYLON.headTo + 0.22
      const ring = rect(2.2, 2.2).map(([u, d]) => at(f, u, base, d))
      const top = at(f, 0, base + PYLON.cap, 0)
      const centre = at(f, 0, base + PYLON.cap * 0.3, 0)
      for (let i = 0; i < 4; i++) {
        const a = ring[i]
        const b = ring[(i + 1) % 4]
        tri(gold, a, b, top, '#ffffff', sub(scale(addv(addv(a, b), top), 1 / 3), centre))
      }
    }
    pylonTops.push(at(f, 0, base(Y), 0))

    // ---- the stays: seven per fan, four fans per pylon, to outriggers on the deck edges
    for (const dir of [-1, 1]) {
      for (const sign of [-1, 1]) {
        for (let k = 0; k < STAYS.n; k++) {
          const sa = s + dir * (STAYS.near + k * STAYS.step)
          if (sign === GAP_SIDE && sa > GAP[0] - 0.5 && sa < GAP[1] + 0.5) continue
          const head = at(f, sign * STAYS.head, Y + STAYS.lowV + k * STAYS.stepV, dir * 1.0)
          const { f: fa, T, W } = edgeFrame(sa, sign)
          const ea = outer(sa)
          const anchor = at(fa, sign * (ea + STAYS.out), fa.y + 0.05)
          stay(head, anchor)
          // the outrigger the stay lands on, cantilevered from the fascia
          const inner = at(fa, sign * (ea + 0.05), fa.y - 0.3)
          const outerPt = at(fa, sign * (ea + STAYS.out + 0.18), fa.y - 0.3)
          const A = scale(addv(inner, outerPt), 0.5)
          const len = Math.hypot(outerPt[0] - inner[0], outerPt[2] - inner[2])
          loft(A, [A[0], fa.y + 0.12, A[2]], W, T, rect(len, 0.36), rect(len, 0.36), LIGHT, { capColor: CAP })
        }
      }
    }
    pierCount.pylons++
  }
  function base(Y) {
    return Y + PYLON.headTo + 0.22 + PYLON.cap
  }

  // ---- the abutments: a plain wall on each shore under the deck's end
  for (const { s, toSea } of ABUTMENT) {
    const f = frame(s)
    const top = f.y - 0.3
    const halfW = ABUTMENT_SIZE.half
    const back = -toSea * ABUTMENT_SIZE.back
    const front = toSea * ABUTMENT_SIZE.front
    // the body, battered a little on its face to the sea
    const ring = [[-halfW, back], [halfW, back], [halfW, front], [-halfW, front]]
    loft(at(f, 0, sea - 4.5), at(f, 0, top - 0.5), f.R, f.F, ring.map(([u, d]) => [u, d + (d === front ? toSea * 0.5 : 0)]), ring, LIGHT, { capColor: SHADE })
    // its coping, a lighter band along the top
    column(f, 0, 0, top - 0.5, top, ring.map(([u, d]) => [u * 1.01, d + (d === front ? toSea * 0.12 : 0)]), null, CAP, { capColor: CAP })
    solid.push({ f, u: 0, ds: (back + front) / 2, y0: sea - 4.5, y1: top - 0.6, w: 2 * halfW, d: Math.abs(front - back) })
  }

  // ---- build: one mesh for the concrete, steel and stays, one for the gold caps
  const root = new THREE.Group()
  root.name = 'bridge'
  let matteMaterial
  try {
    matteMaterial = ctx.materials.get('Matte')
  } catch {
    matteMaterial = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  let goldMaterial = null
  let ownGold = false
  try {
    goldMaterial = ctx.materials.get('Gold')
  } catch {
    goldMaterial = new THREE.MeshStandardMaterial({ color: 0xd9ad4e, metalness: 1, roughness: 0.3 })
    ownGold = true
  }
  const concrete = new THREE.Mesh(build(matte), matteMaterial)
  concrete.name = 'bridge-concrete'
  concrete.castShadow = true
  concrete.receiveShadow = true
  root.add(concrete)
  const caps = new THREE.Mesh(build(gold, false), goldMaterial)
  caps.name = 'bridge-gold'
  caps.castShadow = true
  root.add(caps)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  // ---- colliders: the parapets in chords along each deck edge (short through the lens's curves), the piers, pylon feet, abutments
  const RAPIER = ctx.RAPIER
  const colliders = []
  const q = new THREE.Quaternion()
  const basis = new THREE.Matrix4()
  const vx = new THREE.Vector3()
  const vy = new THREE.Vector3()
  const vz = new THREE.Vector3()
  function addBox(centre, half, x, y, z) {
    vx.set(x[0], x[1], x[2])
    vy.set(y[0], y[1], y[2])
    vz.set(z[0], z[1], z[2])
    basis.makeBasis(vx, vy, vz)
    q.setFromRotationMatrix(basis)
    colliders.push(
      ctx.physics.addStatic(
        RAPIER.ColliderDesc.cuboid(half[0], half[1], half[2])
          .setTranslation(centre[0], centre[1], centre[2])
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setCollisionGroups(GROUPS.world)
      )
    )
  }
  const PARAPET_BOX = { inner: -0.48, outer: 0.14, low: -0.3, high: 1.1 }
  function parapetChord(s0, s1, sign) {
    const mid = PARAPET_BOX.inner / 2 + PARAPET_BOX.outer / 2
    const f0 = frame(s0)
    const f1 = frame(s1)
    const a = at(f0, sign * (outer(s0) + mid), f0.y)
    const b = at(f1, sign * (outer(s1) + mid), f1.y)
    const z = unit(sub(b, a))
    const x = unit(cross(UP, z))
    const y = cross(z, x)
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const lift = (PARAPET_BOX.low + PARAPET_BOX.high) / 2
    const centre = addv(scale(addv(a, b), 0.5), scale(y, lift))
    addBox(centre, [(PARAPET_BOX.outer - PARAPET_BOX.inner) / 2, (PARAPET_BOX.high - PARAPET_BOX.low) / 2, length / 2 + 0.08], x, y, z)
  }
  for (const sign of [-1, 1]) {
    let s = ENDS[0]
    while (s < ENDS[1] - 1e-6) {
      let s1 = Math.min(ENDS[1], s + (inTurn(s) || inTurn(s + 6) ? 2 : 6))
      if (sign === GAP_SIDE && s < GAP[0] && s1 > GAP[0]) s1 = GAP[0]
      if (sign === GAP_SIDE && s >= GAP[0] - 1e-6 && s < GAP[1]) {
        s = GAP[1]
        continue
      }
      parapetChord(s, s1, sign)
      s = s1
    }
  }
  for (const box of solid) {
    const { f } = box
    const centre = at(f, box.u, (box.y0 + box.y1) / 2, box.ds)
    addBox(centre, [box.w / 2, (box.y1 - box.y0) / 2, box.d / 2], f.R, UP, cross(f.R, UP))
  }

  // ---- keep the scatter off the abutments' flanks and the pylon feet
  try {
    const excl = getScatter(ctx).excl
    for (const { s } of ABUTMENT) {
      for (const sign of [-1, 1]) {
        const f = frame(s)
        const p = at(f, sign * 11.5, 0)
        excl.obb(p[0], p[2], Math.atan2(f.F[0], f.F[2]), 3.5, 6, 'site')
      }
    }
    for (const s of PYLONS) {
      const f = frame(s)
      for (const sign of [-1, 1]) {
        const p = at(f, sign * PYLON.foot, 0)
        excl.circle(p[0], p[2], 4.5, 'site')
      }
    }
  } catch (error) {
    console.warn('[bridge] scatter exclusions skipped:', error && error.message)
  }

  if (blockout && typeof blockout.hide === 'function') blockout.hide(GROUP)

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    concrete.geometry.dispose()
    caps.geometry.dispose()
    if (ownGold) goldMaterial.dispose()
    if (blockout && typeof blockout.show === 'function') blockout.show(GROUP)
  }

  return {
    object: root,
    /** The tops of the two pylons' gold caps, for views and tests. */
    pylons: pylonTops.map(([x, y, z]) => ({ x, y, z })),
    stats: () => ({ triangles: (concrete.geometry.attributes.position.count + caps.geometry.attributes.position.count) / 3, colliders: colliders.length, ...pierCount }),
    dispose,
  }
}

/** Triangle lists as one non-indexed geometry with flat normals (and vertex colours unless told otherwise). */
function build(buf, colors = true) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3))
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3))
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}
