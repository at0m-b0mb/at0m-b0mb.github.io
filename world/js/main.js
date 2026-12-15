/**
 * Boot sequence, system registry and test hooks.
 *
 * This file imports nothing heavy: three.js, Rapier and every system arrive
 * through import(), so the loader is on screen from the static HTML and shows
 * progress while they load.
 *
 * A system is a module with `export async function create(ctx)`. The api it
 * returns may have poll(dt) (top of the frame, before the fixed steps),
 * fixedUpdate(h), update(dt, t), lateUpdate(dt, t), resize(w, h, dpr),
 * setQuality(quality) and dispose(). A system that fails to load or to create
 * is recorded in window.__world.errors and skipped; one that throws three
 * times in a row inside a frame callback is switched off.
 */
import { createConfig, createMood, copyMood } from './config.js'
import { createEvents } from './core/events.js'
import { resolveView, roadPose, findSite } from './core/views.js'
import { loaderView } from './ui/loader.js'

/** Load order. Each system may rely on everything above it. */
const SYSTEMS = [
  ['events', './core/events.js'],
  ['config', './config.js'],
  ['renderer', './core/renderer.js'],
  ['loop', './core/loop.js'],
  ['quality', './core/quality.js'],
  ['materials', './core/materials.js'],
  ['assets', './core/assets.js'],
  ['input', './core/input.js'],
  ['physics', './core/physics.js'],
  ['layout', './world/layout.js'],
  ['route', './world/route.js'],
  ['terrain', './world/terrain.js'],
  ['packs', './world/packs.js'],
  ['sky', './world/sky.js'],
  ['lighting', './world/lighting.js'],
  ['water', './world/water.js'],
  ['vegetation', './world/vegetation.js'],
  ['props', './world/props.js'],
  ['countryside', './world/countryside.js'],
  ['landmarks', './world/landmarks.js'],
  ['blockout', './world/blockout.js'],
  ['pier', './world/pier.js'],
  ['plaza', './world/plaza.js'],
  ['bridge', './world/bridge.js'],
  ['tunnel', './world/tunnel.js'],
  ['stones', './world/stones.js'],
  ['court', './world/court.js'],
  ['home', './world/home.js'],
  ['towers', './world/towers.js'],
  ['vehicle', './world/vehicle.js'],
  ['garage', './world/garage.js'],
  ['camera', './world/camera.js'],
  ['onfoot', './world/onfoot.js'],
  ['zones', './world/zones.js'],
  ['chunks', './core/chunks.js'],
  ['life', './world/life.js'],
  ['motion', './world/motion-life.js'],
  ['secrets', './world/secrets.js'],
  ['coins', './world/coins.js'],
  ['effects', './world/effects.js'],
  ['post', './world/post.js'],
  ['audio', './audio/audio.js'],
  ['content', './ui/content.js'],
  ['hud', './ui/hud.js'],
  ['panels', './ui/panels.js'],
  ['map', './ui/map.js'],
  ['touch', './ui/touch.js'],
  ['loader', './ui/loader.js'],
  ['debug', './core/debug.js'],
]

const CORE = new Set(['events', 'config', 'renderer', 'loop', 'quality', 'materials', 'assets', 'input', 'physics', 'layout', 'route'])
/** Systems that are also a ctx member of the same name. */
const CTX_MEMBERS = new Set(['renderer', 'loop', 'quality', 'materials', 'assets', 'input', 'physics', 'layout', 'route', 'terrain', 'vehicle', 'camera', 'zones', 'chunks', 'audio'])
/** Interface systems, also reachable as ctx.ui.<name>. */
const UI_MEMBERS = new Set(['content', 'hud', 'panels', 'map', 'touch', 'loader'])
const FRAME_METHODS = ['poll', 'fixedUpdate', 'update', 'lateUpdate']

const MAX_THROWS = 3
const PREROLL_STEPS = 30
const COMPILE_TIMEOUT_MS = 8000
const SLOW_LOAD_MS = 20000
const RETRY_MS = 400
const BOOT_UNITS = 4 // three.js, Rapier, its wasm start-up, the first frame

/** Stands in when the site's ledger of hidden finds cannot be loaded. */
const NO_EGGS = Object.freeze({
  list: () => [],
  has: () => false,
  found: () => false,
  claim: async () => null,
  count: () => 0,
  total: () => 0,
  onChange: () => () => {},
})

const screen = loaderView()
const config = createConfig()
const flags = config.flags
const events = createEvents({ onError: (type, error) => record(`event:${type}`, error) })

const ctx = {
  THREE: null,
  RAPIER: null,
  config,
  events,
  renderer: null,
  loop: null,
  quality: null,
  materials: null,
  assets: null,
  input: null,
  physics: null,
  layout: null,
  terrain: null,
  mood: null,
  vehicle: null,
  camera: null,
  zones: null,
  ui: { root: document.getElementById('ui') },
  audio: null,
  eggs: NO_EGGS,
  systems: {},
  start,
}

const world = {
  ready: false,
  started: false,
  errors: [],
  /** name -> 'ok' | 'stub' | 'failed' | 'skipped' | 'disabled' */
  systems: {},
  ctx,
  stats,
  start,
  teleport,
  teleportS,
  setCamera,
  freeze,
  setQuality,
  setMood,
  step,
}
window.__world = world

const frame = { poll: [], fixedUpdate: [], update: [], lateUpdate: [] }
const progress = { done: 0, total: BOOT_UNITS }
events.on('assets:progress', detail => report(detail.label))
let startRequested = false
/** A named view to re-resolve on resize when no camera system holds it. */
let heldView = null

boot().catch(fail)

// ------------------------------------------------------------------- boot

async function boot() {
  if (!hasWebGL2()) {
    world.errors.push({ system: 'boot', message: 'WebGL 2 is not available', stack: '' })
    screen.fail(screen.copy.noWebGL)
    return
  }
  const slow = setTimeout(() => screen.slow(), SLOW_LOAD_MS)

  const names = SYSTEMS.filter(([name]) => isEnabled(name))
  progress.total += names.length
  // Everything is requested at once; creation below still happens in order.
  const pending = new Map(names.map(([name, path]) => [name, load(path).then(module => ({ module }), error => ({ error }))]))

  const [THREE, rapier] = await Promise.all([
    load('three').then(module => (advance('three.js'), module)),
    load('rapier').then(module => (advance('physics engine'), module)),
  ])
  ctx.THREE = THREE
  ctx.RAPIER = rapier.default
  await ctx.RAPIER.init()
  advance('physics engine')

  ctx.mood = createMood(THREE, flags.mood || undefined)
  ctx.eggs = await loadEggs()

  for (const [name] of SYSTEMS) {
    if (!pending.has(name)) {
      world.systems[name] = 'skipped'
      continue
    }
    const loaded = await pending.get(name)
    try {
      if (loaded.error) throw loaded.error
      if (typeof loaded.module.create !== 'function') throw new Error('the module exports no create(ctx)')
      register(name, (await loaded.module.create(ctx)) || {})
    } catch (error) {
      const entry = record(name, error)
      world.systems[name] = 'failed'
      if (CORE.has(name)) throw new Error(`core system "${name}" failed: ${entry.message}`, { cause: error })
    }
    advance(name)
  }

  wire()
  if (!ctx.systems.lighting) addIsolationLight()
  if (flags.cam) setCamera(flags.cam)
  await compile()

  ctx.loop.start({
    begin: dt => run(frame.poll, dt),
    fixed: h => run(frame.fixedUpdate, h),
    update: (dt, t) => run(frame.update, dt, t),
    late: (dt, t) => run(frame.lateUpdate, dt, t),
    render: () => ctx.renderer.render(),
  })
  // Let the suspension and loose props settle before anyone looks; this also draws the first frame.
  ctx.loop.step(PREROLL_STEPS)
  if (flags.freeze) ctx.loop.freeze(true)

  clearTimeout(slow)
  world.ready = true
  advance('ready')
  events.emit('ready')
  if (flags.autostart || startRequested || !ctx.systems.loader) start()
}

/** import() with one more try after a moment: a single dropped connection should not cost a system. */
function load(specifier) {
  return import(specifier).catch(() => new Promise(resolve => setTimeout(resolve, RETRY_MS)).then(() => import(specifier)))
}

function hasWebGL2() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return false
    const lose = gl.getExtension('WEBGL_lose_context')
    if (lose) lose.loseContext()
    return true
  } catch {
    return false
  }
}

/** ?only= names the non-core systems to load, ?skip= removes some, debug loads under ?debug only. */
function isEnabled(name) {
  if (CORE.has(name)) return true
  if (flags.skip.includes(name)) return false
  if (name === 'debug') return flags.debug
  if (name === 'post' && flags.nopost) return false
  return !flags.only || flags.only.includes(name)
}

async function loadEggs() {
  try {
    const module = await load('../../js/eggs.js')
    const eggs = module.eggs || module.default
    return eggs && typeof eggs.found === 'function' ? eggs : NO_EGGS
  } catch {
    return NO_EGGS
  }
}

function register(name, api) {
  ctx.systems[name] = api
  if (CTX_MEMBERS.has(name)) ctx[name] = api
  if (UI_MEMBERS.has(name)) ctx.ui[name] = api
  world.systems[name] = api.stub ? 'stub' : 'ok'
  const entry = { name, api, disabled: false }
  for (const method of FRAME_METHODS) {
    if (typeof api[method] === 'function') frame[method].push({ entry, method, throws: 0, reported: null })
  }
}

/** Fan resize and quality changes out to the systems that ask for them. */
function wire() {
  const each = (method, ...args) => {
    for (const name of Object.keys(ctx.systems)) {
      const api = ctx.systems[name]
      if (typeof api[method] !== 'function' || world.systems[name] === 'disabled') continue
      try {
        api[method](...args)
      } catch (error) {
        record(name, error, { phase: method })
      }
    }
  }
  ctx.renderer.onResize((w, h, dpr) => {
    each('resize', w, h, dpr)
    if (heldView && !ctx.camera) placeCamera(resolveView(ctx, heldView))
    events.emit('resize', { w, h, dpr })
  })
  ctx.quality.onChange(quality => each('setQuality', quality))
}

/** Without a lighting system (an isolation run with ?only=) the scene would be black. */
function addIsolationLight() {
  const { THREE, mood } = ctx
  const sun = new THREE.DirectionalLight()
  const fill = new THREE.HemisphereLight()
  const apply = () => {
    sun.color.copy(mood.sunColor)
    sun.intensity = mood.sunIntensity
    sun.position.copy(mood.sunDir).multiplyScalar(100)
    fill.color.copy(mood.skyZenith)
    fill.groundColor.copy(mood.groundBounce)
    fill.intensity = mood.ambientIntensity
  }
  apply()
  events.on('mood:change', apply)
  ctx.renderer.scene.add(sun, fill)
}

/** Compile every shader before the first frame, without blocking the page while the driver works. */
async function compile() {
  const { instance, scene, camera } = ctx.renderer
  try {
    await Promise.race([instance.compileAsync(scene, camera), new Promise(resolve => setTimeout(resolve, COMPILE_TIMEOUT_MS))])
  } catch (error) {
    record('compile', error)
  }
}

// --------------------------------------------------------------- frame run

function run(calls, a, b) {
  for (let i = 0; i < calls.length; i++) {
    const call = calls[i]
    if (call.entry.disabled) continue
    try {
      call.entry.api[call.method](a, b)
      call.throws = 0
    } catch (error) {
      onThrow(call, error)
    }
  }
}

function onThrow(call, error) {
  const name = call.entry.name
  call.throws++
  if (!call.reported) call.reported = record(name, error, { phase: call.method })
  if (call.throws < MAX_THROWS) return
  call.entry.disabled = true
  call.reported.disabled = true
  world.systems[name] = 'disabled'
  console.warn(`[world] "${name}" is switched off after ${MAX_THROWS} errors in a row in ${call.method}()`)
  events.emit('system:disabled', { name, phase: call.method })
}

// ---------------------------------------------------------------- reporting

function record(system, error, extra) {
  const entry = {
    system,
    message: String((error && error.message) || error),
    stack: error && error.stack ? String(error.stack) : '',
    ...extra,
  }
  world.errors.push(entry)
  console.error(`[world] ${system}:`, error)
  return entry
}

function fail(error) {
  record('boot', error)
  screen.fail(screen.copy.failed, String((error && error.message) || error))
}

/** One unit of boot work is done. 'progress' counts boot units and asset files together. */
function advance(label) {
  progress.done++
  report(label)
}

function report(label) {
  const assets = ctx.assets ? ctx.assets.progress : null
  const loaded = progress.done + (assets ? assets.loaded : 0)
  const total = progress.total + (assets ? assets.total : 0)
  screen.progress(loaded / total)
  events.emit('progress', { loaded, total, label })
}

// --------------------------------------------------------------- test hooks

/**
 * Pass the start gate. Before the world is ready the request is remembered.
 * @returns {boolean} true when this call started the world
 */
function start() {
  if (world.started) return false
  if (!world.ready) {
    startRequested = true
    return false
  }
  world.started = true
  if (ctx.input) ctx.input.setEnabled(true)
  events.emit('start')
  if (!ctx.systems.loader) screen.hide()
  return true
}

/** Frame, renderer and physics figures of the last drawn frame. */
function stats() {
  const loop = ctx.loop
  const info = ctx.renderer ? ctx.renderer.instance.info : null
  return {
    fps: loop ? loop.stats.fps : 0,
    frameMs: loop ? Math.round(loop.stats.frameMs * 100) / 100 : 0,
    worstMs: loop ? Math.round(loop.stats.worstMs * 100) / 100 : 0,
    drawCalls: info ? info.render.calls : 0,
    triangles: info ? info.render.triangles : 0,
    geometries: info ? info.memory.geometries : 0,
    textures: info ? info.memory.textures : 0,
    programs: info && info.programs ? info.programs.length : 0,
    bodies: ctx.physics ? ctx.physics.world.bodies.len() : 0,
    tier: ctx.quality ? ctx.quality.tier : null,
    dpr: ctx.renderer ? ctx.renderer.size.dpr : 0,
  }
}

/**
 * Put the vehicle on the ground at a point.
 * Also teleport('<site id or old alias>') for a site's arrival point, and
 * teleport({ s, offset, reverse }) for a place on the road (see teleportS).
 * @param {number} x
 * @param {number} z
 * @param {number} [headingDeg] 0 faces +Z (south), counter-clockwise seen from above
 */
function teleport(x, z, headingDeg = 0) {
  if (!ctx.vehicle) return false
  if (typeof x === 'string') {
    const site = findSite(ctx, x)
    return site ? ctx.vehicle.teleport({ site: site.id }) : false
  }
  if (x && typeof x === 'object') return teleportS(x.s, x.offset, x.reverse)
  ctx.vehicle.teleport({ x, z, heading: (headingDeg * Math.PI) / 180 })
  return true
}

/**
 * Put the vehicle on the road at s (metres from the courtyard gate), facing
 * the way of travel (or back towards Delhi with reverse).
 * @param {number} s
 * @param {number} [offset] metres right of the centre line (negative: left)
 * @param {boolean} [reverse]
 * @returns {boolean}
 */
function teleportS(s, offset = 0, reverse = false) {
  if (!ctx.vehicle) return false
  const pose = roadPose(ctx, s, offset, reverse)
  return pose ? ctx.vehicle.teleport({ x: pose.x, z: pose.z, heading: pose.heading }) : false
}

/**
 * Point the camera: 'chase' (the gameplay camera), 'top', 'overview', a site
 * id, or an explicit { position: [x, y, z], target: [x, y, z], fov? }.
 * @returns {boolean} false when the name is not a view
 */
function setCamera(view) {
  const rig = ctx.camera
  if (view === 'chase') {
    heldView = null
    if (rig) rig.setMode('follow', { seconds: 0 })
    return Boolean(rig)
  }
  const named = typeof view === 'string'
  const resolved = named ? resolveView(ctx, view) : view && view.position && view.target ? view : null
  if (!resolved) return false
  if (rig) {
    rig.setMode('cinematic', named ? { preset: view, seconds: 0 } : { position: resolved.position, target: resolved.target, fov: resolved.fov, seconds: 0 })
  } else {
    heldView = named ? view : null
    placeCamera(resolved)
  }
  return true
}

/** Without a camera system the view is applied to the camera directly. */
function placeCamera(view) {
  if (!view || !ctx.renderer) return
  const camera = ctx.renderer.camera
  camera.position.fromArray(view.position)
  camera.lookAt(view.target[0], view.target[1], view.target[2])
  // A view without a lens of its own gets the page's, not the one the previous view left behind.
  camera.fov = view.fov || ctx.renderer.fovForAspect(camera.aspect)
  camera.updateProjectionMatrix()
}

/** Hold the simulation still while the camera and the renderer keep running. */
function freeze(on = true) {
  if (ctx.loop) ctx.loop.freeze(on)
}

/** @param {'high'|'medium'|'low'|'auto'} tier */
function setQuality(tier) {
  if (ctx.quality) ctx.quality.set(tier)
}

/**
 * Switch the colour script. The sky system owns the moods once it exists;
 * until then lighting does, and without either the mood object is rewritten here.
 * @returns {boolean} false when the name is unknown
 */
function setMood(name, options) {
  const owner = [ctx.systems.sky, ctx.systems.lighting].find(api => api && !api.stub && typeof api.setMood === 'function')
  if (owner) return owner.setMood(name, options) !== false
  if (!ctx.mood || !copyMood(ctx.mood, name)) return false
  events.emit('mood:change', { name, mood: ctx.mood })
  return true
}

/** Advance the simulation by n fixed steps and draw; meant for use while frozen. */
function step(n = 1) {
  if (ctx.loop) ctx.loop.step(n)
}
