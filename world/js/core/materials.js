/**
 * Shared runtime materials by contract name, shared uniforms and the shader
 * patch helper.
 *
 * Every patched material reads the same uniform objects, so one write per
 * frame reaches all of them. patch() injects GLSL at named slots; each
 * injection is marked `// [world:<slot>]` in the compiled source:
 *
 *   vertexPars      after  #include <common>               (declarations)
 *   vertexPosition  after  #include <begin_vertex>         (move `transformed`, object space: wind lives here)
 *   fragmentPars    after  #include <common>               (declarations)
 *   fragmentLight   after  #include <lights_fragment_end>  (reshape `reflectedLight`: the place for a stylised ramp)
 *   fragmentColor   before #include <opaque_fragment>      (last word on `outgoingLight`)
 *   fragmentDiscard after  #include <clipping_planes_fragment> (top of main: drop a fragment early)
 *
 * A slot whose anchor a shader lacks (lighting slots on a depth material) is skipped.
 *
 * Fade (patch option `fade`): the scatter's BatchedMeshes cross-fade a model's
 * detail levels, and fade it in and out at its cull, with a screen-door dither.
 * The instance colour's alpha holds the fade: 1 drawn as usual, 2 + t a fade in
 * that began at t seconds of uniforms.uFadeClock, -(2 + t) a fade out. The two
 * levels of a swap use complementary halves of one per-pixel threshold pattern
 * (FADE_CHUNKS), so every pixel shows exactly one of them. The code goes only
 * into the programs of batched meshes with instance colours (three's
 * batchingColor), so no other mesh of the shared materials compiles a discard;
 * their depth materials carry it too, so a fading model's shadow fades with it.
 *
 * Wind weight: kit meshes carry a per-vertex float `_wind` (0 rigid, 1 free
 * tip), which is the default. Geometry without it stays still unless patch()
 * is given another expression, for example 'clamp(transformed.y / 3.0, 0.0, 1.0)'.
 */
import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

export const MATERIAL_NAMES = Object.freeze(['Matte', 'Gold', 'Glass', 'Glow', 'Foliage', 'Cloth', 'Screen'])

/** Materials that reflect their surroundings and so need the environment map. */
const REFLECTIVE = Object.freeze(['Gold', 'Glass', 'Screen'])

const SLOTS = Object.freeze({
  vertexPars: { stage: 'vertexShader', anchor: '#include <common>', before: false },
  vertexPosition: { stage: 'vertexShader', anchor: '#include <begin_vertex>', before: false },
  fragmentPars: { stage: 'fragmentShader', anchor: '#include <common>', before: false },
  fragmentLight: { stage: 'fragmentShader', anchor: '#include <lights_fragment_end>', before: false },
  fragmentColor: { stage: 'fragmentShader', anchor: '#include <opaque_fragment>', before: true },
  fragmentDiscard: { stage: 'fragmentShader', anchor: '#include <clipping_planes_fragment>', before: false },
})

/** Seconds a scatter fade takes (see the fade note above; scatter.js reads it as materials.fadeSeconds). */
const FADE_SECONDS = 0.5

const VERTEX_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform vec3 uWind; // xy: wind direction on the ground (x, z), z: strength
`

const WIND_ATTRIBUTE = /* glsl */ `
attribute float _wind; // 0 rigid .. 1 free tip
`

const FRAGMENT_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir; // world space, towards the sun
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform vec3 uFogColor;
`

// Both wind chunks work in world space and convert the offset back to object
// space, so instanced and rotated meshes lean the same way.
const WIND_MODEL = /* glsl */ `
  mat4 windModel = modelMatrix;
  #ifdef USE_BATCHING
    windModel = windModel * batchingMatrix;
  #endif
  #ifdef USE_INSTANCING
    windModel = windModel * instanceMatrix;
  #endif
  vec3 windPos = (windModel * vec4(transformed, 1.0)).xyz;
`

const WIND_SWAY = (weight, amplitude) => /* glsl */ `
{
  ${WIND_MODEL}
  float windWeight = ${weight};
  float windGust = sin(dot(windPos.xz, uWind.xy) * 0.16 - uTime * 1.5) * 0.5 + 0.5;
  float windRustle = sin(uTime * 3.7 + windPos.x * 1.3 + windPos.z * 1.7) * 0.2;
  vec3 windOffset = vec3(uWind.x, 0.0, uWind.y) * ((0.3 + 0.7 * windGust + windRustle) * uWind.z * windWeight * ${amplitude});
  transformed += (transpose(mat3(windModel)) * windOffset) / dot(windModel[0].xyz, windModel[0].xyz);
}
`

const WIND_FLUTTER = (weight, amplitude) => /* glsl */ `
{
  ${WIND_MODEL}
  float windWeight = ${weight};
  float windWave = sin(dot(windPos.xz, uWind.xy) * 2.6 - uTime * 6.0) * 0.65 + sin(windPos.y * 3.1 + uTime * 4.3) * 0.35;
  transformed += normal * (windWave * uWind.z * windWeight * ${amplitude});
}
`

/** Metres of travel at weight 1 and strength 1. */
const WIND_AMPLITUDE = Object.freeze({ sway: 0.28, flutter: 0.12 })
const WIND_CHUNK = Object.freeze({ sway: WIND_SWAY, flutter: WIND_FLUTTER })

// The scatter's fade (see the note at the top). vWorldFade: 1 drawn, 0..1 the share of the
// pattern a fading-in level covers, -1..-2 (-1 - share) the complementary share a fading-out level gives up.
// The threshold is interleaved gradient noise (an even grain with no grid to read as a screen door),
// shifted per fade by vWorldFadeShift: both levels of one fade carry the same stamp, so the same shift,
// while models dissolving side by side get different grains.
const FADE_CHUNKS = Object.freeze({
  vertexPars: /* glsl */ `
uniform float uFadeClock;
flat varying float vWorldFade;
flat varying vec2 vWorldFadeShift;
`,
  vertexPosition: /* glsl */ `
{
  float fadeStamp = getBatchingColor( getIndirectIndex( gl_DrawID ) ).a;
  vWorldFade = 1.0;
  vWorldFadeShift = vec2( 0.0 );
  if ( abs( fadeStamp ) >= 2.0 ) {
    float fadeShare = clamp( ( uFadeClock - ( abs( fadeStamp ) - 2.0 ) ) * ${glslFloat(1 / FADE_SECONDS)}, 0.0, 1.0 );
    vWorldFade = fadeStamp > 0.0 ? fadeShare : - 1.0 - fadeShare;
    vWorldFadeShift = floor( fract( abs( fadeStamp ) * vec2( 7.13, 3.71 ) ) * 64.0 );
  }
}
`,
  fragmentPars: /* glsl */ `
flat varying float vWorldFade;
flat varying vec2 vWorldFadeShift;
float worldDither( vec2 p ) {
  return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}
`,
  fragmentDiscard: /* glsl */ `
if ( vWorldFade < 1.0 ) {
  float fadeN = worldDither( floor( gl_FragCoord.xy ) + vWorldFadeShift );
  if ( vWorldFade >= 0.0 ? fadeN >= vWorldFade : fadeN < - 1.0 - vWorldFade ) discard;
}
`,
})

/**
 * Write a flat vertex colour into a geometry so it works with the
 * vertex-coloured contract materials.
 * @param {THREE.BufferGeometry} geometry
 * @param {THREE.ColorRepresentation} color
 * @returns the same geometry
 */
export function tint(geometry, color) {
  const c = new THREE.Color(color)
  const count = geometry.attributes.position.count
  const data = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    data[i * 3] = c.r
    data[i * 3 + 1] = c.g
    data[i * 3 + 2] = c.b
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3))
  return geometry
}

function glslFloat(value) {
  return Number.isInteger(value) ? `${value}.0` : String(value)
}

function hashText(text) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const mood = ctx.mood
  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector3(1, 0, 0.6) },
    uSunDir: { value: new THREE.Vector3() },
    uSunColor: { value: new THREE.Color() },
    uSkyColor: { value: new THREE.Color() },
    uGroundColor: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    // the scatter's fade clock in seconds (scatter.js advances it)
    uFadeClock: { value: 0 },
  }

  function syncMood() {
    uniforms.uSunDir.value.copy(mood.sunDir)
    uniforms.uSunColor.value.copy(mood.sunColor)
    uniforms.uSkyColor.value.copy(mood.skyZenith)
    uniforms.uGroundColor.value.copy(mood.groundBounce)
    uniforms.uFogColor.value.copy(mood.fogColor)
  }
  syncMood()
  const offMood = ctx.events.on('mood:change', syncMood)

  /**
   * Make a material read the shared uniforms and inject GLSL at the named slots.
   * Safe to call again on the same material: the last call wins.
   *
   * @param {THREE.Material} material any built-in material (depth materials included)
   * @param {object} [options]
   * @param {boolean|'sway'|'flutter'} [options.wind] true or 'sway' bends with the wind, 'flutter' ripples along the normal
   * @param {string} [options.windWeight] GLSL float expression for the per-vertex weight, default '_wind'
   *        (may use transformed, normal, uv, color and the _wind attribute)
   * @param {number} [options.windAmplitude] metres at weight 1 and strength 1
   * @param {Partial<Record<keyof typeof SLOTS, string>>} [options.chunks] GLSL to inject per slot
   * @param {boolean} [options.fade] the scatter's fade (see the note at the top), in batched programs with instance colours only
   * @returns the same material
   */
  function patch(material, options = {}) {
    const chunks = { vertexPars: VERTEX_UNIFORMS, fragmentPars: FRAGMENT_UNIFORMS }
    const kind = options.wind === true ? 'sway' : options.wind || null
    if (kind) {
      if (!WIND_CHUNK[kind]) throw new Error(`materials.patch: unknown wind mode "${kind}"`)
      chunks.vertexPars += WIND_ATTRIBUTE
      chunks.vertexPosition = WIND_CHUNK[kind](options.windWeight || '_wind', glslFloat(options.windAmplitude ?? WIND_AMPLITUDE[kind]))
    }
    for (const slot of Object.keys(options.chunks || {})) {
      if (!SLOTS[slot]) throw new Error(`materials.patch: unknown slot "${slot}"`)
      chunks[slot] = (chunks[slot] || '') + '\n' + options.chunks[slot]
    }

    const fade = Boolean(options.fade)
    const key = 'world:' + hashText(JSON.stringify(chunks) + (fade ? '|fade' : ''))
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms)
      // three compiles a separate program for a BatchedMesh with instance colours (and keys it so)
      const all = { ...chunks }
      if (fade && shader.batchingColor) for (const slot of Object.keys(FADE_CHUNKS)) all[slot] = (all[slot] || '') + '\n' + FADE_CHUNKS[slot]
      for (const slot of Object.keys(all)) {
        const { stage, anchor, before } = SLOTS[slot]
        if (!shader[stage].includes(anchor)) continue
        const block = `\n// [world:${slot}]\n${all[slot]}\n`
        shader[stage] = shader[stage].replace(anchor, before ? block + anchor : anchor + block)
      }
    }
    material.customProgramCacheKey = () => key
    material.needsUpdate = true
    return material
  }

  // A dark 1x1 emissive map keeps the Screen material black until a clone gets a real one.
  const screenOff = new THREE.DataTexture(new Uint8Array([10, 10, 12, 255]), 1, 1)
  screenOff.colorSpace = THREE.SRGBColorSpace
  screenOff.needsUpdate = true

  // Every material the scatter batches carries the fade; it only reaches the scatter's own programs.
  // Keep it: re-patching one of these without { fade: true }, or replacing its onBeforeCompile, drops uFadeClock and breaks the scatter's fades.
  const materials = {
    Matte: patch(new THREE.MeshLambertMaterial({ name: 'Matte', vertexColors: true }), { fade: true }),
    Foliage: patch(new THREE.MeshLambertMaterial({ name: 'Foliage', vertexColors: true }), { wind: 'sway', fade: true }),
    Cloth: patch(new THREE.MeshLambertMaterial({ name: 'Cloth', vertexColors: true, side: THREE.DoubleSide }), { wind: 'flutter', fade: true }),
    Gold: patch(new THREE.MeshStandardMaterial({ name: 'Gold', color: 0xd9ad4e, metalness: 1, roughness: 0.3 }), { fade: true }),
    // The far LOD panes' lower colour, glossy, reflecting the painted sky (see buildSkyEnvironment).
    Glass: patch(new THREE.MeshStandardMaterial({ name: 'Glass', color: 0x5e7286, metalness: 0, roughness: 0.15, envMapIntensity: 1.3 }), { fade: true }),
    // Unlit: the vertex colour is the lamp's tint, the material colour its strength.
    Glow: patch(new THREE.MeshBasicMaterial({ name: 'Glow', vertexColors: true, color: new THREE.Color(1.5, 1.5, 1.5) }), { fade: true }),
    Screen: new THREE.MeshStandardMaterial({
      name: 'Screen',
      color: 0x000000,
      metalness: 0,
      roughness: 0.22,
      emissive: 0xffffff,
      emissiveMap: screenOff,
    }),
  }
  const depthMaterials = new Map()

  /**
   * The shared material for a contract name.
   * @param {'Matte'|'Gold'|'Glass'|'Glow'|'Foliage'|'Cloth'|'Screen'} name
   * @returns {THREE.Material}
   */
  function get(name) {
    if (!Object.hasOwn(materials, name)) throw new Error(`materials: unknown material "${name}" (known: ${MATERIAL_NAMES.join(', ')})`)
    return materials[name]
  }

  /** @param {string} name */
  function has(name) {
    return Object.hasOwn(materials, name)
  }

  /**
   * Depth material that moves like a wind material and fades like the scatter's
   * batches. Assign it to mesh.customDepthMaterial so the shadow follows the sway
   * and the fade (Matte: the fade only, otherwise three's own depth material).
   * @param {'Foliage'|'Cloth'|'Matte'} name
   * @returns {THREE.MeshDepthMaterial}
   */
  function depth(name) {
    const wind = name === 'Foliage' ? 'sway' : name === 'Cloth' ? 'flutter' : null
    if (!wind && name !== 'Matte') throw new Error(`materials.depth: no depth material for "${name}"`)
    let material = depthMaterials.get(name)
    if (!material) {
      material = wind
        ? patch(new THREE.MeshDepthMaterial({ name: `${name}Depth`, depthPacking: THREE.RGBADepthPacking }), { wind, fade: true })
        : patch(new THREE.MeshDepthMaterial({ name: `${name}Depth` }), { fade: true })
      depthMaterials.set(name, material)
    }
    return material
  }

  /**
   * @param {number} dirX wind direction, east component
   * @param {number} dirZ wind direction, south component
   * @param {number} strength 0 (still) to about 1 (strong breeze)
   */
  function setWind(dirX, dirZ, strength) {
    const length = Math.hypot(dirX, dirZ) || 1
    uniforms.uWind.value.set(dirX / length, dirZ / length, strength)
  }

  /**
   * Replace the image-based lighting of Gold, Glass and Screen. The map goes
   * on those materials only: as scene.environment it would also light every
   * Lambert surface and wash out the colour script.
   * @param {THREE.Texture} texture a PMREM texture; the previous one is disposed
   */
  function setEnvironment(texture) {
    const previous = api.env
    api.env = texture
    for (const name of REFLECTIVE) {
      // Glass keeps its own sky reflection once it has one.
      if (name === 'Glass' && skyEnv) continue
      const material = materials[name]
      // Only the first map changes the shader; a swap is a uniform update.
      if (!material.envMap) material.needsUpdate = true
      material.envMap = texture
    }
    if (previous && previous !== texture) previous.dispose()
  }

  // Wind sway and water ripples are decoration: held still for prefers-reduced-motion.
  const still = Boolean(ctx.config.reducedMotion)
  function update(dt, t) {
    if (!still) uniforms.uTime.value = t
  }

  function dispose() {
    offMood()
    offSky()
    clearTimeout(skyTimer)
    if (skyEnv) skyEnv.dispose()
    for (const material of Object.values(materials)) material.dispose()
    for (const material of depthMaterials.values()) material.dispose()
    screenOff.dispose()
    if (api.env) api.env.dispose()
  }

  // Glass reflects the painted sky dome rather than the studio room. A small PMREM of the dome
  // costs 6-9 ms to build, so it is rebuilt at most every few seconds while the mood moves.
  const SKY_REBUILD_MS = 4000
  let skyEnv = null
  let skyTimer = 0
  let skyBuilt = -Infinity
  function buildSkyEnvironment() {
    skyTimer = 0
    const dome = ctx.systems && ctx.systems.sky && ctx.systems.sky.dome
    if (!dome) {
      skyTimer = setTimeout(buildSkyEnvironment, 500)
      return
    }
    const scene = new THREE.Scene()
    const copy = new THREE.Mesh(dome.geometry, dome.material)
    copy.scale.setScalar(50)
    copy.frustumCulled = false
    scene.add(copy)
    const pmrem = new THREE.PMREMGenerator(ctx.renderer.instance)
    const target = pmrem.fromScene(scene, 0.02, 0.1, 200)
    pmrem.dispose()
    const glass = materials.Glass
    if (!glass.envMap) glass.needsUpdate = true
    glass.envMap = target.texture
    if (skyEnv) skyEnv.dispose()
    skyEnv = target
    skyBuilt = performance.now()
  }
  const offSky = ctx.events.on('mood:change', () => {
    if (!skyTimer) skyTimer = setTimeout(buildSkyEnvironment, Math.max(0, skyBuilt + SKY_REBUILD_MS - performance.now()))
  })

  const api = { get, has, names: MATERIAL_NAMES, uniforms, patch, tint, depth, setWind, setEnvironment, env: null, update, dispose, fadeSeconds: FADE_SECONDS }

  // Gold and Glass need something to reflect. A neutral studio room does until the sky can provide its own.
  const pmrem = new THREE.PMREMGenerator(ctx.renderer.instance)
  const room = new RoomEnvironment()
  setEnvironment(pmrem.fromScene(room, 0.04).texture)
  room.dispose()
  pmrem.dispose()

  return api
}
