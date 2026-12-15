/**
 * Named camera views and road poses.
 *
 *   'top'          straight down over the whole world rectangle, north up
 *   'overview'     a high view of the whole drive from the south
 *   <site id>      every page site and attraction of layout.sites, and the old
 *                  island ids through layout.aliases (pharos -> harbour, ...)
 *   's<metres>'    a chase-like view of the road at that s, e.g. 's1660'
 *
 * Plain numbers only, no three.js import: the boot code uses this before any
 * camera system exists, and the camera rig uses it for cinematic shots.
 * Headings follow the world convention: 0 looks along +Z (south), angles grow
 * counter-clockwise seen from above, forward = (sin h, 0, cos h).
 *
 * A site's camera preset is its `camera` record ({ azimuth, elevation,
 * distance, lift, fov }, all optional; azimuth is the heading the camera looks
 * along, in degrees). Without an azimuth the camera stands behind the arrival
 * point and looks at the landmark, so the preset shows what a visitor sees.
 */
import { getRoute } from '../world/route.js'

const DEG = Math.PI / 180

const TOP_FOV = 64
const TOP_MARGIN = 1.03
/** The renderer's far plane is 1600 m: no named view stands further away than this. */
const MAX_DISTANCE = 1450
const OVERVIEW = Object.freeze({ fov: 50, heading: 180, elevation: 48, distance: 1400 })
const SITE = Object.freeze({ elevation: 24, lift: 2, radiusFactor: 2.2, margin: 18 })
const ROAD_VIEW = Object.freeze({ back: 16, up: 6, ahead: 10, fov: null })

/**
 * @typedef {{ position: number[], target: number[], fov: number|null }} View
 * fov is the vertical field of view in degrees, or null for the renderer's own.
 */

/** @returns {View} */
export function createView() {
  return { position: [0, 0, 0], target: [0, 0, 0], fov: null }
}

/**
 * Camera position for a look direction, a distance and a point to look at.
 * @param {number[]} target [x, y, z]
 * @param {number} heading radians, the direction the camera looks along
 * @param {number} elevation radians above the horizon
 * @param {number} distance metres
 * @param {number[]} out [x, y, z], written and returned
 */
export function orbitPosition(target, heading, elevation, distance, out) {
  const flat = Math.cos(elevation) * distance
  out[0] = target[0] - Math.sin(heading) * flat
  out[1] = target[1] + Math.sin(elevation) * distance
  out[2] = target[2] - Math.cos(heading) * flat
  return out
}

/** The shared road of ctx.layout, or null before the layout exists. */
export function roadOf(ctx) {
  if (ctx.route) return ctx.route
  return ctx.layout && ctx.layout.route && ctx.layout.route.points ? getRoute(ctx.layout, ctx.config ? ctx.config.seed : undefined) : null
}

/** A site of the plan by id or old alias, or null. */
export function findSite(ctx, name) {
  const layout = ctx.layout
  if (!layout || !Array.isArray(layout.sites)) return null
  const id = typeof layout.resolveSiteId === 'function' ? layout.resolveSiteId(name) : name
  return layout.sites.find(entry => entry.id === id) || null
}

/**
 * Ground height for placing things: the terrain's when it covers the point
 * (the corridor terrain, or the fallback ground of blockout.js), else the
 * road surface at the nearest s.
 */
export function groundHeight(ctx, x, z) {
  const terrain = ctx.terrain
  if (terrain && (terrain.corridor || terrain.covers?.(x, z))) return terrain.heightAt(x, z)
  const road = roadOf(ctx)
  if (road) return road.heightAt(road.sAt(x, z))
  return terrain ? terrain.heightAt(x, z) : 0
}

/**
 * A pose on the road: s from the gate, a signed offset (right of travel
 * positive) and the heading of travel (turned round with reverse).
 * @returns {{ x: number, y: number, z: number, heading: number, s: number }|null} heading in radians
 */
export function roadPose(ctx, s, offset = 0, reverse = false) {
  const road = roadOf(ctx)
  if (!road || !Number.isFinite(s)) return null
  const pose = road.poseAt(s, Number.isFinite(offset) ? offset : 0)
  pose.s = Math.min(road.length, Math.max(0, s))
  if (reverse) pose.heading += Math.PI
  return pose
}

/**
 * Resolve a named view.
 * @param {object} ctx
 * @param {string} name
 * @param {View} [out] written and returned
 * @returns {View|null} null when the name is not a view
 */
export function resolveView(ctx, name, out = createView()) {
  const world = ctx.config.world
  const aspect = ctx.renderer ? ctx.renderer.camera.aspect : 16 / 9
  const cx = world.centerX ?? 0
  const cz = world.centerZ ?? 0
  const sizeX = world.sizeX ?? world.size
  const sizeZ = world.sizeZ ?? world.size

  if (name === 'top') {
    const tan = Math.tan((TOP_FOV / 2) * DEG)
    const height = Math.min(MAX_DISTANCE, Math.max(((sizeZ / 2) * TOP_MARGIN) / tan, ((sizeX / 2) * TOP_MARGIN) / (tan * aspect)))
    set(out.target, cx, 0, cz)
    // A hair south of the centre so that "up" on screen is north.
    set(out.position, cx, height, cz + height * 1e-4)
    out.fov = TOP_FOV
    return out
  }

  if (name === 'overview') {
    set(out.target, cx, 0, cz)
    orbitPosition(out.target, OVERVIEW.heading * DEG, OVERVIEW.elevation * DEG, OVERVIEW.distance, out.position)
    out.fov = OVERVIEW.fov
    return out
  }

  const roadMatch = typeof name === 'string' ? /^s(\d+(?:\.\d+)?)$/.exec(name) : null
  if (roadMatch) {
    const pose = roadPose(ctx, Number(roadMatch[1]))
    if (!pose) return null
    const fx = Math.sin(pose.heading)
    const fz = Math.cos(pose.heading)
    set(out.target, pose.x + fx * ROAD_VIEW.ahead, pose.y + 1.5, pose.z + fz * ROAD_VIEW.ahead)
    set(out.position, pose.x - fx * ROAD_VIEW.back, pose.y + ROAD_VIEW.up, pose.z - fz * ROAD_VIEW.back)
    out.fov = ROAD_VIEW.fov
    return out
  }

  const site = findSite(ctx, name)
  if (!site) return null

  const landmarks = ctx.systems ? ctx.systems.landmarks : null
  const authored = landmarks && typeof landmarks.siteView === 'function' ? landmarks.siteView(site.id) : null
  if (authored && authored.position && authored.target) {
    copy(out.position, authored.position)
    copy(out.target, authored.target)
    out.fov = authored.fov ?? null
    return out
  }

  // `camera` is the preset; old plans kept it in `view` (with an azimuth).
  const preset = site.camera || (site.view && site.view.azimuth !== undefined ? site.view : {})
  const ground = groundHeight(ctx, site.x, site.z)
  const reach = Math.max(site.radius || 10, ...(site.footprint || [0]).map(v => v / 2))
  const distance = Math.min(MAX_DISTANCE, preset.distance ?? reach * SITE.radiusFactor + SITE.margin)
  let azimuth = preset.azimuth !== undefined ? preset.azimuth * DEG : null
  if (azimuth === null) {
    const from = site.arrive || { x: site.x, z: site.z + 1 }
    const dx = site.x - from.x
    const dz = site.z - from.z
    azimuth = dx * dx + dz * dz > 1 ? Math.atan2(dx, dz) : (from.heading ?? 0)
  }
  set(out.target, site.x, ground + (preset.lift ?? SITE.lift), site.z)
  orbitPosition(out.target, azimuth, (preset.elevation ?? SITE.elevation) * DEG, distance, out.position)
  out.fov = preset.fov ?? null
  return out
}

/**
 * Names resolveView() understands, in a sensible menu order.
 * @param {object} ctx
 * @returns {string[]}
 */
export function viewNames(ctx) {
  const sites = ctx.layout && Array.isArray(ctx.layout.sites) ? ctx.layout.sites.map(site => site.id) : []
  return ['top', 'overview', ...sites]
}

function set(array, x, y, z) {
  array[0] = x
  array[1] = y
  array[2] = z
}

/** Accepts [x, y, z] or { x, y, z }. */
function copy(array, source) {
  if (Array.isArray(source)) set(array, source[0], source[1], source[2])
  else set(array, source.x, source.y, source.z)
}
