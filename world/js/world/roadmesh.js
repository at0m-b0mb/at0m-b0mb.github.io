/**
 * The road itself (plan 3.5 and 3.6), built once at load from the spline as
 * flat vertex-coloured strips a few centimetres above the land that
 * terrain.js cuts for it: the carriageway, kerbs and footpaths, the
 * markings, the bridge deck with its parapets and colliders, and the Swap.
 *
 *   India (s < 1660)  dusty asphalt #7D7469 with lighter worn wheel tracks,
 *                     brick-paved Delhi lanes, dust shoulders; white centre
 *                     dashes 3 m on 6 m; black-and-yellow kerb stones in
 *                     towns (and on their side roads), a white edge line on
 *                     the highway; zebra crossings, painted speed breakers.
 *                     The towns end under the market's marigold arch (s
 *                     634), where the coast town begins (s 1352) and
 *                     at the bridge (s 1530): the stones narrow to a point
 *                     over 3 m and the edge line peels out of them.
 *   USA (s > 1660)    darker asphalt #5F5A55, concrete kerbs, sidewalks
 *                     (brick in Baltimore, gravel on the Mall), a double
 *                     yellow centre line, white edge lines, ladder
 *                     crosswalks with stop lines, cobble on the harbour quay.
 *   The colour blends linearly over s 1470-1870 (layout.blend.road); the
 *   markings switch exactly at the Swap's median tip (s 1660). The deck
 *   widens into the 22 m lens round two planted islands, with the two lanes'
 *   guide lines crossing in a gentle X.
 *   Width changes are tapers (route.widthAt): every strip takes the width at
 *   both its ends, so kerbs, footpaths and lines follow without a jog. The
 *   paint shares the road's material, so it lies 4.5 cm over the asphalt
 *   (closer pairs fight in the depth buffer from a few hundred metres), and
 *   no two colours of paint overlap: centre lines stop at the crossings and
 *   the crossings stop at the edge lines.
 *
 * Bridge deck and approach: a trimesh collider (the heightfield stops under
 * the span). The parapets, piers and pylons are bridge.js's, with the gap on
 * the south side at the secret pier (s 1652-1668) for the service ramp.
 *
 * buildRoad(ctx, { ground }) -> { group, materials, pieces, colliders, dispose }
 */
import * as THREE from 'three'
import { getScatter } from './scatter.js'

const STEP = 2
const PIECE = 128
const SHOULDER = 2.5
const KERB = 0.35
const LIFT = 0.03
// 4.5 cm over the asphalt: by d^2 / 8.4e6 (near 0.5, 24-bit depth) the two stay apart out to about 600 m
const PAINT = 0.075
/** The Capitol plaza's outer kerb and walk, inside its rim: the ring's asphalt begins this far in (ground.js PLAZA_ENTRY). */
const RING = 1.85
/** Radius of the kerb returns at the plaza's mouth. */
const PLAZA_RETURN = 3.5
/** The give-way line stands this far before the plaza's mouth; the centre line stops at it. */
const GIVE_WAY = 0.9
/**
 * A junction's asphalt runs TUCK metres under the main carriageway's edge, DIP below it, so the main road lies over
 * the seam (its strips have no vertex where the mouth's do, and an open T-seam sparkles). The step at the edge is
 * so small that a ray from the side road at more than 1.7 degrees down meets the tucked asphalt, not the land
 * (from eye height, beyond 40 m the 3 mm step is under a tenth of a pixel); 3 mm also keeps a side road that
 * climbs up to 3 % from the main road under it, and stays depth-separable to about 160 m (d^2 / 8.4e6).
 */
const TUCK = 0.1
const DIP = 0.003

const hex = value => new THREE.Color(value)
const C = {
  asphaltIn: hex('#7d7469'),
  asphaltWorn: hex('#93897b'),
  asphaltUs: hex('#5f5a55'),
  brickLane: hex('#a58a78'),
  cobble: hex('#857a71'),
  dust: hex('#b9a27e'),
  sidewalk: hex('#d8ccb8'), // art pass: warmer paving, the US side read grey
  brickWalk: hex('#b39c8e'),
  gravel: hex('#d9ccb2'),
  deckWalk: hex('#d8cfc0'),
  kerbYellow: hex('#e6c13d'),
  kerbBlack: hex('#2e2b28'),
  kerbUs: hex('#d6cab6'),
  white: hex('#f3efe6'),
  yellow: hex('#e3b53a'),
  island: hex('#9cb36b'),
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const bumpIn = (a, b, ramp, s) => smoothstep(a - ramp, a, s) * (1 - smoothstep(b, b + ramp, s))

/**
 * @param {object} ctx
 * @param {{ ground: object }} options
 */
export function buildRoad(ctx, { ground } = {}) {
  const road = ctx.route
  const layout = ctx.layout
  const length = road.length
  const swap = layout.lanes.swapS
  const blendRoad = layout.blend.road
  const bridge = layout.bridges.find(b => b.from !== undefined)
  const tunnel = layout.tunnels[0]
  const group = new THREE.Group()
  group.name = 'road'

  const material = ctx.materials.patch(
    new THREE.MeshLambertMaterial({ name: 'Road', vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })
  )
  // The Capitol plaza's paved centre lies 7 cm under the garden's lawns (plaza.js): the road's slope-scaled
  // offset pulled it over them at grazing angles (the lawns turned to gravel from 48 m). Its own material
  // keeps only a constant bias, enough to stay over the land 3 cm under it.
  const centreMaterial = ctx.materials.patch(
    new THREE.MeshLambertMaterial({ name: 'RoadCentre', vertexColors: true, polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -2 })
  )
  let centre = null

  // ---- the cross-section at s
  const halfAt = s => road.widthAt(s) / 2
  /** Outer edge of the footpath (deck edge on the bridge, a narrow walk in the tunnel). */
  function outerAt(s) {
    let o = halfAt(s) + SHOULDER
    if (bridge) {
      const deck = bumpIn(bridge.from, bridge.to, 6, s)
      const lens = bridge.lens ? bumpIn(bridge.lens.from, bridge.lens.to, 14, s) : 0
      o += (bridge.width / 2 - o) * deck + (bridge.lens.width / 2 - bridge.width / 2) * lens
    }
    if (tunnel) o -= (SHOULDER - 0.8) * bumpIn(tunnel.from, tunnel.to, 8, s)
    return o
  }
  // The junctions (ground.js mouths): across each side road's mouth, from kerb return to kerb return, the
  // main road has no kerb, footpath or edge line on that side.
  const mouths = ground && ground.mouths ? ground.mouths : []
  const openings = { '-1': [], 1: [] }
  for (const m of mouths) openings[m.side].push([m.lo, m.hi])
  /** The parts of [s0, s1] on one side that keep their kerb (outside every mouth). */
  function kerbed(s0, s1, side) {
    let parts = [[s0, s1]]
    for (const [lo, hi] of openings[side]) {
      if (hi <= s0 || lo >= s1) continue
      const next = []
      for (const [a, b] of parts) {
        if (hi <= a || lo >= b) {
          next.push([a, b])
          continue
        }
        if (lo > a + 1e-3) next.push([a, lo])
        if (hi < b - 1e-3) next.push([hi, b])
      }
      parts = next
    }
    return parts
  }
  // Nothing stands in a mouth: lamps, benches and trees keep out of each opening and a metre either side of
  // it, from the carriageway's edge out past its kerb returns, and off the side road's first metres (the
  // placers ask the scatter's exclusions, as they do for the bridge's and the tunnel's ground).
  if (mouths.length && ctx.renderer && ctx.renderer.scene) {
    const excl = getScatter(ctx).excl
    const p = {}
    for (const m of mouths) {
      const a = m.lo - 1
      const b = m.hi + 1
      const n = Math.max(1, Math.ceil((b - a) / 2))
      for (let k = 0; k < n; k++) {
        const s = a + ((k + 0.5) * (b - a)) / n
        road.poseAt(s, m.side * (halfAt(s) + 2.25), p)
        excl.obb(p.x, p.z, p.heading, 2.25, (b - a) / n / 2, 'spur')
      }
    }
    for (const line of ground.spurs) {
      if (line.disc || !line.mouths) continue
      const total = line.arc[line.arc.length - 1]
      for (const m of line.mouths) {
        const reach = Math.max(...m.corners.map(c => c.aT1)) + 3
        for (let d = 0; d <= reach; d += 1) {
          ground.sidePoint(line, m.end ? total - d : d, 0, p)
          excl.circle(p.x, p.z, m.a + 1.5, 'spur')
        }
      }
    }
  }
  const usW = s => Math.min(1, Math.max(0, (s - blendRoad.a) / (blendRoad.b - blendRoad.a)))
  // the Delhi lanes' bricks give way to asphalt over the same taper as the lane widens into the market street
  const lanes = (road.widthTapers || []).find(t => t.at === 310) || { a: 300, b: 325 }

  const _c = new THREE.Color()
  /** Carriageway colour at s, offset (worn tracks in India). */
  function surface(s, o, out = _c) {
    const w = usW(s)
    out.copy(C.asphaltIn).lerp(C.asphaltUs, w)
    const half = halfAt(s)
    const track = Math.abs(Math.abs(o) - half * 0.5) // lane centre at half/2
    const worn = (1 - smoothstep(0.25, 0.75, Math.abs(track - 0.85))) * (1 - w)
    out.lerp(C.asphaltWorn, worn * 0.7)
    const lane = 1 - smoothstep(lanes.a, lanes.b, s)
    if (lane > 0) out.lerp(C.brickLane, lane)
    const quay = bumpIn(2262, 2440, 14, s)
    if (quay > 0) out.lerp(C.cobble, quay)
    return out
  }
  /** A district's paving: brick in Baltimore, gravel on the Mall, sidewalk elsewhere. */
  const pavingOf = id => (id === 'harbour' || id === 'rowhouses' ? C.brickWalk : id === 'mall' ? C.gravel : C.sidewalk)
  const _p = new THREE.Color()
  /** The paving at s, easing into the next district's over 12 m either side of their boundary. */
  function paving(s, out) {
    const segments = layout.segments
    const i = road.segmentIndexAt(s)
    const seg = segments[i]
    let a = i
    let b = i
    let t = 0
    if (i > 0 && s < seg.from + 12) {
      a = i - 1
      t = smoothstep(seg.from - 12, seg.from + 12, s)
    } else if (i < segments.length - 1 && s > seg.to - 12) {
      b = i + 1
      t = smoothstep(seg.to - 12, seg.to + 12, s)
    }
    return out.copy(pavingOf(segments[a].id)).lerp(pavingOf(segments[b].id), t)
  }
  /** Footpath colour at s; it turns to the deck's paving as the footpath flares onto the bridge. */
  function walk(s, out = _c) {
    out.copy(C.dust).lerp(paving(s, _p), usW(s))
    if (bridge) out.lerp(C.deckWalk, 0.6 * bumpIn(bridge.from, bridge.to, 6, s))
    return out
  }

  // ---- geometry buffers per piece
  const pieces = []
  let buf = null
  function begin() {
    buf = { p: [], c: [] }
  }
  const pa = {}
  const pb = {}
  const pc = {}
  const pd = {}
  // A model's floor that carries its own street (ground.js floors: Times Square's plate): the road is not
  // drawn under it, but cut at its edges, so the model's street is the road there. What the cut takes goes to
  // a stand-in (`road-floor-<asset>`, userData.floorOf) that landmarks.js shows while the model is not drawn
  // (beyond its range, or before its pack has loaded), so the road never stops short of a missing plate.
  const floors = ground && ground.floors ? ground.floors : []
  const under = new Map(floors.map(f => [f, { p: [], c: [] }]))
  const corners = []
  function vertex(pose, lift, color) {
    corners.push([pose.x, pose.y + lift, pose.z, color.r, color.g, color.b])
    if (corners.length < 3) return
    let parts = [corners.slice()]
    for (const f of floors) parts = parts.flatMap(poly => outside(poly, f, under.get(f)))
    for (const poly of parts) {
      for (let k = 1; k < poly.length - 1; k++) {
        for (const q of [poly[0], poly[k], poly[k + 1]]) {
          buf.p.push(q[0], q[1], q[2])
          buf.c.push(q[3], q[4], q[5])
        }
      }
    }
    corners.length = 0
  }
  /** The part of a convex polygon (plan) where g >= 0, its corners' heights and colours carried along. */
  function clip(poly, g) {
    const out = []
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k]
      const b = poly[(k + 1) % poly.length]
      const ga = g(a)
      const gb = g(b)
      if (ga >= 0) out.push(a)
      if ((ga >= 0) !== (gb >= 0)) {
        const t = ga / (ga - gb)
        out.push(a.map((v, i) => v + (b[i] - v) * t))
      }
    }
    return out
  }
  /** The pieces of a convex polygon outside a floor's rectangle (the piece inside it goes to `keep`). */
  function outside(poly, f, keep) {
    const u = q => (q[0] - f.x) * f.cos - (q[2] - f.z) * f.sin
    const v = q => (q[0] - f.x) * f.sin + (q[2] - f.z) * f.cos
    const reach = Math.max(f.u, f.v1, -f.v0) + 10
    if (poly.every(q => Math.hypot(q[0] - f.x, q[2] - f.z) > reach)) return [poly]
    const pieces = []
    let rest = poly
    for (const g of [q => v(q) - f.v1, q => f.v0 - v(q), q => -f.u - u(q), q => u(q) - f.u]) {
      const piece = clip(rest, g)
      if (piece.length >= 3) pieces.push(piece)
      rest = clip(rest, q => -g(q))
      if (rest.length < 3) break
    }
    if (keep && rest.length >= 3) {
      for (let k = 1; k < rest.length - 1; k++) {
        for (const q of [rest[0], rest[k], rest[k + 1]]) {
          keep.p.push(q[0], q[1], q[2])
          keep.c.push(q[3], q[4], q[5])
        }
      }
    }
    return pieces
  }
  // The main road is drawn STEP by STEP, each strip straight between its ends. A piece that starts or stops
  // between them (a kerb at a mouth's opening, a town's 1 m stones, a junction's corner) takes its points on
  // that strip's own frame, so it meets the carriageway's edge exactly instead of on the curve beside it.
  let frame = null
  const _fa = {}
  const _fb = {}
  /** The point at s, offset o, on the strip [s0, s1] as drawn: straight between the poses at its ends. */
  function framePoint(s0, s1, s, o, out) {
    const t = (s - s0) / (s1 - s0)
    if (!(t > 1e-9)) return road.poseAt(s0, o, out)
    if (t > 1 - 1e-9) return road.poseAt(s1, o, out)
    road.poseAt(s0, o, _fa)
    road.poseAt(s1, o, _fb)
    out.x = _fa.x + (_fb.x - _fa.x) * t
    out.y = _fa.y + (_fb.y - _fa.y) * t
    out.z = _fa.z + (_fb.z - _fa.z) * t
    out.heading = _fa.heading
    return out
  }
  const poseOn = (s, o, out) => (frame ? framePoint(frame[0], frame[1], s, o, out) : road.poseAt(s, o, out))
  /**
   * A quad from (s0, o0..o1) to (s1, o0b..o1b), o0 < o1 (offsets grow to the right); colours at
   * the four corners: c0 (s0, o0), ca (s0, o1), c1 (s1, o0), cb (s1, o1).
   */
  function quad(s0, s1, o0, o1, lift, c0, c1 = c0, ca = c0, cb = c1, o0b = o0, o1b = o1) {
    poseOn(s0, o0, pa)
    poseOn(s0, o1, pb)
    poseOn(s1, o0b, pc)
    poseOn(s1, o1b, pd)
    vertex(pa, lift, c0); vertex(pb, lift, ca); vertex(pc, lift, c1)
    vertex(pb, lift, ca); vertex(pd, lift, cb); vertex(pc, lift, c1)
  }
  function end(name, mat = material) {
    if (!buf.p.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3))
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, mat)
    mesh.name = name
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    pieces.push(mesh)
    buf = null
  }

  // ---- strips
  const tmpA = new THREE.Color()
  const tmpB = new THREE.Color()
  const tmpC = new THREE.Color()
  const tmpD = new THREE.Color()
  // Town kerbs: black-and-yellow stones through the Delhi lanes and the market to the marigold arch at their
  // gate (s 634, countryside.js; the market street ends at 631), and through the coast town from where its
  // district begins (s 1352) to the bridge (s 1530). Each end is a GRADE-metre handover: the stones narrow to a point
  // on the carriageway's edge and the white edge line of the highway or the bridge peels out of that point.
  const TOWNS = [[-Infinity, 634], [1352, 1530]]
  const GRADE = 3
  const PEEL = 4
  const town = s => TOWNS.some(([a, b]) => s >= a && s < b)
  const highway = s => s >= TOWNS[0][1] && s < TOWNS[1][0]
  /** Width of the stone band at s: the whole kerb in town, narrowing to nothing over the GRADE at each end. */
  /**
   * Where a landmark's platform stands over the kerb (measured: the Gateway of India's, landmarks-india pack as
   * landmarks.js places it, covers the right-hand kerb from s 1456.5 to 1482; its sloped ends meet the road a
   * few metres out). A stone wholly inside that cover takes the footpath's colour; the rest stay stones, so they run
   * right up to the platform. Hard-coded: if that model or its pose changes, this must follow.
   */
  const PLATFORMS = [{ from: 1456.5, to: 1482, side: 1 }]
  const underPlatform = (a, b, side) => PLATFORMS.some(p => p.side === side && a >= p.from - 1e-6 && b <= p.to + 1e-6)
  function stoneWidth(s) {
    for (const [a, b] of TOWNS) if (s >= a - 1e-6 && s <= b + 1e-6) return KERB * Math.max(0, Math.min(1, (s - a) / GRADE, (b - s) / GRADE))
    return 0
  }
  /** The plain kerb outside the towns: the shoulder's dust on the highway, concrete on the bridge and in the USA. */
  const plainKerb = (s, out) => out.copy(highway(s) ? C.dust : C.kerbUs).lerp(C.kerbUs, usW(s))
  /** What shows beside a narrowing stone: the plain kerb of the stretch the town hands over to. */
  function handover(s, out) {
    const [a, b] = TOWNS.find(([u, v]) => s >= u && s < v) || [s, s]
    return plainKerb(s - a < b - s ? a - 0.01 : b, out)
  }
  /** A band beside the carriageway on one side, from `in` to `out` metres beyond its edge (h) at each end. */
  function kerbBand(s0, s1, side, h0, h1, in0, in1, out0, out1, lift, color) {
    if (side < 0) quad(s0, s1, -h0 - out0, -h0 - in0, lift, color, color, color, color, -h1 - out1, -h1 - in1)
    else quad(s0, s1, h0 + in0, h0 + out0, lift, color, color, color, color, h1 + in1, h1 + out1)
  }
  function strips(s0, s1) {
    // both ends take their own width, so a taper runs smoothly through the strip
    const h0 = halfAt(s0)
    const h1 = halfAt(s1)
    // carriageway across in 8 bands (the worn tracks need the vertices)
    const bands = 8
    for (let k = 0; k < bands; k++) {
      const a0 = -h0 + (2 * h0 * k) / bands
      const a1 = -h0 + (2 * h0 * (k + 1)) / bands
      const b0 = -h1 + (2 * h1 * k) / bands
      const b1 = -h1 + (2 * h1 * (k + 1)) / bands
      surface(s0, a0, tmpA); surface(s1, b0, tmpB); surface(s0, a1, tmpC); surface(s1, b1, tmpD)
      quad(s0, s1, a0, a1, LIFT, tmpA, tmpB, tmpC, tmpD, b0, b1)
    }
    // kerbs and footpaths, both sides, except across a side road's mouth (its kerb returns take over)
    const outer0 = outerAt(s0)
    const outer1 = outerAt(s1)
    const at = (v0, v1, s) => v0 + ((v1 - v0) * (s - s0)) / (s1 - s0)
    frame = [s0, s1]
    for (const side of [-1, 1]) {
      for (const [a, b] of kerbed(s0, s1, side)) {
        // on the strip's own edges (straight between its ends), so stone, asphalt and footpath meet exactly
        const ha = at(h0, h1, a)
        const hb = at(h0, h1, b)
        const oa = at(outer0, outer1, a)
        const ob = at(outer0, outer1, b)
        walk(a, tmpA)
        walk(b, tmpB)
        if (side < 0) quad(a, b, -oa, -ha - KERB, LIFT, tmpA, tmpB, tmpA, tmpB, -ob, -hb - KERB)
        else quad(a, b, ha + KERB, oa, LIFT, tmpA, tmpB, tmpA, tmpB, hb + KERB, ob)
        if (town(a)) {
          // black-and-yellow kerb stones, 1 m each; at a town's end they narrow and the plain kerb fills in beside them
          for (let s = a; s < b - 0.01; ) {
            const e = Math.min(b, Math.floor(s + 1e-6) + 1)
            const hs = at(h0, h1, s)
            const he = at(h0, h1, e)
            const wa = stoneWidth(s)
            const wb = stoneWidth(e)
            if (underPlatform(s, e, side)) {
              // under a platform's foot the kerb is the footpath's colour: the stones' black would show as a broken line
              kerbBand(s, e, side, hs, he, 0, 0, KERB, KERB, LIFT, walk(s, tmpC))
              s = e
              continue
            }
            if (wa > 0 || wb > 0) kerbBand(s, e, side, hs, he, 0, 0, wa, wb, LIFT + 0.005, Math.floor(s + 1e-6) % 2 ? C.kerbBlack : C.kerbYellow)
            if (wa < KERB || wb < KERB) kerbBand(s, e, side, hs, he, wa, wb, KERB, KERB, LIFT, handover(s, tmpD))
            s = e
          }
        } else {
          kerbBand(a, b, side, ha, hb, 0, 0, KERB, KERB, LIFT, plainKerb(a, tmpC))
        }
      }
    }
    frame = null
  }

  // ---- markings (paint PAINT - LIFT = 4.5 cm above the asphalt)
  const lensFrom = bridge && bridge.lens ? bridge.lens.from : swap - 20
  const lensTo = bridge && bridge.lens ? bridge.lens.to : swap + 20
  const ZEBRA = [330, 640, 1380]
  const BREAKERS = [95, 205, 470, 560]
  const LADDERS = [2030, 2085, 2122, 2160, 2300, 2470, 2560, 2650, 2700, 2845, 3045, 3160, 3400]
  const paint = (s0, s1, o0, o1, color, o0b = o0, o1b = o1) => quad(s0, s1, o0, o1, PAINT, color, color, color, color, o0b, o1b)
  const inTunnel = s => tunnel && s > tunnel.from - 2 && s < tunnel.to + 2
  // The Capitol's plaza: the road runs onto its ring's asphalt (r - RING) through a kerbed mouth, each
  // carriageway edge turning into the ring round a kerb return of PLAZA_RETURN m tangent to both; the main road
  // stops square where the returns begin, a give-way line across its entry lane.
  const plazaLine = ground ? ground.spurs.find(line => line.disc) : null
  const plazaMouth = plazaLine ? mouthOfPlaza(plazaLine.disc) : null
  function mouthOfPlaza({ cx, cz, r }) {
    const ring = r - RING
    const want = ring + PLAZA_RETURN
    const p = {}
    const sides = [-1, 1].map(side => {
      // the return's centre lies PLAZA_RETURN off the carriageway's edge and off the ring (bisection on s: the
      // road runs at the plaza's centre, so the distance falls as s grows)
      let a = length - r - 15
      let b = length - r + 1
      for (let k = 0; k < 40; k++) {
        const m = (a + b) / 2
        road.poseAt(m, side * (halfAt(m) + PLAZA_RETURN), p)
        if (Math.hypot(p.x - cx, p.z - cz) > want) a = m
        else b = m
      }
      const s = (a + b) / 2
      road.poseAt(s, side * (halfAt(s) + PLAZA_RETURN), p)
      const f = { x: p.x, z: p.z }
      const T0 = road.poseAt(s, side * halfAt(s), {})
      const T1 = { x: cx + ((f.x - cx) * ring) / want, z: cz + ((f.z - cz) * ring) / want }
      return { side, s, f, T0, T1, angle: Math.atan2(T1.z - cz, T1.x - cx) }
    })
    return { sides, end: Math.min(sides[0].s, sides[1].s), cx, cz, ring }
  }
  // The centre line stops at every crossing and speed breaker instead of running under them.
  const gaps = [...ZEBRA.map(s => [s - 1.5, s + 1.5]), ...BREAKERS.map(s => [s - 0.6, s + 0.6]), ...LADDERS.map(s => [s - 2, s + 2]), ...(plazaMouth ? [[plazaMouth.end - GIVE_WAY, Infinity]] : [])].sort((a, b) => a[0] - b[0])
  const blocked = (s0, s1) => gaps.some(([a, b]) => s0 < b && s1 > a)
  /** Crossings run between the edge lines' inner edges, not over them. */
  const across = s => halfAt(s) - 0.34
  /** How far the white edge line stands in from the carriageway's edge: 0.2 m, less as it peels out of a town's kerb. */
  function lineInset(s) {
    let d = Infinity
    for (const [a, b] of TOWNS) d = Math.min(d, Math.abs(s - a), Math.abs(s - b))
    return 0.2 * smoothstep(0, PEEL, d)
  }
  const _e0 = {}
  const _e1 = {}
  /** The point `d` metres in from one side's carriageway edge at fraction u of the strip [s0, s1], on the strip's own chord. */
  function edgeAt(s0, s1, u, side, d, out) {
    if (u <= 0) return road.poseAt(s0, side * (halfAt(s0) - d), out)
    if (u >= 1) return road.poseAt(s1, side * (halfAt(s1) - d), out)
    road.poseAt(s0, side * (halfAt(s0) - d), _e0)
    road.poseAt(s1, side * (halfAt(s1) - d), _e1)
    out.x = _e0.x + (_e1.x - _e0.x) * u
    out.y = _e0.y + (_e1.y - _e0.y) * u
    out.z = _e0.z + (_e1.z - _e0.z) * u
    return out
  }
  /**
   * A white edge line through one strip (or the part of it from fraction fa to fb: it stops at a side road's
   * mouth); within PEEL of a town's end it goes in 0.5 m pieces, so the peel is an S.
   */
  function edgeLine(s0, s1, side, fa = 0, fb = 1) {
    const sa = s0 + (s1 - s0) * fa
    const sb = s0 + (s1 - s0) * fb
    const n = lineInset(sa) < 0.2 || lineInset(sb) < 0.2 ? Math.max(1, Math.ceil((sb - sa) / 0.5 - 1e-6)) : 1
    for (let k = 0; k < n; k++) {
      const u0 = fa + ((fb - fa) * k) / n
      const u1 = fa + ((fb - fa) * (k + 1)) / n
      const d0 = lineInset(s0 + (s1 - s0) * u0)
      const d1 = lineInset(s0 + (s1 - s0) * u1)
      // corners in quad()'s order: offsets grow to the right, so the left line's outer edge comes first
      const [a0, b0, a1, b1] = side < 0 ? [d0, d0 + 0.14, d1, d1 + 0.14] : [d0 + 0.14, d0, d1 + 0.14, d1]
      edgeAt(s0, s1, u0, side, a0, pa); edgeAt(s0, s1, u0, side, b0, pb)
      edgeAt(s0, s1, u1, side, a1, pc); edgeAt(s0, s1, u1, side, b1, pd)
      vertex(pa, PAINT, C.white); vertex(pb, PAINT, C.white); vertex(pc, PAINT, C.white)
      vertex(pb, PAINT, C.white); vertex(pd, PAINT, C.white); vertex(pc, PAINT, C.white)
    }
  }

  function markings(p0, p1) {
    // India: white centre dashes 3 m on 6 m from the market street to the lens (the Delhi lanes have none)
    for (let s = Math.ceil(p0 / 6) * 6; s < p1; s += 6) {
      if (s >= 312 && s + 3 <= lensFrom && !blocked(s, s + 3)) paint(s, Math.min(s + 3, length), -0.07, 0.07, C.white)
    }
    for (let s = p0; s < p1 - 1e-6; s += STEP) {
      const s1 = Math.min(p1, s + STEP)
      // USA: the double yellow from the lens's end, broken at the crosswalks
      if (s >= lensTo - 1e-6) {
        let a = s
        for (const [g0, g1] of gaps) {
          if (g1 <= a || g0 >= s1) continue
          if (g0 > a + 0.05) {
            paint(a, g0, -0.2, -0.08, C.yellow)
            paint(a, g0, 0.08, 0.2, C.yellow)
          }
          a = Math.max(a, g1)
        }
        if (s1 > a + 0.05) {
          paint(a, s1, -0.2, -0.08, C.yellow)
          paint(a, s1, 0.08, 0.2, C.yellow)
        }
      }
      // white edge lines on the highway, the bridge and in the USA; both ends follow the width and the peel
      if ((highway(s) || s >= bridge.from) && !inTunnel(s)) {
        for (const side of [-1, 1]) for (const [a, b] of kerbed(s, s1, side)) edgeLine(s, s1, side, (a - s) / (s1 - s), (b - s) / (s1 - s))
      }
    }
    // the Swap: the two lanes' guide lines cross in a gentle X across the lens
    for (let s = Math.max(p0, lensFrom); s < Math.min(p1, lensTo); s += 3) {
      const u0 = (s - lensFrom) / (lensTo - lensFrom)
      const u1 = Math.min(1, (s + 1.5 - lensFrom) / (lensTo - lensFrom))
      for (const sign of [-1, 1]) {
        const a = sign * 1.75 * Math.cos(Math.PI * u0)
        const b = sign * 1.75 * Math.cos(Math.PI * u1)
        // where the two lines cross, one dash paints the X
        if (sign > 0 && (a * b <= 0 || Math.min(Math.abs(a), Math.abs(b)) < 0.07)) continue
        quad(s, s + 1.5, a - 0.07, a + 0.07, PAINT, C.white, C.white, C.white, C.white, b - 0.07, b + 0.07)
      }
    }
    // two planted islands in the lens, either side of the crossing lanes
    if (bridge && bridge.lens && lensFrom < p1 && lensTo > p0) {
      const a = lensFrom + 6
      const b = lensTo - 6
      for (let s = Math.max(p0, a); s < Math.min(p1, b); s += 1) {
        const w0 = 1.2 * Math.sin((Math.PI * (s - a)) / (b - a))
        const w1 = 1.2 * Math.sin((Math.PI * Math.min(b, s + 1 - a)) / (b - a))
        for (const c of [-7, 7]) quad(s, s + 1, c - w0, c + w0, PAINT + 0.06, C.island, C.island, C.island, C.island, c - w1, c + w1)
      }
    }
    // zebra crossings and painted speed breakers (India)
    for (const s of ZEBRA) {
      if (s < p0 || s >= p1) continue
      const half = halfAt(s)
      const lim = Math.min(across(s - 1.5), across(s + 1.5))
      for (let o = -half + 0.3; o + 0.5 <= half - 0.2; o += 1) {
        const a = Math.max(o, -lim)
        const b = Math.min(o + 0.5, lim)
        if (b - a > 0.05) paint(s - 1.5, s + 1.5, a, b, C.white)
      }
    }
    for (const s of BREAKERS) {
      if (s < p0 || s >= p1) continue
      const half = halfAt(s)
      let k = 0
      for (let o = -half; o < half - 0.01; o += 0.5, k++) paint(s - 0.6, s + 0.6, o, Math.min(half, o + 0.5), k % 2 ? C.kerbBlack : C.white)
    }
    // ladder crosswalks and stop lines (USA)
    for (const s of LADDERS) {
      if (s < p0 || s >= p1) continue
      const half = halfAt(s)
      const lim = Math.min(across(s - 1.8), across(s + 1.8))
      paint(s - 2, s - 1.8, -across(s - 2), across(s - 2), C.white, -across(s - 1.8), across(s - 1.8))
      paint(s + 1.8, s + 2, -across(s + 1.8), across(s + 1.8), C.white, -across(s + 2), across(s + 2))
      for (let o = -half + 0.3; o + 0.5 <= half - 0.2; o += 1) {
        const a = Math.max(o, -lim)
        const b = Math.min(o + 0.5, lim)
        if (b - a > 0.05) paint(s - 1.8, s + 1.8, a, b, C.white)
      }
      paint(s - 3.6, s - 3.2, 0.25, across(s - 3.6), C.white, 0.25, across(s - 3.2))
      paint(s + 3.2, s + 3.6, -across(s + 3.2), -0.25, C.white, -across(s + 3.6), -0.25)
    }
  }

  // ---- side roads, their junctions and the Capitol's plaza (shapes and heights from ground.js)
  const pv = (x, y, z, color) => {
    buf.p.push(x, y, z)
    buf.c.push(color.r, color.g, color.b)
  }
  /** One triangle of points { x, y, z, c }, turned to face up. */
  function tri(a, b, c) {
    if ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) < 0) [b, c] = [c, b]
    pv(a.x, a.y, a.z, a.c)
    pv(b.x, b.y, b.z, b.c)
    pv(c.x, c.y, c.z, c.c)
  }
  const quad4 = (a, b, c, d) => {
    tri(a, b, c)
    tri(a, c, d)
  }
  const _near = {}
  const _land = {}
  /** Near a junction a side road lies on the land itself (ground.js lays it at the road's surface there). */
  function atMouth(line, x, z) {
    for (const m of line.mouths) {
      const r = m.zone + 2
      if (Math.abs(x - m.x) < r && Math.abs(z - m.z) < r && Math.hypot(x - m.x, z - m.z) < r) return true
    }
    return false
  }
  /**
   * A point of a side road or a junction, at sample i + u of its line: on the land round a mouth, else
   * on the line's surface (ground.spurHeight: the main road's height at the point, easing into the line's
   * own); 3 cm up (as the main road) across the main road's footpath, 3.5 cm on the side road (as its
   * ribbon always was: court.js stands things on it), plus `paint` for markings.
   */
  function sidePoint(line, i, u, x, z, c, paint = 0) {
    road.nearest(x, z, _near)
    const ground_ = atMouth(line, x, z) ? ground.sample(x, z, _land).y : ground.spurHeight(line, i, u, road.heightAt(_near.s))
    const lift = LIFT + 0.005 * smoothstep(0, 2.5, _near.distance - halfAt(_near.s) - SHOULDER)
    return { x, y: ground_ + lift + paint, z, c }
  }
  /** The point at arc length A along a line (beyond its ends: straight on), `o` to its right; i, u of its segment. */
  const along = (line, A, o, out = {}) => ground.sidePoint(line, A, o, out)
  /** A point at arc A, offset o, of a side road. */
  const sideAt = (line, A, o, c, paint = 0) => {
    const p = along(line, A, o)
    return sidePoint(line, p.i, p.u, p.x, p.z, c, paint)
  }
  /** A band of a side road from arc A0 to A1, between offsets o0 and o1, following its line; stones: 1 m each. */
  function band(line, A0, A1, o0, o1, color) {
    if (A1 - A0 < 1e-3) return
    const { arc } = line
    const cuts = [A0]
    for (let i = 0; i < arc.length; i++) if (arc[i] > A0 + 1e-3 && arc[i] < A1 - 1e-3) cuts.push(arc[i])
    if (color === STONES) for (let m = Math.ceil(A0 + 1e-3); m < A1 - 1e-3; m++) cuts.push(m)
    cuts.sort((a, b) => a - b)
    cuts.push(A1)
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k]
      const b = cuts[k + 1]
      if (b - a < 1e-4) continue
      const c = color === STONES ? (Math.floor(a + 1e-4) % 2 ? C.kerbBlack : C.kerbYellow) : color
      quad4(sideAt(line, a, o0, c), sideAt(line, a, o1, c), sideAt(line, b, o1, c), sideAt(line, b, o0, c))
    }
  }
  // a town's side roads carry its black-and-yellow stones, 1 m each along the road
  const STONES = null
  /**
   * A mouth whose corners' V lies where the side road's edge as drawn crosses the main carriageway's edge as
   * drawn (both run straight between their samples). ground.js finds V on the true curves, a few centimetres
   * off the drawn chords; the mouth, the return's asphalt and the side road's band must share one V, or a
   * thin wedge of land shows between them.
   */
  function drawnMouth(line, m) {
    const total = line.arc[line.arc.length - 1]
    const A = d => (m.end ? total - d : d)
    const p = {}
    const a = {}
    const b = {}
    const n = {}
    const corners = m.corners.map(c => {
      const o = (m.end ? -c.k : c.k) * m.a
      let foot = c.sv
      // the side edge's point d from the mouth: how far it lies beyond the main carriageway's drawn edge
      const beyond = d => {
        ground.sidePoint(line, A(d), o, p)
        let best = Infinity
        let sign = 1
        for (let s0 = Math.floor(c.sv / STEP) * STEP - 2 * STEP; s0 <= c.sv + 2 * STEP; s0 += STEP) {
          const s1 = s0 + STEP
          road.poseAt(s0, m.side * halfAt(s0), a)
          road.poseAt(s1, m.side * halfAt(s1), b)
          const vx = b.x - a.x
          const vz = b.z - a.z
          const t = Math.min(1, Math.max(0, ((p.x - a.x) * vx + (p.z - a.z) * vz) / (vx * vx + vz * vz)))
          const fx = a.x + vx * t
          const fz = a.z + vz * t
          const dist = Math.hypot(p.x - fx, p.z - fz)
          if (dist < best) {
            best = dist
            // outward: away from the centre line, on the mouth's side
            road.poseAt(s0, m.side * (halfAt(s0) + 1), n)
            sign = Math.sign((n.x - a.x) * (p.x - fx) + (n.z - a.z) * (p.z - fz)) || 1
            foot = s0 + STEP * t
          }
        }
        return sign * best
      }
      let lo = c.aV - 1.5
      let hi = c.aV + 1.5
      if (!(beyond(lo) < 0 && beyond(hi) > 0)) return c
      for (let it = 0; it < 60; it++) {
        const mid = (lo + hi) / 2
        if (beyond(mid) < 0) lo = mid
        else hi = mid
      }
      beyond(hi)
      return { ...c, aV: hi, sv: foot }
    })
    return { ...m, corners }
  }
  function spurRibbon(line) {
    const mouths = line.mouths.map(m => drawnMouth(line, m))
    const half = line.half
    const lanes = surface(line.from, 0, new THREE.Color())
    const path = walk(line.from, new THREE.Color())
    const kerbColour = town(line.from) ? STONES : line.from > 1660 ? C.kerbUs : C.dust
    const total = line.arc[line.arc.length - 1]
    // Each band runs from mouth to mouth: the carriageway from where it has left the main carriageway, the
    // kerbs and footpaths from the ends of the kerb returns (the junction's own pieces fill the rest).
    const start = mouths.find(m => !m.end)
    const end = mouths.find(m => m.end)
    // a corner's side of the line: looking away from the road at the line's start its right is the line's right
    const corner = (m, lineSide) => m.corners.find(c => c.k === (m.end ? -lineSide : lineSide))
    const reach = (m, lineSide) => (m ? (lineSide ? corner(m, lineSide).aT1 : Math.max(0, ...m.corners.map(c => c.aV))) : 0)
    const bands = [
      [-half - 1.5, -half - KERB, path, -1],
      [-half - KERB, -half, kerbColour, -1],
      [-half, half, lanes, 0],
      [half, half + KERB, kerbColour, 1],
      [half + KERB, half + 1.5, path, 1],
    ]
    for (const [o0, o1, color, lineSide] of bands) band(line, reach(start, lineSide), total - reach(end, lineSide), o0, o1, color)
    for (const m of mouths) junction(line, m, { lanes, path, kerbColour })
  }
  /**
   * Triangles filling a simple polygon of points (in plan): three's earcut, which keeps every point, so the
   * fill meets its neighbours' vertices exactly and leaves no sliver of the polygon uncovered.
   */
  function fill(poly) {
    const pts = []
    for (const p of poly) if (!pts.length || Math.hypot(p.x - pts[pts.length - 1].x, p.z - pts[pts.length - 1].z) > 1e-4) pts.push(p)
    while (pts.length > 2 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) <= 1e-4) pts.pop()
    if (pts.length < 3) return
    const faces = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p.x, p.z)), [])
    for (const [a, b, c] of faces) tri(pts[a], pts[b], pts[c])
  }
  /**
   * A junction: the side road's carriageway runs on to the main carriageway's edge, its corners are kerb
   * returns (a circular arc from T0 on the main edge to T1 on the side road's edge, tangent to both, with
   * the kerb and the footpath inside it, the footpath narrowing from the main road's to the side road's),
   * and a broken give-way line crosses the side road just short of the main road. Every piece shares its
   * edges with the main road's carriageway (its vertices every 2 m) and the side road's bands (theirs at its
   * samples), so nothing lies twice and nothing is left out.
   */
  function junction(line, m, { lanes, path, kerbColour }) {
    const total = line.arc[line.arc.length - 1]
    /** Arc along the line of a distance d from this mouth. */
    const A = d => (m.end ? total - d : d)
    /** The line's own side of a corner (k is taken looking away from the road). */
    const sideOf = k => (m.end ? -k : k)
    const iEnd = m.end ? line.xs.length - 2 : 0
    const uEnd = m.end ? 1 : 0
    const at = (x, z, color) => sidePoint(line, iEnd, uEnd, x, z, color)
    const main = s => surface(s, m.side * (halfAt(s) - 0.05), new THREE.Color())
    /**
     * A point `d` metres beyond the main carriageway's edge at s (d of 0, KERB and the footpath's outer edge, as
     * strips() draws them), on the main road's strip as drawn: its edges are straight between its ends.
     */
    const onStrip = (s, d, out = {}) => {
      const s0 = Math.floor(s / STEP + 1e-9) * STEP
      const s1 = s0 + STEP
      const t = (s - s0) / STEP
      const h = halfAt(s0) + (halfAt(s1) - halfAt(s0)) * t
      const o = d === 'outer' ? outerAt(s0) + (outerAt(s1) - outerAt(s0)) * t : h + d
      return framePoint(s0, s1, s, m.side * o, out)
    }
    /** The s of the main strips' vertices from s0 to s1 (both ends, and the 2 m grid between). */
    const grid = (s0, s1) => {
      const ss = [s0]
      const dir = Math.sign(s1 - s0) || 1
      for (let s = dir > 0 ? Math.floor(s0 / STEP + 1e-6) * STEP + STEP : Math.ceil(s0 / STEP - 1e-6) * STEP - STEP; dir > 0 ? s < s1 - 1e-3 : s > s1 + 1e-3; s += dir * STEP) ss.push(s)
      ss.push(s1)
      return ss
    }
    /**
     * The main carriageway's edge from s0 to s1 (both ends, and its strips' vertices between), at its own height.
     * An end given as a point (a corner's V, on the side road's drawn edge) is used as it is.
     */
    const mainEdge = (s0, s1, color, last = null) => {
      const ss = grid(s0, s1)
      const pts = ss.map((s, i) => {
        const tuck = i > 0 && i < ss.length - 1
        const p = onStrip(s, tuck ? -TUCK : 0)
        return { x: p.x, y: p.y + LIFT - (tuck ? DIP : 0), z: p.z, c: color(s) }
      })
      if (last) pts[pts.length - 1] = last
      return pts
    }
    /** A corner's V (drawnMouth) moved back along the side road's drawn edge until it lies TUCK inside the carriageway. */
    const vee = c => {
      const q = along(line, A(c.aV - TUCK / Math.max(0.5, Math.sin(c.phi))), sideOf(c.k) * m.a)
      const p = onStrip(c.sv, -TUCK)
      return { x: q.x, y: p.y + LIFT - DIP, z: q.z, c: main(c.sv) }
    }
    /** The side road's edge on one side (o) from distance d0 to d1 from the mouth (both ends, its samples between). */
    const sideEdge = (o, d0, d1, color) => {
      const ds = [d0]
      for (let i = 0; i < line.arc.length; i++) {
        const d = m.end ? total - line.arc[i] : line.arc[i]
        if (d > Math.min(d0, d1) + 0.05 && d < Math.max(d0, d1) - 0.05) ds.push(d)
      }
      ds.push(d1)
      const head = ds.shift()
      const tail = ds.pop()
      ds.sort((a, b) => (d1 > d0 ? a - b : b - a))
      return [head, ...ds, tail].map(d => sideAt(line, A(d), o, color))
    }
    /** A side edge that starts (or ends) on the main carriageway's edge takes the main road's colour there. */
    const onMain = (pts, c, first) => {
      pts[first ? 0 : pts.length - 1].c = main(c.sv)
      return pts
    }
    const reachC = Math.max(0, ...m.corners.map(c => c.aV))
    const left = m.corners.find(c => c.k === -1)
    const right = m.corners.find(c => c.k === 1)
    // the mouth: between the main carriageway's edge (V to V), the side road's two edges and its band's start
    fill([
      vee(right),
      ...mainEdge(right.sv, left.sv, main, vee(left)).slice(1),
      ...onMain(sideEdge(sideOf(-1) * m.a, left.aV, reachC, lanes), left, true).slice(1),
      ...onMain(sideEdge(sideOf(1) * m.a, reachC, right.aV, lanes), right, false).slice(0, -1),
    ])
    for (const c of m.corners) {
      const ls = sideOf(c.k)
      // T0 and the kerb's and footpath's ends there, exactly where the main road's own stop (strips())
      const T0 = onStrip(c.sT0, 0)
      const k0 = onStrip(c.sT0, KERB)
      const p0 = onStrip(c.sT0, 'outer')
      const T1 = along(line, A(c.aT1), ls * m.a)
      const k1 = along(line, A(c.aT1), ls * (m.a + KERB))
      const p1 = along(line, A(c.aT1), ls * (m.a + 1.5))
      // The return: a circle tangent to the main edge at T0 through T1 on the side road's drawn edge (where that
      // edge bends, the circle meets it a few degrees off its line); its kerb and footpath lie inside it, never
      // wider than it is round, turning at the end to square with the side road's own bands.
      const out0 = onStrip(c.sT0, 1)
      const n0x = out0.x - T0.x
      const n0z = out0.z - T0.z
      const wx = T1.x - T0.x
      const wz = T1.z - T0.z
      const r = (wx * wx + wz * wz) / Math.max(0.2, 2 * (wx * n0x + wz * n0z))
      const cx = T0.x + n0x * r
      const cz = T0.z + n0z * r
      const a0 = Math.atan2(T0.z - cz, T0.x - cx)
      let sweep = Math.atan2(T1.z - cz, T1.x - cx) - a0
      while (sweep > Math.PI) sweep -= 2 * Math.PI
      while (sweep < -Math.PI) sweep += 2 * Math.PI
      const sx = (k1.x - T1.x) / KERB
      const sz = (k1.z - T1.z) / KERB
      const steps = Math.max(4, Math.ceil((Math.abs(sweep) * r) / 0.5))
      const rows = []
      for (let j = 0; j <= steps; j++) {
        const t = j / steps
        const ang = a0 + sweep * t
        let qx = cx + Math.cos(ang) * r
        let qz = cz + Math.sin(ang) * r
        // never onto the side road's carriageway (where its edge bends toward the circle)
        const h = j > 0 && j < steps ? ground.spurAt(qx, qz) : null
        if (h && h.line === line && h.d < m.a && h.i > 0 && h.i < line.xs.length - 2) {
          const ox = line.xs[h.i] + (line.xs[h.i + 1] - line.xs[h.i]) * h.u
          const oz = line.zs[h.i] + (line.zs[h.i + 1] - line.zs[h.i]) * h.u
          const k = m.a / Math.max(1e-6, h.d)
          qx = ox + (qx - ox) * k
          qz = oz + (qz - oz) * k
        }
        const w = smoothstep(0.6, 1, t)
        let nx = (cx - qx) / r * (1 - w) + sx * w
        let nz = (cz - qz) / r * (1 - w) + sz * w
        const nl = Math.hypot(nx, nz) || 1
        nx /= nl
        nz /= nl
        const f = Math.min(r - 0.5, (outerAt(c.sT0) - halfAt(c.sT0)) * (1 - t) + 1.5 * t)
        const row = { bx: qx, bz: qz, kx: qx + nx * KERB, kz: qz + nz * KERB, px: qx + nx * f, pz: qz + nz * f, t, run: 0 }
        if (j === 0) Object.assign(row, { bx: T0.x, bz: T0.z, kx: k0.x, kz: k0.z, px: p0.x, pz: p0.z })
        if (j === steps) Object.assign(row, { bx: T1.x, bz: T1.z, kx: k1.x, kz: k1.z, px: p1.x, pz: p1.z })
        if (j > 0) row.run = rows[j - 1].run + Math.hypot(row.bx - rows[j - 1].bx, row.bz - rows[j - 1].bz)
        rows.push(row)
      }
      const mainLanes = main(c.sT0)
      const mainWalk = walk(c.sT0, new THREE.Color())
      const mix = (a, b, t) => a.clone().lerp(b, t)
      // the asphalt inside the return: from the arc's first half to the main edge (T0 to V), from its second
      // half to the side road's edge (V to T1)
      const arc = rows.map(r => at(r.bx, r.bz, mix(mainLanes, lanes, r.t)))
      fill([...mainEdge(c.sT0, c.sv, main, vee(c)), ...onMain(sideEdge(ls * m.a, c.aV, c.aT1, lanes), c, true).slice(1), ...arc.slice(1, -1).reverse()])
      for (let j = 0; j < steps; j++) {
        const r0 = rows[j]
        const r1 = rows[j + 1]
        // a town's stones run on round the corner in step with the side road's (1 m each, by the line's own measure)
        const back = rows[steps].run - (r0.run + r1.run) / 2
        const stone = m.end ? total - c.aT1 + back : c.aT1 - back
        const kc = kerbColour === STONES ? (((Math.floor(stone) % 2) + 2) % 2 ? C.kerbBlack : C.kerbYellow) : kerbColour
        quad4(at(r0.bx, r0.bz, kc), at(r0.kx, r0.kz, kc), at(r1.kx, r1.kz, kc), at(r1.bx, r1.bz, kc))
        const w0 = mix(mainWalk, path, r0.t)
        const w1 = mix(mainWalk, path, r1.t)
        quad4(at(r0.kx, r0.kz, w0), at(r0.px, r0.pz, w0), at(r1.px, r1.pz, w1), at(r1.kx, r1.kz, w1))
      }
    }
    // give way: a broken white line across the side road, half a metre beyond the main carriageway
    const g0 = A(reachC + 0.5)
    const g1 = A(reachC + 0.8)
    for (let o = -m.a + 0.25; o + 0.3 <= m.a - 0.2; o += 0.9) {
      const o1 = Math.min(m.a - 0.25, o + 0.55)
      quad4(sideAt(line, g0, o, C.white, PAINT - LIFT), sideAt(line, g0, o1, C.white, PAINT - LIFT), sideAt(line, g1, o1, C.white, PAINT - LIFT), sideAt(line, g1, o, C.white, PAINT - LIFT))
    }
  }
  function plaza(line) {
    const { cx, cz, r, y } = line.disc
    const asphalt = C.asphaltUs
    const yy = y + LIFT
    // the loop is an asphalt ring round a pale paved centre (art pass: a 44 m dark disc read as mud under the finale light)
    const rings = [[0, r - 9.5, C.gravel], [r - 9.5, r - 9, C.kerbUs], [r - 9, r - 6, asphalt], [r - 6, r - 5.8, C.white], [r - 5.8, r - RING, asphalt], [r - RING, r - 1.5, C.kerbUs], [r - 1.5, r, C.gravel]]
    const seg = 72
    const step = (2 * Math.PI) / seg
    /** The point at angle a on the ring of radius R as drawn: on the chord of its 5 degree segment. */
    const chord = (R, a) => {
      const k = Math.floor(a / step)
      const d = (R * Math.cos(step / 2)) / Math.cos(a - (k + 0.5) * step)
      return { x: cx + Math.cos(a) * d, z: cz + Math.sin(a) * d }
    }
    // the outer kerb and walk leave a gap between the kerb returns' ends, where the road comes in
    const m = plazaMouth
    const turn = a => a - 2 * Math.PI * Math.floor(a / (2 * Math.PI))
    let gap = null
    if (m) {
      const [left, right] = m.sides
      const span = turn(left.angle - right.angle)
      gap = span < Math.PI ? [turn(right.angle), turn(right.angle) + span] : [turn(left.angle), turn(left.angle) + 2 * Math.PI - span]
    }
    const inGap = a => gap && (turn(a - gap[0]) < gap[1] - gap[0])
    const spurs = buf
    for (const [r0, r1, color] of rings) {
      // the paved centre goes to its own mesh (centreMaterial)
      if (r0 === 0) buf = centre = centre || { p: [], c: [] }
      else buf = spurs
      const cut = gap && r0 >= r - RING - 1e-6
      const h = yy + (color === C.white ? 0.012 : 0)
      for (let k = 0; k < seg; k++) {
        // each 5 degree segment, less what lies in the gap (its cut ends on the segment's own chords)
        let parts = [[k * step, (k + 1) * step]]
        if (cut) {
          parts = []
          const ends = [k * step, (k + 1) * step]
          for (const g of [gap[0], gap[1]]) {
            for (const shift of [-2 * Math.PI, 0, 2 * Math.PI]) if (g + shift > ends[0] && g + shift < ends[ends.length - 1]) ends.splice(ends.length - 1, 0, g + shift)
          }
          ends.sort((a, b) => a - b)
          for (let e = 0; e < ends.length - 1; e++) if (!inGap((ends[e] + ends[e + 1]) / 2)) parts.push([ends[e], ends[e + 1]])
        }
        for (const [a0, a1] of parts) {
          const p00 = r0 > 0 ? chord(r0, Math.min(a0, (k + 1) * step - 1e-9)) : { x: cx, z: cz }
          const p01 = r0 > 0 ? chord(r0, Math.max(a1, k * step + 1e-9) - 1e-9) : { x: cx, z: cz }
          const p10 = chord(r1, Math.min(a0, (k + 1) * step - 1e-9))
          const p11 = chord(r1, Math.max(a1, k * step + 1e-9) - 1e-9)
          // counter-clockwise seen from above: outer a0, inner a0, outer a1 ... (x = cos, z = sin turns clockwise from above)
          pv(p00.x, h, p00.z, color)
          pv(p11.x, h, p11.z, color)
          pv(p10.x, h, p10.z, color)
          if (r0 > 0) {
            pv(p00.x, h, p00.z, color)
            pv(p01.x, h, p01.z, color)
            pv(p11.x, h, p11.z, color)
          }
        }
      }
    }
    buf = spurs
    if (!m) return
    // the mouth: the road's end, round each return onto the ring, and the ring's edge between them
    const at = (x, z, c) => ({ x, y: yy, z, c })
    const returns = m.sides.map(e => {
      const a0 = Math.atan2(e.T0.z - e.f.z, e.T0.x - e.f.x)
      let sweep = Math.atan2(e.T1.z - e.f.z, e.T1.x - e.f.x) - a0
      while (sweep > Math.PI) sweep -= 2 * Math.PI
      while (sweep < -Math.PI) sweep += 2 * Math.PI
      const steps = Math.max(6, Math.ceil((Math.abs(sweep) * PLAZA_RETURN) / 0.4))
      const rows = []
      const foot = outerAt(m.end) - halfAt(m.end)
      for (let j = 0; j <= steps; j++) {
        const t = j / steps
        const ang = a0 + sweep * t
        const nx = -Math.cos(ang)
        const nz = -Math.sin(ang)
        const bx = e.f.x - nx * PLAZA_RETURN
        const bz = e.f.z - nz * PLAZA_RETURN
        const w = foot + (RING - foot) * t
        rows.push({ bx, bz, kx: bx + nx * KERB, kz: bz + nz * KERB, px: bx + nx * w, pz: bz + nz * w, t })
      }
      // it ends on the ring's kerb and walk as drawn
      const a = turn(e.angle)
      const [b, k, q] = [chord(m.ring, a), chord(m.ring + KERB, a), chord(r, a)]
      Object.assign(rows[rows.length - 1], { bx: b.x, bz: b.z, kx: k.x, kz: k.z, px: q.x, pz: q.z })
      return rows
    })
    const poly = []
    const endL = road.poseAt(m.end, -halfAt(m.end), {})
    const endR = road.poseAt(m.end, halfAt(m.end), {})
    poly.push(at(endL.x, endL.z, asphalt), at(endR.x, endR.z, asphalt))
    for (const row of returns[1]) poly.push(at(row.bx, row.bz, asphalt))
    // along the ring's own chords, from the right return's end to the left's
    const [left, right] = m.sides
    const up = turn(left.angle - right.angle) < Math.PI
    const from = turn(right.angle)
    const to = from + (up ? 1 : -1) * Math.min(turn(left.angle - right.angle), turn(right.angle - left.angle))
    const corners = []
    for (let k = Math.floor(Math.min(from, to) / step) + 1; k * step < Math.max(from, to); k++) corners.push(k * step)
    if (!up) corners.reverse()
    for (const a of corners) poly.push(at(cx + Math.cos(a) * m.ring, cz + Math.sin(a) * m.ring, asphalt))
    for (const row of [...returns[0]].reverse()) poly.push(at(row.bx, row.bz, asphalt))
    fill(poly)
    // the kerb returns, and their walks from the road's footpath to the plaza's
    const walkFrom = walk(m.end, new THREE.Color())
    const walkCol = new THREE.Color()
    for (const rows of returns) {
      for (let j = 0; j < rows.length - 1; j++) {
        const a = rows[j]
        const b = rows[j + 1]
        quad4(at(a.bx, a.bz, C.kerbUs), at(b.bx, b.bz, C.kerbUs), at(b.kx, b.kz, C.kerbUs), at(a.kx, a.kz, C.kerbUs))
        const ca = walkCol.copy(walkFrom).lerp(C.gravel, a.t).clone()
        const cb = walkCol.copy(walkFrom).lerp(C.gravel, b.t).clone()
        quad4(at(a.kx, a.kz, ca), at(b.kx, b.kz, cb), at(b.px, b.pz, cb), at(a.px, a.pz, ca))
      }
    }
    // give way: white dashes across the entry lane (the right-hand one, driving on the right)
    const gw = m.end - GIVE_WAY
    for (let o = 0.3; o + 0.3 <= halfAt(gw) - 0.34; o += 0.9) quad(gw, gw + 0.3, o, Math.min(halfAt(gw) - 0.34, o + 0.55), PAINT, C.white)
  }
  if (ground) {
    begin()
    for (const line of ground.spurs) {
      if (line.disc) plaza(line)
      else spurRibbon(line)
    }
    end('road-spurs')
    if (centre) {
      buf = centre
      end('road-plaza-centre', centreMaterial)
    }
  }

  // The main road stops where the plaza's mouth begins.
  const last = plazaMouth ? plazaMouth.end : length
  for (let p0 = 0; p0 < last; p0 += PIECE) {
    const p1 = Math.min(last, p0 + PIECE)
    begin()
    for (let s = p0; s < p1 - 1e-6; s += STEP) strips(s, Math.min(p1, s + STEP))
    markings(p0, p1)
    end(`road-${Math.round(p0)}`)
  }
  for (const [f, kept] of under) {
    if (!kept.p.length) continue
    buf = kept
    end(`road-floor-${f.asset}`)
    const standIn = pieces[pieces.length - 1]
    standIn.userData.floorOf = f.asset
  }

  // ---- the bridge: deck collider and parapets
  const colliders = []
  if (bridge) {
    const RAPIER = ctx.RAPIER
    const vertices = []
    const indices = []
    const from = bridge.from - 8
    const to = bridge.to + 8
    const pose = {}
    for (let s = from, k = 0; s <= to + 1e-6; s += STEP, k++) {
      const o = outerAt(s)
      road.poseAt(s, -o, pose)
      vertices.push(pose.x, pose.y, pose.z)
      road.poseAt(s, o, pose)
      vertices.push(pose.x, pose.y, pose.z)
      if (k > 0) {
        const a = (k - 1) * 2
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
      }
    }
    colliders.push(ctx.physics.addStatic(RAPIER.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices)).setCollisionGroups(ctx.physics.groups.world).setFriction(1)))
  }

  function dispose() {
    for (const mesh of pieces) mesh.geometry.dispose()
    for (const collider of colliders) ctx.physics.remove(collider)
    material.dispose()
    centreMaterial.dispose()
    group.removeFromParent()
  }

  return { group, material, pieces, colliders, outerAt, dispose }
}
