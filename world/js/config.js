/**
 * Constants, URL flags, the colour script and the seeded random source.
 * Its one import is the plan's alias table (layout.js, plain data): this
 * module loads before three.js does.
 */
import { resolveSiteId } from './world/layout.js'

/**
 * The world rectangle of WORLD-PLAN 2.1: X -1300..1600, Z -640..640 (the road
 * and everything modelled lie within 180 m of the spine; the rest is backdrop).
 * `size` is the larger side, kept for old readers; `testSize` is the side of
 * the old placeholder test ground (terrain.js) until the corridor terrain
 * replaces it. (Plan 7.2 says sizeX 2048, which cannot hold a road from
 * x -1000 to 1400; 2.1's 2,900 m is used.)
 */
export const WORLD = Object.freeze({
  sizeX: 2900,
  sizeZ: 1280,
  minX: -1300,
  maxX: 1600,
  minZ: -640,
  maxZ: 640,
  centerX: 150,
  centerZ: 0,
  size: 2900,
  testSize: 384,
  seaLevel: 0,
})

/**
 * Per-tier world settings (plan 4.1 and 7.2), merged into the tiers of
 * core/quality.js: drawDistance in metres (the haze finishes the edge),
 * lodScale multiplies the LOD switch distances (60 m and 160 m on high),
 * scatterDensity multiplies every scatter rule's density.
 */
export const QUALITY_SETTINGS = Object.freeze({
  high: Object.freeze({ drawDistance: 600, lodScale: 1, scatterDensity: 1.7 }),
  medium: Object.freeze({ drawDistance: 420, lodScale: 0.75, scatterDensity: 0.7 }),
  // low is the phone tier: measured 2026-12-13 at 310-345k triangles in the market and the Baltimore blocks at 300 / 0.6 / 0.45
  low: Object.freeze({ drawDistance: 260, lodScale: 0.5, scatterDensity: 0.4 }),
})

export const PHYSICS = Object.freeze({
  step: 1 / 60,
  maxSubSteps: 3,
  gravity: Object.freeze({ x: 0, y: -9.81, z: 0 }),
})

export const QUALITY_TIERS = Object.freeze(['low', 'medium', 'high'])

const DEFAULT_SEED = 20261

/**
 * Colour scripts. Colours are sRGB hex strings, `sunDir` points from the
 * ground towards the sun (normalised when a mood is instantiated).
 * `ambientIntensity` scales the hemisphere light and is optional (default 1).
 * `gradeGain` [r, g, b] and `gradeSaturation` are the post grade (optional,
 * default neutral). `delhi` and `baltimore` are the two ends of the drive's
 * blend (plan 3.2); `golden`, `noon` and `dusk` stay for presets and for the
 * glow and finale leans.
 */
export const MOODS = deepFreeze({
  // Dusty warm afternoon light over the Delhi lanes.
  delhi: {
    // The sun stands in the west, a little south: the plan's south-west sun left every face the road
    // looks at across the river (the Taj's river front) in its own shadow.
    sunDir: [-0.86, 0.4, 0.22],
    // Art pass 2026-12-13: the plan's haze (0.0034, #efd2ad) washed the Taj and far land to sepia;
    // a lighter, thinner, paler dust and a deeper zenith keep the colours clear (owner's note 3).
    sunColor: '#ffd09a',
    sunIntensity: 3.4,
    skyZenith: '#78a8d6',
    skyHorizon: '#f5e1c4',
    groundBounce: '#c9a476',
    fogColor: '#f3e6d2',
    fogDensity: 0.0017,
    exposure: 1.0,
    ambientIntensity: 1.45,
    gradeGain: [1.03, 1.0, 0.95],
    gradeSaturation: 1.03,
  },
  // Clearer, slightly cooler air over Baltimore; the fog stays a warm paper white.
  baltimore: {
    sunDir: [-0.8, 0.46, 0.34],
    sunColor: '#ffe0b8',
    sunIntensity: 3.5,
    skyZenith: '#5c9ddb',
    skyHorizon: '#f1e6d4',
    groundBounce: '#b99a7c',
    fogColor: '#efe6d8',
    fogDensity: 0.0014,
    exposure: 1.0,
    ambientIntensity: 1.4,
    gradeGain: [1.0, 1.0, 1.02],
    gradeSaturation: 1.0,
  },
  // The last hour before sunset: a low sun in the south-west.
  golden: {
    sunDir: [-0.62, 0.44, 0.65],
    sunColor: '#ffd3a1',
    sunIntensity: 3.6,
    skyZenith: '#7fb0dd',
    skyHorizon: '#f7dcbb',
    groundBounce: '#c9a878',
    fogColor: '#f4d8b8',
    fogDensity: 0.003,
    exposure: 1.0,
    ambientIntensity: 1.45,
  },
  noon: {
    sunDir: [-0.3, 0.9, 0.3],
    sunColor: '#fff4e2',
    sunIntensity: 3.3,
    skyZenith: '#74b3ea',
    skyHorizon: '#dcebf2',
    groundBounce: '#c9bc9c',
    fogColor: '#e2edf0',
    fogDensity: 0.0024,
    exposure: 1.0,
    ambientIntensity: 1.35,
  },
  dusk: {
    sunDir: [-0.76, 0.16, 0.63],
    sunColor: '#ff9f66',
    sunIntensity: 2.6,
    skyZenith: '#55669c',
    skyHorizon: '#f0a987',
    groundBounce: '#8f6a5a',
    fogColor: '#dfa48c',
    fogDensity: 0.0042,
    exposure: 1.05,
    ambientIntensity: 1.25,
  },
  // The digital world: night, an indigo sky, a cyan key light over gold bounce, low fog, lifted exposure.
  // Held by the key the coins give (world/coins.js); ?mood=digital also works for testing.
  digital: {
    sunDir: [-0.55, 0.38, 0.5],
    sunColor: '#74e6ff',
    sunIntensity: 2.6,
    skyZenith: '#120e3c',
    skyHorizon: '#3a3a8a',
    groundBounce: '#e0b04a',
    fogColor: '#1d1a52',
    fogDensity: 0.0009,
    exposure: 1.3,
    ambientIntensity: 1.5,
    gradeGain: [0.94, 1.0, 1.1],
    gradeSaturation: 1.12,
  },
})

/** The drive starts in Delhi. */
export const DEFAULT_MOOD = 'delhi'

/**
 * Build the frozen configuration for this page load.
 * @param {string} [search] query string, defaults to the page's
 */
export function createConfig(search = globalThis.location ? globalThis.location.search : '') {
  const flags = parseFlags(search)
  const reducedMotion =
    typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
  return deepFreeze({
    world: { ...WORLD },
    physics: { ...PHYSICS, gravity: { ...PHYSICS.gravity } },
    flags,
    seed: flags.seed,
    reducedMotion,
  })
}

/**
 * Parse the URL flags of the contract.
 *
 *   autostart, debug, freeze, nopost, mute   switches (present, or =1; =0 / =false / =off turn one off)
 *   quality=low|medium|high                  pins a tier
 *   mood=<name>                              a key of MOODS
 *   cam=<preset> | x,y,z,tx,ty,tz            a named view, or a position and a target
 *   at=x,z[,headingDeg] | <site id>          spawn override
 *   only=a,b  skip=a,b                       system selection
 *   seed=n                                   world seed
 *
 * @param {string} search
 */
export function parseFlags(search) {
  const params = new URLSearchParams(search)
  const on = name => params.has(name) && !['0', 'false', 'off'].includes(params.get(name))
  const list = name =>
    params.has(name)
      ? params
          .get(name)
          .split(',')
          .map(part => part.trim())
          .filter(Boolean)
      : null
  const numbers = name => {
    const parts = list(name)
    if (!parts || parts.length === 0) return null
    const values = parts.map(Number)
    return values.every(Number.isFinite) ? values : null
  }
  const word = name => (params.get(name) || '').trim() || null

  const quality = params.get('quality')
  const seed = Number.parseInt(params.get('seed'), 10)

  const camNumbers = numbers('cam')
  let cam = null
  if (camNumbers && camNumbers.length === 6) cam = { position: camNumbers.slice(0, 3), target: camNumbers.slice(3) }
  else if (!camNumbers) cam = word('cam')

  const atNumbers = numbers('at')
  let at = null
  if (atNumbers && atNumbers.length >= 2) at = { x: atNumbers[0], z: atNumbers[1], heading: ((atNumbers[2] || 0) * Math.PI) / 180 }
  // Old island ids (agora, pharos, ...) land on their new sites; unknown ids pass through unchanged.
  else if (!atNumbers && word('at')) at = { site: resolveSiteId(word('at')) || word('at') }

  return {
    autostart: on('autostart'),
    debug: on('debug'),
    freeze: on('freeze'),
    nopost: on('nopost'),
    mute: on('mute'),
    quality: QUALITY_TIERS.includes(quality) ? quality : null,
    mood: Object.hasOwn(MOODS, word('mood') || '') ? word('mood') : null,
    cam,
    at,
    only: list('only'),
    skip: list('skip') || [],
    seed: Number.isFinite(seed) ? seed >>> 0 : DEFAULT_SEED,
  }
}

/**
 * Instantiate a mood with three.js value types so systems can copy straight
 * into lights and uniforms.
 * @param {typeof import('three')} THREE
 * @param {string} [name]
 */
export function createMood(THREE, name = DEFAULT_MOOD) {
  const mood = {
    name,
    sunDir: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    sunIntensity: 1,
    skyZenith: new THREE.Color(),
    skyHorizon: new THREE.Color(),
    groundBounce: new THREE.Color(),
    fogColor: new THREE.Color(),
    fogDensity: 0,
    exposure: 1,
    ambientIntensity: 1,
    gradeGain: [1, 1, 1],
    gradeSaturation: 1,
  }
  return copyMood(mood, name) || copyMood(mood, DEFAULT_MOOD)
}

/**
 * Overwrite `mood` in place with a named entry of MOODS.
 * @returns the same object, or null when the name is unknown
 */
export function copyMood(mood, name) {
  if (!Object.hasOwn(MOODS, name)) return null
  const source = MOODS[name]
  mood.name = name
  mood.sunDir.fromArray(source.sunDir).normalize()
  mood.sunColor.set(source.sunColor)
  mood.sunIntensity = source.sunIntensity
  mood.skyZenith.set(source.skyZenith)
  mood.skyHorizon.set(source.skyHorizon)
  mood.groundBounce.set(source.groundBounce)
  mood.fogColor.set(source.fogColor)
  mood.fogDensity = source.fogDensity
  mood.exposure = source.exposure
  mood.ambientIntensity = source.ambientIntensity ?? 1
  const gain = source.gradeGain || [1, 1, 1]
  if (!Array.isArray(mood.gradeGain)) mood.gradeGain = [1, 1, 1]
  mood.gradeGain[0] = gain[0]
  mood.gradeGain[1] = gain[1]
  mood.gradeGain[2] = gain[2]
  mood.gradeSaturation = source.gradeSaturation ?? 1
  return mood
}

/**
 * Small deterministic generator (mulberry32). World generation must use this,
 * never Math.random.
 * @param {number} seed
 * @returns {() => number} uniform floats in [0, 1)
 */
export function createRng(seed) {
  let state = seed >>> 0
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Mix a label into a seed (FNV-1a), so every system draws from its own stream.
 * @param {number} seed
 * @param {string} label
 */
export function hashSeed(seed, label) {
  let hash = (2166136261 ^ seed) >>> 0
  for (let i = 0; i < label.length; i++) {
    hash ^= label.charCodeAt(i)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash
}

/** System entry point: the registry treats the configuration like any other system. */
export async function create(ctx) {
  return ctx.config
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}
