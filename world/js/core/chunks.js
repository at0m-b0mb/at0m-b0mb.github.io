/**
 * Chunk bookkeeping and the region the camera is in (plan 7.2 and 3.1).
 *
 * The world is cut into square chunks of SIZE metres (chunk cx, cz covers
 * x in [cx * SIZE, (cx + 1) * SIZE), z likewise). Only chunks near the road
 * exist at all (within CORRIDOR metres of the spine); of those, a chunk is
 * loaded when the focus comes within LOAD metres of it and unloaded when the
 * focus is more than UNLOAD metres away. The focus is the camera's look-at
 * point (the car while driving; the view during map travel and presets).
 *
 * Events:
 *   'chunk:load'    { cx, cz, key, x0, z0, x1, z1, size }
 *   'chunk:unload'  { cx, cz, key, x0, z0, x1, z1, size }
 *   'region:change' { segment, previous, s }   the road segment under the focus changed (for the HUD's place name)
 *
 * ctx.region (written here every frame, unless another system claims it by
 * setting ctx.region.owner to its own name, as sky.js may):
 *   { owner, s, sEff, offset, segment, segmentIndex, country, w: { light, sky, fog, grade, veg, arch,
 *     road, sign, sound, life, glow, finale }, fogExtra, x, z }
 *
 * API (ctx.chunks): size, loadRadius, unloadRadius, focus { x, z }, keyOf(cx, cz),
 *   chunkAt(x, z) -> { cx, cz }, bounds(cx, cz) -> { x0, z0, x1, z1 }, exists(cx, cz),
 *   all() (every chunk of the corridor), loaded() (the loaded ones), isLoaded(cx, cz),
 *   setFocus(x, z) (pin the focus; setFocus(null) hands it back to the camera), refresh().
 * Late subscribers call loaded() for what is already loaded.
 */

const SIZE = 128
/** How far ahead chunks are built, by tier: the haze hides the edge, but a short reach shows trees and houses arriving. */
const LOAD_BY_DRAW = [[500, 380], [350, 320], [0, 288]]
const LOAD = 288
const UNLOAD = 352
const CORRIDOR = 200
/** Re-check the sets when the focus has moved this far. */
const MOVE = 8

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const road = ctx.route
  const world = ctx.config.world
  const events = ctx.events

  const keyOf = (cx, cz) => `${cx},${cz}`
  const chunkAt = (x, z) => ({ cx: Math.floor(x / SIZE), cz: Math.floor(z / SIZE) })
  const bounds = (cx, cz) => ({ x0: cx * SIZE, z0: cz * SIZE, x1: (cx + 1) * SIZE, z1: (cz + 1) * SIZE })

  // Every chunk of the corridor, once.
  const corridor = new Map()
  const reach = CORRIDOR + (SIZE * Math.SQRT2) / 2
  const minX = world.minX ?? -world.size / 2
  const maxX = world.maxX ?? world.size / 2
  const minZ = world.minZ ?? -world.size / 2
  const maxZ = world.maxZ ?? world.size / 2
  for (let cx = Math.floor(minX / SIZE); cx * SIZE < maxX; cx++) {
    for (let cz = Math.floor(minZ / SIZE); cz * SIZE < maxZ; cz++) {
      const b = bounds(cx, cz)
      if (!road || road.nearest((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2).distance <= reach) {
        corridor.set(keyOf(cx, cz), Object.freeze({ cx, cz, key: keyOf(cx, cz), ...b, size: SIZE }))
      }
    }
  }

  const loadedSet = new Map()
  const focus = { x: NaN, z: NaN }
  const checked = { x: NaN, z: NaN }
  let pinned = null

  const region = {
    owner: 'chunks',
    s: 0,
    sEff: 0,
    offset: 0,
    segment: null,
    segmentIndex: -1,
    country: 'in',
    w: {},
    fogExtra: 0,
    x: 0,
    z: 0,
  }
  if (!ctx.region) ctx.region = region
  const near = {}

  function readFocus() {
    if (pinned) {
      focus.x = pinned.x
      focus.z = pinned.z
    } else if (ctx.camera && ctx.camera.focus) {
      focus.x = ctx.camera.focus.x
      focus.z = ctx.camera.focus.z
    } else if (ctx.vehicle && ctx.vehicle.position) {
      focus.x = ctx.vehicle.position.x
      focus.z = ctx.vehicle.position.z
    } else if (ctx.layout && ctx.layout.spawn) {
      focus.x = ctx.layout.spawn.x
      focus.z = ctx.layout.spawn.z
    }
  }

  /** Distance from the focus to the nearest point of a chunk. */
  function gap(chunk) {
    const dx = Math.max(chunk.x0 - focus.x, 0, focus.x - chunk.x1)
    const dz = Math.max(chunk.z0 - focus.z, 0, focus.z - chunk.z1)
    return Math.hypot(dx, dz)
  }

  let load = LOAD
  let unload = UNLOAD
  /** The reach of this tier; read each time the sets are checked, so a change of tier takes effect at once. */
  function setReach() {
    const draw = (ctx.quality && ctx.quality.settings && ctx.quality.settings.drawDistance) || 420
    load = (LOAD_BY_DRAW.find(([from]) => draw >= from) || [0, LOAD])[1]
    unload = load + 64
  }

  function refresh() {
    setReach()
    checked.x = focus.x
    checked.z = focus.z
    for (const [key, chunk] of loadedSet) {
      if (gap(chunk) > unload) {
        loadedSet.delete(key)
        events.emit('chunk:unload', chunk)
      }
    }
    for (const [key, chunk] of corridor) {
      if (!loadedSet.has(key) && gap(chunk) <= load) {
        loadedSet.set(key, chunk)
        events.emit('chunk:load', chunk)
      }
    }
  }

  function updateRegion() {
    if (!road || ctx.region.owner !== 'chunks') return
    road.nearest(focus.x, focus.z, near)
    region.x = focus.x
    region.z = focus.z
    region.s = near.s
    region.offset = near.offset
    region.sEff = Math.min(road.length, Math.max(0, road.sEff(focus.x, focus.z)))
    road.weights(region.sEff, region.w)
    region.fogExtra = road.fogExtra(region.sEff)
    const index = road.segmentIndexAt(near.s)
    if (index !== region.segmentIndex) {
      const previous = region.segment
      region.segmentIndex = index
      region.segment = ctx.layout.segments[index]
      region.country = region.segment.country
      events.emit('region:change', { segment: region.segment, previous, s: near.s })
    }
  }

  function update() {
    readFocus()
    if (!Number.isFinite(focus.x) || !Number.isFinite(focus.z)) return
    if (!(Math.hypot(focus.x - checked.x, focus.z - checked.z) < MOVE)) refresh()
    updateRegion()
  }

  function setFocus(x, z) {
    pinned = Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null
    readFocus()
    refresh()
    updateRegion()
  }

  function dispose() {
    for (const chunk of loadedSet.values()) events.emit('chunk:unload', chunk)
    loadedSet.clear()
  }

  return {
    size: SIZE,
    get loadRadius() {
      return load
    },
    get unloadRadius() {
      return unload
    },
    corridor: CORRIDOR,
    focus,
    region,
    keyOf,
    chunkAt,
    bounds,
    exists: (cx, cz) => corridor.has(keyOf(cx, cz)),
    all: () => [...corridor.values()],
    loaded: () => [...loadedSet.values()],
    isLoaded: (cx, cz) => loadedSet.has(keyOf(cx, cz)),
    setFocus,
    refresh: () => {
      readFocus()
      refresh()
    },
    update,
    dispose,
  }
}
