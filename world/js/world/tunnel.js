/**
 * The cut: a short bright tiled tunnel through a real hill, in place of the
 * layout's paper ridge ('cut-ridge', s 2207 to 2248). The land round the cut is
 * already a trench (ground.js raises a 14 m ridge and cuts the road into it), so
 * the hill here is a grassy lid that fills the trench from the tunnel roof up
 * to the shoulders of the natural ridge, with a faceted rock face at each end.
 * Behind each face stands a brick portal: a stone arch ring, a name panel
 * lettered with the cut's name, pilasters and a cornice. Inside, white tiles with a blue band, a
 * darker plinth, an arched ceiling and two rows of warm light strips; the road
 * stays the road ribbon and its narrow footpaths.
 *
 * The road bends 24 degrees through the cut, so every cross-section is placed
 * with route.poseAt(s, offset) and the lining follows the curve. Everything is
 * built in the road's own frame: P(s, d, y) is the point at arc length s,
 * lateral offset d and height y above the road surface.
 *
 * Three meshes: the hill and portals on the shared Matte material, the lining on
 * a tile material (Matte's lighting plus a steady glow of its own colour, so the
 * inside stays bright under the roof), and the light strips on the shared Glow
 * material; a fourth, the plates' lettering, is a canvas on an unlit decal as
 * the milestones' is. Colliders: a wall each side along the whole bore (and the portal
 * walls beside the mouths), and a trimesh over the hill's top and rock faces.
 * The road itself is unchanged: the car still drives on the terrain.
 *
 * ctx.systems.tunnel: { object, dispose }
 */

import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { getScatter } from './scatter.js'

const GROUP = 'cut'

// Bore, in metres across the road (half widths) and up from the road surface. 9.4 m wide, a little wider than
// the layout's 9, because a car held straight on the bend meets the outer wall anyway and should graze it.
const A = 4.7 // inner half width
const B = 3.3 // arch rise
const SPRING = 3.0 // where the walls end and the arch begins
const A2 = 5.7 // the stone ring's outer half width
const B2 = 4.2
const ARCH = 8 // segments in a quarter ellipse
const FRONT = 0.7 // frame front plane, outside the span's end
const BRICK_AT = 0.4 // brick face plane, outside the span's end
const BRICK_TOP = 9.2
const BRICK_HALF = 10.5
const WALL_ROWS = [-0.3, 0.4, 2.0, 2.7, SPRING]

// Colours.
const TILE = '#f4f1e8'
const PLINTH = '#56636d'
const FLOOR = '#b8b0a0'
const BAND = '#2c68a8'
const REVEAL = '#d8cdb3'
const BRICK = ['#b06448', '#a85d42', '#b86d50']
const STONE = ['#d9cfb7', '#cbbfa2']
const STONE_DARK = '#b7aa8c'
const PANEL = '#efe7d2'
const PANEL_INK = '#2a231c'
// warm sandstone, so the faces sit in the warm land instead of reading as grey concrete
const ROCK = ['#b89c78', '#c2a682', '#ab8f6c']
const LAMP = '#fff0cc'
const TRUNK = '#6a4e38'
const LEAF = ['#c8512a', '#d9a21f', '#d97a1c', '#8a8f34', '#b83e24']
const SHRUB = ['#7d8a2e', '#8c8f3a', '#6f8030', '#a8742a']

// The hill: columns across the road (d) and the shape of its crown.
const COLUMNS = [-31, -28.5, -26, -23.5, -20.5, -17.5, -14, -10.5, -7, -3.5, 0, 3.5, 7, 10.5, 14, 17.5, 20.5, 23.5, 26, 28.5, 31]
const CROWN = 12.0
const LIFT = 0.2

const Y_AXIS = new THREE.Vector3(0, 1, 0)

const hash = k => {
  const v = Math.sin(k * 12.9898 + 78.233) * 43758.5453
  return v - Math.floor(v)
}
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const wave = (a, b) => Math.sin(a * 1.7 + b * 2.3) * 0.5 + Math.sin(a * 3.1 - b * 1.3 + 1.7) * 0.3 + Math.sin(a * 0.9 + b * 0.6) * 0.2

export async function create(ctx) {
  const blockout = ctx.systems.blockout
  const tunnel = ctx.layout && ctx.layout.tunnels && ctx.layout.tunnels.find(t => t.id === GROUP)
  if (!blockout || !tunnel || !ctx.route || !ctx.terrain) return {}

  const route = ctx.route
  const terrain = ctx.terrain
  const ground = terrain.ground
  const s0 = tunnel.from
  const s1 = tunnel.to
  const mid = (s0 + s1) / 2
  const sA = s0 - BRICK_AT // brick plane, entrance
  const sB = s1 + BRICK_AT // brick plane, exit
  const fA = s0 - FRONT // frame front planes
  const fB = s1 + FRONT

  // ---- the road's frame
  const roadY = s => route.heightAt(s)
  const P = (s, d, y = 0) => {
    const p = route.poseAt(s, d)
    return new THREE.Vector3(p.x, roadY(s) + y, p.z)
  }
  const landY = (s, d) => {
    const p = route.poseAt(s, d)
    return terrain.heightAt(p.x, p.z)
  }

  // ---- triangle buffers: flat shaded unless smooth normals are given
  const make = () => ({ p: [], n: [], c: [] })
  const outer = make() // hill, portals, trees: Matte
  const inner = make() // the lining: tile material
  const lamps = make() // the light strips: Glow
  const collide = [] // world triangles for the hill's trimesh
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const nn = new THREE.Vector3()
  const col = new THREE.Color()
  const col2 = new THREE.Color()

  function tri(buf, a, b, c, color, hint, record) {
    e1.subVectors(b, a)
    e2.subVectors(c, a)
    nn.crossVectors(e1, e2)
    const length = nn.length()
    if (length < 1e-10) return
    if (hint && nn.dot(hint) < 0) {
      const t = b
      b = c
      c = t
      nn.negate()
    }
    nn.divideScalar(length)
    for (const v of [a, b, c]) {
      buf.p.push(v.x, v.y, v.z)
      buf.n.push(nn.x, nn.y, nn.z)
      buf.c.push(color.r, color.g, color.b)
    }
    if (record) collide.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
  }
  const centroid = (...v) => {
    const c = new THREE.Vector3()
    for (const p of v) c.add(p)
    return c.divideScalar(v.length)
  }
  /** A quad (any four points in order), turned to face away from `from`. */
  function quadAway(buf, a, b, c, d, color, from, record) {
    const hint = centroid(a, b, c, d).sub(from)
    tri(buf, a, b, c, color, hint, record)
    tri(buf, a, c, d, color, hint, record)
  }
  /** A quad turned to face `toward`. */
  function quadToward(buf, a, b, c, d, color, toward) {
    const hint = toward.clone().sub(centroid(a, b, c, d))
    tri(buf, a, b, c, color, hint)
    tri(buf, a, c, d, color, hint)
  }
  /** A box in the road's frame: arc length range, offset range, height range. */
  function box(buf, sa, sb, da, db, ya, yb, color) {
    const c = [
      P(sa, da, ya), P(sb, da, ya), P(sb, db, ya), P(sa, db, ya),
      P(sa, da, yb), P(sb, da, yb), P(sb, db, yb), P(sa, db, yb),
    ]
    const centre = centroid(...c)
    for (const f of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]]) {
      quadAway(buf, c[f[0]], c[f[1]], c[f[2]], c[f[3]], color, centre)
    }
  }
  const shade = (hex, k) => col.set(hex).multiplyScalar(k).clone()

  /** Points on the arch ellipse from the left spring over the crown to the right spring. */
  const archPoints = (a, b) => {
    const pts = []
    for (let k = 0; k <= 2 * ARCH; k++) {
      const t = (Math.PI * k) / (2 * ARCH)
      pts.push([-a * Math.cos(t), SPRING + b * Math.sin(t)])
    }
    return pts
  }
  const innerArch = archPoints(A, B)
  const outerArch = archPoints(A2, B2)

  // =====================================================================
  // 1. The lining: tiles, a plinth, a coloured band, the arch, light strips
  // =====================================================================
  {
    // the section from the left floor, over the roof, to the right floor
    const ring = []
    for (const y of WALL_ROWS) ring.push([-A, y])
    for (let k = 1; k <= 2 * ARCH; k++) ring.push(innerArch[k])
    for (let i = WALL_ROWS.length - 2; i >= 0; i--) ring.push([A, WALL_ROWS[i]])
    const slices = 32
    const sAt = i => fA + ((fB - fA) * i) / slices
    for (let i = 0; i < slices; i++) {
      const sa = sAt(i)
      const sb = sAt(i + 1)
      const toward = P((sa + sb) / 2, 0, 2.6)
      const reveal = i === 0 || i === slices - 1
      for (let k = 0; k < ring.length - 1; k++) {
        const [d0, y0] = ring[k]
        const [d1, y1] = ring[k + 1]
        const wall = Math.abs(d0) === A && Math.abs(d1) === A
        const ym = (y0 + y1) / 2
        let color
        if (reveal) color = shade(REVEAL, 0.97 + 0.06 * hash(k))
        else if (wall && ym < WALL_ROWS[1]) color = shade(PLINTH, 0.96 + 0.08 * hash(i * 7 + k))
        else if (wall && ym > WALL_ROWS[2] && ym < WALL_ROWS[3]) color = shade(BAND, 0.95 + 0.1 * hash(i * 5 + k))
        else {
          const checker = (i + k) % 2 ? 0.985 : 1
          color = shade(TILE, checker * (0.985 + 0.03 * hash(i * 31 + k * 17)))
        }
        quadToward(inner, P(sa, d0, y0), P(sb, d0, y0), P(sb, d1, y1), P(sa, d1, y1), color, toward)
      }
      // the strip of floor between the footpath's edge and the wall
      for (const side of [-1, 1]) {
        quadToward(inner, P(sa, side * 4.3, 0.02), P(sb, side * 4.3, 0.02), P(sb, side * A, 0.02), P(sa, side * A, 0.02), shade(FLOOR, 1), toward)
      }
    }

    // two rows of light strips, flush with the ceiling, 3 m long on a 4 m pitch
    const crownY = d => SPRING + B * Math.sqrt(Math.max(0, 1 - (d / A) * (d / A)))
    for (const side of [-1, 1]) {
      const da = side * 1.45
      const db = side * 1.95
      for (let s = fA + 2.2; s + 3 < fB - 1.5; s += 4) {
        const a = P(s, da, crownY(da) - 0.05)
        const b = P(s + 3, da, crownY(da) - 0.05)
        const c = P(s + 3, db, crownY(db) - 0.05)
        const d = P(s, db, crownY(db) - 0.05)
        const toward = P(s + 1.5, 0, 2.6)
        quadToward(lamps, a, b, c, d, col.set(LAMP).clone(), toward)
        // a pale housing round each strip, slightly proud
        const ha = P(s - 0.12, da - side * 0.1, crownY(da - side * 0.1) - 0.02)
        const hb = P(s + 3.12, da - side * 0.1, crownY(da - side * 0.1) - 0.02)
        const hc = P(s + 3.12, db + side * 0.1, crownY(db + side * 0.1) - 0.02)
        const hd = P(s - 0.12, db + side * 0.1, crownY(db + side * 0.1) - 0.02)
        quadToward(inner, ha, hb, hc, hd, shade('#c9c3b2', 1), toward)
      }
    }
  }

  // =====================================================================
  // 2. The hill: a lid over the trench, rock faces at both ends
  // =====================================================================
  const rows = 9
  const sTop0 = s0 + 1.0
  const sTop1 = s1 - 1.0
  const rowS = j => sTop0 + ((sTop1 - sTop0) * j) / (rows - 1)
  const lastCol = COLUMNS.length - 1

  /** The hill's crown height above the road at (s, d). */
  const dome = (s, d) => {
    const u = (s - mid) / ((s1 - s0) / 2)
    return CROWN - 0.0012 * d * d + 1.1 * (1 - u * u) + 0.45 * wave(s * 0.13, d * 0.11)
  }
  /** The hill's surface height at (s, d): the crown, or the land where the land is higher. */
  const hillY = (s, d) => Math.max(roadY(s) + dome(s, d), landY(s, d) + LIFT)

  const landColour = (x, z, y, out) => {
    const near = ground.sample(x, z, {})
    const dx = ground.height(x + 1, z) - ground.height(x - 1, z)
    const dz = ground.height(x, z + 1) - ground.height(x, z - 1)
    ground.colour(x, z, y, Math.hypot(dx, dz) / 2, near, out)
    return out
  }
  const rgb = { r: 0, g: 0, b: 0 }

  // the grid of the hill's top
  const grid = []
  for (let j = 0; j < rows; j++) {
    const s = rowS(j)
    // the grass of the ridge's plateau on this row, both sides
    const pa = route.poseAt(s, -34)
    const pb = route.poseAt(s, 34)
    landColour(pa.x, pa.z, terrain.heightAt(pa.x, pa.z), rgb)
    const plateau = new THREE.Color().setRGB(rgb.r, rgb.g, rgb.b)
    landColour(pb.x, pb.z, terrain.heightAt(pb.x, pb.z), rgb)
    plateau.lerp(col2.setRGB(rgb.r, rgb.g, rgb.b), 0.5)
    const line = []
    for (let i = 0; i < COLUMNS.length; i++) {
      const d = COLUMNS[i]
      const p = P(s, d)
      const land = terrain.heightAt(p.x, p.z)
      p.y = i === 0 || i === lastCol ? land - 0.45 : hillY(s, d)
      const grass = plateau.clone().multiplyScalar(0.96 + 0.1 * (0.5 + 0.5 * wave(s * 0.21 + 3, d * 0.17)))
      landColour(p.x, p.z, land, rgb)
      const edge = smooth(19, 27, Math.abs(d))
      grass.lerp(col2.setRGB(rgb.r, rgb.g, rgb.b), edge)
      line.push({ p, color: grass, n: new THREE.Vector3(), s, d, land })
    }
    grid.push(line)
  }
  const cells = []
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < COLUMNS.length - 1; i++) {
      const a = grid[j][i]
      const b = grid[j][i + 1]
      const c = grid[j + 1][i + 1]
      const d = grid[j + 1][i]
      cells.push([a, b, c], [a, c, d])
    }
  }
  for (const t of cells) {
    e1.subVectors(t[1].p, t[0].p)
    e2.subVectors(t[2].p, t[0].p)
    nn.crossVectors(e1, e2)
    if (nn.y < 0) {
      const x = t[1]
      t[1] = t[2]
      t[2] = x
      nn.negate()
    }
    for (const v of t) v.n.add(nn)
  }
  for (const line of grid) for (const v of line) v.n.normalize()
  for (const t of cells) {
    for (const v of t) {
      outer.p.push(v.p.x, v.p.y, v.p.z)
      outer.n.push(v.n.x, v.n.y, v.n.z)
      outer.c.push(v.color.r, v.color.g, v.color.b)
      collide.push(v.p.x, v.p.y, v.p.z)
    }
  }

  // the rock faces: from the ground (or, behind the brick, from the cornice) up to the first row of the top
  function rockFace(sPlane, out, topRow) {
    // out: +1 (exit) or -1 (entrance) along s
    const bottoms = []
    const mids = []
    COLUMNS.forEach((d, i) => {
      const top = topRow[i].p
      const behind = Math.abs(d) < BRICK_HALF
      const b = P(sPlane, d)
      b.y = behind ? roadY(sPlane) + 9.0 : landY(sPlane, d) - 0.35
      bottoms.push(b)
      const k = 0.5 + 0.12 * (hash(i * 13 + (out > 0 ? 5 : 0)) - 0.5)
      const m = P(sPlane - out * (0.45 + 0.35 * hash(i * 7 + (out > 0 ? 3 : 9))), d)
      m.y = b.y + (top.y - b.y) * k
      mids.push(m)
    })
    // Colours per vertex: the land's own at the foot of the outer columns, a warm rock through the middle,
    // and toward the crown's grass at the brow, so the face grows out of the land instead of standing on it.
    const rowsOf = [bottoms, mids, topRow.map(v => v.p)]
    const colours = rowsOf.map((row, r) =>
      row.map((p, i) => {
        const tone = ROCK[Math.floor(hash(i * 3 + r * 11 + (out > 0 ? 50 : 0)) * ROCK.length)]
        const rock = shade(tone, (r === 0 ? 0.93 : 1.02) * (0.97 + 0.06 * hash(i + r * 5 + 100 + (out > 0 ? 70 : 0))))
        if (r === 2) return rock.lerp(topRow[i].color, 0.45)
        if (r === 0 && Math.abs(COLUMNS[i]) >= BRICK_HALF) {
          landColour(p.x, p.z, p.y, rgb)
          return rock.lerp(col2.setRGB(rgb.r, rgb.g, rgb.b), 0.7)
        }
        return rock
      })
    )
    // Normals: each facet's own, bent 60 percent toward the average of the facets round each vertex, so the
    // face keeps its hand-cut planes without the hard grey breaks between them.
    const tangent = route.poseAt(sPlane, 0)
    const facing = new THREE.Vector3(Math.sin(tangent.heading) * out, 0.15, Math.cos(tangent.heading) * out)
    const smoothN = rowsOf.map(row => row.map(() => new THREE.Vector3()))
    const facets = []
    for (let i = 1; i < lastCol; i++) {
      for (let r = 0; r < 2; r++) {
        if (Math.max(rowsOf[r + 1][i + 1].y - rowsOf[r][i + 1].y, rowsOf[r + 1][i].y - rowsOf[r][i].y) < 0.02) continue
        for (const corners of [[[r, i], [r, i + 1], [r + 1, i + 1]], [[r, i], [r + 1, i + 1], [r + 1, i]]]) {
          const [pa, pb, pc] = corners.map(([rr, ii]) => rowsOf[rr][ii])
          e1.subVectors(pb, pa)
          e2.subVectors(pc, pa)
          const n = new THREE.Vector3().crossVectors(e1, e2)
          if (n.lengthSq() < 1e-20) continue
          if (n.dot(facing) < 0) {
            corners.reverse()
            n.negate()
          }
          n.normalize()
          for (const [rr, ii] of corners) smoothN[rr][ii].add(n)
          facets.push({ corners, n })
        }
      }
    }
    for (const row of smoothN) for (const n of row) if (n.lengthSq() > 0) n.normalize()
    const bent = new THREE.Vector3()
    for (const { corners, n } of facets) {
      for (const [rr, ii] of corners) {
        const p = rowsOf[rr][ii]
        const c = colours[rr][ii]
        bent.copy(n).lerp(smoothN[rr][ii], 0.6).normalize()
        outer.p.push(p.x, p.y, p.z)
        outer.n.push(bent.x, bent.y, bent.z)
        outer.c.push(c.r, c.g, c.b)
        collide.push(p.x, p.y, p.z)
      }
    }
  }
  rockFace(s0, -1, grid[0])
  rockFace(s1, 1, grid[rows - 1])

  // =====================================================================
  // 3. The portals: brick headwall, stone ring, pilasters, cornice, a lettered name panel
  // =====================================================================
  function portal(face, out) {
    // face: the brick plane's s; out: +1 / -1, the direction away from the tunnel along s
    const front = face + out * 0.3
    const centre = P(face - out * 6, 0, 3)
    const brickAt = k => shade(BRICK[Math.floor(hash(k) * BRICK.length)], 0.96 + 0.08 * hash(k + 50))

    // brick, in courses 0.6 m high, round the stone ring
    const course = 0.6
    const outerHalfAt = y => {
      if (y <= SPRING) return A2
      const t = (y - SPRING) / B2
      return t >= 1 ? 0 : A2 * Math.sqrt(1 - t * t)
    }
    let n = 0
    for (let y0 = -0.3; y0 < BRICK_TOP - 1e-6; y0 += course) {
      const y1 = Math.min(BRICK_TOP, y0 + course)
      const x = outerHalfAt(y1)
      for (const side of [-1, 1]) {
        const inner = side * Math.max(x - 0.02, 0)
        if (x > 0.05) {
          const mid2 = (inner + side * BRICK_HALF) / 2
          for (const [da, db] of [[inner, mid2], [mid2, side * BRICK_HALF]]) {
            quadAway(outer, P(face, da, y0), P(face, db, y0), P(face, db, y1), P(face, da, y1), brickAt(n++ + (out > 0 ? 400 : 0)), centre)
          }
        }
      }
      if (x <= 0.05) {
        const mid2 = [-BRICK_HALF, -BRICK_HALF / 2, 0, BRICK_HALF / 2, BRICK_HALF]
        for (let q = 0; q < 4; q++) {
          quadAway(outer, P(face, mid2[q], y0), P(face, mid2[q + 1], y0), P(face, mid2[q + 1], y1), P(face, mid2[q], y1), brickAt(n++ + (out > 0 ? 400 : 0)), centre)
        }
      }
    }
    // the stone ring on the frame plane, and its jambs
    for (let k = 0; k < 2 * ARCH; k++) {
      const color = shade(STONE[k % 2], 0.98 + 0.04 * hash(k + (out > 0 ? 90 : 0)))
      quadAway(outer, P(front, innerArch[k][0], innerArch[k][1]), P(front, innerArch[k + 1][0], innerArch[k + 1][1]), P(front, outerArch[k + 1][0], outerArch[k + 1][1]), P(front, outerArch[k][0], outerArch[k][1]), color, centre)
      // the ring's outer edge, 0.3 m deep down to the brick
      quadAway(outer, P(front, outerArch[k][0], outerArch[k][1]), P(front, outerArch[k + 1][0], outerArch[k + 1][1]), P(face, outerArch[k + 1][0], outerArch[k + 1][1]), P(face, outerArch[k][0], outerArch[k][1]), shade(STONE_DARK, 1), centre)
    }
    for (const side of [-1, 1]) {
      quadAway(outer, P(front, side * A, -0.3), P(front, side * A, SPRING), P(front, side * A2, SPRING), P(front, side * A2, -0.3), shade(STONE[side > 0 ? 0 : 1], 1), centre)
      quadAway(outer, P(front, side * A2, -0.3), P(front, side * A2, SPRING), P(face, side * A2, SPRING), P(face, side * A2, -0.3), shade(STONE_DARK, 1), centre)
    }
    // pilasters at the wall's ends, a plinth along its foot, a cornice along its top
    const sOut = (k, depth = 0) => [face + out * k, face - out * depth]
    for (const side of [-1, 1]) {
      const [a, b] = sOut(0.22, 0.8)
      box(outer, a, b, side * (BRICK_HALF - 0.45), side * (BRICK_HALF + 0.45), -0.3, BRICK_TOP + 0.35, shade(STONE[0], 0.97))
    }
    {
      const [a, b] = sOut(0.16, 0.5)
      for (const side of [-1, 1]) box(outer, a, b, side * A2, side * (BRICK_HALF + 0.45), -0.3, 0.45, shade(STONE_DARK, 1))
      const [c, d] = sOut(0.3, 0.9)
      box(outer, c, d, -BRICK_HALF - 0.55, BRICK_HALF + 0.55, BRICK_TOP, BRICK_TOP + 0.4, shade(STONE[0], 1.02))
      // a thin string course under the cornice
      const [e, f] = sOut(0.1, 0.3)
      box(outer, e, f, -BRICK_HALF, BRICK_HALF, BRICK_TOP - 0.45, BRICK_TOP - 0.3, shade(STONE[1], 1))
    }
    // the name panel: a cream plate in a stone frame, above the arch, lettered with the cut's name
    {
      const [a, b] = sOut(0.16, 0.2)
      box(outer, a, b, -3.3, 3.3, 7.75, 9.0 - 0.15, shade(STONE[1], 0.98))
      const [c, d] = sOut(0.24, 0.2)
      box(outer, c, d, -3.05, 3.05, 7.95, 8.8 - 0.15, shade(PANEL, 1))
      plates.push({ s: face + out * 0.25, out })
    }
    // a keystone, proud of the ring
    {
      const [a, b] = sOut(0.52, 0.2)
      const top = SPRING + B2
      box(outer, a, b, -0.4, 0.4, top - 0.75, top + 0.12, shade(STONE[0], 1.04))
    }
  }
  const plates = []
  portal(sA, -1)
  portal(sB, 1)

  // =====================================================================
  // 4. Trees and shrubs on the hill
  // =====================================================================
  const tmp = new THREE.Object3D()
  function addGeometry(buf, geometry, color) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    if (flat !== geometry) geometry.dispose()
    const pos = flat.attributes.position
    const nor = flat.attributes.normal
    for (let i = 0; i < pos.count; i++) {
      buf.p.push(pos.getX(i), pos.getY(i), pos.getZ(i))
      buf.n.push(nor.getX(i), nor.getY(i), nor.getZ(i))
      buf.c.push(color.r, color.g, color.b)
    }
    flat.dispose()
  }
  const place = (geometry, x, y, z, sx, sy, sz, ry) => {
    tmp.position.set(x, y, z)
    tmp.rotation.set(0, ry, 0)
    tmp.scale.set(sx, sy, sz)
    tmp.updateMatrix()
    geometry.applyMatrix4(tmp.matrix)
    return geometry
  }
  const trees = [
    [2212.5, -13.5], [2216, 9.5], [2221, -19], [2224.5, 15], [2229.5, -9], [2233.5, 18.5], [2237, -15.5], [2241, 8], [2244.5, -11.5], [2218, 19.5], [2240, -21],
  ]
  trees.forEach(([s, d], i) => {
    const p = P(s, d)
    p.y = hillY(s, d)
    if (p.y - landY(s, d) < 1.2) return
    const h = 1.8 + 1.2 * hash(i + 7)
    const scale = 0.85 + 0.5 * hash(i + 31)
    addGeometry(outer, place(new THREE.CylinderGeometry(0.15 * scale, 0.24 * scale, h, 5), p.x, p.y + h / 2 - 0.1, p.z, 1, 1, 1, 0), col.set(TRUNK).clone())
    const leaf = col.set(LEAF[Math.floor(hash(i + 3) * LEAF.length)]).multiplyScalar(0.94 + 0.12 * hash(i + 19)).clone()
    addGeometry(outer, place(new THREE.IcosahedronGeometry(1.45 * scale, 0), p.x, p.y + h + 0.55 * scale, p.z, 1, 0.85, 1, hash(i) * 6), leaf)
    addGeometry(outer, place(new THREE.IcosahedronGeometry(0.95 * scale, 0), p.x + 0.7 * scale, p.y + h - 0.1, p.z + 0.4 * scale, 1, 0.85, 1, hash(i + 2) * 6), leaf.clone().multiplyScalar(0.9))
  })
  for (let i = 0; i < 14; i++) {
    const s = s0 + 3 + hash(i * 3 + 1) * (s1 - s0 - 6)
    const side = i % 2 ? 1 : -1
    const d = side * (4 + hash(i * 5 + 2) * 15)
    const p = P(s, d)
    p.y = hillY(s, d)
    if (p.y - landY(s, d) < 0.8) continue
    const r = 0.45 + 0.4 * hash(i * 7 + 3)
    addGeometry(outer, place(new THREE.IcosahedronGeometry(r, 0), p.x, p.y + r * 0.35, p.z, 1.15, 0.7, 1, hash(i) * 6), col.set(SHRUB[i % SHRUB.length]).multiplyScalar(0.94 + 0.1 * hash(i + 11)).clone())
  }

  // =====================================================================
  // 5. Build the three meshes
  // =====================================================================
  const toGeometry = buf => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(buf.n, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3))
    g.computeBoundingSphere()
    return g
  }
  const root = new THREE.Group()
  root.name = 'tunnel'
  let matte
  try {
    matte = ctx.materials.get('Matte')
  } catch {
    matte = new THREE.MeshLambertMaterial({ vertexColors: true })
  }
  let glow
  try {
    glow = ctx.materials.get('Glow')
  } catch {
    glow = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.5, 1.5, 1.5) })
  }
  const tile = new THREE.MeshLambertMaterial({ name: 'TunnelTile', vertexColors: true })
  if (ctx.materials.patch) {
    ctx.materials.patch(tile, { chunks: { fragmentLight: 'totalEmissiveRadiance += diffuseColor.rgb * 0.4;' } })
  } else {
    tile.emissive = new THREE.Color(0x303030)
  }
  const hill = new THREE.Mesh(toGeometry(outer), matte)
  hill.name = 'tunnel-hill'
  hill.castShadow = true
  hill.receiveShadow = true
  const lining = new THREE.Mesh(toGeometry(inner), tile)
  lining.name = 'tunnel-lining'
  const strips = new THREE.Mesh(toGeometry(lamps), glow)
  strips.name = 'tunnel-lights'
  root.add(hill, lining, strips)
  const lettering = letterPlates(tunnel.name || 'The cut')
  if (lettering) root.add(lettering)
  ctx.renderer.scene.add(root)
  root.updateMatrixWorld(true)

  /**
   * Both name plates' lettering: one canvas, one quad a centimetre proud of each plate, as the milestones do it.
   * The page loads Inter late, so the word is drawn at once and again when Inter is in: the plate ends in the
   * milestones' face whatever the timing. Where canvas letterSpacing is missing (older Safari) the letters are
   * set one by one with the same tracking.
   */
  function letterPlates(name) {
    const canvas = document.createElement('canvas')
    canvas.width = 1024
    canvas.height = 128
    const g = canvas.getContext('2d')
    if (!g) return null
    const text = name.toUpperCase()
    const letters = [...text]
    const TRACK = 22
    const FACE = 'Inter, "Helvetica Neue", Arial, sans-serif'
    const native = 'letterSpacing' in g
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    // the advance with the tracking after every letter, the last one too, as canvas letterSpacing measures it
    const advance = () => (native ? g.measureText(text).width : letters.reduce((sum, ch) => sum + g.measureText(ch).width + TRACK, 0))
    function draw() {
      g.clearRect(0, 0, canvas.width, canvas.height)
      g.fillStyle = PANEL_INK
      g.textBaseline = 'middle'
      if (native) g.letterSpacing = `${TRACK}px`
      let size = 84
      g.font = `800 ${size}px ${FACE}`
      const room = canvas.width - 120
      const wide = advance()
      if (wide > room) {
        size = Math.floor((size * room) / wide)
        g.font = `800 ${size}px ${FACE}`
      }
      const y = canvas.height / 2 + 4
      if (native) {
        // letterSpacing adds its space after the last letter too: half of it back keeps the word centred
        g.textAlign = 'center'
        g.fillText(text, canvas.width / 2 + TRACK / 2, y)
      } else {
        g.textAlign = 'left'
        let x = (canvas.width - (advance() - TRACK)) / 2
        for (const ch of letters) {
          g.fillText(ch, x, y)
          x += g.measureText(ch).width + TRACK
        }
      }
      texture.needsUpdate = true
    }
    draw()
    const fonts = typeof document !== 'undefined' ? document.fonts : null
    if (fonts && fonts.load) {
      fonts.load('800 84px Inter', text).then(
        faces => {
          if (faces.length && !mesh.userData.gone) draw()
        },
        () => {
          /* the fallback sans stays, as on the milestones */
        },
      )
    }
    const positions = []
    const uvs = []
    const index = []
    const right = new THREE.Vector3()
    for (const { s, out } of plates) {
      // the quad: 5.7 x 0.6 m on the plate's face; u runs left to right as seen from outside the bore
      const corners = [P(s, -2.85, 8.0), P(s, 2.85, 8.0), P(s, 2.85, 8.6), P(s, -2.85, 8.6)]
      const pose = route.poseAt(s, 0)
      const outward = new THREE.Vector3(Math.sin(pose.heading) * out, 0, Math.cos(pose.heading) * out)
      right.crossVectors(outward, Y_AXIS).negate()
      const flip = corners[1].clone().sub(corners[0]).dot(right) < 0
      const base = positions.length / 3
      corners.forEach((p, k) => {
        positions.push(p.x, p.y, p.z)
        const u = k === 0 || k === 3 ? 0 : 1
        uvs.push(flip ? 1 - u : u, k < 2 ? 0 : 1)
      })
      // wound to face outward
      const n = new THREE.Vector3().crossVectors(corners[1].clone().sub(corners[0]), corners[2].clone().sub(corners[0]))
      if (n.dot(outward) >= 0) index.push(base, base + 1, base + 2, base, base + 2, base + 3)
      else index.push(base, base + 2, base + 1, base, base + 3, base + 2)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geometry.setIndex(index)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const paint = new THREE.MeshBasicMaterial({
      name: 'TunnelLettering',
      map: texture,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    const mesh = new THREE.Mesh(geometry, paint)
    mesh.name = 'tunnel-lettering'
    mesh.renderOrder = 2
    return mesh
  }

  // =====================================================================
  // 6. Colliders: walls along the bore, the hill's top and faces
  // =====================================================================
  const RAPIER = ctx.RAPIER
  const colliders = []
  const q = new THREE.Quaternion()
  const segLength = (fB - fA) / 17
  for (let i = 0; i < 17; i++) {
    const sMid = fA + (i + 0.5) * segLength
    const pose = route.poseAt(sMid, 0)
    q.setFromAxisAngle(Y_AXIS, pose.heading)
    const reach = segLength / 2 + 0.12
    const mid0 = P(sMid, 0)
    for (const side of [-1, 1]) {
      // The road bends inside the bore and a segment is straight: set the face out by how far the true wall
      // line falls inside it at the segment's ends (the leading corner), so a car held straight is not clipped.
      const unit = P(sMid, side)
      const ux = unit.x - mid0.x
      const uz = unit.z - mid0.z
      const lateral = pt => (pt.x - mid0.x) * ux + (pt.z - mid0.z) * uz
      const wallMid = lateral(P(sMid, side * A))
      const wallEnds = [P(sMid - reach, side * A), P(sMid + reach, side * A)].map(lateral)
      // A car held straight in a bend runs to the outer wall: ease that wall out by up to 0.45 m with the
      // bend's tightness, so the car slides past instead of catching (the inner wall stays at the lining).
      const turn = route.headingAt(sMid + reach) - route.headingAt(sMid - reach)
      const outer = Math.sign(turn) === side
      const ease = outer ? 0.45 * Math.min(1, Math.abs(turn) / (2 * reach) / 0.008) : 0
      const e = Math.min(0.6, Math.max(0, wallMid - Math.min(...wallEnds)) + ease)
      const at = P(sMid, side * (A + e + BRICK_HALF) * 0.5)
      colliders.push(
        ctx.physics.addStatic(
          RAPIER.ColliderDesc.cuboid((BRICK_HALF - A - e) / 2, 5.0, reach)
            .setTranslation(at.x, at.y + 4.5, at.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setCollisionGroups(GROUPS.world)
            .setFriction(0)
            .setRestitution(0)
        )
      )
    }
  }
  {
    const vertices = new Float32Array(collide)
    const indices = new Uint32Array(vertices.length / 3)
    for (let i = 0; i < indices.length; i++) indices[i] = i
    colliders.push(ctx.physics.addStatic(RAPIER.ColliderDesc.trimesh(vertices, indices).setCollisionGroups(GROUPS.world).setFriction(1)))
  }

  // ---- keep the scatter off the hill
  try {
    const excl = getScatter(ctx).excl
    for (const s of [s0 + 4, mid, s1 - 4]) {
      const p = route.poseAt(s, 0)
      excl.circle(p.x, p.z, 25, 'site')
    }
  } catch {
    // no scatter: nothing to keep off
  }

  blockout.hide(GROUP)

  function dispose() {
    for (const collider of colliders) ctx.physics.remove(collider)
    colliders.length = 0
    root.removeFromParent()
    hill.geometry.dispose()
    lining.geometry.dispose()
    strips.geometry.dispose()
    tile.dispose()
    if (lettering) {
      lettering.userData.gone = true
      lettering.geometry.dispose()
      lettering.material.map.dispose()
      lettering.material.dispose()
    }
    blockout.show(GROUP)
  }

  return { object: root, dispose }
}
