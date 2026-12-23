/**
 * The coins on the road.
 *
 * About seventy gold coins lie along the drive from the courtyard to the
 * Capitol. Their places come from the layout and the road with a fixed seed
 * (COIN_SEED, not the world seed), so every visitor gets the same hunt:
 *
 *   r00..    on the carriageway, on the footpath, or on a verge the car can reach
 *   v00..    a handful on the verge, a short detour off the road
 *   site:<id> beside the stop of each page site and each monument
 *   pier-1, pier-2, bridge, court, spur:<id>   the deliberate ones
 *
 * The scatter's exclusion grid keeps the scattered ones out of buildings,
 * trees, props, set pieces and water; the deliberate ones are tried against it
 * as well and fall back to their stop. The positions are worked out once, when
 * the scatter's plan exists (it fills the grid), so the grid is complete.
 *
 * Drawing: ONE BatchedMesh on the shared Gold material holds one instance per
 * coin of the loaded chunks (chunk:load adds them, chunk:unload deletes them).
 * Collecting is a distance test against the car, once a frame; there is no
 * physics body per coin. With reduced motion the coins neither spin nor bob
 * and nothing sparkles; they are still collected.
 *
 * Storage: localStorage "kp.world.coins.v1" = {"v":1,"got":["<id>"],"key":true}.
 * The last coin records the find 'isle-coins' in the page's ledger and holds
 * the key to the `digital` mood (config.js), offered in the pause sheet.
 *
 * Events: 'coin:collect' { id, count, total }, 'coins:change' { count, total, key, reset },
 *         'coins:key' { }.
 * Api (ctx.systems.coins, also window.__world.coins): count, total, hasKey, digital,
 *   list(), collect(id), setDigital(on), reset(), where(id).
 */
import * as THREE from 'three'
import { createRng, hashSeed } from '../config.js'

const KEY = 'kp.world.coins.v1'
const COIN_SEED = 770413
const FIND_ID = 'isle-coins'
const CHUNK = 128

const RADIUS = 0.45
const HOVER = 0.85
const REACH = 2.1
const REACH_Y = 1.7
const SETTLE = 40
const SPIN = 1.7
const BOB = 0.1
const BOB_RATE = 1.9
const BURST_S = 0.45
const SPARKS = 56
const SPARKS_EACH = 9
const SPARK_LIFE = 0.7
const FREE_R = 1.4
const FALLBACK_FRAMES = 300

const SCATTERED = 36
const VERGE = 6
const SPURS = ['delhi-ring', 'village-track', 'indiagate-avenue', 'timessquare-loop', 'quad-loop', 'pentagon-overlook', 'monument-loop', 'capitol-loop']
const MONUMENTS_AND_PAGES = ['home', 'studio', 'chai', 'road', 'harbour', 'workshop', 'library', 'campus', 'qutub', 'redfort', 'indiagate', 'taj', 'gateway', 'liberty', 'timessquare', 'monument', 'pentagon', 'capitol', 'wallstreet', 'empire', 'lincoln']

const FIND = { id: FIND_ID, where: 'island', title: 'The coins', hint: 'Gold, face up on the road.' }

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()
const _axis = new THREE.Vector3(0, 1, 0)

/** A low cylinder with a bevelled rim and a shallow face, standing on its edge. */
function coinGeometry() {
  const r = RADIUS
  const profile = [
    [0, 0.035],
    [r * 0.58, 0.035],
    [r * 0.66, 0.055],
    [r * 0.9, 0.055],
    [r, 0.03],
    [r, -0.03],
    [r * 0.9, -0.055],
    [r * 0.66, -0.055],
    [r * 0.58, -0.035],
    [0, -0.035],
  ].map(([x, y]) => new THREE.Vector2(x, y))
  const geometry = new THREE.LatheGeometry(profile, 20)
  geometry.rotateX(Math.PI / 2)
  geometry.computeVertexNormals()
  return geometry
}

function readStore() {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)
    const data = raw ? JSON.parse(raw) : null
    if (data && data.v === 1 && Array.isArray(data.got)) {
      return { got: data.got.filter(id => typeof id === 'string'), key: data.key === true }
    }
  } catch {
    // corrupt or blocked storage: start again
  }
  return { got: [], key: false }
}

function writeStore(got, key) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, got: [...got], key }))
  } catch {
    // quota or private mode: the coins still count for this visit
  }
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { layout, route, events } = ctx
  const terrain = ctx.terrain
  const scene = ctx.renderer.scene
  const length = route.length

  // ------------------------------------------------------------ the slots

  /**
   * The fixed list of coins: id, kind and where to look. Positions come later (place()).
   * { id, kind, s?, offset?, site?, spur?, piece? }
   */
  const slots = []
  const rng = createRng(hashSeed(COIN_SEED, 'road'))
  const span = length - 120
  for (let i = 0; i < SCATTERED; i++) {
    const s = 50 + (span * (i + 0.5)) / SCATTERED + (rng() - 0.5) * 36
    const half = route.widthAt(s) / 2
    const roll = rng()
    const side = rng() < 0.5 ? -1 : 1
    let offset
    if (roll < 0.62) offset = side * (0.7 + rng() * Math.max(0.2, half - 1.6))
    else if (roll < 0.82) offset = side * (half + 0.9 + rng() * 0.6)
    else offset = side * (half + 1.6 + rng() * 2.2)
    slots.push({ id: `r${String(i).padStart(2, '0')}`, kind: 'road', s, offset })
  }
  for (let i = 0; i < VERGE; i++) {
    const s = 160 + ((length - 360) * (i + 0.3 + rng() * 0.4)) / VERGE
    const half = route.widthAt(s) / 2
    const side = rng() < 0.5 ? -1 : 1
    slots.push({ id: `v${String(i).padStart(2, '0')}`, kind: 'verge', s, offset: side * (half + 6 + rng() * 5) })
  }
  const sites = new Map(layout.sites.map(site => [site.id, site]))
  for (const id of MONUMENTS_AND_PAGES) if (sites.has(id)) slots.push({ id: `site:${id}`, kind: 'site', site: id })
  slots.push({ id: 'pier-1', kind: 'pier', piece: 'harbour-pier', local: [0, 10] })
  slots.push({ id: 'pier-2', kind: 'pier', piece: 'harbour-pier', local: [0, -9] })
  const bridge = layout.bridges.find(b => b.from !== undefined)
  if (bridge) slots.push({ id: 'bridge', kind: 'road', s: (bridge.from + bridge.to) / 2 + 6, offset: 1.4, deliberate: true })
  slots.push({ id: 'court', kind: 'court' })
  for (const id of SPURS) if (layout.spurs.some(spur => spur.id === id)) slots.push({ id: `spur:${id}`, kind: 'spur', spur: id })

  const total = slots.length
  const slotIds = new Set(slots.map(slot => slot.id))

  // ------------------------------------------------------------- the state

  const saved = readStore()
  const collected = new Set(saved.got.filter(id => slotIds.has(id)))
  let key = saved.key || collected.size >= total
  let digital = false

  /** id -> coin { id, x, y, z, yaw, phase, chunk, instance, burst, y0 } once placed */
  const coins = new Map()
  const byChunk = new Map()
  let placed = false
  let waited = 0

  const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null
  const still = () => Boolean(reduced && reduced.matches)

  // ----------------------------------------------------------- the ledger

  async function register() {
    try {
      const module = await import('../../../js/eggs.js')
      if (Array.isArray(module.EGGS) && !module.EGGS.some(entry => entry.id === FIND_ID)) module.EGGS.push({ ...FIND })
      if (key) ctx.eggs.found(FIND_ID)
    } catch (error) {
      console.warn('[coins] the ledger list could not be extended:', error && error.message)
    }
  }
  await register()

  // ------------------------------------------------------------ placement

  const excl = () => (ctx.scatter ? ctx.scatter.excl : null)
  const scatterReady = () => Boolean(ctx.scatter && ctx.scatter.plan && ctx.scatter.plan.chunks.size > 0)

  /** Open ground: nothing of the grid within FREE_R, and no water (the sea under the bridge's deck does not count). */
  function clear(x, z, ignore) {
    const grid = excl()
    if (grid && grid.hit(x, z, FREE_R, ignore)) return false
    if (!terrain || !terrain.isWater) return !route.water(x, z)
    return !(terrain.isWater(x, z) || terrain.isWater(x + 2.5, z) || terrain.isWater(x - 2.5, z) || terrain.isWater(x, z + 2.5) || terrain.isWater(x, z - 2.5))
  }

  const SPUR_ONLY = new Set(['spur'])

  /** The first free point of a road slot, trying nearby s values and both sides; null when none is. */
  function findOnRoad(slot) {
    const shifts = [0, 3, -3, 6, -6, 10, -10, 15, -15, 22, -22]
    const sides = slot.offset < 0 ? [1, -1] : [-1, 1]
    for (const ds of shifts) {
      const s = Math.max(6, Math.min(length - 6, slot.s + ds))
      for (const side of sides) {
        const o = Math.abs(slot.offset) * (side === sides[0] ? 1 : 0.8)
        const pose = route.poseAt(s, side * (slot.kind === 'verge' ? o : Math.min(o, route.widthAt(s) / 2 + 3)))
        if (!clear(pose.x, pose.z, SPUR_ONLY)) continue
        if (slot.kind === 'verge' && terrain && terrain.slopeAt && terrain.slopeAt(pose.x, pose.z) > 0.18) continue
        return { x: pose.x, z: pose.z, s, heading: pose.heading }
      }
    }
    return null
  }

  const steep = (x, z, limit) => Boolean(terrain && terrain.slopeAt && terrain.slopeAt(x, z) > limit)

  function findNear(x0, z0, heading) {
    const f = [Math.sin(heading), Math.cos(heading)]
    const r = [-Math.cos(heading), Math.sin(heading)]
    const tries = [[6, 0], [-6, 0], [9, 0], [0, 5], [0, -5], [12, 0], [-10, 0], [6, 5], [6, -5], [3, 0]]
    for (const limit of [0.1, 0.2]) {
      for (const [a, b] of tries) {
        const x = x0 + f[0] * a + r[0] * b
        const z = z0 + f[1] * a + r[1] * b
        if (clear(x, z, SPUR_ONLY) && !steep(x, z, limit)) return { x, z }
      }
    }
    return { x: x0, z: z0 }
  }

  /** A site's own spots: the arrival point and the heading the car is set down with. */
  function siteSpot(slot) {
    const site = sites.get(slot.site)
    const a = site.arrive
    const at = findNear(a.x, a.z, a.heading)
    return { ...at, top: -Infinity }
  }

  function position(slot) {
    if (slot.kind === 'road' || slot.kind === 'verge') {
      const pose = slot.deliberate ? route.poseAt(slot.s, slot.offset) : null
      const hit = pose ? { x: pose.x, z: pose.z, s: slot.s, heading: pose.heading } : findOnRoad(slot)
      if (hit) return { x: hit.x, z: hit.z, top: -Infinity, yaw: hit.heading }
      const pose0 = route.poseAt(slot.s, 0)
      return { x: pose0.x, z: pose0.z, top: -Infinity, yaw: pose0.heading }
    }
    if (slot.kind === 'site') {
      const spot = siteSpot(slot)
      return { ...spot, yaw: sites.get(slot.site).arrive.heading }
    }
    if (slot.kind === 'pier') {
      const piece = ctx.systems.blockout && ctx.systems.blockout.pieces ? ctx.systems.blockout.pieces.get(slot.piece) : null
      const arrive = sites.get('harbour').arrive
      if (!piece) return { x: arrive.x, z: arrive.z, top: -Infinity, yaw: 0 }
      const [lx, lz] = slot.local
      const f = piece.facing || 0
      return {
        x: piece.x + lx * Math.cos(f) + lz * Math.sin(f),
        z: piece.z - lx * Math.sin(f) + lz * Math.cos(f),
        top: piece.y + piece.size[2],
        yaw: f,
      }
    }
    if (slot.kind === 'court') {
      const court = sites.get('qutub')
      // 12 m from the middle of the court, towards the mouth of its spur
      const spur = layout.spurs.find(entry => entry.id === 'qutub-court')
      const end = spur.points[spur.points.length - 1]
      const dx = end[0] - court.x
      const dz = end[1] - court.z
      const d = Math.hypot(dx, dz) || 1
      return { x: court.x + (dx / d) * 12, z: court.z + (dz / d) * 12, top: -Infinity, yaw: Math.atan2(dx, dz) }
    }
    // spur: the flattest point of its line (not the junction), nearest the middle
    const spur = layout.spurs.find(entry => entry.id === slot.spur)
    const pts = spur.points
    const mid = (pts.length - 1) / 2
    let best = 1
    let bestScore = Infinity
    for (let i = 1; i < pts.length; i++) {
      const slope = terrain && terrain.slopeAt ? terrain.slopeAt(pts[i][0], pts[i][1]) : 0
      const score = slope * 10 + Math.abs(i - mid) * 0.05
      if (score < bestScore) {
        bestScore = score
        best = i
      }
    }
    // A control point off the line as drawn (chaikin rounds the corners; ground.js cuts each line at the main
    // carriageway, and the monument loop's crescent across the road is gone): the flattest point of the drawn
    // line instead, clear of its mouths, nearest its middle.
    const ground = terrain && terrain.ground
    const line = ground && ground.spurs ? ground.spurs.find(entry => entry.id === slot.spur && !entry.disc) : null
    if (line && ground.spurAt && ground.sidePoint) {
      const hit = ground.spurAt(pts[best][0], pts[best][1])
      if (!(hit && hit.line === line && hit.d < line.half)) {
        const total = line.arc[line.arc.length - 1]
        const clear = Math.min(14, total / 4)
        let bestA = total / 2
        let low = Infinity
        for (let A = clear; A <= total - clear + 1e-6; A += 2) {
          const p = ground.sidePoint(line, A, 0)
          const slope = terrain.slopeAt ? terrain.slopeAt(p.x, p.z) : 0
          const score = slope * 10 + Math.abs(A - total / 2) * 0.005
          if (score < low) {
            low = score
            bestA = A
          }
        }
        const p = ground.sidePoint(line, bestA, 0)
        const q = ground.sidePoint(line, bestA + 1, 0)
        return { x: p.x, z: p.z, top: -Infinity, yaw: Math.atan2(q.x - p.x, q.z - p.z) }
      }
    }
    const a = pts[best - 1]
    const b = pts[best]
    return { x: b[0], z: b[1], top: -Infinity, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) }
  }

  function groundY(x, z, top) {
    const land = terrain ? terrain.heightAt(x, z) : 0
    return Math.max(land, top)
  }

  function place() {
    if (placed) return
    placed = true
    for (const slot of slots) {
      const at = position(slot)
      const y0 = groundY(at.x, at.z, at.top)
      const coin = {
        id: slot.id,
        kind: slot.kind,
        x: at.x,
        z: at.z,
        y0,
        y: y0 + HOVER,
        yaw: at.yaw || 0,
        top: at.top,
        phase: (hashSeed(COIN_SEED, slot.id) % 1000) / 1000,
        chunk: `${Math.floor(at.x / CHUNK)},${Math.floor(at.z / CHUNK)}`,
        instance: -1,
        burst: -1,
        settled: -1,
      }
      coins.set(slot.id, coin)
      let list = byChunk.get(coin.chunk)
      if (!list) byChunk.set(coin.chunk, (list = []))
      list.push(coin)
    }
    if (ctx.chunks && ctx.chunks.loaded) for (const chunk of ctx.chunks.loaded()) loadChunk(chunk.key)
    events.emit('coins:placed', { total })
  }

  // ------------------------------------------------------------- drawing

  let mesh = null
  let geometryId = -1
  const geometry = coinGeometry()
  let live = 0

  function ensureMesh() {
    if (mesh) return
    mesh = new THREE.BatchedMesh(total + 4, geometry.attributes.position.count + 8, geometry.index.count + 24, ctx.materials.get('Gold'))
    mesh.name = 'coins'
    mesh.frustumCulled = false
    mesh.sortObjects = false
    mesh.castShadow = false
    mesh.receiveShadow = false
    geometryId = mesh.addGeometry(geometry)
    scene.add(mesh)
  }

  function loadChunk(chunkKey) {
    if (!placed) return
    const list = byChunk.get(chunkKey)
    if (!list) return
    for (const coin of list) {
      if (collected.has(coin.id) || coin.instance >= 0) continue
      ensureMesh()
      coin.instance = mesh.addInstance(geometryId)
      live++
      write(coin, 0, 1, 0)
    }
  }

  function unloadChunk(chunkKey) {
    const list = byChunk.get(chunkKey)
    if (!list || !mesh) return
    for (const coin of list) release(coin)
  }

  function release(coin) {
    if (coin.instance < 0) return
    mesh.deleteInstance(coin.instance)
    coin.instance = -1
    coin.burst = -1
    live--
  }

  function write(coin, t, scale, lift) {
    const quiet = still()
    const spin = quiet ? 0 : (t + coin.phase * 6.283) * SPIN
    const bob = quiet ? 0 : Math.sin((t + coin.phase * 6.283) * BOB_RATE) * BOB
    _q.setFromAxisAngle(_axis, coin.yaw + spin)
    _p.set(coin.x, coin.y + bob + lift, coin.z)
    _s.setScalar(scale)
    mesh.setMatrixAt(coin.instance, _m.compose(_p, _q, _s))
  }

  // ------------------------------------------------------------- sparkle

  const sparkPositions = new Float32Array(SPARKS * 3)
  const sparkColours = new Float32Array(SPARKS * 3)
  const sparkState = Array.from({ length: SPARKS }, () => ({ age: SPARK_LIFE, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }))
  const sparkGeometry = new THREE.BufferGeometry()
  sparkGeometry.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3))
  sparkGeometry.setAttribute('color', new THREE.BufferAttribute(sparkColours, 3))
  const sparkMaterial = new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true })
  const sparks = new THREE.Points(sparkGeometry, sparkMaterial)
  sparks.name = 'coin-sparks'
  sparks.frustumCulled = false
  sparks.visible = false
  scene.add(sparks)
  let sparkNext = 0
  let sparkActive = 0

  function sparkle(coin) {
    for (let k = 0; k < SPARKS_EACH; k++) {
      const spark = sparkState[sparkNext]
      sparkNext = (sparkNext + 1) % SPARKS
      const a = (k / SPARKS_EACH) * Math.PI * 2 + coin.phase
      spark.age = 0
      spark.x = coin.x
      spark.y = coin.y
      spark.z = coin.z
      spark.vx = Math.cos(a) * 1.6
      spark.vz = Math.sin(a) * 1.6
      spark.vy = 1.2 + (k % 3) * 0.5
    }
    sparks.visible = true
  }

  function stepSparks(dt) {
    if (!sparks.visible) return
    sparkActive = 0
    for (let i = 0; i < SPARKS; i++) {
      const spark = sparkState[i]
      if (spark.age < SPARK_LIFE) {
        spark.age += dt
        spark.vy -= 3.2 * dt
        spark.x += spark.vx * dt
        spark.y += spark.vy * dt
        spark.z += spark.vz * dt
        sparkActive++
      }
      const fade = spark.age < SPARK_LIFE ? 1 - spark.age / SPARK_LIFE : 0
      sparkPositions[i * 3] = spark.x
      sparkPositions[i * 3 + 1] = spark.y
      sparkPositions[i * 3 + 2] = spark.z
      sparkColours[i * 3] = 1.0 * fade
      sparkColours[i * 3 + 1] = 0.78 * fade
      sparkColours[i * 3 + 2] = 0.3 * fade
    }
    sparkGeometry.attributes.position.needsUpdate = true
    sparkGeometry.attributes.color.needsUpdate = true
    if (!sparkActive) sparks.visible = false
  }

  // ---------------------------------------------------------- collecting

  function announce() {
    const panels = ctx.ui && ctx.ui.panels
    if (panels && typeof panels.plaque === 'function') panels.plaque(['The last of them. A key.'], { ms: 6500 })
  }

  function collect(id) {
    if (!slotIds.has(id) || collected.has(id)) return false
    collected.add(id)
    const coin = coins.get(id)
    if (coin && coin.instance >= 0) {
      if (still()) release(coin)
      else {
        coin.burst = 0
        sparkle(coin)
      }
    }
    const done = collected.size >= total
    const fresh = done && !key
    if (done) key = true
    writeStore(collected, key)
    events.emit('coin:collect', { id, count: collected.size, total })
    events.emit('coins:change', { count: collected.size, total, key, reset: false })
    if (fresh) {
      ctx.eggs.found(FIND_ID)
      events.emit('coins:key', {})
      announce()
    }
    return true
  }

  // --------------------------------------------------------------- frames

  const carAt = ctx.vehicle ? ctx.vehicle.position : null
  let clock = 0

  function update(dt) {
    clock += dt
    if (!placed) {
      waited++
      if (scatterReady() || waited > FALLBACK_FRAMES) place()
    }
    if (!mesh || !live) {
      stepSparks(dt)
      return
    }
    // the walker picks coins up too (ctx.player, onfoot.js)
    const car = ctx.player ? ctx.player.position : ctx.vehicle ? ctx.vehicle.position : carAt
    const reach2 = REACH * REACH
    for (const list of byChunk.values()) {
      for (const coin of list) {
        if (coin.instance < 0) continue
        if (coin.burst >= 0) {
          coin.burst += dt
          const u = coin.burst / BURST_S
          if (u >= 1) release(coin)
          else write(coin, clock, 1 + u * 0.9, u * 0.7)
          continue
        }
        if (car && !collected.has(coin.id)) {
          const dx = car.x - coin.x
          const dz = car.z - coin.z
          const near2 = dx * dx + dz * dz
          // the ground near the car is the fine grid; settle the coin on it now and then
          if (near2 < SETTLE * SETTLE && clock - coin.settled > 0.5) {
            coin.settled = clock
            coin.y0 = groundY(coin.x, coin.z, coin.top)
            coin.y = coin.y0 + HOVER
          }
          write(coin, clock, 1, 0)
          if (near2 < reach2 && Math.abs(car.y - coin.y) < REACH_Y) collect(coin.id)
        } else write(coin, clock, 1, 0)
      }
    }
    stepSparks(dt)
  }

  const offLoad = events.on('chunk:load', ({ key: chunkKey }) => loadChunk(chunkKey))
  const offUnload = events.on('chunk:unload', ({ key: chunkKey }) => unloadChunk(chunkKey))

  // ----------------------------------------------------------- the mood

  function setDigital(on) {
    if (on && !key) return false
    const owner = [ctx.systems.sky, ctx.systems.lighting].find(api => api && !api.stub && typeof api.setMood === 'function')
    if (!owner) return false
    owner.setMood(on ? 'digital' : 'auto', { seconds: 0 })
    digital = Boolean(on)
    events.emit('coins:mood', { digital })
    return true
  }

  // ------------------------------------------------------------ the api

  function reset() {
    collected.clear()
    key = false
    if (digital) setDigital(false)
    try {
      localStorage.removeItem(KEY)
    } catch {
      // nothing to remove
    }
    // the find leaves the page's ledger too, and the ledger is told (its own storage event)
    try {
      const raw = localStorage.getItem('kp.eggs.v1')
      const data = raw ? JSON.parse(raw) : null
      if (data && data.found && data.found[FIND_ID]) {
        delete data.found[FIND_ID]
        localStorage.setItem('kp.eggs.v1', JSON.stringify(data))
        window.dispatchEvent(new StorageEvent('storage', { key: 'kp.eggs.v1' }))
      }
    } catch {
      // the ledger keeps what it has
    }
    if (mesh) for (const coin of coins.values()) release(coin)
    if (placed && ctx.chunks && ctx.chunks.loaded) for (const chunk of ctx.chunks.loaded()) loadChunk(chunk.key)
    events.emit('coins:change', { count: 0, total, key: false, reset: true })
    return { count: 0, total }
  }

  const api = {
    get count() {
      return collected.size
    },
    get total() {
      return total
    },
    get hasKey() {
      return key
    },
    get digital() {
      return digital
    },
    get placed() {
      return placed
    },
    /** [{ id, kind, x, y, z, got }] once the coins are placed, else []. */
    list() {
      return [...coins.values()].map(coin => ({ id: coin.id, kind: coin.kind, x: coin.x, y: coin.y0, z: coin.z, got: collected.has(coin.id) }))
    },
    where: id => coins.get(id) || null,
    ids: () => slots.map(slot => slot.id),
    collect,
    setDigital,
    reset,
    update,
    dispose() {
      offLoad()
      offUnload()
      if (mesh) {
        scene.remove(mesh)
        mesh.dispose()
      }
      scene.remove(sparks)
      sparkGeometry.dispose()
      sparkMaterial.dispose()
      geometry.dispose()
    },
  }

  if (typeof window !== 'undefined' && window.__world) window.__world.coins = api
  return api
}
