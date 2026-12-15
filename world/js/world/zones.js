/**
 * Trigger zones: circles on the ground that turn the vehicle's position into
 * events.
 *
 *   'zone:enter' { zone }   the vehicle drove into a zone
 *   'zone:leave' { zone }   and out again (also when a zone is removed around it)
 *   'interact'   { zone }   the interact action was pressed inside a zone (the innermost one)
 *   'zone:add'   { zone }   a zone was added or changed (add() with a known id replaces it)
 *   'zone:remove' { zone }
 *
 * Every site of the world plan (the eight page sites, the secret and the
 * monuments) gets a zone of its own id, and each of the eight milestone stones
 * of the road gets one of kind 'milestone' (id 'stone-<index>', data
 * { index, role, stone, site: 'road' }); other systems add theirs with add().
 * A site's zone is the union of two circles: the landmark's (x, z) and the
 * stop's, where a visitor is set down and where the road passes (`arrive`), each
 * with the site's radius; the Taj Mahal stands 130 m from its lay-by, and both
 * count. Zones may overlap and nest: each one reports on its own, and `current`
 * is the smallest one the vehicle is in. Nothing is reported
 * before the visitor has passed the start gate, so the first 'zone:enter' of a
 * visit is the place where the visitor starts.
 */

/** Leaving takes a little more distance than entering, so an edge never flickers. */
const LEAVE_MARGIN = 0.1
const MAX_LEAVE_MARGIN = 1.5
/** A milestone's zone reaches across the road from the verge the stone stands on (it is 5.5 m left of the centre line). */
const STONE_RADIUS = 8

/**
 * @typedef {object} Zone
 * @property {string} id
 * @property {number} x
 * @property {number} z
 * @property {number} radius metres
 * @property {{x: number, z: number, radius: number}[]} also further circles that belong to the same zone
 * @property {string} kind 'site' for a page site or the secret, 'attraction' for a monument, 'milestone' for a stone of the road; anything else is the adding system's business
 * @property {*} data whatever the adding system wants back (for site zones: the site of the plan)
 * @property {boolean} inside true while the vehicle is in it
 */

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  /** @type {Zone[]} */
  const zones = []
  let active = false

  const api = {
    /** @type {Zone|null} the innermost zone the vehicle is in */
    current: null,
    add,
    remove,
    get,
    all,
    update,
    dispose,
  }

  /**
   * Add a zone, or replace the one with the same id (which keeps its place in
   * the list and its inside state).
   * @param {{ id: string, x: number, z: number, radius: number, kind?: string, data?: *, also?: {x: number, z: number, radius?: number}[] }} spec
   * @returns {Zone}
   */
  function add({ id, x, z, radius, kind = 'zone', data = null, also = [] }) {
    if (typeof id !== 'string' || !id) throw new Error('zones.add: a zone needs an id')
    if (![x, z, radius].every(Number.isFinite) || radius <= 0) throw new Error(`zones.add: zone "${id}" needs numbers for x and z and a positive radius`)
    let zone = get(id)
    if (!zone) {
      zone = { id, x, z, radius, kind, data, also: [], inside: false }
      zones.push(zone)
    } else {
      zone.x = x
      zone.z = z
      zone.radius = radius
      zone.kind = kind
      zone.data = data
    }
    zone.also = also.filter(circle => Number.isFinite(circle.x) && Number.isFinite(circle.z)).map(circle => ({ x: circle.x, z: circle.z, radius: circle.radius > 0 ? circle.radius : radius }))
    ctx.events.emit('zone:add', { zone })
    return zone
  }

  /**
   * @param {string} id
   * @returns {boolean} false when there was no such zone
   */
  function remove(id) {
    const index = zones.findIndex(zone => zone.id === id)
    if (index === -1) return false
    const [zone] = zones.splice(index, 1)
    if (zone.inside) {
      zone.inside = false
      if (api.current === zone) api.current = innermost()
      ctx.events.emit('zone:leave', { zone })
    }
    ctx.events.emit('zone:remove', { zone })
    return true
  }

  /**
   * @param {string} id
   * @returns {Zone|null}
   */
  function get(id) {
    for (let i = 0; i < zones.length; i++) if (zones[i].id === id) return zones[i]
    return null
  }

  /** @returns {Zone[]} every zone, in the order they were added (a copy of the list; the zones are live) */
  function all() {
    return zones.slice()
  }

  /** Distance from a point to the edge of the zone's nearest circle (negative inside). */
  function depth(zone, x, z) {
    let best = Math.hypot(x - zone.x, z - zone.z) - zone.radius
    for (let i = 0; i < zone.also.length; i++) {
      const circle = zone.also[i]
      best = Math.min(best, Math.hypot(x - circle.x, z - circle.z) - circle.radius)
    }
    return best
  }

  function innermost() {
    let best = null
    for (let i = 0; i < zones.length; i++) {
      if (zones[i].inside && (best === null || zones[i].radius < best.radius)) best = zones[i]
    }
    return best
  }

  function update() {
    const vehicle = ctx.vehicle
    if (!active || !vehicle) return

    // on foot, the places are entered by the walker (onfoot.js sets ctx.player)
    const at = ctx.player ? ctx.player.position : vehicle.position
    const x = at.x
    const z = at.z
    let changed = false
    // Leave before entering, so a listener that tracks "the" zone sees the old one go first.
    for (let i = 0; i < zones.length; i++) {
      const zone = zones[i]
      if (!zone.inside) continue
      const margin = Math.min(MAX_LEAVE_MARGIN, zone.radius * LEAVE_MARGIN)
      if (depth(zone, x, z) > margin) {
        zone.inside = false
        changed = true
        if (api.current === zone) api.current = innermost()
        ctx.events.emit('zone:leave', { zone })
      }
    }
    for (let i = 0; i < zones.length; i++) {
      const zone = zones[i]
      if (zone.inside || depth(zone, x, z) > 0) continue
      zone.inside = true
      changed = true
      api.current = innermost()
      ctx.events.emit('zone:enter', { zone })
    }
    if (changed) api.current = innermost()

    if (api.current && ctx.input && ctx.input.actions.interact) ctx.events.emit('interact', { zone: api.current })
  }

  const offStart = ctx.events.on('start', () => {
    active = true
  })

  function dispose() {
    offStart()
    zones.length = 0
    api.current = null
  }

  for (const site of ctx.layout.sites || []) {
    const stop = site.arrive
    const apart = stop && Math.hypot(stop.x - site.x, stop.z - site.z) > site.radius * 0.2
    add({
      id: site.id,
      x: site.x,
      z: site.z,
      radius: site.radius,
      kind: site.kind || 'site',
      data: site,
      also: apart ? [{ x: stop.x, z: stop.z, radius: site.radius }] : [],
    })
  }
  for (const stone of ctx.layout.milestones || []) {
    add({
      id: `stone-${stone.index}`,
      x: stone.x,
      z: stone.z,
      radius: STONE_RADIUS,
      kind: 'milestone',
      data: { index: stone.index, role: stone.title, stone: stone.stone, site: 'road' },
    })
  }

  return api
}
