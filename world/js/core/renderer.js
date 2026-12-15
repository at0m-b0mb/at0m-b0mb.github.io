/**
 * WebGLRenderer, scene, camera, resize and the device-pixel-ratio policy.
 * `composer` stays null until post.js installs one; render() then uses it.
 *
 * Sizing: the canvas is laid out by CSS and never styled from here. Its
 * drawing buffer is CSS size x min(devicePixelRatio, tier cap), re-read on
 * every resize, on every change of the device pixel ratio (browser zoom, a
 * move to another screen) and whenever the tier changes. While the cap is not
 * in the way the buffer matches the device pixels exactly, also at fractional
 * zoom levels, so the picture is never resampled.
 */
import * as THREE from 'three'

const BASE_FOV = 42
const MIN_HORIZONTAL_FOV = 40
const MAX_FOV = 62
const NEAR = 0.5
const FAR = 1600
const INITIAL_DPR_CAP = 1.5

/**
 * Vertical field of view for a viewport: constant on landscape screens,
 * widened on portrait ones so the horizontal view does not collapse.
 * @param {number} aspect width / height
 * @param {number} [base] vertical fov in degrees on landscape screens
 */
export function fovForAspect(aspect, base = BASE_FOV) {
  const needed = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(MIN_HORIZONTAL_FOV / 2)) / aspect))
  return THREE.MathUtils.clamp(needed, base, Math.max(base, MAX_FOV))
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const canvas = document.getElementById('world')
  if (!canvas) throw new Error('renderer: <canvas id="world"> is missing')

  const instance = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  instance.outputColorSpace = THREE.SRGBColorSpace
  // Neutral keeps the painted vertex colours where ACES would shift and
  // desaturate them; it only rolls off the highlights.
  instance.toneMapping = THREE.NeutralToneMapping
  instance.toneMappingExposure = ctx.mood.exposure
  instance.shadowMap.enabled = true
  instance.shadowMap.type = THREE.PCFShadowMap
  // Counted per frame in render(), so shadow and post passes add up.
  instance.info.autoReset = false
  // Until a sky dome exists the background is the haze itself, so far land melts into it without an edge.
  instance.setClearColor(ctx.mood.fogColor)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, NEAR, FAR)
  camera.position.set(60, 70, 150)
  camera.lookAt(0, 0, 0)
  scene.add(camera)

  /** w, h: CSS pixels. dpr: the ratio in use. pixelWidth, pixelHeight: the drawing buffer. */
  const size = { w: 0, h: 0, dpr: 1, pixelWidth: 0, pixelHeight: 0 }
  const resizeListeners = new Set()
  /** The canvas box in device pixels as the browser reports it, when it does. */
  const deviceBox = { w: 0, h: 0 }
  let dprCap = INITIAL_DPR_CAP
  let dirty = true

  const api = {
    instance,
    scene,
    camera,
    canvas,
    size,
    composer: null,
    baseFov: BASE_FOV,
    fovForAspect: (aspect, base = api.baseFov) => fovForAspect(aspect, base),
    render,
    onResize,
    setQuality,
    dispose,
  }

  function applySize() {
    dirty = false
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (w === 0 || h === 0) {
      size.w = w
      size.h = h
      return
    }
    const device = window.devicePixelRatio || 1
    const dpr = Math.min(device, dprCap)
    let pixelWidth = Math.max(1, Math.round(w * dpr))
    let pixelHeight = Math.max(1, Math.round(h * dpr))
    // clientWidth is a rounded number of CSS pixels. Uncapped, the browser's own
    // device-pixel measurement is the truth, as long as it belongs to this layout.
    const fresh = Math.abs(deviceBox.w - w * device) <= device + 1 && Math.abs(deviceBox.h - h * device) <= device + 1
    if (dpr === device && fresh) {
      pixelWidth = deviceBox.w
      pixelHeight = deviceBox.h
    }
    if (w === size.w && h === size.h && dpr === size.dpr && pixelWidth === size.pixelWidth && pixelHeight === size.pixelHeight) return

    size.w = w
    size.h = h
    size.dpr = dpr
    size.pixelWidth = pixelWidth
    size.pixelHeight = pixelHeight
    instance.setPixelRatio(dpr)
    // three.js floors (size x ratio): a hundredth of a pixel on top keeps the product from landing just below the integer.
    instance.setSize((pixelWidth + 0.01) / dpr, (pixelHeight + 0.01) / dpr, false)
    camera.aspect = pixelWidth / pixelHeight
    camera.fov = fovForAspect(camera.aspect, api.baseFov)
    camera.updateProjectionMatrix()
    for (const fn of resizeListeners) fn(w, h, dpr)
  }

  function invalidate() {
    dirty = true
    // A stopped loop would leave the old frame stretched over the new size.
    if (ctx.loop && ctx.loop.paused && !document.hidden) render()
  }

  /** Draw one frame (through the composer when post.js installed one). Never draws at 0x0. */
  function render() {
    if (dirty) applySize()
    if (size.w === 0 || size.h === 0) return
    instance.info.reset()
    if (api.composer) api.composer.render(ctx.loop ? ctx.loop.dt : 0)
    else instance.render(scene, camera)
  }

  /**
   * Be told about viewport changes.
   * @param {(w: number, h: number, dpr: number) => void} fn CSS width and height, and the pixel ratio in use
   * @returns {() => void} unsubscribe
   */
  function onResize(fn) {
    resizeListeners.add(fn)
    return () => resizeListeners.delete(fn)
  }

  /** The tier decides the pixel-ratio cap. */
  function setQuality(quality) {
    dprCap = quality.settings.dprCap
    invalidate()
  }

  const observer = new ResizeObserver(entries => {
    const box = entries[entries.length - 1].devicePixelContentBoxSize
    if (box && box[0]) {
      deviceBox.w = box[0].inlineSize
      deviceBox.h = box[0].blockSize
    }
    dirty = true
    // Observers run after layout and before the paint: drawn here, the frame that shows the new
    // size already has a buffer of that size, and a resize or a zoom step never shows a stretched picture.
    if (ctx.loop && ctx.loop.frame > 0 && !document.hidden) render()
  })
  try {
    observer.observe(canvas, { box: 'device-pixel-content-box' })
  } catch {
    observer.observe(canvas)
  }
  window.addEventListener('resize', invalidate)
  window.addEventListener('orientationchange', invalidate)

  // devicePixelRatio changes when the page is zoomed or the window moves to another screen.
  let dprQuery = null
  function watchDpr() {
    if (dprQuery) dprQuery.removeEventListener('change', onDprChange)
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    dprQuery.addEventListener('change', onDprChange)
  }
  function onDprChange() {
    invalidate()
    watchDpr()
  }
  watchDpr()

  function onContextLost(event) {
    event.preventDefault()
    if (ctx.loop) ctx.loop.pause('context-lost')
  }
  function onContextRestored() {
    dirty = true
    if (ctx.loop) ctx.loop.resume('context-lost')
  }
  canvas.addEventListener('webglcontextlost', onContextLost)
  canvas.addEventListener('webglcontextrestored', onContextRestored)

  const offMood = ctx.events.on('mood:change', () => {
    instance.setClearColor(ctx.mood.fogColor)
    instance.toneMappingExposure = ctx.mood.exposure
  })

  function dispose() {
    offMood()
    observer.disconnect()
    window.removeEventListener('resize', invalidate)
    window.removeEventListener('orientationchange', invalidate)
    if (dprQuery) dprQuery.removeEventListener('change', onDprChange)
    canvas.removeEventListener('webglcontextlost', onContextLost)
    canvas.removeEventListener('webglcontextrestored', onContextRestored)
    instance.dispose()
  }

  applySize()
  return api
}
