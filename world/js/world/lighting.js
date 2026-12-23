/**
 * Sun, hemisphere fill, fog and the shadow rig.
 *
 * The shadow camera is a square box that follows what the camera looks at.
 * Its centre moves in whole shadow-map texels, so shadow edges do not crawl
 * while driving. A camera far from its subject (overview, top) gets a wider
 * box and thinner fog, so the same rig serves gameplay and screenshots.
 *
 * The colour script lives in ctx.mood, which sky.js blends along the drive
 * every frame; this system copies it into the lights and the fog every frame
 * (and on 'mood:change' when sky.js is absent). Shadows are lifted toward a
 * gouache wash: the fill is FILL times the mood's ambient and the sun SUN
 * times its intensity. Without post-processing (the low tier, ?nopost) the
 * grade's gain is folded into the light and fog colours instead.
 * setMood() switches between the named moods of config.js when sky.js is absent.
 */
import * as THREE from 'three'
import { copyMood } from '../config.js'

const UP = new THREE.Vector3(0, 1, 0)
const ORIGIN = new THREE.Vector3()
const MAX_RADIUS = 260
const RADIUS_STEP = 10
const VIEW_REACH = 0.8
const LEAD = 0.35
const FOG_FULL_BELOW = 40
/** three's stock PCF disc radius, in texels. core/renderer.js puts a fixed 5x5 tent in its place, which does not read it. */
const SHADOW_SOFTNESS = 1.6
const DEPTH_BIAS_METRES = 0.03
const NORMAL_BIAS_TEXELS = 1.5
/** Gouache shadows: more sky fill, a little less sun, than the moods' raw numbers. */
const FILL = 1.3
const SUN = 0.92

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const _center = new THREE.Vector3()
const _forward = new THREE.Vector3()
const _right = new THREE.Vector3()
const _up = new THREE.Vector3()

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { scene, camera } = ctx.renderer
  const mood = ctx.mood

  const sun = new THREE.DirectionalLight()
  sun.name = 'sun'
  sun.castShadow = true
  sun.shadow.radius = SHADOW_SOFTNESS
  sun.shadow.mapSize.setScalar(ctx.quality.settings.shadowSize)

  const hemi = new THREE.HemisphereLight()
  hemi.name = 'sky-fill'

  const fog = new THREE.FogExp2(0xffffff, 0)
  scene.add(sun, sun.target, hemi)
  scene.fog = fog

  let radius = 0

  const gain = new THREE.Color()
  function applyMood() {
    // The grade's gain goes into the light when no post pass applies it.
    const post = ctx.systems.post
    const graded = post && !post.stub && post.active
    const g = mood.gradeGain || [1, 1, 1]
    if (graded) gain.setRGB(1, 1, 1)
    else gain.setRGB(g[0], g[1], g[2])
    sun.color.copy(mood.sunColor).multiply(gain)
    sun.intensity = mood.sunIntensity * SUN
    // warm shadows: the fill leans to the horizon's colour, not the blue zenith
    hemi.color.copy(mood.skyZenith).lerp(mood.skyHorizon, 0.72).multiply(gain)
    hemi.groundColor.copy(mood.groundBounce).multiply(gain)
    hemi.intensity = (mood.ambientIntensity ?? 1) * FILL
    fog.color.copy(mood.fogColor).multiply(gain)
  }

  /** Resize the shadow box; the light backs off far enough to keep every caster in front of it. */
  function setRadius(next) {
    radius = next
    const shadowCamera = sun.shadow.camera
    const distance = radius * 1.2 + 80
    shadowCamera.left = -radius
    shadowCamera.right = radius
    shadowCamera.top = radius
    shadowCamera.bottom = -radius
    shadowCamera.near = 1
    shadowCamera.far = distance * 2
    shadowCamera.updateProjectionMatrix()
    sun.userData.distance = distance
    sun.shadow.bias = -DEPTH_BIAS_METRES / (shadowCamera.far - shadowCamera.near)
    sun.shadow.normalBias = ((2 * radius) / sun.shadow.mapSize.x) * NORMAL_BIAS_TEXELS
  }

  function lateUpdate() {
    applyMood()
    const rig = ctx.camera
    const focus = (rig && rig.focus) || (ctx.vehicle && ctx.vehicle.position) || ORIGIN
    const reach = camera.position.distanceTo(focus)

    const wanted = Math.min(
      MAX_RADIUS,
      Math.ceil(Math.max(ctx.quality.settings.shadowDistance, reach * VIEW_REACH) / RADIUS_STEP) * RADIUS_STEP
    )
    if (wanted !== radius) setRadius(wanted)

    // Lead the box along the view so more of what is on screen has shadows. A
    // steep view has a short ground direction and leads less.
    camera.getWorldDirection(_forward)
    _forward.y = 0
    _center.copy(focus).addScaledVector(_forward, radius * LEAD)

    // Snap to the shadow map's texel grid, measured on the light's own axes.
    const texel = (2 * radius) / sun.shadow.mapSize.x
    _right.crossVectors(UP, mood.sunDir).normalize()
    _up.crossVectors(mood.sunDir, _right)
    const x = _center.dot(_right)
    const y = _center.dot(_up)
    _center.addScaledVector(_right, Math.round(x / texel) * texel - x)
    _center.addScaledVector(_up, Math.round(y / texel) * texel - y)

    sun.target.position.copy(_center)
    sun.position.copy(_center).addScaledVector(mood.sunDir, sun.userData.distance)

    // In the tiled tunnel the lamps light everything: the sun's shadow fades out under the ridge.
    const tunnel = ctx.layout && ctx.layout.tunnels && ctx.layout.tunnels[0]
    const s = ctx.region ? ctx.region.s : -1
    const inside = tunnel ? smoothstep(tunnel.from - 6, tunnel.from + 6, s) * (1 - smoothstep(tunnel.to - 6, tunnel.to + 6, s)) : 0
    sun.shadow.intensity = 1 - 0.85 * inside

    // Seen from high above, ground fog would bury the island: thin it with height.
    const height = Math.max(FOG_FULL_BELOW, camera.position.y - focus.y)
    fog.density = (mood.fogDensity * FOG_FULL_BELOW) / height
  }

  /**
   * Switch to a named mood of config.js.
   * @param {string} name
   * @returns {boolean} false when the name is unknown
   */
  function setMood(name) {
    if (!copyMood(mood, name)) return false
    ctx.events.emit('mood:change', { name, mood })
    return true
  }

  function setQuality(quality) {
    const size = quality.settings.shadowSize
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.setScalar(size)
      if (sun.shadow.map) {
        sun.shadow.map.dispose()
        sun.shadow.map = null
      }
    }
    radius = 0
  }

  const offMood = ctx.events.on('mood:change', applyMood)

  function dispose() {
    offMood()
    scene.remove(sun, sun.target, hemi)
    if (scene.fog === fog) scene.fog = null
    sun.dispose()
    hemi.dispose()
  }

  applyMood()
  lateUpdate()
  return { sun, hemi, fog, setMood, lateUpdate, setQuality, dispose }
}
