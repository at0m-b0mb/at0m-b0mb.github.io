/**
 * The Capitol's plaza garden (owner's note, 2026-12-13: the round plaza inside
 * the Capitol's turn-round loop was a bare paved disc). A lawn in four quarters,
 * mown in rings, with paved paths between them on the axes and low stone kerbs
 * round each quarter; a fountain in the middle: a round basin, two tiers of
 * bowls on columns, water falling from their rims. One merged mesh on the shared
 * Matte material, plus the water and the falling water. The basin has a
 * collider; the lawn lies flush with the paving, so a car that leaves the loop
 * can still cross it.
 *
 * ctx.systems.plaza: { object, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { tint } from '../core/materials.js'

const SPUR = 'capitol-loop'
/** The beds: from r0 to r1 round the centre, cut by paths path wide on the axes. */
// the lawn sits above the road mesh's paved centre (drawn 3 cm up, with a polygon offset), the kerbs above the lawn
const BED = { r0: 6.6, r1: 15.6, path: 2.6, kerb: 0.3, kerbH: 0.22, lawnY: 0.1, ring: 1.5 }
const BASIN = { r: 4.6, wall: 0.4, h: 0.62, water: 0.44 }
const STONE = '#ece6d8'
const STONE_SHADE = '#ddd5c3'
const GRASS = ['#8db05c', '#84a654']
const WATER = '#78b0c4'
const FALL = '#e4f3f7'
const QUARTER = Math.PI / 2

export async function create(ctx) {
  const ground = ctx.terrain && ctx.terrain.ground
  const line = ground && ground.spurs ? ground.spurs.find(entry => entry.id === SPUR && entry.disc) : null
  if (!line) return {}
  const { cx, cz } = line.disc
  const y0 = ctx.terrain.heightAt(cx, cz)

  const parts = []
  const water = []
  const falls = []

  function push(geometry, color, list = parts) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat !== geometry) geometry.dispose()
    if (flat.attributes.uv) flat.deleteAttribute('uv')
    tint(flat, color)
    list.push(flat)
  }
  /** Turns a surface to face the other way: reversed triangles, normals negated. */
  function inward(geometry) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    if (g !== geometry) geometry.dispose()
    for (const name of ['position', 'normal']) {
      const a = g.attributes[name].array
      for (let i = 0; i < a.length; i += 9) {
        for (let k = 0; k < 3; k++) {
          const t = a[i + 3 + k]
          a[i + 3 + k] = a[i + 6 + k]
          a[i + 6 + k] = t
        }
      }
    }
    const n = g.attributes.normal.array
    for (let i = 0; i < n.length; i++) n[i] = -n[i]
    return g
  }
  /** Shape angle a (in the ground plane, as RingGeometry counts it) to CylinderGeometry's theta. */
  const theta = a => a + Math.PI / 2
  const flatRing = (r0, r1, a0, a1, y, color, list = parts) => {
    const g = new THREE.RingGeometry(r0, r1, Math.max(6, Math.ceil(((a1 - a0) * r1) / 0.9)), 1, a0, a1 - a0)
    g.rotateX(-Math.PI / 2)
    g.translate(0, y, 0)
    push(g, color, list)
  }
  const band = (r, y, h, a0, a1, color, faceIn = false) => {
    let g = new THREE.CylinderGeometry(r, r, h, Math.max(6, Math.ceil(((a1 - a0) * r) / 0.9)), 1, true, theta(a0), a1 - a0)
    g.translate(0, y + h / 2, 0)
    if (faceIn) g = inward(g)
    push(g, color)
  }
  const solid = (geometry, y, color, list = parts) => {
    geometry.translate(0, y, 0)
    push(geometry, color, list)
  }

  // ---- four lawn quarters, mown in rings, kerbed; the paths between them run on the axes
  const p = BED.path / 2
  const w = BED.kerb
  for (let q = 0; q < 4; q++) {
    const a0 = q * QUARTER
    const a1 = a0 + QUARTER
    // the lawn, inside the kerbs, in rings of alternating shade
    const ri = BED.r0 + w
    const ro = BED.r1 - w
    const pl = p + w
    const rings = Math.max(1, Math.round((ro - ri) / BED.ring))
    for (let k = 0; k < rings; k++) {
      const r0 = ri + ((ro - ri) * k) / rings
      const r1 = ri + ((ro - ri) * (k + 1)) / rings
      const d0 = Math.asin(Math.min(1, pl / r0))
      const d1 = Math.asin(Math.min(1, pl / r1))
      const shape = new THREE.Shape()
      shape.absarc(0, 0, r1, a0 + d1, a1 - d1, false)
      shape.lineTo(Math.cos(a1 - d0) * r0, Math.sin(a1 - d0) * r0)
      shape.absarc(0, 0, r0, a1 - d0, a0 + d0, true)
      const g = new THREE.ShapeGeometry(shape, Math.max(4, Math.ceil(((a1 - a0) * r1) / 1.2)))
      g.rotateX(-Math.PI / 2)
      g.translate(0, BED.lawnY, 0)
      push(g, GRASS[(k + q) % 2])
    }
    // the outer kerb: its face to the paving, its top, its face to the lawn
    {
      const d = Math.asin(p / BED.r1)
      band(BED.r1, 0, BED.kerbH, a0 + d, a1 - d, STONE_SHADE)
      flatRing(BED.r1 - w, BED.r1, a0 + d, a1 - d, BED.kerbH, STONE)
      band(BED.r1 - w, 0, BED.kerbH, a0 + d, a1 - d, STONE_SHADE, true)
    }
    // the inner kerb, round the basin's paving
    {
      const d = Math.asin(p / BED.r0)
      band(BED.r0, 0, BED.kerbH, a0 + d, a1 - d, STONE_SHADE, true)
      flatRing(BED.r0, BED.r0 + w, a0 + d, a1 - d, BED.kerbH, STONE)
      band(BED.r0 + w, 0, BED.kerbH, a0 + d, a1 - d, STONE_SHADE)
    }
    // kerbs along both paths
    for (const [a, side] of [[a0, 1], [a1, -1]]) {
      const from = Math.sqrt(BED.r0 * BED.r0 - p * p)
      const to = Math.sqrt(BED.r1 * BED.r1 - p * p)
      const along = (from + to) / 2
      const lat = p + w / 2
      // shape space: along the axis (cos a, sin a), across it toward the quarter (-sin a, cos a) * side
      const sx = Math.cos(a) * along - Math.sin(a) * lat * side
      const sy = Math.sin(a) * along + Math.cos(a) * lat * side
      const g = new THREE.BoxGeometry(w, BED.kerbH, to - from)
      g.rotateY(theta(a))
      g.translate(sx, BED.kerbH / 2, -sy)
      push(g, STONE)
    }
  }

  // ---- the basin: its outer wall, its top, the wall's inner face above the water, the water
  const R = BASIN.r + BASIN.wall
  band(R, 0, BASIN.h, 0, Math.PI * 2, STONE_SHADE)
  flatRing(BASIN.r, R, 0, Math.PI * 2, BASIN.h, STONE)
  band(BASIN.r, BASIN.water - 0.05, BASIN.h - BASIN.water + 0.05, 0, Math.PI * 2, STONE_SHADE, true)
  {
    const g = new THREE.CircleGeometry(BASIN.r, 40)
    g.rotateX(-Math.PI / 2)
    solid(g, BASIN.water, WATER, water)
  }

  // ---- the fountain: a column, a wide bowl, a slimmer column, a small bowl, a finial
  const tier1 = BASIN.water + 1.5
  solid(new THREE.CylinderGeometry(0.45, 0.6, 1.5, 14), BASIN.water + 0.75, STONE)
  solid(new THREE.CylinderGeometry(1.85, 0.5, 0.44, 24), tier1 + 0.22, STONE)
  {
    const g = new THREE.TorusGeometry(1.8, 0.07, 6, 28)
    g.rotateX(-Math.PI / 2)
    solid(g, tier1 + 0.44, STONE_SHADE)
    const c = new THREE.CircleGeometry(1.74, 28)
    c.rotateX(-Math.PI / 2)
    solid(c, tier1 + 0.455, WATER, water)
  }
  const tier2 = tier1 + 0.44 + 0.95
  solid(new THREE.CylinderGeometry(0.24, 0.32, 0.95, 12), tier1 + 0.44 + 0.475, STONE)
  solid(new THREE.CylinderGeometry(0.98, 0.3, 0.3, 18), tier2 + 0.15, STONE)
  {
    const g = new THREE.TorusGeometry(0.95, 0.05, 6, 20)
    g.rotateX(-Math.PI / 2)
    solid(g, tier2 + 0.3, STONE_SHADE)
    const c = new THREE.CircleGeometry(0.91, 20)
    c.rotateX(-Math.PI / 2)
    solid(c, tier2 + 0.312, WATER, water)
  }
  solid(new THREE.CylinderGeometry(0.1, 0.14, 0.34, 10), tier2 + 0.3 + 0.17, STONE)
  solid(new THREE.SphereGeometry(0.17, 12, 8), tier2 + 0.64 + 0.12, STONE)

  // ---- water falling from both rims, and a small jet at the top
  solid(new THREE.CylinderGeometry(0.99, 1.12, tier2 + 0.3 - (tier1 + 0.455), 28, 1, true), (tier2 + 0.3 + tier1 + 0.455) / 2, FALL, falls)
  solid(new THREE.CylinderGeometry(1.88, 2.1, tier1 + 0.44 - BASIN.water, 36, 1, true), (tier1 + 0.44 + BASIN.water) / 2, FALL, falls)
  solid(new THREE.CylinderGeometry(0.035, 0.07, 0.7, 8, 1, true), tier2 + 0.92 + 0.35, FALL, falls)

  // ---- build
  const root = new THREE.Group()
  root.name = 'plaza'
  root.position.set(cx, y0, cz)
  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  const stone = new THREE.Mesh(merge(parts), matte)
  stone.name = 'plaza-garden'
  stone.castShadow = true
  stone.receiveShadow = true
  root.add(stone)
  const pool = new THREE.Mesh(merge(water), new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 70, specular: new THREE.Color('#cfe6ee') }))
  pool.name = 'plaza-water'
  pool.receiveShadow = true
  root.add(pool)
  const fall = new THREE.Mesh(
    merge(falls),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })
  )
  fall.name = 'plaza-falls'
  fall.renderOrder = 2
  root.add(fall)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  // ---- the basin keeps the car out of the fountain
  const collider = ctx.physics.addStatic(
    ctx.RAPIER.ColliderDesc.cylinder(BASIN.h / 2, R)
      .setTranslation(cx, y0 + BASIN.h / 2, cz)
      .setCollisionGroups(GROUPS.world)
  )

  function dispose() {
    ctx.physics.remove(collider)
    root.removeFromParent()
    for (const mesh of [stone, pool, fall]) mesh.geometry.dispose()
    pool.material.dispose()
    fall.material.dispose()
  }

  return { object: root, dispose }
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
