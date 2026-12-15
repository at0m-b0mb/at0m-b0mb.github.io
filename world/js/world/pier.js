/**
 * The harbour pier: a timber deck on piles out to the red lighthouse, in place
 * of the layout's plain 'harbour-pier' block (owner's note, 2026-12-13: the car
 * stood on a bare white slab). Planks across the deck with gaps between them,
 * stringers and fascia boards, piles that rise through the edges as bollards, a
 * sagging rope between them, two lamps, a life ring and a stack of crates.
 *
 * The block's deck stood a metre above the beach, so no car could get on it:
 * the shore end now comes down to the sand as a gentle ramp, which starts just
 * ahead of the harbour's arrival point. The level deck keeps the block's top
 * height and its collider; low rails along both sides keep the car out of the
 * water. The block is hidden once this is built. One merged mesh on the shared
 * Matte material, plus the lamp glass.
 *
 * ctx.systems.pier: { object, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { tint } from '../core/materials.js'

const PIECE = 'harbour-pier'
const PLANK = { width: 0.46, gap: 0.05, thick: 0.12 }
const PILE = { r: 0.2, every: 5, below: 4, above: 0.42 }
/** The ramp: how far into the block's length it rises, and its run (local metres). */
const RAMP = { into: 6, run: 8.8 }
const TIMBER = ['#b48c63', '#a98259', '#bd9670', '#9e7a55', '#b8906a']
const STRINGER = '#6b5442'
const FASCIA = '#7a5e45'
const PILE_WOOD = '#5c4636'
const ROPE = '#3a3128'
const IRON = '#2f2b27'
const LAMP = '#ffd9a0'
const RING = '#d9472b'
const CRATE = ['#a8804f', '#9a7347']

const Z_AXIS = new THREE.Vector3(0, 0, 1)
const X_AXIS = new THREE.Vector3(1, 0, 0)
const Y_AXIS = new THREE.Vector3(0, 1, 0)

/** A repeatable 0..1 from an integer, so the planks look the same on every visit. */
const hash = k => {
  const v = Math.sin(k * 12.9898 + 78.233) * 43758.5453
  return v - Math.floor(v)
}

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  const piece = blockout && blockout.pieces ? blockout.pieces.get(PIECE) : null
  if (!piece) return {}
  const [w, d, h] = piece.size
  const top = piece.y + h
  const facing = piece.facing || 0
  const q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, facing)
  /** World x, z of a point in the pier's frame (local +Z runs out to the lighthouse). */
  const world = (lx, lz) => ({
    x: piece.x + lx * Math.cos(facing) + lz * Math.sin(facing),
    z: piece.z - lx * Math.sin(facing) + lz * Math.cos(facing),
  })

  // ---- the walking surface: a ramp from the sand, then the level deck
  let zDeck = -d / 2
  let zFoot = zDeck
  let footY = top
  {
    const into = -d / 2 + RAMP.into
    const foot = into - RAMP.run
    const at = world(0, foot)
    const ground = ctx.terrain ? ctx.terrain.heightAt(at.x, at.z) + 0.02 : top
    if (top - ground > 0.15) {
      zDeck = into
      zFoot = foot
      footY = ground
    }
  }
  const slope = Math.atan2(top - footY, zDeck - zFoot || 1)
  const surfaceY = z => (z >= zDeck ? top : footY + ((z - zFoot) / (zDeck - zFoot)) * (top - footY))

  const parts = []
  const glow = []
  const tmp = new THREE.Object3D()
  const dir = new THREE.Vector3()

  function push(geometry, color, list = parts) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat !== geometry) geometry.dispose()
    if (flat.attributes.uv) flat.deleteAttribute('uv')
    tint(flat, color)
    list.push(flat)
  }
  function place(geometry, x, y, z, color, { ry = 0, rx = 0, list } = {}) {
    tmp.position.set(x, y, z)
    tmp.rotation.set(rx, ry, 0)
    tmp.scale.set(1, 1, 1)
    tmp.updateMatrix()
    geometry.applyMatrix4(tmp.matrix)
    push(geometry, color, list)
  }
  const box = (sx, sy, sz, x, y, z, color, options) => place(new THREE.BoxGeometry(sx, sy, sz), x, y, z, color, options)
  const post = (r, y0, y1, x, z, color, segments = 8) => place(new THREE.CylinderGeometry(r, r, y1 - y0, segments, 1), x, (y0 + y1) / 2, z, color)
  /** A square beam from a to b. */
  function beam(ax, ay, az, bx, by, bz, t, color) {
    dir.set(bx - ax, by - ay, bz - az)
    const length = dir.length()
    const geometry = new THREE.BoxGeometry(t, t, length)
    tmp.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2)
    tmp.quaternion.setFromUnitVectors(Z_AXIS, dir.normalize())
    tmp.scale.set(1, 1, 1)
    tmp.updateMatrix()
    geometry.applyMatrix4(tmp.matrix)
    push(geometry, color)
  }

  // ---- planks across, a little uneven, never quite the same colour; on the ramp they follow its slope
  const pitch = PLANK.width + PLANK.gap
  let k = 0
  const plank = (z, rx) => {
    const r = hash(k)
    const colour = new THREE.Color(TIMBER[Math.floor(hash(k + 101) * TIMBER.length)]).multiplyScalar(0.95 + r * 0.09)
    const length = w - 0.04 - hash(k + 7) * 0.22
    box(length, PLANK.thick, PLANK.width, (hash(k + 13) - 0.5) * 0.12, surfaceY(z) - PLANK.thick / 2, z, colour, { rx })
    k++
  }
  if (zDeck > zFoot) {
    const along = (zDeck - zFoot) / Math.cos(slope)
    const n = Math.floor(along / pitch)
    for (let i = 0; i < n; i++) plank(zFoot + (i * pitch + PLANK.width / 2) * Math.cos(slope), -slope)
  }
  {
    const length = d / 2 - zDeck
    const n = Math.floor(length / pitch)
    const start = zDeck + (length - n * pitch + PLANK.gap) / 2 + PLANK.width / 2
    for (let i = 0; i < n; i++) plank(start + i * pitch, 0)
  }
  // stringers under the planks, fascia boards along the edges (level part, then down the ramp)
  const level = { from: zDeck, to: d / 2 }
  const levelMid = (level.from + level.to) / 2
  const levelLen = level.to - level.from
  for (const x of [-w / 2 + 0.45, 0, w / 2 - 0.45]) {
    box(0.3, 0.36, levelLen, x, top - PLANK.thick - 0.18, levelMid, STRINGER)
    if (zDeck > zFoot) beam(x, footY - PLANK.thick - 0.18, zFoot, x, top - PLANK.thick - 0.18, zDeck, 0.3, STRINGER)
  }
  for (const x of [-w / 2 - 0.04, w / 2 + 0.04]) {
    box(0.08, 0.42, levelLen, x, top - 0.21, levelMid, FASCIA)
    if (zDeck > zFoot) beam(x, footY - 0.21, zFoot, x, top - 0.21, zDeck, 0.12, FASCIA)
  }

  // ---- piles: rows down the whole length; the edge piles rise through as bollards with iron caps
  const first = zFoot + 0.6
  const last = d / 2 - 1
  const rows = Math.round((last - first) / PILE.every) + 1
  const step = (last - first) / (rows - 1)
  const rowZ = i => first + i * step
  const edgeX = w / 2 + 0.2
  const foot = Math.min(piece.y, footY) - PILE.below
  for (let i = 0; i < rows; i++) {
    const z = rowZ(i)
    const y = surfaceY(z)
    for (const x of [-edgeX, edgeX]) {
      post(PILE.r, foot, y + PILE.above, x, z, PILE_WOOD)
      post(PILE.r * 1.25, y + PILE.above, y + PILE.above + 0.07, x, z, IRON)
    }
    post(PILE.r, foot, y - PLANK.thick - 0.36, 0, z, PILE_WOOD)
  }
  // a rope that sags a little between the bollards
  const ropeAt = z => surfaceY(z) + PILE.above - 0.12
  for (let i = 0; i < rows - 1; i++) {
    const a = rowZ(i)
    const b = rowZ(i + 1)
    const m = (a + b) / 2
    const ym = (ropeAt(a) + ropeAt(b)) / 2 - 0.08
    for (const x of [-edgeX, edgeX]) {
      beam(x, ropeAt(a), a, x, ym, m, 0.045, ROPE)
      beam(x, ym, m, x, ropeAt(b), b, 0.045, ROPE)
    }
  }

  // ---- two lamps on the level deck, half-way between bollards so they never stand on one
  const mid = i => (rowZ(i) + rowZ(i + 1)) / 2
  const firstLevelRow = Math.max(0, Math.ceil((zDeck - first) / step))
  const lampRow = f => Math.min(rows - 2, firstLevelRow + Math.floor((rows - 1 - firstLevelRow) * f))
  for (const [x, z] of [[-edgeX, mid(lampRow(0.15))], [edgeX, mid(lampRow(0.7))]]) {
    post(0.06, top, top + 3.0, x, z, IRON)
    box(0.3, 0.4, 0.3, x, top + 3.2, z, LAMP, { list: glow })
    box(0.42, 0.07, 0.42, x, top + 3.44, z, IRON)
  }

  // ---- a life ring on its own short post, facing the water
  const ringZ = mid(lampRow(0.85))
  post(0.05, top, top + 1.25, -edgeX, ringZ, PILE_WOOD)
  place(new THREE.TorusGeometry(0.32, 0.085, 6, 14), -edgeX - 0.1, top + 0.9, ringZ, RING, { ry: Math.PI / 2 })

  // ---- crates near the end, against the left edge
  const crateZ = d / 2 - 3.5
  const crateX = -w / 2 + 0.75
  box(0.7, 0.7, 0.7, crateX, top + 0.35, crateZ, CRATE[0], { ry: 0.12 })
  box(0.55, 0.55, 0.55, crateX + 0.05, top + 0.975, crateZ - 0.02, CRATE[1], { ry: 0.45 })

  // ---- build: one mesh for the timber and iron, one for the lamp glass
  const root = new THREE.Group()
  root.name = 'pier'
  root.position.set(piece.x, 0, piece.z)
  root.rotation.y = facing
  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  const timber = new THREE.Mesh(merge(parts), matte)
  timber.name = 'pier-timber'
  timber.castShadow = true
  timber.receiveShadow = true
  root.add(timber)
  const glass = new THREE.Mesh(merge(glow), new THREE.MeshBasicMaterial({ vertexColors: true }))
  glass.name = 'pier-lamps'
  root.add(glass)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  // ---- colliders: the level deck where the block's was, the ramp, rails on both sides, the crates
  const RAPIER = ctx.RAPIER
  const colliders = []
  function cuboid(hx, hy, hz, lx, y, lz, tilt = 0) {
    const at = world(lx, lz)
    const r = tilt ? q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(X_AXIS, tilt)) : q
    colliders.push(
      ctx.physics.addStatic(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(at.x, y, at.z)
          .setRotation({ x: r.x, y: r.y, z: r.z, w: r.w })
          .setCollisionGroups(GROUPS.world)
      )
    )
  }
  cuboid(w / 2, h / 2, levelLen / 2, 0, piece.y + h / 2, levelMid)
  if (zDeck > zFoot) {
    const half = 0.15
    const length = Math.hypot(zDeck - zFoot, top - footY)
    // the slab's top face is the ramp's surface: its centre sits half a thickness below, along the normal
    const cz = (zFoot + zDeck) / 2 + half * Math.sin(slope)
    const cy = (footY + top) / 2 - half * Math.cos(slope)
    cuboid(w / 2, half, length / 2, 0, cy, cz, -slope)
  }
  for (const x of [-edgeX, edgeX]) cuboid(0.12, 0.45, levelLen / 2 - 0.5, x, top + 0.45, levelMid + 0.5)
  cuboid(0.4, 0.62, 0.4, crateX, top + 0.62, crateZ)

  blockout.hide(PIECE)

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    timber.geometry.dispose()
    glass.geometry.dispose()
    glass.material.dispose()
    blockout.show(PIECE)
  }

  return { object: root, ramp: { from: world(0, zFoot), to: world(0, zDeck), footY, top }, dispose }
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
