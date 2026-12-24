/**
 * Pack streaming: loads the model packs (assets/models/world/<pack>.glb)
 * through core/assets.js, nearest first, one file at a time, so that a
 * landmark's full model arrives while the car is still a few hundred metres
 * away (plan 7.2: the full model from about 400 m; until then its blockout).
 *
 * Systems say where they need a pack with want(pack, x, z); every half second
 * the queue is sorted by the distance from the car (or the camera's look-at
 * point when there is no car) to the nearest point that wants each pack, and
 * the nearest pack inside LOAD_RANGE starts loading. Once nothing is in range,
 * the rest of the wanted packs are fetched in route order while the page is
 * idle, so a later teleport finds them ready. A pack that fails is retried
 * after RETRY_S, at most MAX_TRIES times.
 *
 * Loading never blocks a frame: the fetch and the Draco decoding run off the
 * main thread (the decoder is a worker); placing the models is the users' job
 * and landmarks.js spreads it over frames.
 *
 * Memory: release(pack) is called by users when nothing of a pack is near;
 * on the low tier the pack's geometry is then dropped from the GPU (the data
 * stays in memory, so showing it again only uploads it once more).
 *
 * Api (ctx.systems.packs):
 *   url(pack)             -> the file's URL
 *   want(pack, x, z)      register a point that needs the pack (idempotent per point)
 *   load(pack)            -> Promise<gltf>, at once, whatever the distance
 *   ready(pack)           -> Promise<gltf> resolved when the pack is loaded (does not start it)
 *   isLoaded(pack)        -> boolean
 *   state()               -> { [pack]: 'wanted'|'loading'|'loaded'|'failed', ... }
 *   release(pack)         GPU memory hint (see above)
 *   exists(pack)          -> boolean, false for a pack whose file is missing (404)
 * Events: 'pack:loaded' { pack }, 'pack:failed' { pack, message }.
 */

const BASE = new URL('../../../assets/models/world/', import.meta.url).href
/** Start loading a pack when the nearest point that wants it is this close. */
const LOAD_RANGE = 650
const TICK_S = 0.5
const RETRY_S = 6
const MAX_TRIES = 3
/** Idle prefetch waits this long after the first frame, so the first view has the bandwidth. */
const IDLE_AFTER_S = 4
/** A landmark pack counts as this much nearer: a monument is seen over the roofs long before a tree is. */
const LANDMARK_LEAD = 320

/** Route order of the packs (plan 7.2), for the idle prefetch. */
const ROUTE_ORDER = ['hero', 'india', 'landmarks-india', 'nature', 'nature-2', 'people', 'civic', 'landmarks-usa-1', 'landmarks-usa-2', 'landmarks-usa-3', 'usa', 'homes', 'civic-2', 'civic-3', 'people-2', 'people-3', 'fauna', 'countryside-in', 'india-streets', 'countryside-us', 'usa-streets', 'vehicles', 'parks-us', 'festive']

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  /** pack -> { points: [x, z][], status, promise, gltf, tries, retryAt, waiters: [] } */
  const packs = new Map()
  let busy = false
  let clock = 0
  let tick = 0
  let released = new Set()

  function entry(pack) {
    let item = packs.get(pack)
    if (!item) {
      let resolve
      const ready = new Promise(r => (resolve = r))
      item = { pack, points: [], status: 'wanted', gltf: null, tries: 0, retryAt: 0, ready, resolve, missing: false }
      packs.set(pack, item)
    }
    return item
  }

  const url = pack => `${BASE}${pack}.glb`

  function want(pack, x, z) {
    const item = entry(pack)
    if (Number.isFinite(x) && Number.isFinite(z) && !item.points.some(p => Math.abs(p[0] - x) < 1 && Math.abs(p[1] - z) < 1)) item.points.push([x, z])
    return item.ready
  }

  function start(item) {
    if (item.status === 'loading' || item.status === 'loaded') return item.promise
    item.status = 'loading'
    item.tries++
    busy = true
    item.promise = ctx.assets
      .load(url(item.pack), { label: item.pack })
      .then(gltf => {
        item.status = 'loaded'
        item.gltf = gltf
        item.resolve(gltf)
        ctx.events.emit('pack:loaded', { pack: item.pack })
        return gltf
      })
      .catch(error => {
        const message = String((error && error.message) || error)
        item.status = 'failed'
        item.missing = /404|not found/i.test(message)
        item.retryAt = clock + RETRY_S
        ctx.events.emit('pack:failed', { pack: item.pack, message })
        if (item.tries >= MAX_TRIES || item.missing) console.warn(`[packs] ${item.pack}: ${message}`)
        throw error
      })
      .finally(() => {
        busy = false
        tick = TICK_S // the next pack starts on the next frame, not up to TICK_S later
      })
    return item.promise
  }

  /** Where distances are measured from: the car, else the camera's target. */
  function viewer() {
    const vehicle = ctx.vehicle
    if (vehicle && vehicle.position) return [vehicle.position.x, vehicle.position.z]
    const region = ctx.region
    if (region && Number.isFinite(region.x)) return [region.x, region.z]
    const camera = ctx.renderer.camera
    return [camera.position.x, camera.position.z]
  }

  function canTry(item) {
    if (item.status === 'wanted') return true
    return item.status === 'failed' && !item.missing && item.tries < MAX_TRIES && clock >= item.retryAt
  }

  function pick() {
    const [vx, vz] = viewer()
    let best = null
    let bestD = Infinity
    for (const item of packs.values()) {
      if (!canTry(item) || !item.points.length) continue
      let d = Infinity
      for (const [x, z] of item.points) d = Math.min(d, Math.hypot(x - vx, z - vz))
      if (item.pack.startsWith('landmarks')) d -= LANDMARK_LEAD
      if (d < bestD) {
        bestD = d
        best = item
      }
    }
    if (best && bestD <= LOAD_RANGE) return best
    // Nothing near: prefetch the rest in route order once the first view has settled.
    if (clock < IDLE_AFTER_S) return null
    const waiting = [...packs.values()].filter(item => canTry(item) && item.points.length)
    waiting.sort((a, b) => rank(a.pack) - rank(b.pack))
    return waiting[0] || null
  }

  const rank = pack => {
    const i = ROUTE_ORDER.indexOf(pack)
    return i === -1 ? ROUTE_ORDER.length : i
  }

  function update(dt) {
    clock += dt
    tick += dt
    if (tick < TICK_S || busy) return
    tick = 0
    const item = pick()
    if (item) start(item).catch(() => {})
  }

  function release(pack) {
    const item = packs.get(pack)
    if (!item || !item.gltf || released.has(pack)) return
    if (!ctx.quality || ctx.quality.tier !== 'low') return
    released.add(pack)
    for (const scene of item.gltf.scenes) scene.traverse(node => node.isMesh && node.geometry && node.geometry.dispose())
  }

  return {
    url,
    want,
    load: pack => start(entry(pack)),
    ready: pack => entry(pack).ready,
    isLoaded: pack => Boolean(packs.get(pack) && packs.get(pack).status === 'loaded'),
    exists: pack => !(packs.get(pack) && packs.get(pack).missing),
    state: () => Object.fromEntries([...packs.values()].map(item => [item.pack, item.status])),
    release,
    /** A pack shown again after release(): three.js uploads it once more on its own. */
    retain: pack => released.delete(pack),
    update,
    dispose() {
      packs.clear()
    },
  }
}
