/**
 * The sky and the colour script of the drive (plan 3.1 and 3.2).
 *
 * Every frame the mood is blended in place into ctx.mood from the region the
 * camera looks at (ctx.region, written by core/chunks.js; this system keeps
 * its own copy when chunks is not loaded): the `delhi` mood eases into the
 * `baltimore` mood by the channels light, sky, fog and grade; the river mist
 * and the sea haze add fog; Times Square leans 12 percent toward `dusk`, and
 * the last 350 m of the Mall lean up to 60 percent toward the finale's warm
 * evening colours, with the moon rising behind the Capitol. The sun's direction
 * keeps its own slow schedule (SUN_TURN, SUN_FINALE), so no shadow crawls.
 * 'mood:change' { name, mood, t } is emitted when the blend has moved by more
 * than 1 percent, at most twice a second; lighting.js reads ctx.mood every frame.
 *
 * Drawn: a gradient dome with a soft sun glow and painted cloud banks (fog
 * colour at the horizon, so far land melts into it), the sky pack's Sun, a
 * few of its clouds, and a soft moon disc at the finale. Discs stand in when
 * the sky pack is missing.
 *
 * Api: setMood(name, { seconds }) holds a named mood of config.js ('auto'
 *   hands the colour script back to the drive), mood (= ctx.mood), region,
 *   moonDir, sunObject, update, setQuality, dispose.
 */
import * as THREE from 'three'
import { MOODS, createMood } from '../config.js'

/** Unit dome, scaled to the view distance; the sun and moon stand just inside it. */
const DOME_RADIUS = 1
let SUN_DISTANCE = 900
const SUN_SIZE = 26
/** Radius of the pack sun's outer ring (its rays start beyond it), in the pack's units. */
const SUN_RIM = 0.89
const MOON_SIZE = 30
const CLOUD_COUNT = 14
const EMIT_EVERY = 0.5
const EMIT_DELTA = 0.01

/** The finale (plan 3.1 `finale`): the golden hour on the Mall. Its colours lean in fully; its sun, low from the west-north-west, only by SUN_FINALE.lean. */
const FINALE = {
  sunDir: [-0.8, 0.3, -0.4],
  sunColor: '#ffc08a',
  sunIntensity: 3.3,
  skyZenith: '#86a0cf',
  skyHorizon: '#f8d0a6',
  groundBounce: '#c49c7c',
  fogColor: '#f4d8bb',
  fogDensity: 0.0022,
  exposure: 1.02,
  ambientIntensity: 1.4,
  gradeGain: [1.05, 1.0, 0.94],
  gradeSaturation: 1.05,
}
/**
 * The sun's own turn along the road. Every turn of the sun turns the shadow map's texel grid, so every
 * shadow edge near the car resamples: kept under 0.01 degrees per metre of road (0.0086 at the steepest),
 * the drive never shows it. The colours keep their channels and leans; only the direction is spread:
 * Delhi's sun eases into Baltimore's over SUN_TURN (plain road distance, not the noisy blend parameter),
 * and from SUN_FINALE.a it leans a little toward the finale's low western sun, all the way to the Capitol.
 * The Times Square and finale leans carry colour and light, not direction.
 */
const SUN_TURN = { a: 800, b: 2300 }
const SUN_FINALE = { a: 2300, b: 3430, lean: 0.15 }
/** The moon rises behind the Capitol: south and a little east of the Mall, low. */
const MOON_DIR = new THREE.Vector3(0.28, 0.1, 0.95).normalize()
const MOON_RISE = 0.22

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

const DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFog;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uCloud;
uniform float uTime;
uniform vec3 uMoonDir;
uniform float uMoon;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.03 + 7.1) * 0.28 + noise(p * 4.1 - 3.7) * 0.17; }
void main() {
  vec3 dir = normalize(vDir);
  float h = dir.y;
  // depth: the blue comes down to about 30 degrees, warm only near the horizon and the sun
  vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.55, h), 0.6));
  // the horizon haze is the fog itself, so far land has no edge
  col = mix(col, uFog, 1.0 - smoothstep(-0.03, 0.1, h));
  float sd = max(dot(dir, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 6.0) * 0.16 + pow(sd, 48.0) * 0.22);
  // painted cloud banks, thicker toward the horizon, lit on the sun side
  vec2 uv = dir.xz / (h + 0.22) * 1.3 + vec2(uTime * 0.004, uTime * 0.0015);
  float c = fbm(uv);
  float cover = smoothstep(1.0 - uCloud - 0.12, 1.0 - uCloud + 0.18, c) * smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.55, 0.95, h));
  vec3 cloud = mix(uHorizon, vec3(1.0, 0.985, 0.955), 0.55) + uSunColor * 0.06 * sd;
  col = mix(col, cloud, cover * 0.6);
  // round the rising moon the evening sky deepens to a soft blue, so the pale disc reads
  float md = max(dot(dir, uMoonDir), 0.0);
  col = mix(col, uZenith * vec3(0.82, 0.86, 1.0), uMoon * 0.55 * pow(md, 14.0));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { scene, camera } = ctx.renderer
  const road = ctx.route
  const mood = ctx.mood
  const ends = { delhi: createMood(THREE, 'delhi'), baltimore: createMood(THREE, 'baltimore'), dusk: createMood(THREE, 'dusk') }
  ends.finale = instantiate(FINALE)
  const flags = ctx.config.flags

  // ---- the dome
  const uniforms = {
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uFog: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uCloud: { value: 0.2 },
    uTime: { value: 0 },
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoon: { value: 0 },
  }
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(DOME_RADIUS, 48, 24),
    new THREE.ShaderMaterial({ name: 'Sky', uniforms, vertexShader: DOME_VERTEX, fragmentShader: DOME_FRAGMENT, side: THREE.BackSide, depthWrite: false, fog: false })
  )
  dome.name = 'sky-dome'
  dome.renderOrder = -10
  dome.frustumCulled = false
  const sky = new THREE.Group()
  sky.name = 'sky'
  // Always far away: renderer.fitDepth() does not count it as something near the camera.
  sky.userData.noDepthFit = true
  sky.add(dome)
  scene.add(sky)

  // ---- sun, moon and clouds: the sky pack when it loads, soft discs until then
  const sun = new THREE.Group()
  sun.name = 'sky-sun'
  const moon = new THREE.Group()
  moon.name = 'sky-moon'
  const clouds = new THREE.Group()
  clouds.name = 'sky-clouds'
  sky.add(sun, moon, clouds)
  const owned = []
  const disc = (color, opacity) => {
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, fog: false, depthWrite: false, toneMapped: false })
    owned.push(material)
    return material
  }
  const discGeometry = new THREE.CircleGeometry(1, 40)
  owned.push(discGeometry)
  const sunDisc = new THREE.Mesh(discGeometry, disc(0xfff1d6, 0.95))
  sunDisc.scale.setScalar(SUN_SIZE * 0.45)
  sun.add(sunDisc)
  // The moon is a soft disc of our own (the pack's Moon sits on a dark backing disc, which reads as a hole in a pale sky).
  const moonDisc = new THREE.Mesh(discGeometry, disc(0xfffaf0, 0))
  const moonHalo = new THREE.Mesh(discGeometry, disc(0xf3f1f6, 0))
  moonDisc.scale.setScalar(MOON_SIZE * 0.5)
  moonHalo.scale.setScalar(MOON_SIZE * 1.1)
  moonHalo.position.z = -1
  moon.add(moonHalo, moonDisc)

  /** A copy of a kit node whose materials ignore the fog (the sky is beyond it). */
  function skyCopy(name) {
    const node = ctx.assets.kit(name)
    node.traverse(child => {
      if (!child.isMesh) return
      child.material = child.material.clone()
      child.material.fog = false
      child.material.depthWrite = false
      owned.push(child.material)
      child.castShadow = false
      child.receiveShadow = false
      child.renderOrder = -5
    })
    return node
  }
  /**
   * The pack's sun has sixteen pointed rays round a ringed disc. The world keeps the disc (every triangle that
   * starts inside SUN_RIM of the centre, 1.4 up) and paints soft rings instead (art pass 2026-12-20).
   */
  function dropRays(node) {
    node.traverse(child => {
      if (!child.isMesh || !child.geometry.index) return
      const geometry = child.geometry.clone()
      const p = geometry.attributes.position
      const index = geometry.index
      const keep = []
      for (let t = 0; t + 2 < index.count; t += 3) {
        let inner = Infinity
        for (let k = 0; k < 3; k++) {
          const i = index.getX(t + k)
          inner = Math.min(inner, Math.hypot(p.getX(i), p.getY(i) - 1.4))
        }
        if (inner < SUN_RIM + 0.03) keep.push(index.getX(t), index.getX(t + 1), index.getX(t + 2))
      }
      geometry.setIndex(keep)
      child.geometry = geometry
      owned.push(geometry)
    })
  }
  const drifting = []
  ctx.assets
    .load(new URL('../../../assets/models/world/sky.glb', import.meta.url).href, { label: 'sky' })
    .then(() => {
      if (ctx.assets.has('Sun')) {
        const kitSun = skyCopy('Sun')
        dropRays(kitSun)
        // The pack's discs stand on their lower edge (origin at the foot, centre 1.4 up): centre them.
        kitSun.position.y = -1.4
        const holder = new THREE.Group()
        holder.add(kitSun)
        holder.scale.setScalar(SUN_SIZE / 2.8)
        sun.remove(sunDisc)
        sun.add(holder)
        // a second and a third ring of warm light round the disc, in place of the rays
        const body = SUN_RIM * (SUN_SIZE / 2.8)
        for (const [from, to, color, opacity] of [[1, 1.32, 0xffd98c, 0.3], [1.32, 1.85, 0xffc878, 0.13]]) {
          const ring = new THREE.RingGeometry(body * from, body * to, 64)
          owned.push(ring)
          // added light, so the rings brighten a blue sky rather than grey it
          const glow = disc(color, opacity)
          glow.blending = THREE.AdditiveBlending
          const halo = new THREE.Mesh(ring, glow)
          halo.position.z = -0.5
          halo.renderOrder = -6
          sun.add(halo)
        }
      }
      const names = ['Cloud01', 'Cloud02', 'Cloud03', 'Cloud04', 'Cloud05'].filter(name => ctx.assets.has(name))
      if (!names.length) return
      for (let i = 0; i < CLOUD_COUNT; i++) {
        const node = skyCopy(names[i % names.length])
        const angle = (i / CLOUD_COUNT) * Math.PI * 2 + (i % 3) * 0.37
        const distance = 620 + ((i * 97) % 5) * 60
        const lift = 130 + ((i * 53) % 7) * 22
        node.position.set(Math.cos(angle) * distance, lift, Math.sin(angle) * distance)
        node.scale.setScalar(26 + ((i * 31) % 5) * 7)
        node.userData.angle = angle
        node.userData.base = distance
        node.userData.distance = distance * (camera.far / 1400)
        clouds.add(node)
        drifting.push(node)
      }
    })
    .catch(() => {
      // Keep the discs and the painted cloud banks of the dome.
    })

  // ---- the region: core/chunks.js writes ctx.region; without it, our own copy from the camera
  const own = { owner: 'sky', s: 0, sEff: 0, offset: 0, w: {}, fogExtra: 0, x: 0, z: 0 }
  const near = {}
  function region() {
    if (ctx.region && ctx.region.w && ctx.region.owner !== 'sky') return ctx.region
    const focus = (ctx.camera && ctx.camera.focus) || (ctx.vehicle && ctx.vehicle.position) || ctx.layout.spawn
    road.nearest(focus.x, focus.z, near)
    own.s = near.s
    own.x = focus.x
    own.z = focus.z
    own.sEff = Math.min(road.length, Math.max(0, road.sEff(focus.x, focus.z)))
    road.weights(own.sEff, own.w)
    own.fogExtra = road.fogExtra(own.sEff)
    if (!ctx.region) ctx.region = own
    return own
  }

  // ---- the blend
  const hold = { name: flags.mood || null, mood: flags.mood ? createMood(THREE, flags.mood) : null, weight: flags.mood ? 1 : 0, target: flags.mood ? 1 : 0, rate: 0 }
  const last = { sun: new THREE.Vector3(), fog: new THREE.Color(), zenith: new THREE.Color(), intensity: 0, density: 0, time: -Infinity }
  const _v = new THREE.Vector3()
  mood.cloud = 0.2
  mood.moon = 0

  function blend(r) {
    const w = r.w
    const a = ends.delhi
    const b = ends.baltimore
    const sunS = Number.isFinite(r.s) ? r.s : r.sEff
    mood.sunDir.copy(a.sunDir).lerp(b.sunDir, smoothstep(SUN_TURN.a, SUN_TURN.b, sunS))
    mood.sunDir.lerp(ends.finale.sunDir, SUN_FINALE.lean * smoothstep(SUN_FINALE.a, SUN_FINALE.b, sunS))
    mood.sunColor.copy(a.sunColor).lerp(b.sunColor, w.light)
    mood.sunIntensity = lerp(a.sunIntensity, b.sunIntensity, w.light)
    mood.skyZenith.copy(a.skyZenith).lerp(b.skyZenith, w.sky)
    mood.skyHorizon.copy(a.skyHorizon).lerp(b.skyHorizon, w.sky)
    mood.groundBounce.copy(a.groundBounce).lerp(b.groundBounce, w.light)
    mood.fogColor.copy(a.fogColor).lerp(b.fogColor, w.fog)
    mood.fogDensity = lerp(a.fogDensity, b.fogDensity, w.fog)
    mood.exposure = lerp(a.exposure, b.exposure, w.light)
    mood.ambientIntensity = lerp(a.ambientIntensity, b.ambientIntensity, w.light)
    for (let k = 0; k < 3; k++) mood.gradeGain[k] = lerp(a.gradeGain[k], b.gradeGain[k], w.grade)
    mood.gradeSaturation = lerp(a.gradeSaturation, b.gradeSaturation, w.grade)
    mood.cloud = lerp(0.15, 0.35, w.sky)
    // the two local leans: colour and light only, the sun's direction keeps its slow turn above
    lean(ends.dusk, (w.glow || 0) * ctx.layout.blend.glow.lean, false)
    lean(ends.finale, (w.finale || 0) * ctx.layout.blend.finale.lean, false)
    mood.fogDensity += r.fogExtra || 0
    mood.moon = smoothstep(0.25, 0.9, w.finale || 0)
    if (hold.weight > 0) lean(hold.mood, hold.weight)
    mood.sunDir.normalize()
    mood.name = hold.weight > 0.5 ? hold.name : w.light < 0.5 ? 'delhi' : w.finale > 0.5 ? 'finale' : 'baltimore'
  }

  function lean(target, t, turnSun = true) {
    if (t <= 0) return
    if (turnSun) mood.sunDir.lerp(target.sunDir, t)
    mood.sunColor.lerp(target.sunColor, t)
    mood.sunIntensity = lerp(mood.sunIntensity, target.sunIntensity, t)
    mood.skyZenith.lerp(target.skyZenith, t)
    mood.skyHorizon.lerp(target.skyHorizon, t)
    mood.groundBounce.lerp(target.groundBounce, t)
    mood.fogColor.lerp(target.fogColor, t)
    mood.fogDensity = lerp(mood.fogDensity, target.fogDensity, t)
    mood.exposure = lerp(mood.exposure, target.exposure, t)
    mood.ambientIntensity = lerp(mood.ambientIntensity, target.ambientIntensity, t)
    for (let k = 0; k < 3; k++) mood.gradeGain[k] = lerp(mood.gradeGain[k], target.gradeGain[k], t)
    mood.gradeSaturation = lerp(mood.gradeSaturation, target.gradeSaturation, t)
  }

  /** Has the mood moved enough since the last 'mood:change'? */
  function moved() {
    return (
      last.sun.distanceTo(mood.sunDir) > EMIT_DELTA ||
      colourDelta(last.fog, mood.fogColor) > EMIT_DELTA ||
      colourDelta(last.zenith, mood.skyZenith) > EMIT_DELTA ||
      Math.abs(last.intensity - mood.sunIntensity) > EMIT_DELTA * 3 ||
      Math.abs(last.density - mood.fogDensity) > 0.00005
    )
  }
  function emit(t) {
    last.sun.copy(mood.sunDir)
    last.fog.copy(mood.fogColor)
    last.zenith.copy(mood.skyZenith)
    last.intensity = mood.sunIntensity
    last.density = mood.fogDensity
    last.time = t
    ctx.events.emit('mood:change', { name: mood.name, mood, t })
  }

  let time = 0
  function update(dt) {
    time += dt
    if (hold.weight !== hold.target) {
      const stepBy = hold.rate > 0 ? dt * hold.rate : 1
      hold.weight = hold.target > hold.weight ? Math.min(hold.target, hold.weight + stepBy) : Math.max(hold.target, hold.weight - stepBy)
    }
    blend(region())
    if (time - last.time >= EMIT_EVERY && moved()) emit(time)
    place()
  }

  /** The dome, the sun, the moon and the clouds stay centred on the camera. */
  function place() {
    sky.position.copy(camera.position)
    uniforms.uZenith.value.copy(mood.skyZenith)
    uniforms.uHorizon.value.copy(mood.skyHorizon)
    uniforms.uFog.value.copy(mood.fogColor)
    uniforms.uSunDir.value.copy(mood.sunDir)
    uniforms.uSunColor.value.copy(mood.sunColor)
    uniforms.uCloud.value = mood.cloud
    // Cloud drift is decoration: held still for prefers-reduced-motion.
    const drift = ctx.config.reducedMotion ? 0 : time
    uniforms.uTime.value = drift
    sun.position.copy(mood.sunDir).multiplyScalar(SUN_DISTANCE)
    sun.quaternion.copy(camera.quaternion)
    const m = mood.moon
    uniforms.uMoon.value = m
    moon.visible = m > 0.01
    if (moon.visible) {
      _v.copy(MOON_DIR)
      _v.y = 0.02 + MOON_RISE * m
      moon.position.copy(_v.normalize()).multiplyScalar(SUN_DISTANCE)
      uniforms.uMoonDir.value.copy(_v)
      moon.quaternion.copy(camera.quaternion)
      moonDisc.material.opacity = m
      moonHalo.material.opacity = 0.18 * m
    }
    clouds.visible = mood.cloud > 0.05
    for (let i = 0; i < drifting.length; i++) {
      const node = drifting[i]
      const angle = node.userData.angle + drift * 0.002
      node.position.x = Math.cos(angle) * node.userData.distance
      node.position.z = Math.sin(angle) * node.userData.distance
      node.quaternion.copy(camera.quaternion)
    }
  }

  /**
   * Hold a named mood of config.js ('auto' hands the colour back to the drive).
   * @param {string} name
   * @param {{ seconds?: number }} [options] 0 switches at once
   */
  function setMood(name, options = {}) {
    const seconds = options.seconds ?? 0
    if (name === 'auto' || name === null) {
      hold.target = 0
      hold.rate = seconds > 0 ? 1 / seconds : 0
    } else {
      if (!Object.hasOwn(MOODS, name)) return false
      hold.name = name
      hold.mood = createMood(THREE, name)
      hold.target = 1
      hold.rate = seconds > 0 ? 1 / seconds : 0
      if (seconds <= 0) hold.weight = 1
    }
    if (seconds <= 0) {
      hold.weight = hold.target
      blend(region())
      // Paint the dome before announcing the change: the glass rebuilds its sky reflection
      // from the dome on 'mood:change', and without this it baked the previous mood's sky.
      place()
      emit(time)
    }
    return true
  }

  /**
   * The tier's draw distance sets the camera's far plane (twice the distance plus a margin: the
   * landmarks down the long straights stay in view, the haze finishes the rest) and the sky's size.
   */
  function setQuality(quality) {
    const draw = (quality && quality.settings && quality.settings.drawDistance) || 600
    camera.far = Math.max(700, draw * 2 + 200)
    // renderer.fitDepth() may lift the far plane over a high camera; this stays the tier's own.
    camera.userData.baseFar = camera.far
    camera.updateProjectionMatrix()
    dome.scale.setScalar(camera.far * 0.85)
    SUN_DISTANCE = camera.far * 0.72
    for (const node of drifting) node.userData.distance = node.userData.base * (camera.far / 1400)
  }

  function dispose() {
    scene.remove(sky)
    dome.geometry.dispose()
    dome.material.dispose()
    for (const item of owned) item.dispose()
  }

  setQuality(ctx.quality)
  blend(region())
  emit(0)
  place()
  return { mood, region, moonDir: MOON_DIR, sunObject: sun, dome, setMood, update, setQuality, dispose }
}

function lerp(a, b, t) {
  return a + (b - a) * t
}
function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
function colourDelta(a, b) {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)
}
function instantiate(source) {
  return {
    name: 'finale',
    sunDir: new THREE.Vector3().fromArray(source.sunDir).normalize(),
    sunColor: new THREE.Color(source.sunColor),
    sunIntensity: source.sunIntensity,
    skyZenith: new THREE.Color(source.skyZenith),
    skyHorizon: new THREE.Color(source.skyHorizon),
    groundBounce: new THREE.Color(source.groundBounce),
    fogColor: new THREE.Color(source.fogColor),
    fogDensity: source.fogDensity,
    exposure: source.exposure,
    ambientIntensity: source.ambientIntensity,
    gradeGain: source.gradeGain.slice(),
    gradeSaturation: source.gradeSaturation,
  }
}
