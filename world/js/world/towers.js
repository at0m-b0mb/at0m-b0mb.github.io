/**
 * The two towers beside Times Square: New York mid-rises on the right of the
 * road at s 2162-2197, in place of the two paper blocks of 'canyon-right'
 * (whose footprints overlapped each other and stood a metre or two off the road).
 *
 * Both are built in a frame that follows the road: local x runs along the drive,
 * local z outward from the road's centre line, y is the world height. Each has
 * shopfronts with striped awnings and warm lit glass on the ground floor, a
 * stone base, window rows with sills, lintels and mullions (dark glass, a few
 * lit panes), belt courses, a bracketed cornice, a roof with a water tank on
 * legs and a fire escape. The first is a red brick block, seven floors, its fire
 * escape on the face the car approaches; the second is cream limestone, seven
 * floors and a setback of three more, its fire escape on the street face.
 * No names, brands or lettering.
 *
 * Colliders: one cuboid per body (two for the setback tower). The ground under
 * the back of each tower rises, so the body is carried down to the lowest
 * ground it stands on. The blocks are hidden once this is built.
 * Two meshes: the Matte material and one unlit mesh for the lit glass.
 *
 * ctx.systems.towers: { object, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { tint } from '../core/materials.js'
import { getScatter } from './scatter.js'

const GROUP = 'canyon-right'
/** The shop front stands this far out from the road's centre line (the road is 5.5 m to its edge). */
const FRONT = 7.6
/** How far the corner pilasters of the shopfront stand out past the side walls. */
const CORNER_WRAP = 0.04

const IRON = '#2b2825'
const TAR = '#3f3b38'
const WOOD = '#7a5a3d'
const WOOD_DARK = '#5a4533'
const STRIPE = '#e9ddbd'

const SPECS = [
  {
    id: 'brick',
    sc: 2168.5,
    w: 15,
    d: 16,
    ground: 4.6,
    fh: 3.5,
    floors: 7,
    seed: 3,
    body: '#9b5643',
    trim: '#d7c6a2',
    base: '#5d4f47',
    cornice: '#cfb98f',
    glass: '#262e3a',
    belts: [3, 6],
    signs: ['#2f4a3f', '#5b2f2d', '#30384f', '#3e3a34'],
    awnings: [
      ['#3f6b57', STRIPE],
      ['#8c3b34', STRIPE],
      ['#c18a36', STRIPE],
      ['#31507a', STRIPE],
    ],
    escape: { face: 'minus', u: 0.8, from: 1 },
    tank: { x: -2.6, z: 12.2, r: 1.35, h: 2.3, leg: 2.5, y: 0 },
  },
  {
    id: 'limestone',
    sc: 2188.5,
    w: 16.5,
    d: 15,
    ground: 5.0,
    fh: 3.4,
    floors: 7,
    seed: 11,
    body: '#cdbd9a',
    trim: '#efe4c8',
    base: '#8b7560',
    cornice: '#e6d8b6',
    glass: '#252c37',
    belts: [4],
    signs: ['#4a2f3a', '#2f3f4a', '#46402f', '#2f4a45'],
    awnings: [
      ['#8a3a3a', STRIPE],
      ['#3a6a55', STRIPE],
      ['#b9832f', STRIPE],
      ['#3a4f7c', STRIPE],
    ],
    setback: { floors: 3, front: 2.0, side: 1.6, back: 1.6 },
    escape: { face: 'front', u: 5.2, from: 1 },
    tank: { x: 4.2, z: 11.6, r: 1.05, h: 1.9, leg: 3.2, y: 0, upper: true },
  },
]

/** A repeatable 0..1 from a number, so the windows light the same on every visit. */
const hash = k => {
  const v = Math.sin(k * 12.9898 + 78.233) * 43758.5453
  return v - Math.floor(v)
}
const Y_AXIS = new THREE.Vector3(0, 1, 0)

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  const route = ctx.route
  if (!blockout || !route || !blockout.pieces) return {}

  const solid = []
  const glow = []
  const tmp = new THREE.Object3D()
  tmp.rotation.order = 'YXZ'

  function push(geometry, color, list) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat !== geometry) geometry.dispose()
    if (flat.attributes.uv) flat.deleteAttribute('uv')
    tint(flat, color)
    list.push(flat)
  }

  const roadAt = sc => {
    const a = route.poseAt(sc - 1, 0)
    const b = route.poseAt(sc + 1, 0)
    const m = route.poseAt(sc, 0)
    const fx = b.x - a.x
    const fz = b.z - a.z
    const l = Math.hypot(fx, fz) || 1
    return { x: m.x, y: m.y, z: m.z, fx: fx / l, fz: fz / l }
  }

  const colliders = []
  /** Each tower's footprint (world corners), floor and footing: the body is one merged mesh, so a test can't tell them apart. */
  const parts = []
  const RAPIER = ctx.RAPIER

  const root = new THREE.Group()
  root.name = 'towers'

  for (const spec of SPECS) {
    const solidFrom = solid.length
    const glowFrom = glow.length
    const rd = roadAt(spec.sc)
    // local x = forward along the road, local z = outward (to the right of the drive)
    const theta = Math.atan2(-rd.fz, rd.fx)
    const cs = Math.cos(theta)
    const sn = Math.sin(theta)
    const toWorld = (lx, lz) => ({ x: rd.x + lx * cs + lz * sn, z: rd.z - lx * sn + lz * cs })

    const x0 = -spec.w / 2
    const x1 = spec.w / 2
    const z0 = FRONT
    const z1 = FRONT + spec.d

    // ---- the ground it stands on
    let low = Infinity
    let high = -Infinity
    for (const lz of [z0, (z0 + z1) / 2, z1]) {
      for (const lx of [x0, 0, x1]) {
        const p = toWorld(lx, lz)
        const hgt = ctx.terrain.heightAt(p.x, p.z)
        low = Math.min(low, hgt)
        if (lz === z0) high = Math.max(high, hgt)
      }
    }
    const floorY = Math.max(rd.y + 0.2, high + 0.05)
    const footY = Math.min(low, floorY) - 0.5
    parts.push({ id: spec.id, floorY, footY, corners: [toWorld(x0, z0), toWorld(x1, z0), toWorld(x1, z1), toWorld(x0, z1)].map(p => [p.x, p.z]) })

    // ---- helpers in the tower's own frame
    const list = solid
    const box = (sx, sy, sz, x, y, z, color, o = {}) => {
      const g = new THREE.BoxGeometry(sx, sy, sz)
      tmp.position.set(x, y, z)
      tmp.rotation.set(o.rx || 0, o.ry || 0, 0)
      tmp.scale.set(1, 1, 1)
      tmp.updateMatrix()
      g.applyMatrix4(tmp.matrix)
      push(g, color, o.list || list)
    }
    const cyl = (r0, r1, h, x, y, z, color, seg = 10) => {
      const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1)
      g.translate(x, y, z)
      push(g, color, list)
    }
    /** A slab from a to b (local points), width across `nv`, thickness t. */
    const slab = (a, b, width, t, nv, color) => {
      const dir = new THREE.Vector3().subVectors(b, a)
      const length = dir.length()
      dir.normalize()
      const xAxis = nv.clone()
      const yAxis = new THREE.Vector3().crossVectors(dir, xAxis).normalize()
      const m = new THREE.Matrix4().makeBasis(xAxis, yAxis, dir)
      m.setPosition(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5))
      const g = new THREE.BoxGeometry(width, t, length)
      g.applyMatrix4(m)
      push(g, color, list)
    }
    const beam = (a, b, t, color) => slab(a, b, t, t, new THREE.Vector3(1, 0, 0).cross(new THREE.Vector3().subVectors(b, a)).lengthSq() > 1e-6 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1), color)

    /** A face of a tier: origin at its middle, normal n (unit), across a, length. */
    const faceOf = (tier, name) => {
      if (name === 'front') return { o: [(tier.x0 + tier.x1) / 2, tier.z0], n: [0, -1], len: tier.x1 - tier.x0 }
      if (name === 'minus') return { o: [tier.x0, (tier.z0 + tier.z1) / 2], n: [-1, 0], len: tier.z1 - tier.z0 }
      return { o: [tier.x1, (tier.z0 + tier.z1) / 2], n: [1, 0], len: tier.z1 - tier.z0 }
    }
    const ax = f => [f.n[1], -f.n[0]]
    /** A box on a face: across position u, height y, protruding `prot` from the wall (it is sunk 5 cm into it). */
    const fp = (f, u, y, su, sy, prot, color, o = {}) => {
      const a = ax(f)
      const depth = prot + 0.05
      const nn = (prot - 0.05) / 2 + (o.at || 0)
      box(su, sy, depth, f.o[0] + a[0] * u + f.n[0] * nn, y, f.o[1] + a[1] * u + f.n[1] * nn, color, {
        ry: Math.atan2(f.n[0], f.n[1]),
        list: o.list,
      })
    }
    const fpt = (f, u, y, n) => {
      const a = ax(f)
      return new THREE.Vector3(f.o[0] + a[0] * u + f.n[0] * n, y, f.o[1] + a[1] * u + f.n[1] * n)
    }
    const nvec = f => new THREE.Vector3(f.n[0], 0, f.n[1])

    /** The walls of one tier, from yBase up for `floors` floors of height fh (the ground floor is separate). */
    const slabTier = (tier, color) =>
      box(tier.x1 - tier.x0, tier.y1 - tier.y0, tier.z1 - tier.z0, (tier.x0 + tier.x1) / 2, (tier.y0 + tier.y1) / 2, (tier.z0 + tier.z1) / 2, color)
    /** A flat course around a tier, standing out by `out`. */
    const course = (tier, y, h, out, color) =>
      box(tier.x1 - tier.x0 + out * 2, h, tier.z1 - tier.z0 + out * 2, (tier.x0 + tier.x1) / 2, y, (tier.z0 + tier.z1) / 2, color)

    const upperY0 = floorY + spec.ground
    const lowerH = spec.floors * spec.fh
    const lower = { x0, x1, z0, z1, y0: footY, y1: upperY0 + lowerH }
    const sb = spec.setback
    const upper = sb
      ? {
          x0: x0 + sb.side,
          x1: x1 - sb.side,
          z0: z0 + sb.front,
          z1: z1 - sb.back,
          y0: upperY0 + lowerH,
          y1: upperY0 + lowerH + sb.floors * spec.fh * 0.97,
        }
      : null
    const top = upper || lower

    slabTier(lower, spec.body)
    if (upper) slabTier(upper, spec.body)

    // ---- window rows
    function windows(tier, name, yFirst, floors, framed, seed) {
      const f = faceOf(tier, name)
      const bays = Math.max(2, Math.round((f.len - 1.4) / 3.0))
      const pitch = f.len / bays
      const ww = Math.min(1.6, pitch - 1.1)
      for (let k = 0; k < floors; k++) {
        const base = yFirst + k * spec.fh
        for (let i = 0; i < bays; i++) {
          const u = -f.len / 2 + pitch * (i + 0.5)
          const yc = base + 1.85
          const lit = hash(seed + k * 17.3 + i * 3.1) < 0.2
          fp(f, u, yc, ww, 1.7, 0.03, lit ? '#ffd07a' : spec.glass, { list: lit ? glow : solid })
          if (framed) {
            fp(f, u, base + 0.93, ww + 0.34, 0.14, 0.3, spec.trim) // sill
            fp(f, u, base + 2.82, ww + 0.3, 0.2, 0.2, spec.trim) // lintel
            fp(f, u, yc, 0.07, 1.7, 0.1, spec.trim) // mullion
          }
        }
      }
      return { f, bays, pitch }
    }

    // ---- ground floor shopfronts on the street face
    {
      const f = faceOf(lower, 'front')
      const bays = Math.round((f.len - 0.5) / 3.7)
      const pitch = f.len / bays
      const gh = spec.ground
      // stone base under the glass, running round the tower
      course({ ...lower, y0: floorY, y1: floorY + 0.8 }, floorY + 0.4, 0.8, 0.12, spec.base)
      const door = 1 + Math.floor(hash(spec.seed + 5) * (bays - 2))
      for (let i = 0; i < bays; i++) {
        const u = -f.len / 2 + pitch * (i + 0.5)
        const awn = spec.awnings[i % spec.awnings.length]
        const sign = spec.signs[(i + spec.seed) % spec.signs.length]
        const wbay = pitch - 0.6
        if (i === door) {
          // a recessed-looking door: dark leaf, lit fanlight, two steps
          fp(f, u, floorY + 1.2, 1.5, 2.2, 0.04, WOOD_DARK)
          fp(f, u, floorY + 2.55, 1.3, 0.5, 0.04, '#ffd89a', { list: glow })
          fp(f, u, floorY + 0.1, 2.2, 0.2, 0.7, spec.base)
        } else {
          const tone = ['#ffd890', '#ffcb7a', '#ffe0a8'][(i + spec.seed) % 3]
          fp(f, u, floorY + 0.8 + (gh - 2.0) / 2, wbay - 0.2, gh - 2.0, 0.03, tone, { list: glow })
          fp(f, u, floorY + 0.8 + (gh - 2.0) / 2, 0.08, gh - 2.0, 0.08, IRON)
          fp(f, u - wbay / 4, floorY + 0.8 + (gh - 2.0) / 2, 0.05, gh - 2.0, 0.06, IRON)
          fp(f, u + wbay / 4, floorY + 0.8 + (gh - 2.0) / 2, 0.05, gh - 2.0, 0.06, IRON)
        }
        // sign band, blank
        fp(f, u, floorY + gh - 0.5, pitch - 0.2, 0.8, 0.3, sign)
        // striped awning over the glass
        const strips = 5
        const sw = (wbay + 0.2) / strips
        const tilt = 0.5
        const len = 1.3
        const topY = floorY + gh - 1.0
        for (let sIdx = 0; sIdx < strips; sIdx++) {
          const uu = u - (wbay + 0.2) / 2 + sw * (sIdx + 0.5)
          const a = ax(f)
          const nn = 0.3 + (len / 2) * Math.cos(tilt)
          tmp.position.set(f.o[0] + a[0] * uu + f.n[0] * nn, topY - (len / 2) * Math.sin(tilt), f.o[1] + a[1] * uu + f.n[1] * nn)
          tmp.rotation.set(tilt, Math.atan2(f.n[0], f.n[1]), 0)
          tmp.scale.set(1, 1, 1)
          tmp.updateMatrix()
          const g = new THREE.BoxGeometry(sw, 0.07, len)
          g.applyMatrix4(tmp.matrix)
          push(g, sIdx % 2 ? awn[1] : awn[0], solid)
        }
        // valance
        const nOut = 0.3 + len * Math.cos(tilt)
        fp(f, u, topY - len * Math.sin(tilt) - 0.1, wbay + 0.2, 0.28, 0.01, awn[0], { at: nOut - 0.005 })
      }
      // pilasters between bays and at the corners. The corner ones wrap the corner by CORNER_WRAP: flush with
      // the side wall, their side face lay in the wall's own plane and the two fought along the corner.
      for (let i = 0; i <= bays; i++) {
        const u = -f.len / 2 + pitch * i
        const edge = i === 0 || i === bays
        fp(f, edge ? u + (i === 0 ? 0.3 - CORNER_WRAP : CORNER_WRAP - 0.3) : u, floorY + 0.8 + (gh - 0.8) / 2, edge ? 0.6 : 0.5, gh - 0.8, 0.26, spec.trim)
      }
      // the sides get plain shop windows and a base too
      for (const name of ['minus', 'plus']) {
        const s = faceOf(lower, name)
        const n = Math.round((s.len - 1) / 4)
        const p = s.len / n
        for (let i = 0; i < n; i++) {
          const u = -s.len / 2 + p * (i + 0.5)
          const lit = hash(spec.seed + i * 7.7 + (name === 'minus' ? 1 : 2)) < 0.55
          fp(s, u, floorY + 2.2, p - 1.0, 2.3, 0.03, lit ? '#ffd890' : spec.glass, { list: lit ? glow : solid })
          fp(s, u, floorY + 0.95, p - 0.6, 0.12, 0.2, spec.trim)
        }
      }
    }

    // ---- upper floors: belt course at the ground floor's top, then the window rows
    course({ ...lower, y0: upperY0, y1: upperY0 }, upperY0 + 0.1, 0.3, 0.2, spec.trim)
    const faces = []
    for (const name of ['front', 'minus', 'plus']) {
      const framed = name !== 'plus'
      faces.push(windows(lower, name, upperY0, spec.floors, framed, spec.seed + (name === 'front' ? 0 : name === 'minus' ? 40 : 80)))
    }
    for (const b of spec.belts) {
      course({ ...lower, y0: 0, y1: 0 }, upperY0 + b * spec.fh - 0.05, 0.26, 0.1, spec.trim)
    }
    // corner piers up the street corners
    for (const sgn of [-1, 1]) {
      box(0.55, lower.y1 - upperY0, 0.55, sgn * (spec.w / 2 - 0.12), (upperY0 + lower.y1) / 2, z0 + 0.15, spec.trim)
    }

    // ---- cornice on the lower tier (a ledge where the tower steps back)
    function cornice(tier, big) {
      const y = tier.y1
      course({ ...tier, y0: 0, y1: 0 }, y - 0.55, 0.36, 0.3, spec.cornice)
      course({ ...tier, y0: 0, y1: 0 }, y - 0.18, 0.36, big ? 0.85 : 0.7, spec.cornice)
      // brackets under it, on the street and the two sides
      for (const name of ['front', 'minus', 'plus']) {
        const f = faceOf(tier, name)
        const n = Math.round(f.len / 1.3)
        for (let i = 0; i < n; i++) fp(f, -f.len / 2 + (f.len / n) * (i + 0.5), y - 0.78, 0.28, 0.6, 0.36, spec.trim)
      }
      // parapet: the street and back walls run to the outer corners, the side walls fit between them
      // (they used to overlap at the corners, and the two tops fought there)
      const t = 0.3
      const h = 0.75
      box(tier.x1 - tier.x0 + 1.4 + t, h, t, (tier.x0 + tier.x1) / 2, y + 0.18 + h / 2, tier.z0 - 0.7, spec.cornice)
      box(t, h, tier.z1 - tier.z0 + 1.4 - t, tier.x0 - 0.7, y + 0.18 + h / 2, (tier.z0 + tier.z1) / 2, spec.cornice)
      box(t, h, tier.z1 - tier.z0 + 1.4 - t, tier.x1 + 0.7, y + 0.18 + h / 2, (tier.z0 + tier.z1) / 2, spec.cornice)
      box(tier.x1 - tier.x0 + 1.4 + t, h, t, (tier.x0 + tier.x1) / 2, y + 0.18 + h / 2, tier.z1 + 0.7, spec.cornice)
      // roof deck inside it
      box(tier.x1 - tier.x0 + 1.2, 0.2, tier.z1 - tier.z0 + 1.2, (tier.x0 + tier.x1) / 2, y + 0.1, (tier.z0 + tier.z1) / 2, TAR)
    }
    cornice(lower, !upper)

    // ---- the setback tower: windows on three faces, string course, top cornice
    if (upper) {
      for (const name of ['front', 'minus', 'plus']) {
        windows(upper, name, upper.y0 + 0.2, sb.floors, name !== 'plus', spec.seed + 120)
      }
      // tall narrow corner piers
      for (const sgn of [-1, 1]) box(0.5, upper.y1 - upper.y0, 0.5, sgn * (upper.x1 - 0.1), (upper.y0 + upper.y1) / 2, upper.z0 + 0.12, spec.trim)
      cornice(upper, true)
    }

    // ---- roof: tank on legs, bulkhead, chimney
    const roofY = top.y1 + 0.2 + 0.75 * 0 + 0.2
    {
      const t = spec.tank
      const tx = t.x
      const tz = t.z
      const rim = roofY
      const bottom = rim + t.leg
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) box(0.16, t.leg, 0.16, tx + sx * (t.r - 0.3), rim + t.leg / 2, tz + sz * (t.r - 0.3), IRON)
      }
      // X braces on the four sides
      const q = t.r - 0.3
      for (const sgn of [-1, 1]) {
        beam(new THREE.Vector3(tx - q, rim + 0.2, tz + sgn * q), new THREE.Vector3(tx + q, rim + t.leg - 0.2, tz + sgn * q), 0.07, IRON)
        beam(new THREE.Vector3(tx + q, rim + 0.2, tz + sgn * q), new THREE.Vector3(tx - q, rim + t.leg - 0.2, tz + sgn * q), 0.07, IRON)
        beam(new THREE.Vector3(tx + sgn * q, rim + 0.2, tz - q), new THREE.Vector3(tx + sgn * q, rim + t.leg - 0.2, tz + q), 0.07, IRON)
        beam(new THREE.Vector3(tx + sgn * q, rim + t.leg - 0.2, tz - q), new THREE.Vector3(tx + sgn * q, rim + 0.2, tz + q), 0.07, IRON)
      }
      box(t.r * 2 + 0.3, 0.14, t.r * 2 + 0.3, tx, bottom, tz, WOOD_DARK)
      cyl(t.r, t.r, t.h, tx, bottom + t.h / 2 + 0.07, tz, WOOD)
      for (const k of [0.2, 0.55, 0.88]) cyl(t.r + 0.05, t.r + 0.05, 0.09, tx, bottom + 0.07 + t.h * k, tz, IRON)
      cyl(0.08, t.r + 0.18, 0.85, tx, bottom + t.h + 0.07 + 0.42, tz, WOOD_DARK)
    }
    if (!sb) {
      // brick tower: stair bulkhead and a chimney
      box(2.8, 2.3, 2.6, x1 - 3.2, roofY + 1.15, z1 - 2.6, spec.body)
      box(3.1, 0.25, 2.9, x1 - 3.2, roofY + 2.42, z1 - 2.6, spec.cornice)
      box(1.0, 1.9, 0.08, x1 - 3.2, roofY + 0.95, z1 - 3.93, WOOD_DARK)
      box(0.9, 3.0, 0.9, x0 + 2.0, roofY + 1.5, z0 + 3.0, '#8a4c3b')
      box(1.1, 0.2, 1.1, x0 + 2.0, roofY + 3.05, z0 + 3.0, spec.cornice)
    } else {
      box(2.4, 2.0, 2.2, upper.x0 + 2.6, roofY + 1.0, upper.z1 - 2.4, spec.body)
      box(2.7, 0.22, 2.5, upper.x0 + 2.6, roofY + 2.1, upper.z1 - 2.4, spec.cornice)
      cyl(0.05, 0.05, 4.0, upper.x1 - 2.0, roofY + 2.0, upper.z0 + 2.2, IRON, 5)
      // a few rooftop vents
      cyl(0.3, 0.3, 0.7, upper.x1 - 3.4, roofY + 0.35, upper.z1 - 3.4, IRON, 8)
      cyl(0.0, 0.5, 0.3, upper.x1 - 3.4, roofY + 0.85, upper.z1 - 3.4, IRON, 8)
    }
    // the lower tier's roof deck gets a little clutter when the tower steps back
    if (upper) {
      box(1.6, 1.0, 1.2, lower.x0 + 2.2, lower.y1 + 0.2 + 0.5, lower.z1 - 2.0, spec.body)
      box(1.7, 0.14, 1.3, lower.x0 + 2.2, lower.y1 + 0.2 + 1.07, lower.z1 - 2.0, spec.cornice)
    }

    // ---- the fire escape
    {
      const e = spec.escape
      const tier = lower
      const f = faceOf(tier, e.face)
      const width = 3.2
      const reach = 1.05
      const nv = nvec(f)
      const landings = []
      for (let k = e.from; k <= spec.floors; k++) landings.push(upperY0 + k * spec.fh - 0.05 - (k === spec.floors ? 0 : 0))
      const lowestY = upperY0 + e.from * spec.fh + 0.95
      const ys = []
      for (let k = e.from; k < spec.floors; k++) ys.push(upperY0 + k * spec.fh + 0.95)
      ys.forEach((y, idx) => {
        // landing floor (slatted look from two slabs), rails, posts
        fp(f, e.u, y, width, 0.07, reach, IRON)
        fp(f, e.u, y + 0.5, width, 0.04, reach, IRON, { at: 0 })
        // outer rail and side rails
        const a = ax(f)
        const outer = fpt(f, e.u - width / 2, y + 1.0, reach)
        const outer2 = fpt(f, e.u + width / 2, y + 1.0, reach)
        beam(outer, outer2, 0.05, IRON)
        beam(fpt(f, e.u - width / 2, y + 0.5, reach), fpt(f, e.u + width / 2, y + 0.5, reach), 0.04, IRON)
        for (const s of [-1, 1]) {
          beam(fpt(f, e.u + (s * width) / 2, y + 1.0, 0.05), fpt(f, e.u + (s * width) / 2, y + 1.0, reach), 0.05, IRON)
          beam(fpt(f, e.u + (s * width) / 2, y + 0.05, reach), fpt(f, e.u + (s * width) / 2, y + 1.0, reach), 0.05, IRON)
        }
        for (const s of [-0.5, 0, 0.5]) beam(fpt(f, e.u + s * width, y + 0.05, reach), fpt(f, e.u + s * width, y + 1.0, reach), 0.04, IRON)
        // brackets back to the wall
        for (const s of [-1, 1]) beam(fpt(f, e.u + (s * width) / 2, y - 0.04, 0.05), fpt(f, e.u + (s * width) / 2, y - 0.5, reach), 0.05, IRON)
        // stair to the next landing, zigzagging
        if (idx < ys.length - 1 || ys.length > 0) {
          const dirSign = idx % 2 ? 1 : -1
          const from = fpt(f, e.u - dirSign * 1.0, y, reach * 0.5)
          const to = fpt(f, e.u + dirSign * 1.0, y + spec.fh, reach * 0.5)
          if (idx < ys.length - 1) {
            slab(from, to, 0.75, 0.06, nv, IRON)
            beam(fpt(f, e.u - dirSign * 1.0, y + 0.95, reach * 0.5 + 0.38), fpt(f, e.u + dirSign * 1.0, y + spec.fh + 0.95, reach * 0.5 + 0.38), 0.045, IRON)
          }
        }
        void a
      })
      // the drop ladder to the street, counterweighted
      if (ys.length) {
        const y = ys[0]
        const baseTop = fpt(f, e.u - 1.0, y, reach * 0.5)
        const foot = fpt(f, e.u - 1.0, floorY + 2.6, reach * 0.9)
        slab(baseTop, foot, 0.7, 0.05, nv, IRON)
      }
      void lowestY
      void landings
    }

    // ---- bake the tower's frame into its geometry
    const frame = new THREE.Matrix4().makeRotationY(theta).setPosition(rd.x, 0, rd.z)
    for (const g of solid.slice(solidFrom)) g.applyMatrix4(frame)
    for (const g of glow.slice(glowFrom)) g.applyMatrix4(frame)

    // ---- colliders (the bodies), and a clear footprint for the scatter
    const q = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, theta)
    const cuboid = (tier, bottom) => {
      const c = toWorld((tier.x0 + tier.x1) / 2, (tier.z0 + tier.z1) / 2)
      const hy = (tier.y1 - bottom) / 2
      colliders.push(
        ctx.physics.addStatic(
          RAPIER.ColliderDesc.cuboid((tier.x1 - tier.x0) / 2, hy, (tier.z1 - tier.z0) / 2)
            .setTranslation(c.x, bottom + hy, c.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setCollisionGroups(GROUPS.world)
        )
      )
    }
    cuboid(lower, footY)
    if (upper) cuboid(upper, lower.y1)
    const c = toWorld(0, (z0 + z1) / 2)
    try {
      getScatter(ctx).excl.obb(c.x, c.z, theta, spec.w / 2 + 1.5, spec.d / 2 + 1.5, 'site')
    } catch {}
  }

  // ---- build: one mesh on the shared Matte material, one unlit mesh for the lit glass
  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  const body = new THREE.Mesh(merge(solid), matte)
  body.name = 'towers-body'
  body.castShadow = true
  body.receiveShadow = true
  body.userData.parts = parts
  root.add(body)
  const lit = new THREE.Mesh(merge(glow), new THREE.MeshBasicMaterial({ vertexColors: true }))
  lit.name = 'towers-lit'
  root.add(lit)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  blockout.hide(GROUP)

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    body.geometry.dispose()
    lit.geometry.dispose()
    lit.material.dispose()
    blockout.show(GROUP)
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
