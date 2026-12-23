/**
 * The corridor terrain (plan 7.2): the land along the road, streamed in
 * chunks round the camera's focus, with one Rapier heightfield per loaded
 * chunk, the road on top (world/roadmesh.js) and a low backdrop to the
 * horizon. The shape and colour of the land come from world/ground.js.
 *
 * Three levels of land, so nothing is ever a hole:
 *   backdrop  one mesh, 64 m cells, the world rectangle and 1.5 km round it,
 *             sunk out of sight wherever the corridor's chunks lie;
 *   coarse    every corridor chunk (128 m, the grid of core/chunks.js) at 16 m
 *             cells, built at load, shown where no fine mesh is ready;
 *   fine      chunks within the tier's radius of the focus, at 2 m (high) or
 *             4 m cells (8 m beyond 150 m from the road), built a few rows per
 *             frame inside a time budget, each with its heightfield collider.
 * The chunk under the vehicle is always built at once (a teleport never
 * lands on nothing). Mesh, collider and heightAt() share one grid and one
 * triangulation (cells split from (x+1, z) to (x, z+1)), so wheels, props and
 * pixels agree; where no fine grid exists heightAt() evaluates the ground
 * function itself, which the grids interpolate. Each grid tells the ground
 * its cell, so its vertices near a road or a side road stay under it and no
 * triangle, fine or coarse, rises through a road.
 *
 * Api (ctx.terrain): corridor: true, size, heightAt(x, z) (the land, or the bridge deck on
 *   its span), landAt(x, z) (the land alone), deckAt(x, z) (deck height or null), normalAt(x, z, target),
 *   slopeAt(x, z), isWater(x, z), waterAt(x, z) -> water record | null,
 *   coastDistance(x, z) (metres to the nearest water edge, negative on land),
 *   roadInfo(x, z) -> { onRoad, roadId, t, distance, s, offset, side, width },
 *   biomeAt(x, z) -> { w, kind, india, us }, covers(x, z), ground (ground.js api),
 *   road (roadmesh api), stats() -> { fine, coarse, pending, colliders }, setQuality, dispose.
 */
import * as THREE from 'three'
import { createGround } from './ground.js'
import { buildRoad } from './roadmesh.js'

const SIZE = 128
const COARSE_CELL = 16
const FAR_CELL = 8
const FAR_FROM_ROAD = 150
const CORRIDOR = 200
const BACKDROP_CELL = 64
const BACKDROP_MARGIN = 1536
const SINK = 30
const SKIRT = 4
/** Per tier: fine cell, radius of the fine chunks round the focus, build budget per frame. */
const TIER = {
  high: { cell: 2, radius: 300, budget: 4 },
  medium: { cell: 4, radius: 240, budget: 3 },
  low: { cell: 4, radius: 180, budget: 2.5 },
}
const KEEP = 64

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { layout } = ctx
  const road = ctx.route
  const scene = ctx.renderer.scene
  const ground = createGround(layout, road, ctx.config.seed)
  const root = new THREE.Group()
  root.name = 'terrain'
  scene.add(root)

  const material = ctx.materials.get('Matte')
  let tier = TIER[ctx.quality ? ctx.quality.tier : 'high'] || TIER.high

  // ---- the corridor's chunks (the same rule as core/chunks.js)
  const chunks = new Map()
  const keyOf = (cx, cz) => cx * 4096 + cz
  const reach = CORRIDOR + (SIZE * Math.SQRT2) / 2
  const wb = layout.bounds
  const probe = {}
  for (let cx = Math.floor(wb.minX / SIZE); cx * SIZE < wb.maxX; cx++) {
    for (let cz = Math.floor(wb.minZ / SIZE); cz * SIZE < wb.maxZ; cz++) {
      const x0 = cx * SIZE
      const z0 = cz * SIZE
      road.nearest(x0 + SIZE / 2, z0 + SIZE / 2, probe)
      if (probe.distance > reach) continue
      chunks.set(keyOf(cx, cz), { cx, cz, x0, z0, roadDistance: Math.max(0, probe.distance - (SIZE * Math.SQRT2) / 2), coarse: null, fine: null, job: null })
    }
  }

  // ---- grids
  const indexCache = new Map()
  /** Shared index buffer for an n x n grid with a skirt round it. */
  function indicesFor(n) {
    let index = indexCache.get(n)
    if (index) return index
    const row = n + 1
    const list = []
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const a = iz * row + ix
        list.push(a, a + row, a + 1, a + 1, a + row, a + row + 1)
      }
    }
    // Skirt: the edge ring in order, each vertex with a twin SKIRT metres below.
    const ring = edgeRing(n)
    const base = row * row
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k]
      const b = ring[(k + 1) % ring.length]
      const a2 = base + k
      const b2 = base + ((k + 1) % ring.length)
      list.push(a, b, a2, b, b2, a2)
    }
    index = new THREE.BufferAttribute(new Uint32Array(list), 1)
    indexCache.set(n, index)
    return index
  }

  /**
   * Build a chunk's grid at a cell size, a few rows at a time.
   * Yields after every row; returns { n, cell, heights, mesh }.
   */
  function* gridJob(chunk, cell, coarse) {
    const n = SIZE / cell
    const row = n + 1
    const wide = n + 3
    // Heights with a one-cell border (for normals), and what colour() needs per vertex.
    const big = new Float32Array(wide * wide)
    const info = new Array(row * row)
    const sample = {}
    for (let iz = 0; iz < wide; iz++) {
      for (let ix = 0; ix < wide; ix++) {
        const x = chunk.x0 + (ix - 1) * cell
        const z = chunk.z0 + (iz - 1) * cell
        ground.sample(x, z, sample, coarse, cell)
        big[iz * wide + ix] = sample.y
        if (ix >= 1 && ix <= row && iz >= 1 && iz <= row) {
          info[(iz - 1) * row + ix - 1] = { s: sample.s, offset: sample.offset, half: sample.half, sd: sample.sd, water: sample.water }
        }
      }
      yield
    }
    const heights = new Float32Array(row * row)
    const ringCount = 4 * n
    const total = row * row + ringCount
    const positions = new Float32Array(total * 3)
    const normals = new Float32Array(total * 3)
    const colors = new Float32Array(total * 3)
    const colour = { r: 0, g: 0, b: 0 }
    for (let iz = 0; iz < row; iz++) {
      for (let ix = 0; ix < row; ix++) {
        const i = iz * row + ix
        const b = (iz + 1) * wide + ix + 1
        const y = big[b]
        heights[i] = y
        const dx = big[b + 1] - big[b - 1]
        const dz = big[b + wide] - big[b - wide]
        const inv = 1 / Math.hypot(dx, 2 * cell, dz)
        positions[i * 3] = ix * cell
        positions[i * 3 + 1] = y
        positions[i * 3 + 2] = iz * cell
        normals[i * 3] = -dx * inv
        normals[i * 3 + 1] = 2 * cell * inv
        normals[i * 3 + 2] = -dz * inv
        ground.colour(chunk.x0 + ix * cell, chunk.z0 + iz * cell, y, Math.hypot(dx, dz) / (2 * cell), info[i], colour)
        colors[i * 3] = colour.r
        colors[i * 3 + 1] = colour.g
        colors[i * 3 + 2] = colour.b
      }
      if (!coarse && iz % 4 === 3) yield
    }
    const ring = edgeRing(n)
    for (let k = 0; k < ring.length; k++) {
      const src = ring[k]
      const dst = row * row + k
      positions[dst * 3] = positions[src * 3]
      positions[dst * 3 + 1] = positions[src * 3 + 1] - SKIRT
      positions[dst * 3 + 2] = positions[src * 3 + 2]
      for (let c = 0; c < 3; c++) {
        normals[dst * 3 + c] = normals[src * 3 + c]
        colors[dst * 3 + c] = colors[src * 3 + c]
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setIndex(indicesFor(n))
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = `terrain-${coarse ? 'coarse' : 'fine'}-${chunk.cx},${chunk.cz}`
    mesh.position.set(chunk.x0, 0, chunk.z0)
    mesh.receiveShadow = true
    mesh.castShadow = !coarse
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    return { n, cell, heights, mesh, collider: null }
  }

  /** Run a job to the end now. */
  function finish(job) {
    for (;;) {
      const step = job.next()
      if (step.done) return step.value
    }
  }

  // ---- coarse cover of the whole corridor, at once
  for (const chunk of chunks.values()) {
    chunk.coarse = finish(gridJob(chunk, COARSE_CELL, true))
    root.add(chunk.coarse.mesh)
  }

  // ---- the backdrop to the horizon, sunk wherever the corridor's chunks lie
  const backdrop = buildBackdrop()
  root.add(backdrop)
  function buildBackdrop() {
    const x0 = Math.floor((wb.minX - BACKDROP_MARGIN) / SIZE) * SIZE
    const z0 = Math.floor((wb.minZ - BACKDROP_MARGIN) / SIZE) * SIZE
    const nx = Math.ceil((wb.maxX + BACKDROP_MARGIN - x0) / BACKDROP_CELL)
    const nz = Math.ceil((wb.maxZ + BACKDROP_MARGIN - z0) / BACKDROP_CELL)
    const rowX = nx + 1
    const count = rowX * (nz + 1)
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const sample = {}
    const colour = {}
    const inCorridor = (x, z) => chunks.has(keyOf(Math.floor(x / SIZE), Math.floor(z / SIZE)))
    for (let iz = 0; iz <= nz; iz++) {
      for (let ix = 0; ix <= nx; ix++) {
        const x = x0 + ix * BACKDROP_CELL
        const z = z0 + iz * BACKDROP_CELL
        ground.sample(x, z, sample, true)
        // Sunk when every chunk touching the vertex belongs to the corridor (they cover it).
        const e = 0.5
        const covered = inCorridor(x - e, z - e) && inCorridor(x + e, z - e) && inCorridor(x - e, z + e) && inCorridor(x + e, z + e)
        const i = iz * rowX + ix
        positions[i * 3] = x
        positions[i * 3 + 1] = sample.y - (covered ? SINK : 0.2)
        positions[i * 3 + 2] = z
        ground.colour(x, z, sample.y, 0, sample, colour)
        colors[i * 3] = colour.r
        colors[i * 3 + 1] = colour.g
        colors[i * 3 + 2] = colour.b
      }
    }
    const list = []
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iz * rowX + ix
        list.push(a, a + rowX, a + 1, a + 1, a + rowX, a + rowX + 1)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setIndex(list)
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'terrain-backdrop'
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    return mesh
  }

  // ---- fine chunks, streamed round the focus
  const focus = { x: layout.spawn.x, z: layout.spawn.z }
  const queue = []
  let colliders = 0

  function gap(chunk, x, z) {
    const dx = Math.max(chunk.x0 - x, 0, x - (chunk.x0 + SIZE))
    const dz = Math.max(chunk.z0 - z, 0, z - (chunk.z0 + SIZE))
    return Math.hypot(dx, dz)
  }
  const cellFor = chunk => (chunk.roadDistance > FAR_FROM_ROAD ? Math.max(FAR_CELL, tier.cell) : tier.cell)

  function install(chunk, fine) {
    chunk.fine = fine
    chunk.job = null
    root.add(fine.mesh)
    chunk.coarse.mesh.visible = false
    const n = fine.n
    fine.collider = ctx.physics.addStatic(
      ctx.physics.colliders
        .heightfield({ heights: fine.heights, cellsX: n, cellsZ: n, sizeX: SIZE, sizeZ: SIZE, x: chunk.x0 + SIZE / 2, z: chunk.z0 + SIZE / 2 })
        .setFriction(1)
    )
    colliders++
    ctx.events.emit('terrain:chunk', { cx: chunk.cx, cz: chunk.cz, cell: fine.cell, loaded: true })
  }

  function drop(chunk) {
    chunk.job = null
    if (!chunk.fine) return
    root.remove(chunk.fine.mesh)
    chunk.fine.mesh.geometry.dispose()
    if (chunk.fine.collider) {
      ctx.physics.remove(chunk.fine.collider)
      colliders--
    }
    chunk.fine = null
    chunk.coarse.mesh.visible = true
    ctx.events.emit('terrain:chunk', { cx: chunk.cx, cz: chunk.cz, loaded: false })
  }

  /** Build the chunk under a point (and any within `margin` metres) now. */
  function ensure(x, z, margin = 40) {
    for (let cx = Math.floor((x - margin) / SIZE); cx <= Math.floor((x + margin) / SIZE); cx++) {
      for (let cz = Math.floor((z - margin) / SIZE); cz <= Math.floor((z + margin) / SIZE); cz++) {
        const chunk = chunks.get(keyOf(cx, cz))
        if (!chunk || chunk.fine) continue
        install(chunk, finish(chunk.job || gridJob(chunk, cellFor(chunk), false)))
      }
    }
  }

  /** Re-sort the wanted set when the focus has moved. */
  const sorted = { x: NaN, z: NaN }
  function plan() {
    sorted.x = focus.x
    sorted.z = focus.z
    queue.length = 0
    for (const chunk of chunks.values()) {
      const d = gap(chunk, focus.x, focus.z)
      if (d > tier.radius + KEEP) drop(chunk)
      else if (!chunk.fine && d <= tier.radius) queue.push(chunk)
    }
    queue.sort((a, b) => gap(a, focus.x, focus.z) - gap(b, focus.x, focus.z))
  }

  function readFocus() {
    const rig = ctx.camera
    const at = (rig && rig.focus) || (ctx.vehicle && ctx.vehicle.position)
    if (at && Number.isFinite(at.x) && Number.isFinite(at.z)) {
      focus.x = at.x
      focus.z = at.z
    }
  }

  /** Top of the frame, before physics: the ground under the car must exist. */
  function poll() {
    const car = ctx.vehicle && ctx.vehicle.position
    if (car && Number.isFinite(car.x)) ensure(car.x, car.z, 24)
  }

  function update() {
    readFocus()
    if (!(Math.hypot(focus.x - sorted.x, focus.z - sorted.z) < 16)) plan()
    const until = performance.now() + tier.budget
    while (queue.length && performance.now() < until) {
      const chunk = queue[0]
      if (chunk.fine) {
        queue.shift()
        continue
      }
      if (!chunk.job) chunk.job = gridJob(chunk, cellFor(chunk), false)
      const step = chunk.job.next()
      if (step.done) {
        install(chunk, step.value)
        queue.shift()
      }
    }
  }

  // ---- sampling api
  // The bridge deck is the surface on its span (vehicle spawns, teleports and placement find it, not the sea bed).
  const bridge = layout.bridges.find(b => b.from !== undefined)
  const deckBox = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }
  if (bridge) {
    for (let s = bridge.from; s <= bridge.to; s += 5) {
      const p = road.poseAt(s, 0)
      deckBox.x0 = Math.min(deckBox.x0, p.x - 14); deckBox.x1 = Math.max(deckBox.x1, p.x + 14)
      deckBox.z0 = Math.min(deckBox.z0, p.z - 14); deckBox.z1 = Math.max(deckBox.z1, p.z + 14)
    }
  }
  const deckNear = {}
  function deckAt(x, z) {
    if (x < deckBox.x0 || x > deckBox.x1 || z < deckBox.z0 || z > deckBox.z1) return null
    road.nearest(x, z, deckNear)
    if (deckNear.s < bridge.from || deckNear.s > bridge.to) return null
    if (Math.abs(deckNear.offset) > roadApi.outerAt(deckNear.s)) return null
    return road.heightAt(deckNear.s) + 0.03
  }

  /** The surface under a point: the land, or the bridge deck on its span. */
  function heightAt(x, z) {
    const deck = deckAt(x, z)
    return deck === null ? landAt(x, z) : Math.max(deck, landAt(x, z))
  }

  /** The land alone (the grids, or the ground function where none is built). */
  function landAt(x, z) {
    const chunk = chunks.get(keyOf(Math.floor(x / SIZE), Math.floor(z / SIZE)))
    const fine = chunk && chunk.fine
    if (!fine) return ground.height(x, z)
    const n = fine.n
    const row = n + 1
    const fx = Math.min(n, Math.max(0, (x - chunk.x0) / fine.cell))
    const fz = Math.min(n, Math.max(0, (z - chunk.z0) / fine.cell))
    const ix = Math.min(n - 1, Math.floor(fx))
    const iz = Math.min(n - 1, Math.floor(fz))
    const u = fx - ix
    const v = fz - iz
    const h = fine.heights
    const i = iz * row + ix
    const h00 = h[i], h10 = h[i + 1], h01 = h[i + row], h11 = h[i + row + 1]
    return u + v <= 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v)
  }

  function normalAt(x, z, target) {
    const e = 1
    const dx = heightAt(x + e, z) - heightAt(x - e, z)
    const dz = heightAt(x, z + e) - heightAt(x, z - e)
    return target.set(-dx, 2 * e, -dz).normalize()
  }
  function slopeAt(x, z) {
    const e = 1
    return Math.hypot(heightAt(x + e, z) - heightAt(x - e, z), heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)
  }

  function waterAt(x, z) {
    const wet = ground.waterAt(x, z)
    return wet.record && wet.sd < 0 ? wet.record : null
  }
  function isWater(x, z) {
    const wet = ground.waterAt(x, z)
    return Boolean(wet.record) && wet.sd < 0 && heightAt(x, z) < ground.levelAt(wet.pool, x, z)
  }
  function coastDistance(x, z) {
    const wet = ground.waterAt(x, z)
    return wet.record ? wet.sd : -40
  }

  const info = { onRoad: false, roadId: 'road', t: 0, distance: Infinity, s: 0, offset: 0, side: 1, width: 7 }
  const near = {}
  function roadInfo(x, z) {
    road.nearest(x, z, near)
    info.s = near.s
    info.offset = near.offset
    info.side = near.side
    info.distance = near.distance
    info.t = near.s / road.length
    info.width = road.widthAt(near.s)
    info.onRoad = near.distance <= info.width / 2
    return info
  }

  const biomeSample = {}
  const biomeOut = { w: 0, kind: 'dust', india: 'dust', us: 'lawn' }
  function biomeAt(x, z) {
    return ground.biome(x, z, ground.sample(x, z, biomeSample), biomeOut)
  }

  // ---- the road on top
  const roadApi = buildRoad(ctx, { ground })
  root.add(roadApi.group)

  // The first view: the chunks round the spawn (or ?at=) exist before the first frame.
  const at = ctx.config.flags.at
  const start = at && at.site ? layout.sites.find(site => site.id === at.site) : null
  const first = at && Number.isFinite(at.x) ? at : start ? start.arrive : layout.spawn
  focus.x = first.x
  focus.z = first.z
  ensure(first.x, first.z, 60)

  function setQuality(quality) {
    const next = TIER[quality.tier] || TIER.high
    if (next === tier) return
    tier = next
    for (const chunk of chunks.values()) drop(chunk)
    sorted.x = NaN
    readFocus()
    ensure(focus.x, focus.z, 60)
  }

  function dispose() {
    for (const chunk of chunks.values()) {
      drop(chunk)
      chunk.coarse.mesh.geometry.dispose()
    }
    backdrop.geometry.dispose()
    roadApi.dispose()
    scene.remove(root)
  }

  return {
    corridor: true,
    size: ctx.config.world.size,
    chunkSize: SIZE,
    mesh: root,
    ground,
    road: roadApi,
    heightAt,
    landAt,
    deckAt,
    normalAt,
    slopeAt,
    isWater,
    waterAt,
    coastDistance,
    roadInfo,
    biomeAt,
    covers: () => true,
    ensure,
    stats: () => ({ chunks: chunks.size, fine: [...chunks.values()].filter(c => c.fine).length, pending: queue.length, colliders, cell: tier.cell, radius: tier.radius }),
    poll,
    update,
    setQuality,
    dispose,
  }
}

/** Vertex indices of an (n+1) x (n+1) grid's outline, in order round it. */
function edgeRing(n) {
  const row = n + 1
  const ring = []
  for (let ix = 0; ix < n; ix++) ring.push(ix)
  for (let iz = 0; iz < n; iz++) ring.push(iz * row + n)
  for (let ix = n; ix > 0; ix--) ring.push(n * row + ix)
  for (let iz = n; iz > 0; iz--) ring.push(iz * row)
  return ring
}
