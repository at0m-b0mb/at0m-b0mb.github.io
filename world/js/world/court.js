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

  // ---- the India Gate's forecourt and the river overlook below the Pentagon: same stone, their own meshes
  const extra = [gateCourt(ctx, matte), overlook(ctx, matte)].filter(Boolean)
  for (const part of extra) {
    root.add(part.mesh)
    colliders.push(...part.colliders)
  }
  root.updateMatrixWorld(true)

  /** The land is redrawn on 2 m or 4 m cells as the tier changes (terrain is created, and so told, before the court). */
  function setQuality() {
    const cell = ctx.terrain.stats ? ctx.terrain.stats().cell : 2
    for (const part of extra) if (part.setCell) part.setCell(cell)
  }

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    geometry.dispose()
    for (const part of extra) {
      if (part.dispose) part.dispose()
      part.mesh.geometry.dispose()
    }
    blockout.show(PIECE)
  }

  const triangles = position.length / 9 + extra.reduce((sum, part) => sum + part.triangles, 0)
  const gate = extra.find(part => part.id === 'gate')
  return {
    object: root,
    triangles,
    entry,
    setQuality,
    dispose,
    get gate() {
      return gate ? gate.info : undefined
    },
    overlook: extra.find(part => part.id === 'overlook')?.info,
  }
}

/** Triangles in vertex colours, made into one mesh at the end. */
function batch() {
  const position = []
  const normal = []
  const color = []
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const n = new THREE.Vector3()
  const paint = new THREE.Color()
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
  const top = (p, q, r, s, hex) => {
    tri(p, q, r, hex, 0, 1, 0)
    tri(p, r, s, hex, 0, 1, 0)
  }
  /** A vertical quad, top edge p-q over bottom edge pb-qb, facing (hx, hz). */
  const side = (p, q, pb, qb, hex, hx, hz) => {
    tri(p, q, qb, hex, hx, 0, hz)
    tri(p, qb, pb, hex, hx, 0, hz)
  }
  function geometry() {
    const out = new THREE.BufferGeometry()
    out.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
    out.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
    out.computeBoundingSphere()
    return out
  }
  function mesh(name, material) {
    const out = new THREE.Mesh(geometry(), material)
    out.name = name
    out.receiveShadow = true
    out.castShadow = false
    return out
  }
  return { tri, top, side, geometry, mesh, count: () => position.length / 9 }
}

/** The land as its grid of `cell` m cells draws it and the car drives it (terrain.js landAt: cells split from (x+1, z) to (x, z+1)). */
function gridHeight(height, x, z, cell) {
  const ix = Math.floor(x / cell)
  const iz = Math.floor(z / cell)
  const u = x / cell - ix
  const v = z / cell - iz
  const h00 = height(ix * cell, iz * cell)
  const h10 = height((ix + 1) * cell, iz * cell)
  const h01 = height(ix * cell, (iz + 1) * cell)
  const h11 = height((ix + 1) * cell, (iz + 1) * cell)
  return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v)
}

/** A static cuboid collider: centre, half sizes, turned `yaw` about the vertical. */
function cuboid(ctx, x, y, z, hx, hy, hz, yaw) {
  if (!ctx.physics || !ctx.RAPIER) return null
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
  return ctx.physics.addStatic(
    ctx.RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(x, y, z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCollisionGroups(GROUPS.world)
      .setFriction(0)
      .setRestitution(0)
  )
}

/**
 * The India Gate's forecourt: the avenue used to stop on the lawn 15 m short of the plinth. Now it runs
 * into a paved court round the gate, 36 by 32 m, laid like Kartavya Path's walks: buff flags on a grid,
 * a red sandstone runner down the axis from the avenue to the arch, red bands across every fifth row,
 * a border of two dark courses and a low kerb with a gap the avenue's width at the north edge, where
 * the avenue now ends. Draped on the ground like the Qutub court; the gate's own pad stands in the
 * middle and the flags run under its foot. The lawn round it is kept clear (the arch's reserveRadius).
 */
const GATE = { spur: 'indiagate-avenue', piece: 'indiagate-arch', x0: -628, x1: -592, z0: 52, z1: 84, kerb: 0.5, border: 0.75, cols: 21, rows: 19, band: 5, axis: -610 }
/** A side road's ribbon lies this far over its line (roadmesh.js: LIFT + 0.005). */
const RIBBON = 0.035
/**
 * On the 4 m land (medium, low) the knoll's mesh rides up to 5 cm over the true ground between its
 * points: the flags sit this much higher there so the grass never shows through them.
 */
const COARSE_LIFT = 0.07

function gateCourt(ctx, material) {
  const line = ctx.terrain.ground && ctx.terrain.ground.spurs ? ctx.terrain.ground.spurs.find(entry => entry.id === GATE.spur) : null
  if (!line) return null
  // Draped on the true ground (the land's grids are cut from it), not on whatever grid is drawn this
  // minute, so a rebuild on another tier lays the same stones; the heights are kept for the rebuilds.
  const heights = new Map()
  const ground = (x, z) => {
    const key = `${Math.round(x * 1000)},${Math.round(z * 1000)}`
    let y = heights.get(key)
    if (y === undefined) {
      y = ctx.terrain.ground.height ? ctx.terrain.ground.height(x, z) : ctx.terrain.heightAt(x, z)
      heights.set(key, y)
    }
    return y
  }
  const half = line.half + 1.5 // the avenue's footpaths come in through the gap
  const end = line.xs.length - 1
  /** The avenue's asphalt where it stops at the gap. */
  const edgeY = line.ys[end] + RIBBON
  const { x0, x1, z0, z1, kerb, border } = GATE
  const gap = [GATE.axis - half, GATE.axis + half]
  const fx0 = x0 + kerb + 2 * border
  const fx1 = x1 - kerb - 2 * border
  const fz0 = z0 + kerb + 2 * border
  const fz1 = z1 - kerb - 2 * border
  const runs = [
    { a: [x0, z0], b: [gap[0], z0], out: [0, -1] },
    { a: [gap[1], z0], b: [x1, z0], out: [0, -1] },
    { a: [x1, z0], b: [x1, z1], out: [1, 0] },
    { a: [x1, z1], b: [x0, z1], out: [0, 1] },
    { a: [x0, z1], b: [x0, z0], out: [-1, 0] },
  ]

  /** The top of the gate's pad (landmarks.js), world [x0, x1, z0, z1]: no flags are laid under it. Null while there is none. */
  function padTop() {
    const landmarks = ctx.systems.landmarks
    const pad = landmarks && landmarks.object ? landmarks.object.getObjectByName(`pad-${GATE.piece}`) : null
    if (!pad || !pad.geometry) return null
    pad.updateMatrixWorld(true)
    const position = pad.geometry.attributes.position
    let high = -Infinity
    for (let i = 0; i < position.count; i++) high = Math.max(high, position.getY(i))
    const v = new THREE.Vector3()
    const box = [Infinity, -Infinity, Infinity, -Infinity]
    for (let i = 0; i < position.count; i++) {
      if (position.getY(i) < high - 1e-3) continue
      v.fromBufferAttribute(position, i).applyMatrix4(pad.matrixWorld)
      box[0] = Math.min(box[0], v.x)
      box[1] = Math.max(box[1], v.x)
      box[2] = Math.min(box[2], v.z)
      box[3] = Math.max(box[3], v.z)
    }
    return box
  }

  /** The stones, for land drawn on `cell` m cells and the pad's top `pad` (or none). */
  function lay(cell, pad) {
    const B = batch()
    const coarse = cell > 2 ? COARSE_LIFT : 0
    const MORTAR_Y = LIFT.mortar + coarse
    const FLAG_Y = LIFT.flag + coarse
    const at = (x, z, lift) => [x, ground(x, z) + lift, z]
    /** A flag: the rectangle x0..x1, z0..z1, a mortar bed under it and the stone pulled in by GAP. */
    const flag = (x0, x1, z0, z1, hex, inset = GAP) => {
      B.top(at(x0, z0, MORTAR_Y), at(x1, z0, MORTAR_Y), at(x1, z1, MORTAR_Y), at(x0, z1, MORTAR_Y), MORTAR)
      B.top(at(x0 + inset, z0 + inset, FLAG_Y), at(x1 - inset, z0 + inset, FLAG_Y), at(x1 - inset, z1 - inset, FLAG_Y), at(x0 + inset, z1 - inset, FLAG_Y), hex)
    }
    // the flags
    const cw = (fx1 - fx0) / GATE.cols
    const rh = (fz1 - fz0) / GATE.rows
    const mid = Math.floor(GATE.cols / 2)
    let skipped = 0
    for (let i = 0; i < GATE.cols; i++) {
      for (let j = 0; j < GATE.rows; j++) {
        const ax = fx0 + i * cw
        const bx = ax + cw
        const az = fz0 + j * rh
        const bz = az + rh
        // under the gate's pad nothing shows
        if (pad && ax > pad[0] && bx < pad[1] && az > pad[2] && bz < pad[3]) {
          skipped++
          continue
        }
        const seed = 1300 + i * 31 + j
        const hex = i === mid ? pick(SPOKE, seed) : j % GATE.band === 2 ? pick(RED, seed) : (i + j) % 2 ? pick(BUFF_DEEP, seed) : pick(BUFF, seed)
        flag(ax, bx, az, bz, hex)
      }
    }
    // the border: two dark courses all round, flags 1.8 m long
    const course = (ax, bx, az, bz, seedBase) => {
      const alongX = bx - ax > bz - az
      const length = alongX ? bx - ax : bz - az
      const count = Math.max(1, Math.round(length / 1.8))
      for (let k = 0; k < count; k++) {
        const t0 = k / count
        const t1 = (k + 1) / count
        const hex = pick(DARK, seedBase + k)
        if (alongX) flag(ax + (bx - ax) * t0, ax + (bx - ax) * t1, az, bz, hex)
        else flag(ax, bx, az + (bz - az) * t0, az + (bz - az) * t1, hex)
      }
    }
    for (let c = 0; c < 2; c++) {
      const o = kerb + c * border
      const p = kerb + (c + 1) * border
      course(x0 + o, x1 - o, z0 + o, z0 + p, 1500 + c * 100) // north
      course(x0 + o, x1 - o, z1 - p, z1 - o, 1600 + c * 100) // south
      course(x0 + o, x0 + p, z0 + p, z1 - p, 1700 + c * 100) // west
      course(x1 - p, x1 - o, z0 + p, z1 - p, 1800 + c * 100) // east
    }
    // the gap in the kerb is paved: its north edge level with the avenue's asphalt where that stops,
    // rising to the court over the kerb's width, and a skirt under that edge down into the ground
    {
      const count = Math.round((gap[1] - gap[0]) / 1.25)
      const eased = (x, z, lift) => {
        const t = Math.min(1, Math.max(0, (z - z0) / kerb))
        return [x, (edgeY - FLAG_Y + lift) * (1 - t) + (ground(x, z) + lift) * t, z]
      }
      for (let k = 0; k < count; k++) {
        const ax = gap[0] + ((gap[1] - gap[0]) * k) / count
        const bx = gap[0] + ((gap[1] - gap[0]) * (k + 1)) / count
        B.top(eased(ax, z0, MORTAR_Y), eased(bx, z0, MORTAR_Y), eased(bx, z0 + kerb, MORTAR_Y), eased(ax, z0 + kerb, MORTAR_Y), MORTAR)
        B.top(eased(ax + GAP, z0, FLAG_Y), eased(bx - GAP, z0, FLAG_Y), eased(bx - GAP, z0 + kerb - GAP, FLAG_Y), eased(ax + GAP, z0 + kerb - GAP, FLAG_Y), pick(SPOKE, 1450 + k))
        B.side([ax, edgeY, z0], [bx, edgeY, z0], [ax, ground(ax, z0) - 0.08, z0], [bx, ground(bx, z0) - 0.08, z0], KERB_SIDE, 0, -1)
      }
    }
    // the kerb: a low buff wall round the rim, open where the avenue comes in
    for (const run of runs) {
      const dx = run.b[0] - run.a[0]
      const dz = run.b[1] - run.a[1]
      const length = Math.hypot(dx, dz)
      const ux = dx / length
      const uz = dz / length
      const [ox, oz] = run.out
      const steps = Math.max(1, Math.round(length))
      // the kerb stands on the rim's inside: from `kerb` in to the edge
      const edge = (t, inward, lift) => at(run.a[0] + ux * t - ox * inward, run.a[1] + uz * t - oz * inward, lift)
      for (let k = 0; k < steps; k++) {
        const t0 = (length * k) / steps
        const t1 = (length * (k + 1)) / steps
        B.top(edge(t0, kerb, LIFT.kerb + coarse), edge(t0, 0, LIFT.kerb + coarse), edge(t1, 0, LIFT.kerb + coarse), edge(t1, kerb, LIFT.kerb + coarse), KERB_TOP)
        B.side(edge(t0, 0, LIFT.kerb + coarse), edge(t1, 0, LIFT.kerb + coarse), edge(t0, 0, -0.08), edge(t1, 0, -0.08), KERB_SIDE, ox, oz)
        B.side(edge(t0, kerb, LIFT.kerb + coarse), edge(t1, kerb, LIFT.kerb + coarse), edge(t0, kerb, MORTAR_Y), edge(t1, kerb, MORTAR_Y), KERB_SIDE, -ox, -oz)
      }
      // squared-off ends at the gap
      for (const [t, dir] of [[0, -1], [length, 1]]) {
        if (Math.abs(run.a[1] - z0) > 0.01 || Math.abs(run.b[1] - z0) > 0.01) break
        const atGap = (dir < 0 && Math.abs(run.a[0] - gap[1]) < 0.01) || (dir > 0 && Math.abs(run.b[0] - gap[0]) < 0.01)
        if (!atGap) continue
        B.side(edge(t, kerb, LIFT.kerb + coarse), edge(t, 0, LIFT.kerb + coarse), edge(t, kerb, MORTAR_Y), edge(t, 0, -0.08), KERB_SIDE, ux * dir, uz * dir)
      }
    }
    return { geometry: B.geometry(), triangles: B.count(), skipped, coarse }
  }

  // the kerb's colliders: pieces of about 4 m, each on the highest ground under it, none across the gap
  const colliders = []
  for (const run of runs) {
    const dx = run.b[0] - run.a[0]
    const dz = run.b[1] - run.a[1]
    const length = Math.hypot(dx, dz)
    const ux = dx / length
    const uz = dz / length
    const [ox, oz] = run.out
    const pieces = Math.max(1, Math.round(length / 4))
    for (let k = 0; k < pieces; k++) {
      const t0 = (length * k) / pieces
      const t1 = (length * (k + 1)) / pieces
      const tm = (t0 + t1) / 2
      const cx = run.a[0] + ux * tm - ox * (kerb / 2)
      const cz = run.a[1] + uz * tm - oz * (kerb / 2)
      const gy = Math.max(ground(cx, cz), ground(run.a[0] + ux * t0, run.a[1] + uz * t0), ground(run.a[0] + ux * t1, run.a[1] + uz * t1))
      const collider = cuboid(ctx, cx, gy + 0.1, cz, (t1 - t0) / 2 + 0.02, 0.4, kerb / 2, Math.atan2(-uz, ux))
      if (collider) colliders.push(collider)
    }
  }

  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material)
  mesh.name = 'court-indiagate'
  mesh.receiveShadow = true
  mesh.castShadow = false
  const info = { court: [x0, x1, z0, z1], flags: [fx0, fx1, fz0, fz1], gap, avenueEnd: [line.xs[end], line.zs[end], line.ys[end]], edge: edgeY, cell: NaN, coarse: 0, pad: null, skipped: 0, builds: 0 }
  const part = { id: 'gate', mesh, colliders, triangles: 0, info, setCell, dispose }
  /** Lay the stones again for the land's cell and the pad as they are now. */
  function build(cell) {
    const pad = padTop()
    const out = lay(cell, pad)
    mesh.geometry.dispose()
    mesh.geometry = out.geometry
    part.triangles = out.triangles
    Object.assign(info, { cell, coarse: out.coarse, pad, skipped: out.skipped, builds: info.builds + 1 })
  }
  function setCell(cell) {
    if (cell !== info.cell) build(cell)
  }
  build(ctx.terrain.stats ? ctx.terrain.stats().cell : 2)
  // the gate may stand after the court is laid: its pad's top is cut out then
  const off = ctx.events && ctx.events.on ? ctx.events.on('landmarks:placed', detail => detail && detail.id === GATE.piece && build(info.cell)) : null
  function dispose() {
    if (off) off()
  }
  return part
}

/**
 * The river overlook below the Pentagon: a short lane square off the road ends in a half-round terrace
 * at the top of the bank, 4.5 m out from the lane's end (the lane's footpaths' width). The bank falls
 * away under it (the road's own banking wins over the lane's levelling this close to the road), so the
 * terrace is built level, flush with the lane's end, on a stone wall that goes down into the ground all
 * round: up to 1.3 m of it shows on the river side. Flags in three rings and a dark border, an iron
 * railing on the rim (posts, a top rail and a middle rail, colliders on every bay), a park bench facing
 * the water, and a collider under the paving that the car drives onto from the lane. It used to be a loop of road
 * that ran off the shoulder and floated over the bank.
 */
const OVERLOOK = { spur: 'pentagon-overlook', r: 4.5, rings: [0, 1.5, 3.0, 4.0], rail: 4.2, posts: 13, railTop: 1.0, railMid: 0.55, post: 0.09, bar: 0.05, bench: 2.3, lift: 0.04, flag: 0.025, foot: 0.3, sectors: 24 }
const WALL = '#a8936e'
const IRON = '#3a3633'

function overlook(ctx, material) {
  const ground = (x, z) => ctx.terrain.heightAt(x, z)
  const line = ctx.terrain.ground && ctx.terrain.ground.spurs ? ctx.terrain.ground.spurs.find(entry => entry.id === OVERLOOK.spur) : null
  if (!line || line.xs.length < 2) return null
  const end = line.xs.length - 1
  const ex = line.xs[end]
  const ez = line.zs[end]
  let dx = ex - line.xs[end - 1]
  let dz = ez - line.zs[end - 1]
  const dl = Math.hypot(dx, dz) || 1
  dx /= dl
  dz /= dl
  const heading = Math.atan2(dz, dx)
  const B = batch()
  // level with the lane's end (the ribbon lies 0.035 over its line)
  const topY = line.ys[end] + OVERLOOK.lift
  /** The terrace's point at radius r, angle t from the lane's direction, `lift` above its top. */
  const at = (r, t, lift) => {
    const x = ex + r * Math.cos(heading + t)
    const z = ez + r * Math.sin(heading + t)
    return [x, topY + lift, z]
  }
  const foot = (x, z) => ground(x, z) - OVERLOOK.foot
  const HALF = Math.PI / 2
  const sector = (r0, r1, t0, t1, lift, hex) => B.top(at(r0, t0, lift), at(r1, t0, lift), at(r1, t1, lift), at(r0, t1, lift), hex)
  // the flags: rings out from the lane's end, mortar under each
  const rings = [...OVERLOOK.rings, OVERLOOK.r]
  for (let i = 0; i < rings.length - 1; i++) {
    const r0 = rings[i]
    const r1 = rings[i + 1]
    // every ring on the same 24 bearings, so their edges (and the wall's top) meet without a crack
    const count = OVERLOOK.sectors
    for (let j = 0; j < count; j++) {
      const t0 = -HALF + (Math.PI * j) / count
      const t1 = -HALF + (Math.PI * (j + 1)) / count
      const seed = 1900 + i * 41 + j
      const border = i === rings.length - 2
      const hex = border ? pick(DARK, seed) : i === 1 ? pick(RED, seed) : (j >> 1) % 2 ? pick(BUFF_DEEP, seed) : pick(BUFF, seed)
      sector(r0, r1, t0, t1, 0, MORTAR)
      const da = r0 > 0 ? GAP / r0 : 0
      const db = GAP / r1
      B.top(at(r0 + (r0 > 0 ? GAP : 0), t0 + da, OVERLOOK.flag), at(r1 - GAP, t0 + db, OVERLOOK.flag), at(r1 - GAP, t1 - db, OVERLOOK.flag), at(r0 + (r0 > 0 ? GAP : 0), t1 - da, OVERLOOK.flag), hex)
    }
  }
  // the wall: round the arc and across the lane's end, from the top down into the ground
  const wallSegments = OVERLOOK.sectors
  let wallLow = Infinity
  for (let k = 0; k < wallSegments; k++) {
    const t0 = -HALF + (Math.PI * k) / wallSegments
    const t1 = -HALF + (Math.PI * (k + 1)) / wallSegments
    const p = at(OVERLOOK.r, t0, OVERLOOK.flag)
    const q = at(OVERLOOK.r, t1, OVERLOOK.flag)
    const pb = [p[0], foot(p[0], p[2]), p[2]]
    const qb = [q[0], foot(q[0], q[2]), q[2]]
    wallLow = Math.min(wallLow, pb[1], qb[1])
    B.side(p, q, pb, qb, WALL, (p[0] + q[0]) / 2 - ex, (p[2] + q[2]) / 2 - ez)
  }
  {
    const p = at(OVERLOOK.r, -HALF, OVERLOOK.flag)
    const q = at(OVERLOOK.r, HALF, OVERLOOK.flag)
    B.side(p, q, [p[0], foot(p[0], p[2]), p[2]], [q[0], foot(q[0], q[2]), q[2]], WALL, -dx, -dz)
  }
  // the railing: square iron posts, a top rail and a middle rail in straight bays
  const colliders = []
  const posts = []
  for (let k = 0; k < OVERLOOK.posts; k++) posts.push(-HALF + (Math.PI * k) / (OVERLOOK.posts - 1))
  const base = t => at(OVERLOOK.rail, t, OVERLOOK.flag)
  /** A horizontal square bar (or a post, when y0..y1 is tall) between two plan points. */
  function bar(p, q, y0, y1, w) {
    const ux = q[0] - p[0]
    const uz = q[2] - p[2]
    const len = Math.hypot(ux, uz) || 1
    const nx = (-uz / len) * w
    const nz = (ux / len) * w
    const corners = [
      [p[0] + nx, p[2] + nz],
      [q[0] + nx, q[2] + nz],
      [q[0] - nx, q[2] - nz],
      [p[0] - nx, p[2] - nz],
    ]
    const yA = [y0[0], y0[1], y0[1], y0[0]]
    const yB = [y1[0], y1[1], y1[1], y1[0]]
    const P = i => [corners[i][0], yB[i], corners[i][1]]
    const Q = i => [corners[i][0], yA[i], corners[i][1]]
    B.top(P(0), P(1), P(2), P(3), IRON)
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      const mx = (corners[i][0] + corners[j][0]) / 2 - (p[0] + q[0]) / 2
      const mz = (corners[i][1] + corners[j][1]) / 2 - (p[2] + q[2]) / 2
      B.side(P(i), P(j), Q(i), Q(j), IRON, mx, mz)
    }
  }
  for (const t of posts) {
    const p = base(t)
    const r = OVERLOOK.post
    const a = [p[0] - r * Math.cos(heading + t), p[1], p[2] - r * Math.sin(heading + t)]
    const b = [p[0] + r * Math.cos(heading + t), p[1], p[2] + r * Math.sin(heading + t)]
    bar(a, b, [p[1] - 0.1, p[1] - 0.1], [p[1] + OVERLOOK.railTop + 0.04, p[1] + OVERLOOK.railTop + 0.04], r)
  }
  for (let k = 0; k < posts.length - 1; k++) {
    const p = base(posts[k])
    const q = base(posts[k + 1])
    for (const [h, w] of [[OVERLOOK.railTop, OVERLOOK.bar], [OVERLOOK.railMid, OVERLOOK.bar * 0.7]]) {
      bar(p, q, [p[1] + h - w, q[1] + h - w], [p[1] + h + w, q[1] + h + w], w)
    }
    const cx = (p[0] + q[0]) / 2
    const cz = (p[2] + q[2]) / 2
    const len = Math.hypot(q[0] - p[0], q[2] - p[2])
    const gy = Math.max(p[1], q[1])
    const collider = cuboid(ctx, cx, gy + 0.5, cz, len / 2 + 0.05, 0.55, 0.08, Math.atan2(-(q[2] - p[2]), q[0] - p[0]))
    if (collider) colliders.push(collider)
  }
  // the terrace's own floor for the car: a half-round prism under the paving, its top level with the lane.
  // The car comes down the lane on the land, which lies lower than the lane's line where the lane runs
  // off the slope: the floor starts on that land at the lane's end and ramps up to its top over the
  // first 1.5 m, so no edge stands in the wheels' way (where the land is level with the line, it is flat)
  if (ctx.physics && ctx.RAPIER) {
    const level = line.ys[end]
    const RAMP = 1.5
    const point = (u, v) => [ex + u * dx - v * dz, ez + u * dz + v * dx]
    // the land as the car meets it: the lower of the true ground and its 2 m and 4 m grids (the grids cut
    // the corner where the lane's level meets the bank, and a grid's vertices by a road are kept under it:
    // ground.sample is told the cell, as terrain.js does), a centimetre down
    const sample = ctx.terrain.ground && ctx.terrain.ground.sample
    const scratch = {}
    const vertex = cell => (x, z) => (sample ? sample(x, z, scratch, false, cell).y : ground(x, z))
    const low = v => {
      const [x, z] = point(0, v)
      return Math.min(level, ground(x, z), gridHeight(vertex(2), x, z, 2), gridHeight(vertex(4), x, z, 4)) - 0.01
    }
    const pts = []
    const add = (u, v, y) => {
      const [x, z] = point(u, v)
      pts.push(x, y, z, x, wallLow, z)
    }
    for (let k = 0; k <= 12; k++) {
      const t = -HALF + (Math.PI * k) / 12
      const u = OVERLOOK.r * Math.cos(t)
      const v = OVERLOOK.r * Math.sin(t)
      add(u, v, u >= RAMP ? level : low(v) + ((level - low(v)) * u) / RAMP)
    }
    const chord = Math.sqrt(OVERLOOK.r * OVERLOOK.r - RAMP * RAMP)
    for (let k = 0; k <= 12; k++) {
      const v = -OVERLOOK.r + (2 * OVERLOOK.r * k) / 12
      add(0, v, low(v))
      if (Math.abs(v) <= chord) add(RAMP, v, level)
    }
    const hull = ctx.RAPIER.ColliderDesc.convexHull(new Float32Array(pts))
    if (hull) colliders.push(ctx.physics.addStatic(hull.setCollisionGroups(GROUPS.world).setRestitution(0)))
  }
  // the bench, facing the water (a ParkBench's front is its +z); part of the place, so shown on every tier
  const bx = ex + dx * OVERLOOK.bench
  const bz = ez + dz * OVERLOOK.bench
  const by = topY + OVERLOOK.flag
  if (ctx.scatter && ctx.scatter.plan) ctx.scatter.plan.add({ model: 'ParkBench', x: bx, z: bz, y: by, yaw: Math.atan2(dx, dz), rank: 0, owner: 'prop', collide: true, sink: 0 })
  const mesh = B.mesh('court-overlook', material)
  const info = { end: [ex, ez, line.ys[end]], dir: [dx, dz], r: OVERLOOK.r, rail: OVERLOOK.rail, top: topY, wallLow, bench: [bx, by, bz], posts: posts.length }
  return { id: 'overlook', mesh, colliders, triangles: B.count(), info }
}
