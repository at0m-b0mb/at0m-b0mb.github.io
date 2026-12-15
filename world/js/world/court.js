/**
 * The Qutub Minar's paved court, in place of the layout's plain sand disc
 * ('qutub-court'). Red sandstone and buff flagstones laid in rings round the
 * tower's base, eight red spokes running out from it, a darker border of two
 * courses, and a low kerb at the rim with a gap where the spur road comes in.
 * The road's last stretch is paved into the court as a threshold. Under each
 * of the three neems a round platform with a low wall, the soil dished inside.
 *
 * The car drives on the terrain here (the blockout disc never had a collider),
 * and the terrain wanders about 0.3 m under the disc's flat top. So the paving
 * is draped on the ground: every flag is cut from the terrain's own height
 * plus a few centimetres, and the drive over it stays exactly as smooth as the
 * ground was. The kerb is the only thing that stands proud, and it is a hand's
 * width. Nothing here has a collider.
 *
 * The tower's base lip and its plaque (the model's own) stand through the
 * paving untouched: the inner disc ends at the base, and nothing is laid taller
 * than the plaque's plinth. The lawn (ground.js, from 26.5 m out) starts just
 * beyond the kerb. One merged mesh on the shared Matte material.
 *
 * ctx.systems.court: { object, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'

const PIECE = 'qutub-court'
const SPUR = 'qutub-court'
/** Heights above the ground: the mortar, the flags, the plinth ring, the kerb's top. */
const LIFT = { mortar: 0.04, flag: 0.065, ring: 0.1, kerb: 0.17, apron: 0.085 }
const GAP = 0.02
/** Radii, from the Minar's axis. */
const R = {
  base: 5.0,
  ring: 5.6,
  flagsTo: 24.3,
  border: 25.8,
  kerbIn: 25.8,
  out: 26.35,
}
const FLAG = 1.35
const ROW_WIDTH = (R.flagsTo - R.ring) / 17
/** 17 rows of flags from the base out: B buff, R red sandstone, C a chequer of two buffs. */
const ROWS = 'BBBRBCBBRBCBBRBBB'
/** The neems' platforms (vegetation.js: three neems 21 m out, from 0.6 rad round). */
const NEEMS = { r: 21, from: 0.6, count: 3 }
/** The spokes: 8 of them, one of which runs down the road's entry. */
const SPOKES = 8

const BUFF = ['#dcc79e', '#d4bd90', '#e0cba4', '#d0b685', '#d8c298']
const RED = ['#b2573d', '#a84f37', '#bb5f43', '#a04a34', '#b55a40']
const BUFF_DEEP = ['#c8ab7a', '#c3a572', '#cdb283']
const SPOKE = ['#9a4a34', '#924530', '#a24f38']
const DARK = ['#6b4033', '#5f372c', '#74463a']
const MORTAR = '#9c8466'
const CENTRE = '#7b3d2d'
const PLINTH = '#e3d0a9'
const KERB_TOP = '#dac8a2'
const KERB_SIDE = '#b39d76'
const SOIL = '#8c6b49'
const TIER = ['#c3ad83', '#d3bf95']
const COPING = '#e0cda6'

const TAU = Math.PI * 2

const hash = k => {
  const v = Math.sin(k * 12.9898 + 78.233) * 43758.5453
  return v - Math.floor(v)
}
const pick = (list, k) => list[Math.floor(hash(k) * list.length)]

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  const piece = blockout && blockout.pieces ? blockout.pieces.get(PIECE) : null
  if (!piece || !ctx.terrain) return {}
  const cx = piece.x
  const cz = piece.z
  const ground = (x, z) => ctx.terrain.heightAt(x, z)

  // ---- where the spur road comes in: the ray from the tower through the road's last point
  let entry = { angle: Math.atan2(24, 21), end: 31.9, half: 2.25 }
  {
    const line = ctx.terrain.ground && ctx.terrain.ground.spurs ? ctx.terrain.ground.spurs.find(entry => entry.id === SPUR) : null
    if (line && line.xs && line.xs.length) {
      const last = line.xs.length - 1
      const dx = line.xs[last] - cx
      const dz = line.zs[last] - cz
      entry = { angle: Math.atan2(dz, dx), end: Math.hypot(dx, dz), half: line.half || 2.25 }
    }
  }
  const GATE = (entry.half + 0.75) / R.out

  // ---- the kerb's segments: which of the 192 stand, which are the gate
  const KERB_SEGMENTS = 192
  const KERB_KEEP = Array.from({ length: KERB_SEGMENTS }, (_, i) => {
    let d = Math.abs((((i + 0.5) / KERB_SEGMENTS) * TAU) - entry.angle) % TAU
    if (d > Math.PI) d = TAU - d
    return !(d < GATE)
  })

  // ---- raw triangles
  const position = []
  const normal = []
  const color = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const n = new THREE.Vector3()
  const paint = new THREE.Color()
  /** One triangle, wound to face `hint` (a direction), in one colour. */
  function tri(p, q, r, hex, hx, hy, hz) {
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
  /** A quad (any order round it), facing up. */
  function top(p, q, r, s, hex) {
    tri(p, q, r, hex, 0, 1, 0)
    tri(p, r, s, hex, 0, 1, 0)
  }
  /** A vertical quad p-q (top edge) over p'-q' (bottom edge), facing away from (ox, oz) when `out`, else toward it. */
  function wall(p, q, pb, qb, hex, out = true) {
    const mx = (p[0] + q[0]) / 2 - cx
    const mz = (p[2] + q[2]) / 2 - cz
    const s = out ? 1 : -1
    tri(p, q, qb, hex, mx * s, 0, mz * s)
    tri(p, qb, pb, hex, mx * s, 0, mz * s)
  }
  /** The ground point at radius r, angle t, `lift` above the terrain. */
  const at = (r, t, lift) => {
    const x = cx + r * Math.cos(t)
    const z = cz + r * Math.sin(t)
    return [x, ground(x, z) + lift, z]
  }
  /** A flag or a mortar cell: the sector r0..r1, t0..t1, pulled in by `inset`. */
  function sector(r0, r1, t0, t1, lift, hex, inset = 0) {
    const ra = r0 + inset
    const rb = r1 - inset
    const da = inset / ra
    const db = inset / rb
    top(at(ra, t0 + da, lift), at(rb, t0 + db, lift), at(rb, t1 - db, lift), at(ra, t1 - da, lift), hex)
  }

  // ---- the middle: a dark disc under the tower's base, then a pale plinth ring
  {
    const segments = 36
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * TAU
      const t1 = ((i + 1) / segments) * TAU
      const centre = at(0, 0, LIFT.flag)
      tri(centre, at(R.base * 0.5, t0, LIFT.flag), at(R.base * 0.5, t1, LIFT.flag), CENTRE, 0, 1, 0)
      sector(R.base * 0.5, R.base, t0, t1, LIFT.flag, CENTRE)
    }
    const ring = 56
    for (let i = 0; i < ring; i++) {
      const t0 = (i / ring) * TAU
      const t1 = ((i + 1) / ring) * TAU
      sector(R.base, R.ring, t0, t1, LIFT.ring, PLINTH)
      wall(at(R.ring, t0, LIFT.ring), at(R.ring, t1, LIFT.ring), at(R.ring, t0, LIFT.flag - 0.02), at(R.ring, t1, LIFT.flag - 0.02), KERB_SIDE)
    }
  }

  // ---- the flags: mortar under every cell, a flag a hair above it
  function laid(r0, r1, kind, courseSeed, length) {
    const count = SPOKES * Math.max(1, Math.round((TAU * (r0 + r1)) / 2 / (SPOKES * length)))
    const per = count / SPOKES
    for (let j = 0; j < count; j++) {
      // flag j is centred on t = entry + j steps, so a spoke's flags fall on the axes
      const t0 = entry.angle + (j - 0.5) * (TAU / count)
      const t1 = t0 + TAU / count
      const seed = courseSeed * 977 + j
      sector(r0, r1, t0, t1, LIFT.mortar, MORTAR)
      let hex
      if (kind === 'D') hex = j === 0 ? pick(SPOKE, seed) : pick(DARK, seed)
      else if (j % per === 0) hex = kind === 'R' ? pick(SPOKE, seed) : pick(RED, seed)
      else if (kind === 'R') hex = pick(RED, seed)
      else if (kind === 'C') hex = j % 2 ? pick(BUFF_DEEP, seed) : pick(BUFF, seed)
      else hex = pick(BUFF, seed)
      sector(r0, r1, t0, t1, LIFT.flag, hex, GAP)
    }
  }
  for (let i = 0; i < ROWS.length; i++) {
    const r0 = R.ring + i * ROW_WIDTH
    laid(r0, r0 + ROW_WIDTH, ROWS[i], i + 1, FLAG)
  }
  // the border: two courses, longer flags, darker
  const mid = (R.flagsTo + R.border) / 2
  laid(R.flagsTo, mid, 'D', 40, 1.75)
  laid(mid, R.border, 'D', 41, 1.75)

  // ---- the kerb: a low wall of buff stone, open at the road's gate
  {
    const segments = KERB_SEGMENTS
    const keep = KERB_KEEP
    /** The squared-off end of the wall at angle t, facing along the tangent by `dir` (+1 toward larger t). */
    const endFace = (t, dir) => {
      const p0 = at(R.kerbIn, t, LIFT.kerb)
      const p1 = at(R.out, t, LIFT.kerb)
      const q0 = at(R.kerbIn, t, LIFT.mortar)
      const q1 = at(R.out, t, -0.08)
      const hx = -Math.sin(t) * dir
      const hz = Math.cos(t) * dir
      tri(p0, p1, q1, KERB_SIDE, hx, 0, hz)
      tri(p0, q1, q0, KERB_SIDE, hx, 0, hz)
    }
    for (let i = 0; i < segments; i++) {
      if (!keep[i]) continue
      const t0 = (i / segments) * TAU
      const t1 = ((i + 1) / segments) * TAU
      const inner0 = at(R.kerbIn, t0, LIFT.kerb)
      const inner1 = at(R.kerbIn, t1, LIFT.kerb)
      const outer0 = at(R.out, t0, LIFT.kerb)
      const outer1 = at(R.out, t1, LIFT.kerb)
      top(inner0, outer0, outer1, inner1, KERB_TOP)
      wall(outer0, outer1, at(R.out, t0, -0.08), at(R.out, t1, -0.08), KERB_SIDE)
      wall(inner0, inner1, at(R.kerbIn, t0, LIFT.mortar), at(R.kerbIn, t1, LIFT.mortar), KERB_SIDE, false)
      if (!keep[(i + segments - 1) % segments]) endFace(t0, -1)
      if (!keep[(i + 1) % segments]) endFace(t1, 1)
    }
  }

  // ---- the threshold: the road's last stretch paved into the court, easing down to the road's own height
  {
    const u0 = R.flagsTo
    const u1 = entry.end
    const rows = Math.max(2, Math.round((u1 - u0) / 1.5))
    const half = entry.half
    const edge = 0.32
    const cols = [-half - edge, -half, -half / 3, half / 3, half, half + edge]
    const ca = Math.cos(entry.angle)
    const sa = Math.sin(entry.angle)
    const lift = u => {
      const t = Math.min(1, Math.max(0, (u - R.out) / (u1 - R.out)))
      return LIFT.apron + (0.04 - LIFT.apron) * t
    }
    const pointAt = (u, v, extra = 0) => {
      const x = cx + u * ca - v * sa
      const z = cz + u * sa + v * ca
      return [x, ground(x, z) + lift(u) + extra, z]
    }
    for (let i = 0; i < rows; i++) {
      const ua = u0 + ((u1 - u0) * i) / rows
      const ub = u0 + ((u1 - u0) * (i + 1)) / rows
      for (let k = 0; k < cols.length - 1; k++) {
        const side = k === 0 || k === cols.length - 2
        const centre = k === 2
        const seed = 700 + i * 7 + k
        const hex = side ? pick(DARK, seed) : centre ? pick(RED, seed) : pick(BUFF, seed)
        const inset = side ? 0 : GAP
        top(
          pointAt(ua + inset, cols[k] + inset),
          pointAt(ub - inset, cols[k] + inset),
          pointAt(ub - inset, cols[k + 1] - inset),
          pointAt(ua + inset, cols[k + 1] - inset),
          hex
        )
      }
      // mortar under the joints
      top(pointAt(ua, cols[0], -0.025), pointAt(ub, cols[0], -0.025), pointAt(ub, cols[5], -0.025), pointAt(ua, cols[5], -0.025), MORTAR)
    }
  }

  // ---- the neems' platforms: two low tiers, a coping ring, the soil dished inside
  function platform(x, z) {
    const base = ground(x, z) + LIFT.flag
    const tiers = [
      { r: 1.85, y: base + 0.13, color: TIER[0] },
      { r: 1.45, y: base + 0.27, color: TIER[1] },
    ]
    const segments = 20
    let lower = base - 0.12
    for (const tier of tiers) {
      for (let i = 0; i < segments; i++) {
        const t0 = (i / segments) * TAU
        const t1 = ((i + 1) / segments) * TAU
        const p0 = [x + tier.r * Math.cos(t0), tier.y, z + tier.r * Math.sin(t0)]
        const p1 = [x + tier.r * Math.cos(t1), tier.y, z + tier.r * Math.sin(t1)]
        const q0 = [p0[0], lower, p0[2]]
        const q1 = [p1[0], lower, p1[2]]
        const mx = (p0[0] + p1[0]) / 2 - x
        const mz = (p0[2] + p1[2]) / 2 - z
        tri(p0, p1, q1, tier.color, mx, 0, mz)
        tri(p0, q1, q0, tier.color, mx, 0, mz)
      }
      lower = tier.y
    }
    // top: coping ring, then a short inner wall down to the soil
    const topY = tiers[1].y
    const soilY = topY - 0.07
    const inner = 1.15
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * TAU
      const t1 = ((i + 1) / segments) * TAU
      const ring = (r, t, y) => [x + r * Math.cos(t), y, z + r * Math.sin(t)]
      top(ring(inner, t0, topY), ring(tiers[1].r, t0, topY), ring(tiers[1].r, t1, topY), ring(inner, t1, topY), COPING)
      // a tier's lower top (the broad step) between the two walls
      top(ring(tiers[1].r, t0, tiers[0].y), ring(tiers[0].r, t0, tiers[0].y), ring(tiers[0].r, t1, tiers[0].y), ring(tiers[1].r, t1, tiers[0].y), tiers[0].color)
      const w0 = ring(inner, t0, topY)
      const w1 = ring(inner, t1, topY)
      const mx = (w0[0] + w1[0]) / 2 - x
      const mz = (w0[2] + w1[2]) / 2 - z
      tri(w0, w1, ring(inner, t1, soilY), KERB_SIDE, -mx, 0, -mz)
      tri(w0, ring(inner, t1, soilY), ring(inner, t0, soilY), KERB_SIDE, -mx, 0, -mz)
      tri([x, soilY, z], ring(inner, t0, soilY), ring(inner, t1, soilY), SOIL, 0, 1, 0)
    }
  }
  for (let i = 0; i < NEEMS.count; i++) {
    const t = NEEMS.from + (i * TAU) / NEEMS.count
    platform(cx + Math.cos(t) * NEEMS.r, cz + Math.sin(t) * NEEMS.r)
  }

  // ---- build
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
  geometry.computeBoundingSphere()
  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  const mesh = new THREE.Mesh(geometry, matte)
  mesh.name = 'court-paving'
  mesh.receiveShadow = true
  mesh.castShadow = false
  const root = new THREE.Group()
  root.name = 'court'
  root.add(mesh)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  // ---- the kerb's colliders: runs of 4 segments (7.5 degrees) as cuboids, none across the gate
  const colliders = []
  if (ctx.physics && ctx.RAPIER) {
    const RAPIER = ctx.RAPIER
    const per = 4
    const half = (R.out - R.kerbIn) / 2
    const mid = (R.out + R.kerbIn) / 2
    const q = new THREE.Quaternion()
    const yAxis = new THREE.Vector3(0, 1, 0)
    for (let i = 0; i < KERB_SEGMENTS; i += per) {
      const run = []
      for (let k = i; k < Math.min(i + per, KERB_SEGMENTS); k++) if (KERB_KEEP[k]) run.push(k)
      if (!run.length) continue
      // contiguous by construction except across the gate, where the run is cut at the first break
      const t0 = (run[0] / KERB_SEGMENTS) * TAU
      const t1 = ((run[run.length - 1] + 1) / KERB_SEGMENTS) * TAU
      const tm = (t0 + t1) / 2
      const chord = 2 * mid * Math.sin((t1 - t0) / 2)
      const x = cx + mid * Math.cos(tm)
      const z = cz + mid * Math.sin(tm)
      const gy = Math.max(ground(x, z), ground(cx + mid * Math.cos(t0), cz + mid * Math.sin(t0)), ground(cx + mid * Math.cos(t1), cz + mid * Math.sin(t1)))
      q.setFromAxisAngle(yAxis, Math.atan2(-Math.cos(tm), -Math.sin(tm)))
      colliders.push(
        ctx.physics.addStatic(
          RAPIER.ColliderDesc.cuboid(chord / 2 + 0.02, 0.4, half)
            .setTranslation(x, gy + 0.1, z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setCollisionGroups(GROUPS.world)
            .setFriction(0)
            .setRestitution(0)
        )
      )
    }
  }

  blockout.hide(PIECE)

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    geometry.dispose()
    blockout.show(PIECE)
  }

  return { object: root, triangles: position.length / 9, entry, dispose }
}
