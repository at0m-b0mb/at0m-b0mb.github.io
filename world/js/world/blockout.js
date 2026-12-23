/**
 * The blockout: every site, attraction, building row, bridge and tunnel of
 * layout.js as a clean paper-white block at its true footprint and height,
 * with its name on a small label. The agents who place real models hide the
 * block they replace: ctx.systems.blockout.hide('taj-tomb') (one piece),
 * hide('taj') (every piece of a site), hide('rowhouses-left') (a building row),
 * hide('crossing') (the bridge's deck and piers), hide('cut') (the tunnel).
 * A site's lawn goes by itself once every other block of its site is hidden.
 * Row blocks keep clear of the side roads as built, footpaths and 3 m more;
 * a side bridge gets its decks only where its side road is built.
 *
 * Stopgap ground: while the terrain is still the old placeholder test island
 * (ctx.terrain without `corridor: true`) or there is no terrain at all, this
 * system disposes of the placeholder and lays a fallback corridor instead: a
 * ground grid (8 m cells within 220 m of the road) with a heightfield
 * collider, the road as a ribbon with a trimesh collider (bridge deck
 * included), and flat water where the water system is still a stub. It then
 * answers the terrain api (heightAt, normalAt, slopeAt, isWater,
 * coastDistance, roadInfo with s / offset / side, covers) on the same
 * ctx.terrain object, so the vehicle, the camera and everyone else find the
 * ground. The corridor terrain switches all of this off by setting
 * `corridor: true` on its api.
 *
 * Api (ctx.systems.blockout):
 *   hide(id) / show(id)  -> number of blocks affected; id = piece, site, row, bridge or tunnel id
 *   isHidden(id)
 *   ids()                -> every id hide() knows
 *   pieces               Map id -> { id, group, kind, name, asset, x, y, z, facing, size: [w, d, h] }
 *                        where each block stands (y = its base), for the placement agents
 *   groundAt(x, z)       the height blocks stand on
 *   fallback             true while the stopgap ground is in use
 *   setLabels(on)
 */
import * as THREE from 'three'
import { GROUPS } from '../core/physics.js'
import { hashSeed } from '../config.js'
import { groundHeight } from '../core/views.js'

const COLORS = {
  site: '#f3eee3',
  attraction: '#f6f0e3',
  building: '#efe9dc',
  stone: '#fbf8f0',
  lawn: '#b9c690',
  sand: '#e8d7b0',
  court: '#e8d6b6',
  deck: '#ece5d6',
  pier: '#e0d6c4',
  ridge: '#d8c9a8',
}
/** Wet sand on a sandbar's rim, where it meets the water. */
const SAND_WET = '#b39b74'
/** Every block reaches this far below its base, so none floats on a slope. */
const SKIRT = 3
const LABEL_RANGE = { site: 320, attraction: 480, building: 160, stone: 60 }

/** Deterministic 0..1 from a label. */
const unit = label => hashSeed(20261, label) / 4294967296

/** A side road's footpath reaches this far past its kerb line (roadmesh.js draws it 1.5 m wide). */
const SPUR_FOOTPATH = 1.5
/** And no row block comes nearer than this to the footpath's outer edge. */
const SPUR_CLEAR = 3

/**
 * The side roads as the blocks must keep clear of them: the drawn lines (ground.js) where there are any,
 * else the plan's points, sampled every 0.25 m. A line runs on to the main road's centre, so only its own
 * part beyond the main carriageway counts (a block across the road is no nearer the side road).
 */
function spurClearance(layout, road, spurLines) {
  const plan = spur => {
    // a loop of many points closes on itself, as ground.js draws it
    const points = spur.id.endsWith('loop') && spur.points.length > 8 ? [...spur.points, spur.points[0]] : spur.points
    return { xs: points.map(p => p[0]), zs: points.map(p => p[1]), half: (spur.width || 5) / 2 }
  }
  const lines = spurLines
    ? spurLines.filter(line => line.disc || (line.xs && line.zs)).map(line => (line.disc ? { disc: line.disc } : { xs: line.xs, zs: line.zs, half: line.half }))
    : layout.spurs.filter(spur => spur.points).map(plan)
  const near = {}
  const out = []
  for (const line of lines) {
    if (line.disc) {
      out.push({ disc: line.disc, need: SPUR_CLEAR })
      continue
    }
    const points = []
    const { xs, zs } = line
    for (let i = 0; i < xs.length; i++) {
      const n = i < xs.length - 1 ? Math.max(1, Math.ceil(Math.hypot(xs[i + 1] - xs[i], zs[i + 1] - zs[i]) / 0.25)) : 1
      for (let k = 0; k < n; k++) {
        const x = i < xs.length - 1 ? xs[i] + ((xs[i + 1] - xs[i]) * k) / n : xs[i]
        const z = i < xs.length - 1 ? zs[i] + ((zs[i + 1] - zs[i]) * k) / n : zs[i]
        road.nearest(x, z, near)
        if (near.distance > road.widthAt(near.s) / 2) points.push(x, z)
      }
    }
    if (!points.length) continue
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (let i = 0; i < points.length; i += 2) {
      x0 = Math.min(x0, points[i]); x1 = Math.max(x1, points[i]); z0 = Math.min(z0, points[i + 1]); z1 = Math.max(z1, points[i + 1])
    }
    out.push({ points, need: line.half + SPUR_FOOTPATH + SPUR_CLEAR, x0, z0, x1, z1 })
  }
  /** True when a block's footprint (centre, facing, width along its x, depth along its z) comes within reach of a side road. */
  return function crowds(x, z, facing, w, d) {
    const c = Math.cos(facing)
    const s = Math.sin(facing)
    const reach = Math.hypot(w, d) / 2
    for (const line of out) {
      if (line.disc) {
        // the Capitol's round plaza: its paved edge plus the clearance
        if (Math.hypot(x - line.disc.cx, z - line.disc.cz) < line.disc.r + line.need + reach) {
          const u = (line.disc.cx - x) * c - (line.disc.cz - z) * s
          const v = (line.disc.cx - x) * s + (line.disc.cz - z) * c
          if (Math.hypot(Math.max(Math.abs(u) - w / 2, 0), Math.max(Math.abs(v) - d / 2, 0)) < line.disc.r + line.need) return true
        }
        continue
      }
      const m = reach + line.need
      if (x < line.x0 - m || x > line.x1 + m || z < line.z0 - m || z > line.z1 + m) continue
      const { points, need } = line
      for (let i = 0; i < points.length; i += 2) {
        const dx = points[i] - x
        const dz = points[i + 1] - z
        if (Math.abs(dx) > m || Math.abs(dz) > m) continue
        const u = dx * c - dz * s
        const v = dx * s + dz * c
        if (Math.hypot(Math.max(Math.abs(u) - w / 2, 0), Math.max(Math.abs(v) - d / 2, 0)) < need) return true
      }
    }
    return false
  }
}

/**
 * Turn the plan into a flat list of blocks.
 * @param {object[]|null} spurLines the side roads as built (ground.js), or null where none are
 * @returns {{ blocks: object[], labels: object[] }}
 */
function expand(layout, road, groundAt, spurLines) {
  const blocks = []
  const labels = []
  const exclusions = []
  const built = new Set((spurLines || []).map(line => line.id))
  const crowds = spurClearance(layout, road, spurLines)

  function add(block) {
    blocks.push(block)
    return block
  }

  function place(piece, site) {
    let x = piece.x
    let z = piece.z
    let facing = piece.facing ?? 0
    if (piece.at) {
      const pose = road.poseAt(piece.at.s, piece.at.offset)
      x = pose.x
      z = pose.z
      facing = piece.shape === 'arch' ? pose.heading : pose.heading + (piece.at.offset < 0 ? -Math.PI / 2 : Math.PI / 2)
    }
    const [w, d, hRaw] = piece.size
    const h = Array.isArray(hRaw) ? hRaw[1] : hRaw
    const base = piece.y ?? groundAt(x, z) + (piece.base ?? 0)
    const kind = piece.shape === 'stone' ? 'stone' : site ? site.kind : 'building'
    return { id: piece.id, group: site ? site.id : piece.group, name: piece.name, asset: piece.asset || null, x, z, y: base, facing, w, d, h, shape: piece.shape || 'box', clear: piece.clear, kind, collide: piece.collide !== false, label: piece.label }
  }

  // Sites and attractions first: their footprints keep the rows away.
  for (const site of layout.sites) {
    for (const piece of site.pieces) {
      if (piece.run) {
        const { from, to, offset, module } = piece.run
        const n = Math.max(1, Math.round((to - from) / module))
        for (let k = 0; k < n; k++) {
          const s = from + (k + 0.5) * ((to - from) / n)
          const pose = road.poseAt(s, offset)
          const [w, d, hRaw] = piece.size
          const h = Array.isArray(hRaw) ? hRaw[0] + (hRaw[1] - hRaw[0]) * unit(`${piece.id}:${k}`) : hRaw
          const facing = pose.heading + (offset < 0 ? -Math.PI / 2 : Math.PI / 2)
          const block = { id: piece.id, group: site.id, name: piece.name, asset: piece.asset || null, x: pose.x, z: pose.z, y: groundAt(pose.x, pose.z), facing, w: (to - from) / n - 0.3, d, h, shape: 'box', kind: site.kind, collide: piece.collide !== false, run: true }
          if (exclusions.some(e => Math.hypot(e.x - block.x, e.z - block.z) < e.r + w * 0.35)) continue
          add(block)
          if (k === Math.floor(n / 2) && piece.label) labels.push(block)
        }
        continue
      }
      const block = add(place(piece, site))
      if (block.label) labels.push(block)
      if (Math.max(block.w, block.d) > 2) exclusions.push({ x: block.x, z: block.z, r: Math.hypot(block.w, block.d) / 2 })
    }
  }

  // Spurs and the arrival points keep the rows away too.
  for (const spur of layout.spurs) {
    for (const [x, z] of spur.points || []) exclusions.push({ x, z, r: (spur.width || 5) / 2 + 3 })
  }
  for (const site of layout.sites) exclusions.push({ x: site.arrive.x, z: site.arrive.z, r: 4 })

  // Rows of buildings along the road.
  const corner = {}
  for (const row of layout.buildings) {
    let cursor = row.from
    let k = 0
    let labelled = false
    while (cursor < row.to) {
      const width = row.width[0] + (row.width[1] - row.width[0]) * unit(`${row.id}:w${k}`)
      const s = cursor + width / 2
      cursor += width + row.gap
      if (s + width / 2 > row.to + 0.5) break
      const offset = row.side * (row.setback + row.depth / 2)
      const pose = road.poseAt(s, offset)
      const facing = pose.heading + (row.side < 0 ? -Math.PI / 2 : Math.PI / 2)
      const h = row.height[0] + (row.height[1] - row.height[0]) * unit(`${row.id}:h${k}`)
      k++
      if (road.water(pose.x, pose.z)) continue
      if (exclusions.some(e => Math.hypot(e.x - pose.x, e.z - pose.z) < e.r + Math.max(width, row.depth) * 0.45)) continue
      // The whole side road keeps its footpaths and 3 m clear, not only its points (a 27 m block stood in
      // the Times Square loop's south mouth, between two of its points).
      if (crowds(pose.x, pose.z, facing, width, row.depth)) continue
      // On the inside of a bend a block could reach the road: test its corners.
      const half = road.widthAt(s) / 2 + 1
      let clash = false
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const cx = pose.x + Math.cos(facing) * (u * width) / 2 + Math.sin(facing) * (v * row.depth) / 2
        const cz = pose.z - Math.sin(facing) * (u * width) / 2 + Math.cos(facing) * (v * row.depth) / 2
        if (Math.abs(road.nearest(cx, cz, corner).offset) < half && corner.distance < half) clash = true
      }
      if (clash) continue
      const block = add({ id: `${row.id}-${k}`, group: row.id, name: row.name, asset: null, x: pose.x, z: pose.z, y: groundAt(pose.x, pose.z), facing, w: row.party ? width + 0.02 : width, d: row.depth, h, shape: 'box', kind: 'building', collide: true })
      if (!labelled && s > (row.from + row.to) / 2 - width) {
        labels.push(block)
        labelled = true
      }
    }
  }

  // The bridge: deck modules and piers; the tunnel's ridge with its bore.
  for (const bridge of layout.bridges) {
    if (bridge.from === undefined) {
      // A side bridge on its own points (the Taj spur): one deck block per leg, and only where its side road
      // is built; with no road on either bank its decks were slabs floating over the river to the lawn.
      if (!built.has(bridge.id)) continue
      for (let i = 1; i < bridge.points.length; i++) {
        const [ax, az] = bridge.points[i - 1]
        const [bx, bz] = bridge.points[i]
        const y = Math.max(groundAt(ax, az), groundAt(bx, bz))
        add({ id: `${bridge.id}-${i}`, group: bridge.id, name: null, asset: null, x: (ax + bx) / 2, z: (az + bz) / 2, y: y - 0.6, facing: Math.atan2(bx - ax, bz - az), w: bridge.width, d: Math.hypot(bx - ax, bz - az), h: 0.6, shape: 'box', kind: 'deck', collide: false })
      }
      continue
    }
    const n = Math.round((bridge.to - bridge.from) / bridge.module)
    for (let k = 0; k < n; k++) {
      const s = bridge.from + (k + 0.5) * ((bridge.to - bridge.from) / n)
      const pose = road.poseAt(s, 0)
      const lens = bridge.lens && s > bridge.lens.from - 5 && s < bridge.lens.to + 5
      // Flat modules on a 3.5 percent deck: sunk 0.6 m so that no end rises through the road.
      add({ id: `${bridge.id}-deck-${k}`, group: bridge.id, name: null, asset: null, x: pose.x, z: pose.z, y: pose.y - 1.8, facing: pose.heading, w: lens ? bridge.lens.width : bridge.width, d: (bridge.to - bridge.from) / n + 0.2, h: 1.2, shape: 'box', kind: 'deck', collide: false, skirt: 0 })
    }
    for (const s of bridge.piers) {
      const pose = road.poseAt(s, 0)
      add({ id: `${bridge.id}-pier-${s}`, group: bridge.id, name: null, asset: null, x: pose.x, z: pose.z, y: -6, facing: pose.heading + Math.PI / 2, w: 14, d: 5, h: pose.y - 1.8 + 6, shape: 'box', kind: 'pier', collide: true, skirt: 0 })
    }
    // the name stands at the deck's south edge, not over the carriageway (it hung in the middle of the Swap)
    const edge = (bridge.lens ? bridge.lens.width : bridge.width) / 2 + 1
    const mid = road.poseAt((bridge.from + bridge.to) / 2, edge)
    labels.push({ id: `${bridge.id}-label`, group: bridge.id, name: bridge.name, x: mid.x, z: mid.z, y: mid.y, h: 1, kind: 'site' })
  }
  for (const tunnel of layout.tunnels) {
    const mid = (tunnel.from + tunnel.to) / 2
    const pose = road.poseAt(mid, 0)
    const block = add({ id: `${tunnel.id}-ridge`, group: tunnel.id, name: tunnel.name, asset: null, x: pose.x, z: pose.z, y: pose.y, facing: pose.heading, w: tunnel.ridge.width, d: tunnel.to - tunnel.from, h: tunnel.ridge.height, shape: 'arch', clear: [tunnel.width, tunnel.clearHeight], kind: 'ridge', collide: true })
    labels.push(block)
  }

  return { blocks, labels }
}

// -------------------------------------------------------- fallback ground

const CELL = 8
const GROUND_REACH = 220
const RIBBON_STEP = 2
const SINK = 0.1
const GROUND_COLORS = {
  dust: new THREE.Color('#d8c49c'),
  field: new THREE.Color('#c9c088'),
  lawn: new THREE.Color('#a9bd84'),
  bed: new THREE.Color('#c8b48e'),
  // A shade lighter than the plan's asphalt (7D7469, 5F5A55): the stopgap road has no markings to lift it.
  road_in: new THREE.Color('#a69c8e'),
  road_us: new THREE.Color('#8d8780'),
  shoulder_in: new THREE.Color('#b9a27e'),
  shoulder_us: new THREE.Color('#cfc6b8'),
  water: new THREE.Color('#7fb5ad'),
  river: new THREE.Color('#86b9a6'),
}

/**
 * Height of the stopgap ground, analytic: the road surface on the road and
 * its shoulders (bridge deck included), a gentle fall away from the road,
 * a bed below each water surface.
 */
function makeGround(layout, road) {
  const near = {}
  function height(x, z) {
    road.nearest(x, z, near)
    const s = near.s
    const d = Math.abs(near.offset)
    const yRoad = road.heightAt(s)
    const half = road.widthAt(s) / 2 + layout.route.shoulder
    if (d <= half && near.distance <= half + 0.01) return yRoad
    const pool = road.water(x, z)
    if (pool) return pool.level - 2
    // Never meet a bridge deck's height away from the deck.
    const bridge = road.onBridge(s)
    const y = bridge ? Math.min(yRoad, 2) : yRoad
    return y - Math.min(1.2, Math.max(0, d - half) * 0.03)
  }
  return { height, near }
}

function buildGround(ctx, layout, road, ground) {
  const { minX, maxX, minZ, maxZ } = ctx.config.world
  const cellsX = Math.round((maxX - minX) / CELL)
  const cellsZ = Math.round((maxZ - minZ) / CELL)
  const row = cellsX + 1
  const heights = new Float32Array(row * (cellsZ + 1))
  const inside = new Uint8Array(row * (cellsZ + 1))
  const near = {}
  const w = {}
  const positions = []
  const colors = []
  const color = new THREE.Color()
  const index = new Int32Array(row * (cellsZ + 1)).fill(-1)

  for (let iz = 0; iz <= cellsZ; iz++) {
    for (let ix = 0; ix <= cellsX; ix++) {
      const i = iz * row + ix
      const x = minX + ix * CELL
      const z = minZ + iz * CELL
      road.nearest(x, z, near)
      const half = road.widthAt(near.s) / 2 + layout.route.shoulder
      let y = ground.height(x, z)
      if (Math.abs(near.offset) <= half + CELL) y = Math.min(y, road.heightAt(near.s) - SINK)
      const pool = road.water(x, z)
      if (near.distance > GROUND_REACH) y = pool ? pool.level - 2 : y - 2
      heights[i] = y
      inside[i] = near.distance <= GROUND_REACH + CELL ? 1 : 0
      if (!inside[i]) continue
      road.weights(road.sEff(x, z), w)
      color.copy(GROUND_COLORS.dust).lerp(GROUND_COLORS.field, near.distance > 40 && near.s > 640 && near.s < 1080 ? 0.6 : 0)
      color.lerp(GROUND_COLORS.lawn, w.veg)
      if (pool) color.copy(GROUND_COLORS.bed)
      index[i] = positions.length / 3
      positions.push(x, y, z)
      colors.push(color.r, color.g, color.b)
    }
  }
  const indices = []
  for (let iz = 0; iz < cellsZ; iz++) {
    for (let ix = 0; ix < cellsX; ix++) {
      const a = index[iz * row + ix]
      const b = index[iz * row + ix + 1]
      const c = index[(iz + 1) * row + ix]
      const d = index[(iz + 1) * row + ix + 1]
      if (a < 0 || b < 0 || c < 0 || d < 0) continue
      // The heightfield splits each cell from (x+1, z) to (x, z+1): the same here.
      indices.push(a, c, b, b, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, ctx.materials.get('Matte'))
  mesh.name = 'blockout-ground'
  mesh.receiveShadow = true

  const desc = ctx.physics.colliders
    .heightfield({ heights, cellsX, cellsZ, sizeX: cellsX * CELL, sizeZ: cellsZ * CELL })
    .setTranslation(minX + (cellsX * CELL) / 2, 0, minZ + (cellsZ * CELL) / 2)
    .setFriction(1)
  const collider = ctx.physics.addStatic(desc)
  return { mesh, collider, heights }
}

/** The road and its shoulders as one ribbon, with an exact collider. */
function buildRibbon(ctx, layout, road) {
  const positions = []
  const colors = []
  const indices = []
  const color = new THREE.Color()
  const shoulderColor = new THREE.Color()
  const w = {}
  const steps = Math.ceil(road.length / RIBBON_STEP)
  // Six columns: the carriageway edges are doubled so that road and shoulder meet at a hard line.
  const columns = 6
  const shoulderColumn = [true, true, false, false, true, true]
  for (let k = 0; k <= steps; k++) {
    const s = Math.min(road.length, k * RIBBON_STEP)
    const half = road.widthAt(s) / 2
    const outer = half + layout.route.shoulder
    road.weights(s, w)
    color.copy(GROUND_COLORS.road_in).lerp(GROUND_COLORS.road_us, w.road)
    shoulderColor.copy(GROUND_COLORS.shoulder_in).lerp(GROUND_COLORS.shoulder_us, w.road)
    const offsets = [-outer, -half, -half, half, half, outer]
    for (let c = 0; c < columns; c++) {
      const pose = road.poseAt(s, offsets[c])
      positions.push(pose.x, pose.y + 0.04, pose.z)
      const tint = shoulderColumn[c] ? shoulderColor : color
      colors.push(tint.r, tint.g, tint.b)
    }
    if (k > 0) {
      const a = (k - 1) * columns
      const b = k * columns
      for (const c of [0, 2, 4]) indices.push(a + c, a + c + 1, b + c, a + c + 1, b + c + 1, b + c)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, ctx.materials.get('Matte'))
  mesh.name = 'blockout-road'
  mesh.receiveShadow = true
  const collider = ctx.physics.addStatic(
    ctx.RAPIER.ColliderDesc.trimesh(new Float32Array(positions), new Uint32Array(indices)).setCollisionGroups(GROUPS.world).setFriction(1)
  )
  return { mesh, collider }
}

/** Flat water where the water system draws none yet. */
function buildWater(ctx, layout) {
  const group = new THREE.Group()
  group.name = 'blockout-water'
  for (const pool of layout.water) {
    const shape = new THREE.Shape(pool.polygon.map(([x, z]) => new THREE.Vector2(x, -z)))
    const geometry = new THREE.ShapeGeometry(shape)
    geometry.rotateX(-Math.PI / 2)
    ctx.materials.tint(geometry, pool.kind === 'sea' ? GROUND_COLORS.water : GROUND_COLORS.river)
    const mesh = new THREE.Mesh(geometry, ctx.materials.get('Matte'))
    mesh.position.y = pool.level
    mesh.name = `blockout-water-${pool.id}`
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}

// ------------------------------------------------------------------ sand

/**
 * A sandbar as a low mound (F070: it was a sharp-cornered box on the sea): a rounded-rectangle footprint
 * (superellipse, power 4) of w by d, a flat top at h with a slight crown, a soft rim falling over 1.5 m to below
 * the water, then a short wall down to -skirt; dry sand on top, darker wet sand on the rim. Local frame, y up.
 */
function sandMound(w, d, h, skirt, dry, wet) {
  const a = w / 2
  const b = d / 2
  const SEG = 72
  const RIM = 1.5
  const BELOW = -0.45
  // rings by inset from the waterline edge (negative: the wall's foot, a little outside)
  const insets = [-0.3, 0, 0.2, 0.45, 0.75, 1.1, 1.5, 2.4, 3.6, b - 0.5]
  const smooth = (e0, e1, x) => {
    const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
    return k * k * (3 - 2 * k)
  }
  const height = inset => (inset < 0 ? -skirt : BELOW + (h - BELOW) * smooth(0, RIM, inset) + 0.12 * smooth(RIM, b - 0.5, inset))
  const pos = []
  const col = []
  const c = new THREE.Color()
  const push = (x, y, z, inset) => {
    pos.push(x, y, z)
    c.copy(dry).lerp(wet, 1 - smooth(0.7, 1.9, inset))
    col.push(c.r, c.g, c.b)
  }
  for (const inset of insets) {
    const ra = a - Math.max(0, inset) + Math.min(0, inset)
    const rb = b - Math.max(0, inset) + Math.min(0, inset)
    for (let i = 0; i < SEG; i++) {
      const t = (i / SEG) * Math.PI * 2
      const ct = Math.cos(t)
      const st = Math.sin(t)
      push(ra * Math.sign(ct) * Math.pow(Math.abs(ct), 0.5), height(inset), rb * Math.sign(st) * Math.pow(Math.abs(st), 0.5), inset)
    }
  }
  const centre = pos.length / 3
  push(0, height(b), 0, b)
  const index = []
  for (let r = 0; r < insets.length - 1; r++) {
    for (let i = 0; i < SEG; i++) {
      const p = r * SEG + i
      const q = r * SEG + ((i + 1) % SEG)
      // outer ring to inner ring, wound so the faces point up and out
      index.push(p, p + SEG, q, q, p + SEG, q + SEG)
    }
  }
  const last = (insets.length - 1) * SEG
  for (let i = 0; i < SEG; i++) index.push(last + i, centre, last + ((i + 1) % SEG))
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

// ------------------------------------------------------------------ system

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { layout } = ctx
  const road = ctx.route
  const scene = ctx.renderer.scene
  const root = new THREE.Group()
  root.name = 'blockout'
  scene.add(root)

  // ---- stopgap ground while the corridor terrain does not exist
  const fallback = !ctx.terrain || !ctx.terrain.corridor
  const owned = { colliders: [], geometries: [] }
  if (fallback) {
    if (ctx.terrain && typeof ctx.terrain.dispose === 'function') ctx.terrain.dispose()
    const ground = makeGround(layout, road)
    const built = buildGround(ctx, layout, road, ground)
    const ribbon = buildRibbon(ctx, layout, road)
    root.add(built.mesh, ribbon.mesh)
    owned.colliders.push(built.collider, ribbon.collider)
    owned.geometries.push(built.mesh.geometry, ribbon.mesh.geometry)
    if (!ctx.systems.water || ctx.systems.water.stub) {
      const pools = buildWater(ctx, layout)
      root.add(pools)
      pools.traverse(node => node.geometry && owned.geometries.push(node.geometry))
    }
    const info = { onRoad: false, roadId: 'road', t: 0, distance: Infinity, s: 0, offset: 0, side: 1 }
    const near = {}
    const terrain = {
      fallback: 'blockout',
      size: ctx.config.world.size,
      mesh: built.mesh,
      heightAt: (x, z) => ground.height(x, z),
      normalAt(x, z, target) {
        const dx = ground.height(x + 1, z) - ground.height(x - 1, z)
        const dz = ground.height(x, z + 1) - ground.height(x, z - 1)
        return target.set(-dx, 2, -dz).normalize()
      },
      slopeAt(x, z) {
        const dx = ground.height(x + 1, z) - ground.height(x - 1, z)
        const dz = ground.height(x, z + 1) - ground.height(x, z - 1)
        return Math.hypot(dx, dz) / 2
      },
      isWater: (x, z) => {
        const pool = road.water(x, z)
        return Boolean(pool) && ground.height(x, z) < pool.level
      },
      coastDistance: (x, z) => (road.water(x, z) ? 1 : -1),
      roadInfo(x, z) {
        road.nearest(x, z, near)
        info.s = near.s
        info.offset = near.offset
        info.side = near.side
        info.distance = near.distance
        info.t = near.s / road.length
        info.onRoad = near.distance <= road.widthAt(near.s) / 2
        return info
      },
      covers: () => true,
      dispose() {},
    }
    if (ctx.terrain) Object.assign(ctx.terrain, terrain)
    else ctx.terrain = terrain
  }
  const groundAt = (x, z) => groundHeight(ctx, x, z)

  // ---- the blocks (the side roads as built: the corridor terrain's ground; the stopgap ground builds none)
  const spurLines = !fallback && ctx.terrain.ground && ctx.terrain.ground.spurs ? ctx.terrain.ground.spurs : null
  const { blocks, labels } = expand(layout, road, groundAt, spurLines)
  const boxes = []
  const meshes = []
  const tintFor = block =>
    COLORS[block.shape === 'lawn' ? 'lawn' : block.shape === 'sand' ? 'sand' : block.shape === 'disc' ? 'court' : block.shape === 'mound' ? 'lawn' : block.kind] || COLORS.building

  /** Boxes in the block's own frame: [cx, cy, cz, w, h, d] with cy the bottom. */
  function parts(block) {
    const { w, d, h } = block
    if (block.shape === 'court') {
      // Rooms round a court; the gate wing (front) is full height, the side wings lower, the back wing lowest.
      const t = 5
      const gate = block.clear ? block.clear[0] : 4.6
      const back = block.clear ? block.clear[1] : h
      const side = (w - gate) / 2
      return [
        [0, 0, -d / 2 + t / 2, w, back, t],
        [-w / 2 + t / 2, 0, 0, t, (h + back) / 2, d - 2 * t],
        [w / 2 - t / 2, 0, 0, t, (h + back) / 2, d - 2 * t],
        [-w / 2 + side / 2, 0, d / 2 - t / 2, side, h, t],
        [w / 2 - side / 2, 0, d / 2 - t / 2, side, h, t],
      ]
    }
    if (block.shape === 'arch') {
      const [cw, ch] = block.clear
      const pier = (w - cw) / 2
      return [
        [-cw / 2 - pier / 2, 0, 0, pier, h, d],
        [cw / 2 + pier / 2, 0, 0, pier, h, d],
        [0, ch, 0, cw, h - ch, d],
      ]
    }
    return [[0, 0, 0, w, h, d]]
  }

  const matrix = new THREE.Matrix4()
  const quaternion = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  const position = new THREE.Vector3()
  const scale = new THREE.Vector3()
  const round = new Set(['disc', 'mound', 'prism5'])
  const byId = new Map()
  const note = (key, entry) => {
    if (!key) return
    let list = byId.get(key)
    if (!list) byId.set(key, (list = []))
    list.push(entry)
  }

  for (const block of blocks) {
    const skirt = block.skirt ?? SKIRT
    const entry = { block, boxes: [], mesh: null, colliders: [], hidden: false }
    if (block.shape === 'sand') {
      const geometry = sandMound(block.w, block.d, block.h, skirt, new THREE.Color(COLORS.sand), new THREE.Color(SAND_WET))
      const mesh = new THREE.Mesh(geometry, ctx.materials.get('Matte'))
      mesh.position.set(block.x, block.y, block.z)
      mesh.rotation.y = block.facing
      mesh.receiveShadow = true
      mesh.name = `blockout-${block.id}`
      root.add(mesh)
      meshes.push(mesh)
      owned.geometries.push(geometry)
      entry.mesh = mesh
    } else if (round.has(block.shape)) {
      const r = Math.max(block.w, block.d) / 2
      const geometry =
        block.shape === 'mound'
          ? new THREE.CylinderGeometry(r * 0.35, r, block.h + skirt, 40)
          : new THREE.CylinderGeometry(r, r, block.h + skirt, block.shape === 'prism5' ? 5 : 40)
      geometry.translate(0, (block.h + skirt) / 2 - skirt, 0)
      ctx.materials.tint(geometry, tintFor(block))
      const mesh = new THREE.Mesh(geometry, ctx.materials.get('Matte'))
      mesh.position.set(block.x, block.y, block.z)
      mesh.rotation.y = block.facing
      mesh.castShadow = block.h > 1
      mesh.receiveShadow = true
      mesh.name = `blockout-${block.id}`
      root.add(mesh)
      meshes.push(mesh)
      owned.geometries.push(geometry)
      entry.mesh = mesh
    } else {
      quaternion.setFromAxisAngle(up, block.facing)
      for (const [cx, cy, cz, w, h, d] of parts(block)) {
        const bottom = cy === 0 ? -skirt : cy
        const height = cy === 0 ? h + skirt : h
        position.set(cx, bottom, cz).applyQuaternion(quaternion).add(new THREE.Vector3(block.x, block.y, block.z))
        boxes.push({ position: position.clone(), quaternion: quaternion.clone(), size: new THREE.Vector3(w, height, d), color: tintFor(block), entry })
        entry.boxes.push(boxes.length - 1)
      }
    }
    note(block.id, entry)
    if (block.group && block.group !== block.id) note(block.group, entry)
  }

  const boxGeometry = new THREE.BoxGeometry(1, 1, 1)
  boxGeometry.translate(0, 0.5, 0)
  ctx.materials.tint(boxGeometry, '#ffffff')
  owned.geometries.push(boxGeometry)
  const instanced = new THREE.InstancedMesh(boxGeometry, ctx.materials.get('Matte'), Math.max(1, boxes.length))
  instanced.name = 'blockout-boxes'
  instanced.castShadow = true
  instanced.receiveShadow = true
  const tint = new THREE.Color()
  boxes.forEach((box, i) => {
    matrix.compose(box.position, box.quaternion, box.size)
    instanced.setMatrixAt(i, matrix)
    instanced.setColorAt(i, tint.set(box.color))
  })
  instanced.count = boxes.length
  instanced.instanceMatrix.needsUpdate = true
  if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true
  instanced.computeBoundingSphere()
  root.add(instanced)

  // ---- colliders
  const RAPIER = ctx.RAPIER
  function addColliders(entry) {
    const block = entry.block
    if (!block.collide) return
    if (entry.mesh && block.shape === 'sand') {
      // the mound's own triangles, so the car follows the rim down to the water (a box stood over the sea)
      entry.mesh.updateWorldMatrix(true, false)
      entry.colliders.push(ctx.physics.addStatic(ctx.physics.colliders.trimesh(entry.mesh).setFriction(1)))
      return
    }
    if (entry.mesh) {
      const r = Math.max(block.w, block.d) / 2
      const half = (block.h + SKIRT) / 2
      entry.colliders.push(
        ctx.physics.addStatic(
          RAPIER.ColliderDesc.cylinder(half, r).setTranslation(block.x, block.y - SKIRT + half, block.z).setCollisionGroups(GROUPS.world)
        )
      )
      return
    }
    for (const i of entry.boxes) {
      const box = boxes[i]
      const q = box.quaternion
      entry.colliders.push(
        ctx.physics.addStatic(
          RAPIER.ColliderDesc.cuboid(box.size.x / 2, box.size.y / 2, box.size.z / 2)
            .setTranslation(box.position.x, box.position.y + box.size.y / 2, box.position.z)
            .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
            .setCollisionGroups(GROUPS.world)
        )
      )
    }
  }
  function removeColliders(entry) {
    for (const collider of entry.colliders) ctx.physics.remove(collider)
    entry.colliders.length = 0
  }
  const entries = new Set()
  for (const list of byId.values()) for (const entry of list) entries.add(entry)
  for (const entry of entries) addColliders(entry)

  // ---- labels
  const labelGroup = new THREE.Group()
  labelGroup.name = 'blockout-labels'
  root.add(labelGroup)
  const labelItems = []
  function makeLabel(text) {
    const canvas = document.createElement('canvas')
    const font = '600 44px Inter, "Helvetica Neue", Arial, sans-serif'
    const g = canvas.getContext('2d')
    g.font = font
    const width = Math.ceil(g.measureText(text).width) + 48
    canvas.width = width
    canvas.height = 76
    g.font = font
    g.fillStyle = 'rgba(243, 241, 236, 0.92)'
    g.beginPath()
    g.roundRect(2, 2, width - 4, 72, 14)
    g.fill()
    g.strokeStyle = 'rgba(26, 24, 20, 0.35)'
    g.lineWidth = 2
    g.stroke()
    g.fillStyle = '#1a1814'
    g.textBaseline = 'middle'
    g.fillText(text, 24, 40)
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false, fog: false })
    const sprite = new THREE.Sprite(material)
    sprite.userData.aspect = width / 76
    return sprite
  }
  for (const block of labels) {
    if (!block.name) continue
    const kind = block.kind === 'stone' ? 'stone' : block.kind === 'building' ? 'building' : block.kind === 'attraction' ? 'attraction' : 'site'
    const height = kind === 'stone' ? 0.32 : kind === 'building' ? 1.1 : Math.min(4, Math.max(1.4, block.h * 0.09))
    const sprite = makeLabel(block.name)
    sprite.scale.set(height * sprite.userData.aspect, height, 1)
    sprite.position.set(block.x, block.y + block.h + height * 0.7 + (kind === 'stone' ? 0.1 : 0.8), block.z)
    sprite.name = `label-${block.id}`
    labelGroup.add(sprite)
    const item = { sprite, range: LABEL_RANGE[kind], id: block.id, group: block.group }
    labelItems.push(item)
    for (const entry of byId.get(block.id) || []) entry.label = item
  }

  // ---- hide and show
  const hiddenIds = new Set()
  const zero = new THREE.Matrix4().makeScale(0, 0, 0)
  function setHidden(entry, hidden) {
    if (entry.hidden === hidden) return 0
    entry.hidden = hidden
    if (entry.mesh) entry.mesh.visible = !hidden
    for (const i of entry.boxes) {
      const box = boxes[i]
      instanced.setMatrixAt(i, hidden ? zero : matrix.compose(box.position, box.quaternion, box.size))
    }
    instanced.instanceMatrix.needsUpdate = true
    if (hidden) removeColliders(entry)
    else addColliders(entry)
    if (entry.label) entry.label.hidden = hidden
    return 1
  }
  function apply(id, hidden) {
    const list = byId.get(id)
    if (!list) return 0
    if (hidden) hiddenIds.add(id)
    else hiddenIds.delete(id)
    let changed = 0
    for (const entry of list) {
      changed += setHidden(entry, hidden)
      // hidden or shown by its own id: the lawn rule below leaves it alone from now on
      if (entry.block.id === id) entry.own = true
    }
    // A label that belongs to the whole group goes with it.
    for (const item of labelItems) if (item.group === id || item.id === id) item.hidden = hidden
    lawns(list)
    return changed
  }
  /**
   * A site's lawn block stands in for its grounds only while the site is blocks: once every other block
   * of the site is hidden (its models stand), the land's own grass is the lawn, and the block comes back
   * with them. (The campus quad's slab floated up to 0.7 m over the quad and covered the quad road.)
   */
  function lawns(list) {
    for (const group of new Set(list.map(entry => entry.block.group))) {
      const all = byId.get(group) || []
      const others = all.filter(entry => entry.block.shape !== 'lawn')
      const stands = others.length > 0 && others.every(entry => entry.hidden)
      for (const entry of all) {
        if (entry.block.shape !== 'lawn' || entry.own) continue
        if (stands && !entry.hidden) {
          setHidden(entry, true)
          entry.byGrounds = true
          hiddenIds.add(entry.block.id)
        } else if (!stands && entry.byGrounds) {
          setHidden(entry, false)
          entry.byGrounds = false
          hiddenIds.delete(entry.block.id)
        }
      }
    }
  }

  const pieces = new Map()
  for (const block of blocks) {
    if (pieces.has(block.id)) continue
    pieces.set(block.id, Object.freeze({ id: block.id, group: block.group, kind: block.kind, name: block.name, asset: block.asset, x: block.x, y: block.y, z: block.z, facing: block.facing, size: [block.w, block.d, block.h] }))
  }

  // ---- labels fade by distance
  let sinceLabels = 1
  let labelsOn = true
  const eye = new THREE.Vector3()
  function update(dt) {
    sinceLabels += dt
    if (sinceLabels < 0.25) return
    sinceLabels = 0
    ctx.renderer.camera.getWorldPosition(eye)
    for (const item of labelItems) {
      item.sprite.visible = labelsOn && !item.hidden && item.sprite.position.distanceTo(eye) < item.range
    }
  }

  function dispose() {
    for (const entry of entries) removeColliders(entry)
    for (const collider of owned.colliders) ctx.physics.remove(collider)
    for (const geometry of owned.geometries) geometry.dispose()
    for (const item of labelItems) {
      item.sprite.material.map.dispose()
      item.sprite.material.dispose()
    }
    instanced.dispose()
    scene.remove(root)
  }

  return {
    object: root,
    fallback,
    pieces,
    /** Every block placed for an id (a run or a row has several). */
    blocksOf: id => (byId.get(id) || []).map(entry => pieces.get(entry.block.id) && { ...entry.block }),
    ids: () => [...byId.keys()],
    hide: id => apply(id, true),
    show: id => apply(id, false),
    isHidden: id => hiddenIds.has(id),
    groundAt,
    setLabels(on) {
      labelsOn = Boolean(on)
      sinceLabels = 1
    },
    stats: () => ({ blocks: blocks.length, boxes: boxes.length, meshes: meshes.length, labels: labelItems.length, colliders: [...entries].reduce((n, e) => n + e.colliders.length, 0) }),
    update,
    dispose,
  }
}
