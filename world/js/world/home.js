/**
 * The home courtyard, dressed. The blockout/landmarks give the shell (the Delhi
 * gate on the lane side, eight Delhi houses round the other three, a charpai and
 * a hand pump); this puts the court in it: sandstone paving with a border and a
 * red runner to the gate, a rangoli on the axis, a neem on a round platform (a
 * chabutra), a tulsi vrindavan, terracotta pots, and string lights across the court.
 *
 * The court (site frame: x across, z toward the lane, the gate's inner face at
 * z 4.8) is a 9.4 x 9.8 m yard. The car drives on the terrain here, so the paving
 * is draped: every flag takes the terrain's own height plus a few centimetres,
 * and nothing paved has a collider. Only the chabutra and the tulsi plinth are
 * solid; the lane down the middle (x within 1.6 m of the axis) is kept clear for
 * the way out.
 *
 * One merged mesh on the shared Matte material, a second (unlit) one for the
 * bulbs, and the neem as a scatter record (rank 0) of the same model the
 * vegetation uses for 'neem'.
 *
 * ctx.systems.home: { object, triangles, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { tint } from '../core/materials.js'
import { getScatter } from './scatter.js'

const PIECE = 'home-house'
const TAU = Math.PI * 2

/** Heights above the ground. */
const LIFT = { mortar: 0.035, flag: 0.065, rangoli: 0.095, border: 0.075 }
const GAP = 0.018

const BUFF = ['#dcc79e', '#d4bd90', '#e0cba4', '#d0b685', '#d8c298']
const BUFF_DEEP = ['#c8ab7a', '#c3a572', '#cdb283']
const RED = ['#b2573d', '#a84f37', '#bb5f43', '#a04a34']
const DARK = ['#74463a', '#6b4033', '#7d4c3d']
const MORTAR = '#9c8466'
const INLAY = '#b86a4a'
const TIER = ['#c3ad83', '#d3bf95']
const COPING = '#e0cda6'
const WALL = '#b39d76'
const SOIL = '#7f6244'
const POT = ['#b4623f', '#a8573a', '#bd6c47']
const LEAF = ['#5f8a45', '#4f7a3b', '#6d9a4c', '#58823f']
const BLOOM = ['#e08a1e', '#d9a21f', '#c9506a', '#efe4cf']
const STUCCO = '#e7d3b0'
const STUCCO_SHADE = '#cfb58b'
const WIRE = '#3a3128'
const BULB = ['#ffd9a0', '#ffc07a', '#fff0c8', '#ffb06a']

/** Rangoli colours: warm, a little muted. */
const RANGOLI = { marigold: '#dd9122', saffron: '#c96a28', white: '#efe4cf', rose: '#b84f6a', leaf: '#4f7a45', teal: '#2f7f7a' }

const hash = k => {
  const v = Math.sin(k * 12.9898 + 78.233) * 43758.5453
  return v - Math.floor(v)
}
const pick = (list, k) => list[Math.floor(hash(k) * list.length)]

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  const piece = blockout && blockout.pieces ? blockout.pieces.get(PIECE) : null
  if (!piece || !ctx.terrain) return {}
  const f = piece.facing || 0
  const cf = Math.cos(f)
  const sf = Math.sin(f)
  const ground = (x, z) => ctx.terrain.heightAt(x, z)
  /** World x, z of a point in the court's frame. */
  const world = (lx, lz) => [piece.x + lx * cf + lz * sf, piece.z - lx * sf + lz * cf]
  /** The ground point under local (lx, lz), `lift` above the terrain. */
  const P = (lx, lz, lift = 0) => {
    const [x, z] = world(lx, lz)
    return [x, ground(x, z) + lift, z]
  }

  // ---- raw triangles (the paving)
  const position = []
  const normal = []
  const color = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const n = new THREE.Vector3()
  const paint = new THREE.Color()
  function tri(p, q, r, hex, hx = 0, hy = 1, hz = 0) {
    a.set(p[0], p[1], p[2])
    b.set(q[0], q[1], q[2])
    c.set(r[0], r[1], r[2])
    n.subVectors(b, a).cross(c.sub(a))
    const len = n.length()
    if (len < 1e-9) return
    n.divideScalar(len)
    let u = q
    let v = r
    if (n.x * hx + n.y * hy + n.z * hz < 0) {
      n.negate()
      u = r
      v = q
    }
    paint.set(hex)
    for (const point of [p, u, v]) {
      position.push(point[0], point[1], point[2])
      normal.push(n.x, n.y, n.z)
      color.push(paint.r, paint.g, paint.b)
    }
  }
  const quad = (p, q, r, s, hex) => {
    tri(p, q, r, hex)
    tri(p, r, s, hex)
  }
  /** A flag: the local rectangle x0..x1, z0..z1 at `lift`, pulled in by `inset`, in one colour. */
  const flag = (x0, x1, z0, z1, lift, hex, inset = 0) =>
    quad(P(x0 + inset, z0 + inset, lift), P(x1 - inset, z0 + inset, lift), P(x1 - inset, z1 - inset, lift), P(x0 + inset, z1 - inset, lift), hex)
  /** A mortar bed and its flags: nx by nz cells over the rectangle, colours from fn(i, j, cx, cz). */
  function laid(x0, x1, z0, z1, nx, nz, fn, lift = LIFT.flag) {
    const dx = (x1 - x0) / nx
    const dz = (z1 - z0) / nz
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const ax = x0 + i * dx
        const az = z0 + j * dz
        flag(ax, ax + dx, az, az + dz, LIFT.mortar, MORTAR)
        flag(ax, ax + dx, az, az + dz, lift, fn(i, j, ax + dx / 2, az + dz / 2), GAP)
      }
    }
  }

  // ---- the plan of the court, in its own frame
  const HW = 4.85 // the walls' inner faces are at |x| 4.7; the paving tucks 0.15 under them
  const Z0 = -5.0
  const Z1 = 4.8
  const FIELD = { x: 4.1, z0: -4.3, z1: 4.1 }
  const BORDER = 4.85
  const PASSAGE = 1.95 // the border opens at the gate's passage
  const RUNNER = 0.82

  // the field: sandstone flags, a terracotta runner from the rangoli to the gate
  laid(-FIELD.x, FIELD.x, FIELD.z0, FIELD.z1, 10, 10, (i, j, cx, cz) => {
    const seed = i * 31 + j * 7 + 5
    if (Math.abs(cx) < RUNNER && cz > 1.9) return pick(RED, seed)
    if ((i + j) % 2) return pick(BUFF_DEEP, seed)
    return pick(BUFF, seed)
  })
  // the gate's threshold: the runner carries on to the passage, buff either side of it
  laid(-PASSAGE, PASSAGE, FIELD.z1, Z1, 5, 1, (i, j, cx) => (Math.abs(cx) < RUNNER ? pick(RED, 80 + i) : pick(BUFF_DEEP, 90 + i)))
  // the inlay line round the field
  const line = FIELD.x + 0.15
  flag(-line, line, FIELD.z0 - 0.15, FIELD.z0, LIFT.border, INLAY, 0.01)
  flag(-line, -FIELD.x, FIELD.z0, FIELD.z1 + 0.15, LIFT.border, INLAY, 0.01)
  flag(FIELD.x, line, FIELD.z0, FIELD.z1 + 0.15, LIFT.border, INLAY, 0.01)
  flag(-line, -PASSAGE, FIELD.z1, FIELD.z1 + 0.15, LIFT.border, INLAY, 0.01)
  flag(PASSAGE, line, FIELD.z1, FIELD.z1 + 0.15, LIFT.border, INLAY, 0.01)
  // the border: two courses of dark brick, longer flags, along the sides and the back, and the front either side of the passage
  // back: side to side, two courses
  laid(-BORDER, BORDER, Z0, FIELD.z0 - 0.15, 11, 2, (i, j) => pick(DARK, 200 + i * 3 + j), LIFT.border)
  // sides: two courses each, from the back border to the gate
  laid(-BORDER, -FIELD.x - 0.15, FIELD.z0 - 0.15, Z1, 2, 10, (i, j) => pick(DARK, 300 + i * 17 + j), LIFT.border)
  laid(FIELD.x + 0.15, BORDER, FIELD.z0 - 0.15, Z1, 2, 10, (i, j) => pick(DARK, 340 + i * 17 + j), LIFT.border)
  // the front, either side of the passage
  laid(-(FIELD.x + 0.15), -PASSAGE, FIELD.z1 + 0.15, Z1, 5, 1, (i, j) => pick(DARK, 400 + i), LIFT.border)
  laid(PASSAGE, FIELD.x + 0.15, FIELD.z1 + 0.15, Z1, 5, 1, (i, j) => pick(DARK, 420 + i), LIFT.border)

  // ---- the rangoli on the axis
  const RG = { x: 0, z: 0.35 }
  {
    const at = (r, t, lift = LIFT.rangoli) => P(RG.x + r * Math.cos(t), RG.z + r * Math.sin(t), lift)
    const seg = (r0, r1, t0, t1, hex, lift) => quad(at(r0, t0, lift), at(r1, t0, lift), at(r1, t1, lift), at(r0, t1, lift), hex)
    const lift2 = LIFT.rangoli + 0.012
    // a dark ring to set it off the flags
    for (let i = 0; i < 40; i++) seg(1.62, 1.72, (i / 40) * TAU, ((i + 1) / 40) * TAU, RANGOLI.leaf, LIFT.rangoli)
    // an outer ring of white dots
    for (let i = 0; i < 24; i++) {
      const t = ((i + 0.5) / 24) * TAU
      seg(1.4, 1.52, t - 0.05, t + 0.05, RANGOLI.white, lift2)
    }
    // sixteen teeth, alternating
    for (let i = 0; i < 16; i++) {
      const t0 = (i / 16) * TAU
      const t1 = ((i + 1) / 16) * TAU
      const tm = (t0 + t1) / 2
      tri(at(0.95, t0), at(1.34, tm), at(0.95, t1), i % 2 ? RANGOLI.saffron : RANGOLI.white, 0, 1, 0)
    }
    // a green band
    for (let i = 0; i < 32; i++) seg(0.82, 0.95, (i / 32) * TAU, ((i + 1) / 32) * TAU, RANGOLI.leaf, LIFT.rangoli)
    // eight petals in rose and marigold
    for (let i = 0; i < 8; i++) {
      const t0 = (i / 8) * TAU
      const t1 = ((i + 1) / 8) * TAU
      const tm = (t0 + t1) / 2
      tri(at(0.28, t0 + 0.06), at(0.82, tm), at(0.28, t1 - 0.06), i % 2 ? RANGOLI.rose : RANGOLI.marigold, 0, 1, 0)
      tri(at(0.28, t0 + 0.06), at(0.5, tm), at(0.28, t1 - 0.06), i % 2 ? RANGOLI.white : RANGOLI.saffron, 0, 1, 0)
    }
    // the middle: a marigold disc with a white eye
    for (let i = 0; i < 16; i++) {
      const t0 = (i / 16) * TAU
      const t1 = ((i + 1) / 16) * TAU
      tri(at(0, 0), at(0.3, t0), at(0.3, t1), RANGOLI.marigold, 0, 1, 0)
      tri(at(0, 0, lift2), at(0.13, t0, lift2), at(0.13, t1, lift2), RANGOLI.white, 0, 1, 0)
    }
  }

  // ---- the chabutra: a round platform in the court's left front, the neem standing on it
  const NEEM = { x: -3.05, z: 1.7, r: 1.35 }
  const PLATFORM_TOP = 0.46
  {
    const tiers = [
      { r: NEEM.r, y: 0.2, color: TIER[0] },
      { r: NEEM.r - 0.26, y: PLATFORM_TOP, color: TIER[1] },
    ]
    const segments = 24
    const ringAt = (r, t, y) => P(NEEM.x + r * Math.cos(t), NEEM.z + r * Math.sin(t), y)
    let lower = -0.1
    for (const tier of tiers) {
      for (let i = 0; i < segments; i++) {
        const t0 = (i / segments) * TAU
        const t1 = ((i + 1) / segments) * TAU
        const p0 = ringAt(tier.r, t0, tier.y)
        const p1 = ringAt(tier.r, t1, tier.y)
        const q0 = ringAt(tier.r, t0, lower)
        const q1 = ringAt(tier.r, t1, lower)
        const mx = (p0[0] + p1[0]) / 2 - world(NEEM.x, NEEM.z)[0]
        const mz = (p0[2] + p1[2]) / 2 - world(NEEM.x, NEEM.z)[1]
        tri(p0, p1, q1, tier.color, mx, 0, mz)
        tri(p0, q1, q0, tier.color, mx, 0, mz)
      }
      lower = tier.y
    }
    const inner = 0.7
    const soil = PLATFORM_TOP - 0.06
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * TAU
      const t1 = ((i + 1) / segments) * TAU
      // the step between the two tiers, the coping on top, a short inner wall and the soil
      quad(ringAt(tiers[1].r, t0, tiers[0].y), ringAt(tiers[0].r, t0, tiers[0].y), ringAt(tiers[0].r, t1, tiers[0].y), ringAt(tiers[1].r, t1, tiers[0].y), tiers[0].color)
      quad(ringAt(inner, t0, PLATFORM_TOP), ringAt(tiers[1].r, t0, PLATFORM_TOP), ringAt(tiers[1].r, t1, PLATFORM_TOP), ringAt(inner, t1, PLATFORM_TOP), COPING)
      const w0 = ringAt(inner, t0, PLATFORM_TOP)
      const w1 = ringAt(inner, t1, PLATFORM_TOP)
      const [ox, oz] = world(NEEM.x, NEEM.z)
      const mx = (w0[0] + w1[0]) / 2 - ox
      const mz = (w0[2] + w1[2]) / 2 - oz
      tri(w0, w1, ringAt(inner, t1, soil), WALL, -mx, 0, -mz)
      tri(w0, ringAt(inner, t1, soil), ringAt(inner, t0, soil), WALL, -mx, 0, -mz)
      tri(P(NEEM.x, NEEM.z, soil), ringAt(inner, t0, soil), ringAt(inner, t1, soil), SOIL, 0, 1, 0)
    }
  }

  // ---- solids from primitives
  const parts = []
  const tmp = new THREE.Object3D()
  function push(geometry, hex, x, y, z, { ry = 0, sx = 1, sy = 1, sz = 1 } = {}) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    if (g !== geometry) geometry.dispose()
    if (g.attributes.uv) g.deleteAttribute('uv')
    tmp.position.set(x, y, z)
    tmp.rotation.set(0, ry, 0)
    tmp.scale.set(sx, sy, sz)
    tmp.updateMatrix()
    g.applyMatrix4(tmp.matrix)
    tint(g, hex)
    parts.push(g)
  }
  /** Same, at a local court point (the terrain gives the y) and turned to the court's frame. */
  function solid(geometry, hex, lx, lz, lift, opts = {}) {
    const [x, y, z] = P(lx, lz, lift)
    push(geometry, hex, x, y, z, { ...opts, ry: (opts.ry || 0) + f })
  }

  /** A terracotta pot with a plant in it. */
  let potCount = 0
  function pot(lx, lz, size, seed, bloom = true) {
    const k = potCount++ + seed
    solid(new THREE.CylinderGeometry(0.2 * size, 0.14 * size, 0.36 * size, 10).translate(0, 0.18 * size, 0), pick(POT, k), lx, lz, LIFT.flag)
    solid(new THREE.CylinderGeometry(0.215 * size, 0.2 * size, 0.06 * size, 10).translate(0, 0.37 * size, 0), pick(POT, k + 1), lx, lz, LIFT.flag)
    solid(new THREE.IcosahedronGeometry(0.3 * size, 0).translate(0, 0.6 * size, 0), pick(LEAF, k), lx, lz, LIFT.flag, { ry: hash(k) * TAU, sy: 0.85 })
    solid(new THREE.IcosahedronGeometry(0.2 * size, 0).translate(0.12 * size, 0.78 * size, 0.05 * size), pick(LEAF, k + 2), lx, lz, LIFT.flag, { ry: hash(k + 3) * TAU })
    if (bloom) {
      for (let i = 0; i < 3; i++) {
        const t = hash(k * 5 + i) * TAU
        solid(new THREE.IcosahedronGeometry(0.075 * size, 0).translate(Math.cos(t) * 0.18 * size, (0.74 + hash(k + i) * 0.14) * size, Math.sin(t) * 0.18 * size), pick(BLOOM, k + i), lx, lz, LIFT.flag)
      }
    }
  }
  // flanking the passage, and in the front corners
  pot(-2.25, 4.4, 1.35, 1)
  pot(2.25, 4.4, 1.35, 4)
  pot(-4.3, 4.3, 1.1, 7)
  pot(-3.65, 4.5, 0.8, 9)
  // along the right wall
  pot(4.4, 0.2, 1, 11)
  pot(4.4, -0.55, 0.8, 13)
  pot(4.4, -1.2, 1.05, 15)
  // along the back wall
  pot(-1.4, -4.55, 1, 17)
  pot(-0.7, -4.6, 0.8, 19, false)
  pot(1.6, -4.55, 1.1, 21)
  pot(2.3, -4.6, 0.85, 23)

  // ---- the tulsi vrindavan: a stuccoed plinth with a niche, the plant on top, a diya in the niche
  const TULSI = { x: 3.65, z: 3.35 }
  solid(new THREE.BoxGeometry(0.95, 0.12, 0.95).translate(0, 0.06, 0), STUCCO_SHADE, TULSI.x, TULSI.z, LIFT.flag)
  solid(new THREE.BoxGeometry(0.8, 0.55, 0.8).translate(0, 0.39, 0), STUCCO, TULSI.x, TULSI.z, LIFT.flag)
  solid(new THREE.BoxGeometry(0.9, 0.07, 0.9).translate(0, 0.705, 0), COPING, TULSI.x, TULSI.z, LIFT.flag)
  // the niche on the face toward the court's middle (local -x, so it looks at the car)
  solid(new THREE.BoxGeometry(0.03, 0.26, 0.24).translate(-0.4, 0.4, 0), '#7b4a38', TULSI.x, TULSI.z, LIFT.flag)
  solid(new THREE.CylinderGeometry(0.035, 0.03, 0.025, 8).translate(-0.385, 0.3, 0), '#ffc07a', TULSI.x, TULSI.z, LIFT.flag)
  // the planting bed on top, and the plant
  solid(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 10).translate(0, 0.79, 0), SOIL, TULSI.x, TULSI.z, LIFT.flag)
  solid(new THREE.IcosahedronGeometry(0.28, 0).translate(0, 1.07, 0), '#5a8a46', TULSI.x, TULSI.z, LIFT.flag, { sy: 1.2 })
  solid(new THREE.IcosahedronGeometry(0.17, 0).translate(0.08, 1.35, -0.03), '#6d9a4c', TULSI.x, TULSI.z, LIFT.flag)
  // a small red flag on a stick
  solid(new THREE.BoxGeometry(0.012, 0.4, 0.012).translate(0.17, 1.2, 0.17), '#5c4636', TULSI.x, TULSI.z, LIFT.flag)
  solid(new THREE.BoxGeometry(0.2, 0.09, 0.012).translate(0.27, 1.36, 0.17), '#c9501f', TULSI.x, TULSI.z, LIFT.flag)

  // ---- string lights: two strands across the court, a wire and warm bulbs
  const bulbs = []
  const wires = []
  function strand(lz, yLeft, yRight, sag, seed) {
    const xa = -4.62
    const xb = 4.62
    const segments = 26
    const point = u => {
      const x = xa + (xb - xa) * u
      const [wx, wz] = world(x, lz)
      const y = ground(wx, wz) + yLeft + (yRight - yLeft) * u - 4 * sag * u * (1 - u)
      return [wx, y, wz]
    }
    for (let i = 0; i < segments; i++) {
      const p = point(i / segments)
      const q = point((i + 1) / segments)
      const length = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])
      const g = new THREE.BoxGeometry(0.022, 0.022, length)
      const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...q), new THREE.Vector3(...p), new THREE.Vector3(0, 1, 0))
      m.setPosition((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2)
      g.applyMatrix4(m)
      wires.push(tint(g.toNonIndexed(), WIRE))
      if (g.attributes.uv) g.deleteAttribute('uv')
    }
    const count = 17
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5) / count
      const p = point(u)
      const g = new THREE.IcosahedronGeometry(0.075, 0) // already non-indexed
      g.deleteAttribute('uv')
      g.translate(p[0], p[1] - 0.1, p[2])
      bulbs.push(tint(g, pick(BULB, seed + i)))
      // its short drop wire
      const d = new THREE.BoxGeometry(0.012, 0.1, 0.012).toNonIndexed()
      d.deleteAttribute('uv')
      d.translate(p[0], p[1] - 0.05, p[2])
      wires.push(tint(d, WIRE))
    }
    // hooks into the walls
    for (const [u, side] of [[0, 1], [1, 1]]) {
      const p = point(u)
      const g = new THREE.BoxGeometry(0.07, 0.07, 0.07).toNonIndexed()
      g.deleteAttribute('uv')
      g.translate(p[0], p[1], p[2])
      wires.push(tint(g, '#2f2b27'))
      void side
    }
  }
  strand(-0.4, 5.7, 6.2, 0.55, 3)
  strand(2.6, 6.6, 6.2, 0.6, 11)
  for (const g of wires) parts.push(g)

  // ---- build the one Matte mesh and the bulbs
  const pavingGeometry = new THREE.BufferGeometry()
  pavingGeometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  pavingGeometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  pavingGeometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  parts.push(pavingGeometry)
  const geometry = merge(parts)
  const glowGeometry = merge(bulbs)

  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  const mesh = new THREE.Mesh(geometry, matte)
  mesh.name = 'home-court'
  mesh.receiveShadow = true
  mesh.castShadow = false
  const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
  const glow = new THREE.Mesh(glowGeometry, glowMaterial)
  glow.name = 'home-bulbs'
  const root = new THREE.Group()
  root.name = 'home'
  root.add(mesh, glow)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  // ---- physics: the chabutra and the tulsi plinth are solid, nothing else is
  const colliders = []
  {
    const R = ctx.RAPIER
    const [nx, ny, nz] = P(NEEM.x, NEEM.z, 0)
    colliders.push(ctx.physics.addStatic(R.ColliderDesc.cylinder(0.25, NEEM.r).setTranslation(nx, ny + 0.2, nz).setCollisionGroups(GROUPS.world)))
    const [tx, ty, tz] = P(TULSI.x, TULSI.z, 0)
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), f)
    colliders.push(
      ctx.physics.addStatic(
        R.ColliderDesc.cuboid(0.47, 0.37, 0.47)
          .setTranslation(tx, ty + 0.37, tz)
          .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
          .setCollisionGroups(GROUPS.world)
      )
    )
  }

  // ---- the neem: the vegetation's own model, on the platform, always shown
  {
    const [x, y, z] = P(NEEM.x, NEEM.z, PLATFORM_TOP - 0.06)
    const scatter = getScatter(ctx)
    scatter.excl.circle(x, z, 3.2, 'tree')
    scatter.plan.add({ model: 'BroadleafTree02', x, z, y, yaw: 1.3, scale: 0.42, rank: 0, owner: 'home', collide: true, sink: 0.05 })
  }

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    geometry.dispose()
    glowGeometry.dispose()
    glowMaterial.dispose()
  }

  return { object: root, triangles: (position.length + geometry.attributes.position.count * 3) / 9, dispose }
}

/** Non-indexed geometries with position, normal and colour, as one. */
function merge(list) {
  let count = 0
  for (const g of list) count += g.attributes.position.count
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const color = new Float32Array(count * 3)
  let offset = 0
  for (const g of list) {
    position.set(g.attributes.position.array, offset * 3)
    normal.set(g.attributes.normal.array, offset * 3)
    color.set(g.attributes.color.array, offset * 3)
    offset += g.attributes.position.count
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(position, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  out.setAttribute('color', new THREE.BufferAttribute(color, 3))
  out.computeBoundingSphere()
  return out
}
