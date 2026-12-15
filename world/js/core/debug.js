/**
 * Development tools, loaded under ?debug only: the frame budget read-out, a
 * control panel (quality, mood, time, camera views, physics wireframes, tuning
 * of the vehicle and of the camera rig, tone mapping) and a free camera.
 *
 * Other systems add their own controls by listening for 'debug:gui' { gui },
 * which is emitted once at the end of create(). This system is created last,
 * so every listener registered in a create() is in time. `gui` is the lil-gui
 * root: gui.addFolder('Water').add(params, 'foam', 0, 1)
 */
import * as THREE from 'three'
import GUI from 'three/addons/libs/lil-gui.module.min.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { MOODS } from '../config.js'
import { viewNames } from './views.js'

const BUDGET_INTERVAL = 0.25
const DEG = Math.PI / 180

const TONE_MAPPINGS = {
  Neutral: THREE.NeutralToneMapping,
  'ACES Filmic': THREE.ACESFilmicToneMapping,
  AgX: THREE.AgXToneMapping,
  None: THREE.NoToneMapping,
}

/** Vehicle values worth a slider: [key, min, max, step]. */
const VEHICLE_SLIDERS = [
  ['topSpeed', 6, 30, 0.5],
  ['boostSpeed', 6, 40, 0.5],
  ['acceleration', 2, 20, 0.5],
  ['boostAcceleration', 2, 25, 0.5],
  ['maxSteer', 0.2, 0.8, 0.01],
  ['lateralGrip', 3, 16, 0.5],
  ['steerRate', 0.5, 6, 0.1],
  ['grip', 0.6, 3, 0.05],
  ['rearGripOnHandbrake', 0.2, 1, 0.05],
  ['rideHeight', 0.45, 0.8, 0.01],
  ['suspensionStiffness', 10, 80, 1],
  ['suspensionCompression', 0.5, 8, 0.1],
  ['suspensionRelaxation', 0.5, 8, 0.1],
  ['suspensionTravel', 0.08, 0.4, 0.01],
  ['uprightStiffness', 0, 8000, 100],
  ['uprightDamping', 0, 2000, 20],
]

/** Camera rig values worth a slider: [key, min, max, step, shown in degrees]. */
const CAMERA_SLIDERS = [
  ['pitch', 10, 70, 1, true],
  ['distance', 5, 28, 0.5, false],
  ['focusHeight', 0, 3, 0.1, false],
  ['lookAheadSeconds', 0, 0.6, 0.02, false],
  ['followRate', 1, 10, 0.1, false],
  ['speedPullBack', 0, 5, 0.1, false],
  ['speedPitchDrop', 0, 15, 0.5, true],
  ['speedFov', 0, 12, 0.5, false],
  ['holdSeconds', 0, 8, 0.5, false],
]

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { renderer, loop, quality } = ctx
  const world = window.__world
  const root = ctx.ui.root

  // ------------------------------------------------------------ frame budget

  const budget = document.createElement('pre')
  budget.className = 'budget plate'
  budget.setAttribute('aria-hidden', 'true')
  root.append(budget)
  let sinceBudget = BUDGET_INTERVAL

  function writeBudget() {
    const info = renderer.instance.info.render
    const stats = loop.stats
    budget.textContent =
      `${String(stats.fps).padStart(3)} fps  ${stats.frameMs.toFixed(1).padStart(5)} ms  worst ${stats.worstMs.toFixed(1)}\n` +
      `${String(info.calls).padStart(3)} calls  ${(info.triangles / 1000).toFixed(1)}k triangles\n` +
      `${quality.tier}${quality.adaptive ? ' (auto)' : ''}  dpr ${renderer.size.dpr.toFixed(2)}  ${renderer.size.pixelWidth}x${renderer.size.pixelHeight}`
  }

  // ------------------------------------------------------------- free camera

  /** @type {OrbitControls|null} */
  let controls = null

  /**
   * Hand the camera to the mouse (drag orbits, right-drag pans, wheel dollies), or give it back to the rig.
   * @param {boolean} on
   */
  function setFreeCamera(on) {
    if (Boolean(on) === Boolean(controls)) return
    if (on) {
      if (ctx.camera) ctx.camera.setMode('free')
      controls = new OrbitControls(renderer.camera, renderer.canvas)
      if (ctx.camera) controls.target.copy(ctx.camera.focus)
      controls.enableDamping = true
      controls.maxPolarAngle = Math.PI * 0.495
      controls.update()
    } else {
      controls.dispose()
      controls = null
      if (ctx.camera && ctx.camera.mode === 'free') ctx.camera.setMode('follow')
    }
    state.freeCamera = Boolean(controls)
    freeToggle.updateDisplay()
  }

  // Someone else chose a view: let go.
  const offMode = ctx.events.on('camera:mode', ({ mode }) => {
    if (mode !== 'free') setFreeCamera(false)
  })

  // ------------------------------------------------------------------- panel

  const host = document.createElement('div')
  host.className = 'debug-panel'
  root.append(host)
  const gui = new GUI({ container: host, title: 'Debug' })

  const state = {
    quality: quality.adaptive ? 'auto' : quality.tier,
    mood: ctx.mood.name,
    frozen: loop.frozen,
    step: () => loop.step(1),
    wireframes: false,
    view: 'chase',
    freeCamera: false,
    toneMapping: Object.keys(TONE_MAPPINGS).find(name => TONE_MAPPINGS[name] === renderer.instance.toneMapping) || 'None',
    exposure: renderer.instance.toneMappingExposure,
  }

  const worldFolder = gui.addFolder('World')
  const qualityControl = worldFolder.add(state, 'quality', ['auto', 'high', 'medium', 'low']).onChange(tier => quality.set(tier))
  const moodControl = worldFolder.add(state, 'mood', Object.keys(MOODS)).onChange(name => world.setMood(name))
  worldFolder.add(state, 'frozen').name('freeze time').onChange(on => loop.freeze(on))
  worldFolder.add(state, 'step').name('step once (while frozen)')
  if (ctx.physics) worldFolder.add(state, 'wireframes').name('physics wireframes').onChange(on => ctx.physics.debug(on))

  const viewFolder = gui.addFolder('View')
  viewFolder.add(state, 'view', ['chase', ...viewNames(ctx)]).onChange(name => world.setCamera(name))
  const freeToggle = viewFolder.add(state, 'freeCamera').name('free camera').onChange(setFreeCamera)
  viewFolder
    .add(state, 'toneMapping', Object.keys(TONE_MAPPINGS))
    .name('tone mapping')
    .onChange(name => {
      renderer.instance.toneMapping = TONE_MAPPINGS[name]
    })
  const exposureControl = viewFolder.add(state, 'exposure', 0.4, 2, 0.01).onChange(value => {
    renderer.instance.toneMappingExposure = value
  })

  if (ctx.vehicle) {
    const folder = gui.addFolder('Vehicle').close()
    for (const [key, min, max, step] of VEHICLE_SLIDERS) folder.add(ctx.vehicle.tuning, key, min, max, step)
    folder.onChange(() => ctx.vehicle.apply())
    folder.add(ctx.vehicle, 'reset')
  }

  if (ctx.camera) {
    const folder = gui.addFolder('Camera rig').close()
    const tuning = ctx.camera.tuning
    for (const [key, min, max, step, degrees] of CAMERA_SLIDERS) {
      if (!degrees) {
        folder.add(tuning, key, min, max, step)
        continue
      }
      const proxy = { [key]: Math.round(tuning[key] / DEG) }
      folder.add(proxy, key, min, max, step).onChange(value => {
        tuning[key] = value * DEG
      })
    }
  }

  const offQuality = ctx.events.on('quality:change', () => {
    state.quality = quality.adaptive ? 'auto' : quality.tier
    qualityControl.updateDisplay()
  })
  const offMood = ctx.events.on('mood:change', () => {
    state.mood = ctx.mood.name
    state.exposure = renderer.instance.toneMappingExposure
    moodControl.updateDisplay()
    exposureControl.updateDisplay()
  })

  // ---------------------------------------------------------------- lifecycle

  // lateUpdate() also runs while time is frozen, so the read-out and the free camera stay live.
  function lateUpdate(dt) {
    if (controls) controls.update(dt)
    sinceBudget += dt
    if (sinceBudget < BUDGET_INTERVAL) return
    sinceBudget = 0
    writeBudget()
  }

  function dispose() {
    offMode()
    offQuality()
    offMood()
    if (controls) controls.dispose()
    if (ctx.physics) ctx.physics.debug(false)
    gui.destroy()
    host.remove()
    budget.remove()
  }

  writeBudget()
  ctx.events.emit('debug:gui', { gui })

  return { gui, setFreeCamera, lateUpdate, dispose }
}
