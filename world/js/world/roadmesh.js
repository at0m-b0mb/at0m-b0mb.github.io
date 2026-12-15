/**
 * The road itself (plan 3.5 and 3.6), built once at load from the spline as
 * flat vertex-coloured strips a few centimetres above the land that
 * terrain.js cuts for it: the carriageway, kerbs and footpaths, the
 * markings, the bridge deck with its parapets and colliders, and the Swap.
 *
 *   India (s < 1660)  dusty asphalt #7D7469 with lighter worn wheel tracks,
 *                     brick-paved Delhi lanes, dust shoulders; white centre
 *                     dashes 3 m on 6 m; black-and-yellow kerb stones in
 *                     towns, a white edge line on the highway; zebra
 *                     crossings, painted speed breakers.
 *   USA (s > 1660)    darker asphalt #5F5A55, concrete kerbs, sidewalks
 *                     (brick in Baltimore, gravel on the Mall), a double
 *                     yellow centre line, white edge lines, ladder
 *                     crosswalks with stop lines, cobble on the harbour quay.
 *   The colour blends linearly over s 1470-1870 (layout.blend.road); the
 *   markings switch exactly at the Swap's median tip (s 1660). The deck
 *   widens into the 22 m lens round two planted islands, with the two lanes'
 *   guide lines crossing in a gentle X.
 *
 * Bridge deck and approach: a trimesh collider (the heightfield stops under
 * the span). The parapets, piers and pylons are bridge.js's, with the gap on
 * the south side at the secret pier (s 1652-1668) for the service ramp.
 *
 * buildRoad(ctx, { ground }) -> { group, materials, pieces, colliders, dispose }
 */
import * as THREE from 'three'

const STEP = 2
const PIECE = 128
const SHOULDER = 2.5
const KERB = 0.35
const LIFT = 0.03
const PAINT = 0.045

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
  const usW = s => Math.min(1, Math.max(0, (s - blendRoad.a) / (blendRoad.b - blendRoad.a)))
  const segAt = s => road.segmentAt(s).id

  const _c = new THREE.Color()
  /** Carriageway colour at s, offset (worn tracks in India). */
  function surface(s, o, out = _c) {
    const w = usW(s)
    out.copy(C.asphaltIn).lerp(C.asphaltUs, w)
    const half = halfAt(s)
    const track = Math.abs(Math.abs(o) - half * 0.5) // lane centre at half/2
    const worn = (1 - smoothstep(0.25, 0.75, Math.abs(track - 0.85))) * (1 - w)
    out.lerp(C.asphaltWorn, worn * 0.7)
    const lane = 1 - smoothstep(300, 325, s)
    if (lane > 0) out.lerp(C.brickLane, lane)
    const quay = bumpIn(2262, 2440, 14, s)
    if (quay > 0) out.lerp(C.cobble, quay)
    return out
  }
  /** Footpath colour at s. */
  function walk(s, out = _c) {
    const w = usW(s)
    const seg = segAt(s)
    out.copy(C.dust).lerp(seg === 'harbour' || seg === 'rowhouses' ? C.brickWalk : seg === 'mall' ? C.gravel : C.sidewalk, w)
    if (bridge && s > bridge.from - 4 && s < bridge.to + 4) out.lerp(C.deckWalk, 0.6)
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
  function vertex(pose, lift, color) {
    buf.p.push(pose.x, pose.y + lift, pose.z)
    buf.c.push(color.r, color.g, color.b)
  }
  /**
   * A quad from (s0, o0..o1) to (s1, o0b..o1b), o0 < o1 (offsets grow to the right); colours at
   * the four corners: c0 (s0, o0), ca (s0, o1), c1 (s1, o0), cb (s1, o1).
   */
  function quad(s0, s1, o0, o1, lift, c0, c1 = c0, ca = c0, cb = c1, o0b = o0, o1b = o1) {
    road.poseAt(s0, o0, pa)
    road.poseAt(s0, o1, pb)
    road.poseAt(s1, o0b, pc)
    road.poseAt(s1, o1b, pd)
    vertex(pa, lift, c0); vertex(pb, lift, ca); vertex(pc, lift, c1)
    vertex(pb, lift, ca); vertex(pd, lift, cb); vertex(pc, lift, c1)
  }
  function end(name) {
    if (!buf.p.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3))
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, material)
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
  const town = s => s < 700 || (s > 1352 && s < 1530)
  const highway = s => s >= 700 && s <= 1352
  function strips(s0, s1) {
    const h0 = halfAt(s0)
    const h1 = halfAt(s1)
    const half = Math.min(h0, h1)
    // carriageway across in 8 bands (the worn tracks need the vertices)
    const bands = 8
    for (let k = 0; k < bands; k++) {
      const o0 = -half + (2 * half * k) / bands
      const o1 = -half + (2 * half * (k + 1)) / bands
      surface(s0, o0, tmpA); surface(s1, o0, tmpB); surface(s0, o1, tmpC); surface(s1, o1, tmpD)
      quad(s0, s1, o0, o1, LIFT, tmpA, tmpB, tmpC, tmpD)
    }
    // kerbs and footpaths, both sides
    const outer0 = outerAt(s0)
    const outer1 = outerAt(s1)
    for (const side of [-1, 1]) {
      const inner = side * half
      const kerb = side * (half + KERB)
      const [ka, kb] = side < 0 ? [kerb, inner] : [inner, kerb]
      walk(s0, tmpA)
      walk(s1, tmpB)
      if (side < 0) quad(s0, s1, -outer0, kerb, LIFT, tmpA, tmpB, tmpA, tmpB, -outer1, kerb)
      else quad(s0, s1, kerb, outer0, LIFT, tmpA, tmpB, tmpA, tmpB, kerb, outer1)
      if (town(s0)) {
        // black-and-yellow kerb stones, 1 m each
        for (let s = s0; s < s1 - 0.01; s += 1) quad(s, s + 1, ka, kb, LIFT + 0.005, Math.floor(s) % 2 ? C.kerbBlack : C.kerbYellow)
      } else {
        const w = usW(s0)
        tmpC.copy(highway(s0) ? C.dust : C.kerbUs).lerp(C.kerbUs, w)
        quad(s0, s1, ka, kb, LIFT, tmpC)
      }
    }
  }

  // ---- markings (paint 1.5 cm above the asphalt)
  const lensFrom = bridge && bridge.lens ? bridge.lens.from : swap - 20
  const lensTo = bridge && bridge.lens ? bridge.lens.to : swap + 20
  const ZEBRA = [330, 640, 1380]
  const BREAKERS = [95, 205, 470, 560]
  const LADDERS = [2030, 2085, 2122, 2160, 2300, 2470, 2560, 2650, 2700, 2845, 3045, 3160, 3400]
  const paint = (s0, s1, o0, o1, color) => quad(s0, s1, o0, o1, PAINT, color)
  const inTunnel = s => tunnel && s > tunnel.from - 2 && s < tunnel.to + 2

  function markings(p0, p1) {
    // India: white centre dashes 3 m on 6 m from the market street to the lens (the Delhi lanes have none)
    for (let s = Math.ceil(p0 / 6) * 6; s < p1; s += 6) {
      if (s >= 312 && s + 3 <= lensFrom) paint(s, Math.min(s + 3, length), -0.07, 0.07, C.white)
    }
    for (let s = p0; s < p1 - 1e-6; s += STEP) {
      const s1 = Math.min(p1, s + STEP)
      const half = halfAt(s)
      // USA: the double yellow from the lens's end
      if (s >= lensTo - 1e-6) {
        paint(s, s1, -0.2, -0.08, C.yellow)
        paint(s, s1, 0.08, 0.2, C.yellow)
      }
      // white edge lines on the highway, the bridge and in the USA
      if ((highway(s) || s >= bridge.from) && !inTunnel(s)) {
        paint(s, s1, -half + 0.2, -half + 0.34, C.white)
        paint(s, s1, half - 0.34, half - 0.2, C.white)
      }
    }
    // the Swap: the two lanes' guide lines cross in a gentle X across the lens
    for (let s = Math.max(p0, lensFrom); s < Math.min(p1, lensTo); s += 3) {
      const u0 = (s - lensFrom) / (lensTo - lensFrom)
      const u1 = Math.min(1, (s + 1.5 - lensFrom) / (lensTo - lensFrom))
      for (const sign of [-1, 1]) {
        const a = sign * 1.75 * Math.cos(Math.PI * u0)
        const b = sign * 1.75 * Math.cos(Math.PI * u1)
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
      for (let o = -half + 0.3; o + 0.5 <= half - 0.2; o += 1) paint(s - 1.5, s + 1.5, o, o + 0.5, C.white)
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
      paint(s - 2, s - 1.8, -half, half, C.white)
      paint(s + 1.8, s + 2, -half, half, C.white)
      for (let o = -half + 0.3; o + 0.5 <= half - 0.2; o += 1) paint(s - 1.8, s + 1.8, o, o + 0.5, C.white)
      paint(s - 3.6, s - 3.2, 0.25, half - 0.2, C.white)
      paint(s + 3.2, s + 3.6, -half + 0.2, -0.25, C.white)
    }
  }

  // ---- side roads and the Capitol's plaza (shapes and heights from ground.js)
  const plazaLine = ground ? ground.spurs.find(line => line.disc) : null
  const pv = (x, y, z, color) => {
    buf.p.push(x, y, z)
    buf.c.push(color.r, color.g, color.b)
  }
  function spurRibbon(line) {
    const { xs, zs, ys } = line
    const n = xs.length
    const half = line.half
    const lanes = surface(line.from, 0, new THREE.Color())
    const path = walk(line.from, new THREE.Color())
    const kerbColour = line.from < 700 ? C.kerbYellow : line.from > 1660 ? C.kerbUs : C.dust
    const bands = [[-half - 1.5, -half - KERB, path], [-half - KERB, -half, kerbColour], [-half, half, lanes], [half, half + KERB, kerbColour], [half + KERB, half + 1.5, path]]
    const right = i => {
      const a = Math.max(0, i - 1)
      const b = Math.min(n - 1, i + 1)
      const dx = xs[b] - xs[a]
      const dz = zs[b] - zs[a]
      const l = Math.hypot(dx, dz) || 1
      return [-dz / l, dx / l]
    }
    const near = {}
    const covered = i => road.nearest(xs[i], zs[i], near).distance < halfAt(near.s) + SHOULDER + 0.2
    for (let i = 0; i < n - 1; i++) {
      // where the side road runs inside the main road's own strip, the main road is the surface
      if (covered(i) && covered(i + 1)) continue
      const [r0x, r0z] = right(i)
      const [r1x, r1z] = right(i + 1)
      const y0 = ys[i] + LIFT + 0.005
      const y1 = ys[i + 1] + LIFT + 0.005
      for (const [o0, o1, color] of bands) {
        pv(xs[i] + r0x * o0, y0, zs[i] + r0z * o0, color)
        pv(xs[i] + r0x * o1, y0, zs[i] + r0z * o1, color)
        pv(xs[i + 1] + r1x * o0, y1, zs[i + 1] + r1z * o0, color)
        pv(xs[i] + r0x * o1, y0, zs[i] + r0z * o1, color)
        pv(xs[i + 1] + r1x * o1, y1, zs[i + 1] + r1z * o1, color)
        pv(xs[i + 1] + r1x * o0, y1, zs[i + 1] + r1z * o0, color)
      }
    }
  }
  function plaza(line) {
    const { cx, cz, r, y } = line.disc
    const asphalt = C.asphaltUs
    // the loop is an asphalt ring round a pale paved centre (art pass: a 44 m dark disc read as mud under the finale light)
    const rings = [[0, r - 9.5, C.gravel], [r - 9.5, r - 9, C.kerbUs], [r - 9, r - 6, asphalt], [r - 6, r - 5.8, C.white], [r - 5.8, r - 1.85, asphalt], [r - 1.85, r - 1.5, C.kerbUs], [r - 1.5, r, C.gravel]]
    const seg = 72
    for (const [r0, r1, color] of rings) {
      for (let k = 0; k < seg; k++) {
        const a0 = (k / seg) * Math.PI * 2
        const a1 = ((k + 1) / seg) * Math.PI * 2
        const yy = y + LIFT + (color === C.white ? 0.012 : 0)
        // counter-clockwise seen from above: outer a0, inner a0, outer a1 ... (x = cos, z = sin turns clockwise from above)
        pv(cx + Math.cos(a0) * r0, yy, cz + Math.sin(a0) * r0, color)
        pv(cx + Math.cos(a1) * r1, yy, cz + Math.sin(a1) * r1, color)
        pv(cx + Math.cos(a0) * r1, yy, cz + Math.sin(a0) * r1, color)
        if (r0 > 0) {
          pv(cx + Math.cos(a0) * r0, yy, cz + Math.sin(a0) * r0, color)
          pv(cx + Math.cos(a1) * r0, yy, cz + Math.sin(a1) * r0, color)
          pv(cx + Math.cos(a1) * r1, yy, cz + Math.sin(a1) * r1, color)
        }
      }
    }
  }
  if (ground) {
    begin()
    for (const line of ground.spurs) {
      if (line.disc) plaza(line)
      else spurRibbon(line)
    }
    end('road-spurs')
  }

  // The main road stops where it meets the plaza.
  const last = plazaLine ? length - plazaLine.disc.r + 1.5 : length
  for (let p0 = 0; p0 < last; p0 += PIECE) {
    const p1 = Math.min(last, p0 + PIECE)
    begin()
    for (let s = p0; s < p1 - 1e-6; s += STEP) strips(s, Math.min(p1, s + STEP))
    markings(p0, p1)
    end(`road-${Math.round(p0)}`)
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
    group.removeFromParent()
  }

  return { group, material, pieces, colliders, outerAt, dispose }
}
