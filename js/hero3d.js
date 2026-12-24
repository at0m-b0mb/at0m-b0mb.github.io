// The hero's 3D laptop: a Blender-made MacBook Pro 14 (GLB, Draco) drawn with three.js.
// Loaded lazily by js/site.js when the hero is near the viewport, after first paint.
//
//   import('./hero3d.js').then(m => m.mountHero(document.getElementById('hero-laptop')))
//   resolves to a controller, or null when WebGL2 is missing or the model cannot be loaded
//   (the stand-in then stays, and js/site.js shows the still render instead).
//
// Model contract: metres at real scale, +Y up, front toward +Z, origin at the centre of the
// footprint on the desk. MacBook > Base, Keys, Trackpad, Lid (the hinge pivot; rotation.x =
// lid_open_sign * radians, 0 is closed) > LidShell, Bezel, Screen. The Screen material's
// emissive map is replaced by a CanvasTexture drawn by js/reel.js.
//
// Rules this file keeps
//   - nothing runs when nothing is visible: the loop stops off screen and in a hidden tab; its
//     on-screen state is seeded synchronously from the element's rect (an IntersectionObserver
//     alone can leave it paused forever; the last entry is the current one)
//   - nothing animates at rest: no idle drift. The frame loop runs only while something moves (the lid, a
//     drag, the spring back, the parallax settling, a lit key) or the screen script plays with the lid open;
//     the scene is drawn only on frames where something changed
//   - every easing uses the real frame delta, so it feels the same at 30, 60 and 120 Hz
//   - a drag eases toward the pointer, keeps its speed on release and a soft spring brings it home, with
//     no jump; arrow keys use the same path. The lid follows a quintic ease, and a reversal part-way
//     starts from the speed the lid already had
//   - pointer parallax pauses while the page is pinch-zoomed
//     (visualViewport.scale > 1.01: read each frame, never listened to) and under reduced motion, where
//     nothing eases, springs back or plays: a drag or a key moves the laptop directly
//   - devicePixelRatio is read again on every resize and every frame (browser zoom changes it)
//   - touch-action: pan-y on the canvas, so a vertical swipe scrolls the page; only horizontal
//     drags turn the laptop. No wheel or gesture listeners at all.
//
// Test hook: window.__hero = { ready, frames, running, lidDeg, setLid(deg, opts), pressKey(code), ... }

import { createReel } from './reel.js'

const MODEL_URL = new URL('../assets/models/macbook-pro-14.glb', import.meta.url).href
const KEYS_URL = new URL('../assets/models/macbook-pro-14.keys.json', import.meta.url).href
const DRACO_PATH = new URL('../vendor/three/addons/libs/draco/gltf/', import.meta.url).href

const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const smoother = t => t * t * t * (t * (t * 6 - 15) + 10) // quintic ease: no jerk at either end
/** Quintic ease from p0 to p1 that starts at speed m0 (per unit of t) and ends at rest. */
const hermite = (p0, m0, p1, t) => {
  const t2 = t * t
  const t3 = t2 * t
  return p0 * (1 - 10 * t3 + 15 * t3 * t - 6 * t3 * t2) + m0 * (t - 6 * t3 + 8 * t3 * t - 3 * t3 * t2) + p1 * (10 * t3 - 15 * t3 * t + 6 * t3 * t2)
}
const SPRING_K = 5.8 // soft pull toward rest
const SPRING_C = 4.3 // damping: about critical, so it settles without wobble
const YAW_SPAN = 1.0
const BASE_FOV = 27
/** Picture sharpness: capped (the canvas is larger than the box now) and lower under a finger. */
const pixelRatio = () => Math.min(window.devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 2.5 : 2)
const PITCH_MIN = -0.14
const PITCH_MAX = 0.2
const rad = d => (d * Math.PI) / 180

/** One WebGL2 context, created once and handed to the renderer (a second probe context costs a frame or two). */
function openContext(canvas) {
  try {
    return canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'high-performance' })
  } catch {
    return null
  }
}

/** Gives the main thread back, so no single piece of start-up work becomes a long task. */
const yieldTask = () => new Promise(resolve => (self.scheduler && scheduler.yield ? scheduler.yield().then(resolve) : setTimeout(resolve, 0)))

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const pinched = () => !!(window.visualViewport && window.visualViewport.scale > 1.01)

/** A soft elliptical contact shadow, drawn once into a small canvas. */
function shadowTexture(THREE) {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d')
  const grad = g.createRadialGradient(128, 128, 8, 128, 128, 126)
  grad.addColorStop(0, 'rgba(0,0,0,0.62)')
  grad.addColorStop(0.45, 'rgba(0,0,0,0.30)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 256, 256)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

let mounted = null

/**
 * @param {HTMLElement} box the reserved box (#hero-laptop); a canvas is appended to it
 * @returns {Promise<object|null>}
 */
export async function mountHero(box) {
  if (mounted) return mounted
  mounted = build(box).catch(err => {
    console.warn('[hero3d]', err)
    mounted = null
    return null
  })
  return mounted
}

async function build(box) {
  const hook = (window.__hero = window.__hero || {})
  Object.assign(hook, { ready: false, frames: 0, running: false, lidDeg: 0 })
  const marks = (hook.marks = [])
  const mark = n => marks.push([n, Math.round(performance.now())])
  mark('start')
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  const gl = openContext(canvas)
  if (!gl) return null
  await yieldTask()

  const THREE = await import('three')
  mark('three')
  const [{ GLTFLoader }, { DRACOLoader }, { RoomEnvironment }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/DRACOLoader.js'),
    import('three/addons/environments/RoomEnvironment.js'),
  ])

  mark('addons')
  // ---------------------------------------------------------------- renderer, scene, camera
  await yieldTask()
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: true })
  renderer.setClearColor(0x000000, 0)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.outputColorSpace = THREE.SRGBColorSpace

  const scene = new THREE.Scene()
  await yieldTask()
  const room = new RoomEnvironment()
  await yieldTask()
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(room, 0.04).texture
  room.dispose?.()
  pmrem.dispose()
  await yieldTask()

  const key = new THREE.DirectionalLight(0xfff3df, 1.1)
  key.position.set(-0.6, 1.2, 0.9)
  scene.add(key)
  const rim = new THREE.DirectionalLight(0xdfe8ff, 0.5)
  rim.position.set(0.9, 0.5, -0.8)
  scene.add(rim)

  const camera = new THREE.PerspectiveCamera(BASE_FOV, 4 / 3, 0.05, 6)
  const TARGET = new THREE.Vector3(0, 0.102, -0.012)
  const HALF_W = 0.172 // half the width and height of the box the framing keeps in view
  const HALF_H = 0.128

  const pivot = new THREE.Group() // yaw and pitch of the whole laptop
  scene.add(pivot)

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.46, 0.33),
    new THREE.MeshBasicMaterial({ map: shadowTexture(THREE), transparent: true, depthWrite: false, opacity: 0.5 }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.set(0, -0.0006, 0.004)
  pivot.add(shadow)

  // ---------------------------------------------------------------- the model
  const draco = new DRACOLoader()
  draco.setDecoderPath(DRACO_PATH)
  draco.setWorkerLimit(1)
  const loader = new GLTFLoader()
  loader.setDRACOLoader(draco)
  mark('renderer+env')
  await yieldTask()
  const gltf = await loader.loadAsync(MODEL_URL)
  mark('gltf')
  draco.dispose()
  const model = gltf.scene
  pivot.add(model)
  const root = model.getObjectByName('MacBook') || model
  const lid = root.getObjectByName('Lid')
  if (!lid) throw new Error('model has no Lid node')
  const meta = root.userData || {}
  const openSign = Number(meta.lid_open_sign) || -1
  const defaultOpen = Number(meta.lid_default_open_deg) || 110
  const maxOpen = Number(meta.lid_max_open_deg) || 135

  const mats = {}
  model.traverse(o => {
    if (o.isMesh) {
      o.frustumCulled = true
      const list = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of list) mats[m.name] = m
    }
  })

  // the screen: the reel's canvas as the emissive map
  // on a phone the whole laptop is about 330 px wide: the screen type is drawn larger there, so it can be read
  const small = matchMedia('(max-width: 40rem), (pointer: coarse)').matches
  const reel = createReel({ width: 2048, textScale: small ? 1.38 : 1 })
  const reelTex = new THREE.CanvasTexture(reel.canvas)
  reelTex.flipY = false
  reelTex.colorSpace = THREE.SRGBColorSpace
  reelTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  reelTex.generateMipmaps = true
  reelTex.minFilter = THREE.LinearMipmapLinearFilter
  if (mats.Screen) {
    mats.Screen.emissiveMap = reelTex
    mats.Screen.emissive.set(0xffffff)
    mats.Screen.emissiveIntensity = 1.2
    mats.Screen.toneMapped = false // the reel keeps the colours it was drawn in
    mats.Screen.needsUpdate = true
  }

  // the keyboard atlas becomes a canvas copy, so a pressed key can be lit
  let atlas = null
  if (mats.Keycap && mats.Keycap.map) mats.Keycap.map.anisotropy = renderer.capabilities.getMaxAnisotropy()
  if (mats.Keycap && mats.Keycap.emissiveMap && mats.Keycap.emissiveMap.image) {
    const src = mats.Keycap.emissiveMap
    const img = src.image
    const w = img.width || img.videoWidth
    const h = img.height || img.videoHeight
    if (w && h) {
      const cv = document.createElement('canvas')
      cv.width = w
      cv.height = h
      const cx = cv.getContext('2d')
      cx.drawImage(img, 0, 0)
      const orig = document.createElement('canvas') // our own copy of the original, for restoring a key
      orig.width = w
      orig.height = h
      orig.getContext('2d').drawImage(cv, 0, 0)
      const tex = new THREE.CanvasTexture(cv)
      tex.flipY = false
      tex.colorSpace = src.colorSpace
      tex.wrapS = src.wrapS
      tex.wrapT = src.wrapT
      tex.anisotropy = Math.max(src.anisotropy, renderer.capabilities.getMaxAnisotropy())
      mats.Keycap.emissiveMap = tex
      mats.Keycap.needsUpdate = true
      atlas = { cv, cx, orig, w, h, tex }
    }
  }

  mark('reel')
  await yieldTask()
  // ---------------------------------------------------------------- theme: silver by day, space black by night
  const root_el = document.documentElement
  function applyTheme() {
    const css = getComputedStyle(root_el)
    const hex = (css.getPropertyValue('--metal-hex') || '#c9c8c4').trim() || '#c9c8c4'
    const dark = (window.kpTheme ? window.kpTheme.resolved() : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') === 'dark'
    if (mats.Aluminium) mats.Aluminium.color.set(hex)
    if (mats.Trackpad) mats.Trackpad.color.set(hex).multiplyScalar(dark ? 1.04 : 1)
    if (mats.SpeakerGrille) mats.SpeakerGrille.color.set(hex)
    renderer.toneMappingExposure = dark ? 1.05 : 0.95
    shadow.material.opacity = dark ? 0.0 : 0.42
    key.intensity = dark ? 1.25 : 1.0
    state.dirty = true
    ensure()
  }

  // ---------------------------------------------------------------- state
  const state = {
    rest: { yaw: -0.34, pitch: 0 },
    yaw: -0.34, pitch: 0, yawV: 0, pitchV: 0,
    goal: { yaw: -0.34, pitch: 0 }, // where the pointer or keys hold it; the laptop eases toward this
    dragging: false, keyUntil: 0, releasedAt: 0, spin: null,
    par: { x: 0, y: 0 }, parT: { x: 0, y: 0 },
    hover: false, focused: false,
    visible: false, live: false, dirty: true, introDone: false, // live: set once the first frame is on screen
    lid: { deg: 0, vel: 0, from: 0, v0: 0, to: 0, t0: 0, dur: 0, delay: 0, active: false },
    lit: new Map(), keys: new Map(),
  }
  const hint = document.getElementById('hero-hint')

  // ---------------------------------------------------------------- lid
  function applyLid(deg) {
    state.lid.deg = deg
    lid.rotation.x = openSign * rad(deg)
    hook.lidDeg = Math.round(deg * 10) / 10
    state.dirty = true
  }

  function startLid(to, dur, delay, now) {
    const L = state.lid
    L.v0 = L.active ? L.vel : 0
    L.from = L.deg
    L.to = to
    L.t0 = now
    L.dur = dur
    L.delay = delay
    L.active = true
  }

  function setLid(deg, { animate = true, duration = 1200 } = {}) {
    const to = clamp(Number(deg) || 0, 0, maxOpen)
    hook.lidTarget = to
    const L = state.lid
    if (!animate || reducedMotion()) {
      L.active = false
      L.vel = 0
      applyLid(to)
    } else {
      // a short way takes less time; a reversal part-way carries on from the speed the lid has
      startLid(to, duration * clamp(Math.abs(to - L.deg) / defaultOpen, 0.45, 1), 0, performance.now())
    }
    document.dispatchEvent(new CustomEvent('hero:lid', { detail: { deg: to, closed: to < 5 } }))
    ensure()
    return to
  }
  const lidClosed = () => (hook.lidTarget ?? state.lid.deg) < 5
  const toggleLid = () => setLid(lidClosed() ? defaultOpen : 0, { duration: lidClosed() ? 1100 : 800 })
  applyLid(0)
  hook.lidTarget = 0

  // ---------------------------------------------------------------- size and framing
  let dpr = 0
  function resize() {
    // The picture is drawn on a canvas larger than the box (OVERSCAN, set in the CSS), so a turned or opened
    // laptop is never cut by an edge; the framing below still fits the BOX, and the wider view only adds margin.
    const bw = Math.max(1, Math.round(box.clientWidth))
    const bh = Math.max(1, Math.round(box.clientHeight))
    const w = Math.max(1, Math.round(canvas.clientWidth || bw))
    const h = Math.max(1, Math.round(canvas.clientHeight || bh))
    dpr = pixelRatio() // read again every time: browser zoom changes it
    renderer.setPixelRatio(dpr)
    renderer.setSize(w, h, false)
    const vf = rad(BASE_FOV)
    const boxAspect = bw / bh
    const hf = 2 * Math.atan(Math.tan(vf / 2) * boxAspect)
    // frame a box about the open laptop (half width, half height), not a loose sphere
    const dist = Math.max(HALF_H / Math.tan(vf / 2), HALF_W / Math.tan(hf / 2)) + 0.19
    // the canvas is taller than the box by h / bh: widen the field of view by the same ratio, so the laptop keeps its size
    camera.fov = (2 * Math.atan(Math.tan(vf / 2) * (h / bh)) * 180) / Math.PI
    camera.aspect = w / h
    const elev = 0.2
    camera.position.set(TARGET.x, TARGET.y + dist * Math.sin(elev), TARGET.z + dist * Math.cos(elev))
    camera.lookAt(TARGET)
    camera.updateProjectionMatrix()
    state.dirty = true
  }

  // ---------------------------------------------------------------- keys on the keyboard
  async function loadKeys() {
    try {
      const resp = await fetch(KEYS_URL)
      if (!resp.ok) return 0
      const list = await resp.json()
      if (Array.isArray(list)) for (const k of list) if (k && k.code && Array.isArray(k.uv)) state.keys.set(k.code, k)
    } catch {
      // no keys file: the keyboard simply does not light
    }
    hook.keys = state.keys.size
    return state.keys.size
  }
  function paintKey(k, on) {
    if (!atlas) return
    const [u0, v0, u1, v1] = k.uv
    const x = Math.floor(u0 * atlas.w) - 1
    const y = Math.floor(v0 * atlas.h) - 1
    const w = Math.ceil((u1 - u0) * atlas.w) + 2
    const h = Math.ceil((v1 - v0) * atlas.h) + 2
    const cx = atlas.cx
    cx.save()
    cx.beginPath()
    cx.rect(x, y, w, h)
    cx.clip()
    cx.globalCompositeOperation = 'source-over'
    cx.drawImage(atlas.orig, 0, 0) // restore the original under the rectangle
    if (on) {
      cx.globalCompositeOperation = 'lighter'
      cx.fillStyle = 'rgba(217,181,78,0.85)'
      cx.fillRect(x, y, w, h)
    }
    cx.restore()
    atlas.tex.needsUpdate = true
    state.dirty = true
  }
  function pressKey(code) {
    const k = state.keys.get(code)
    if (!k || !atlas) return false
    paintKey(k, true)
    state.lit.set(code, performance.now() + 170)
    ensure()
    return true
  }
  function releaseExpired(now) {
    for (const [code, until] of state.lit) {
      if (now >= until) {
        state.lit.delete(code)
        const k = state.keys.get(code)
        if (k) paintKey(k, false)
      }
    }
  }
  reel.onType = ch => {
    // the script's own typing lights the keys too
    const code = /[a-z]/i.test(ch) ? 'Key' + ch.toUpperCase() : /[0-9]/.test(ch) ? 'Digit' + ch : ch === ' ' ? 'Space' : null
    if (code && atlas && state.keys.size) pressKey(code)
  }
  reel.onFonts = () => {
    // a web font landed after the screen's still was drawn (reduced motion draws it once): draw it again
    state.snapped = false
    ensure()
  }

  // ---------------------------------------------------------------- the frame
  let raf = 0
  let last = 0
  // True while a frame is being drawn. Something inside the frame (the screen script typing a key) can ask
  // for another frame; the loop already decides that at its end, so ensure() must not start a second chain.
  // Without this every typed character added a requestAnimationFrame chain, and the laptop was drawn
  // hundreds of times a frame.
  let inFrame = false
  const needsLoop = () => state.live && state.visible && !document.hidden

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    let moved = state.dirty
    if (pixelRatio() !== dpr) resize()
    const rm = reducedMotion()
    const still = rm || pinched() // pinch-zoomed or reduced motion: no parallax

    // first reveal: the lid opens
    if (!state.introDone) {
      state.introDone = true
      if (rm) {
        applyLid(defaultOpen)
        hook.lidTarget = defaultOpen
      }
      else if (!hook.hold) {
        startLid(defaultOpen, 1900, 380, now)
        hook.lidTarget = defaultOpen
        document.dispatchEvent(new CustomEvent('hero:lid', { detail: { deg: defaultOpen, closed: false } }))
      }
    }
    const L = state.lid
    if (L.active) {
      const k = clamp((now - L.t0 - L.delay) / L.dur, 0, 1)
      const before = L.deg
      applyLid(clamp(hermite(L.from, L.v0 * (L.dur / 1000), L.to, k), 0, maxOpen))
      L.vel = dt > 0 ? (L.deg - before) / dt : 0
      if (k >= 1) {
        L.active = false
        L.vel = 0
        applyLid(L.to)
      }
      moved = true
    }

    // turning: ease toward the pointer or keys, keep the speed on release, then a soft spring home
    let spinOff = 0
    if (state.spin) {
      const k = clamp((now - state.spin.t0) / state.spin.dur, 0, 1)
      spinOff = smoother(k) * Math.PI * 2
      if (k >= 1) state.spin = null
      moved = true
    }
    const G = state.goal
    if (state.dragging || now < state.keyUntil) {
      const a = rm ? 1 : 1 - Math.exp(-dt * 22)
      const y0 = state.yaw
      const p0 = state.pitch
      state.yaw += (G.yaw - state.yaw) * a
      state.pitch += (G.pitch - state.pitch) * a
      if (rm || dt <= 0) {
        state.yawV = 0
        state.pitchV = 0
      } else {
        const b = 1 - Math.exp(-dt * 25) // the speed it will carry on release, smoothed
        state.yawV += ((state.yaw - y0) / dt - state.yawV) * b
        state.pitchV += ((state.pitch - p0) / dt - state.pitchV) * b
      }
      moved = true
    } else if (!rm && turning()) {
      // inertia, then the spring takes over gradually (no jump when the pointer lets go)
      const pull = smoother(clamp((now - state.releasedAt - 450) / 900, 0, 1))
      const steps = Math.max(1, Math.ceil(dt * 120))
      const h = dt / steps
      for (let i = 0; i < steps; i++) {
        state.yawV += (-pull * SPRING_K * (state.yaw - state.rest.yaw) - SPRING_C * state.yawV) * h
        state.pitchV += (-pull * SPRING_K * (state.pitch - state.rest.pitch) - SPRING_C * state.pitchV) * h
        state.yaw += state.yawV * h
        state.pitch += state.pitchV * h
      }
      state.yaw = clamp(state.yaw, state.rest.yaw - YAW_SPAN, state.rest.yaw + YAW_SPAN)
      state.pitch = clamp(state.pitch, PITCH_MIN, PITCH_MAX)
      if (pull >= 1 && Math.abs(state.yaw - state.rest.yaw) < 3e-4 && Math.abs(state.pitch - state.rest.pitch) < 3e-4 && Math.abs(state.yawV) < 2e-3 && Math.abs(state.pitchV) < 2e-3) {
        state.yaw = state.rest.yaw
        state.pitch = state.rest.pitch
        state.yawV = 0
        state.pitchV = 0
      }
      moved = true
    }
    if (!still && !state.dragging) {
      const a = 1 - Math.exp(-dt * 6)
      if (parMoving()) {
        state.par.x += (state.parT.x - state.par.x) * a
        state.par.y += (state.parT.y - state.par.y) * a
        if (!parMoving()) {
          state.par.x = state.parT.x
          state.par.y = state.parT.y
        }
        moved = true
      }
    }
    pivot.rotation.y = state.yaw + state.par.x * 0.07 + spinOff
    pivot.rotation.x = state.pitch + state.par.y * 0.03

    // the screen: redrawn at a modest rate, and only while the lid shows it
    if (state.lid.deg > 8) {
      let changed = false
      if (rm) {
        if (!state.snapped) {
          reel.snapshot(0)
          state.snapped = true
          changed = true
        }
      } else if (!state.dragging && !state.lid.active && !(now < state.releasedAt + 700) && !state.spin) changed = reel.update(now) // the screen waits while the laptop is turned or the lid moves: no texture upload mid-motion
      if (changed) {
        reelTex.needsUpdate = true
        moved = true
      }
    }
    if (state.lit.size) moved = true
    releaseExpired(now)

    if (moved) {
      renderer.render(scene, camera)
      hook.frames++
    }
    state.dirty = false
  }

  const parMoving = () => Math.abs(state.parT.x - state.par.x) > 5e-4 || Math.abs(state.parT.y - state.par.y) > 5e-4
  /** Away from rest, or still carrying speed. */
  const turning = () =>
    Math.abs(state.yaw - state.rest.yaw) > 3e-4 || Math.abs(state.pitch - state.rest.pitch) > 3e-4 || Math.abs(state.yawV) > 2e-3 || Math.abs(state.pitchV) > 2e-3

  /** Another frame is wanted only while something moves; a laptop at rest draws nothing. */
  function busy() {
    const rm = reducedMotion()
    return (
      state.lid.active ||
      state.dragging ||
      !!state.spin ||
      state.lit.size > 0 ||
      state.dirty ||
      performance.now() < state.keyUntil ||
      (!rm && (turning() || (!pinched() && parMoving()) || state.lid.deg > 8)) // the last: the screen script plays with the lid open
    )
  }

  function loop(now) {
    raf = 0
    if (!needsLoop()) {
      hook.running = false
      return
    }
    inFrame = true
    try {
      frame(now)
    } finally {
      inFrame = false
    }
    if (busy()) raf = requestAnimationFrame(loop)
    else hook.running = false
  }

  function ensure() {
    if (raf || inFrame || !needsLoop()) return
    hook.running = true
    last = performance.now()
    raf = requestAnimationFrame(loop)
  }

  // ---------------------------------------------------------------- visibility: seeded from the rect, then observed
  function seedVisible() {
    const r = box.getBoundingClientRect()
    state.visible = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth
  }
  seedVisible()
  const io = new IntersectionObserver(entries => {
    const e = entries[entries.length - 1] // the newest entry is the current state
    state.visible = !!e && e.isIntersecting
    if (state.visible) ensure()
    else hook.running = false
  })
  io.observe(box)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) ensure()
  })

  const ro = new ResizeObserver(() => {
    resize()
    ensure()
  })
  ro.observe(box)
  window.addEventListener('resize', () => {
    resize()
    ensure()
  })

  // ---------------------------------------------------------------- pointer: drag, parallax, double tap
  let dragX = 0
  let dragY = 0
  let lastTap = 0
  let tapX = 0
  let tapY = 0
  box.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    state.dragging = true
    state.yawV = 0
    state.pitchV = 0
    state.goal.yaw = state.yaw
    state.goal.pitch = state.pitch
    dragX = e.clientX
    dragY = e.clientY
    try {
      box.setPointerCapture(e.pointerId)
    } catch {
      // not capturable: the drag still works while the pointer is over the canvas
    }
    if (e.pointerType === 'mouse') box.focus({ preventScroll: true })
    ensure()
  })
  box.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') {
      const r = box.getBoundingClientRect()
      state.parT.x = clamp(((e.clientX - r.left) / r.width) * 2 - 1, -1, 1)
      state.parT.y = clamp(((e.clientY - r.top) / r.height) * 2 - 1, -1, 1)
      if (!state.dragging) ensure()
    }
    if (!state.dragging) return
    const dx = e.clientX - dragX
    const dy = e.clientY - dragY
    dragX = e.clientX
    dragY = e.clientY
    // under a finger: a swipe across the whole picture is the whole turn, and it softens near the end
    let turn = dx * 0.0085
    if (e.pointerType === 'touch') {
      const away = (state.goal.yaw - state.rest.yaw) * Math.sign(dx) / YAW_SPAN
      turn = dx * ((2.2 * YAW_SPAN) / Math.max(1, box.clientWidth)) * clamp((1 - away) * 2.5, 0.08, 1)
    }
    state.goal.yaw = clamp(state.goal.yaw + turn, state.rest.yaw - YAW_SPAN, state.rest.yaw + YAW_SPAN)
    if (e.pointerType === 'mouse') state.goal.pitch = clamp(state.goal.pitch + dy * 0.004, PITCH_MIN, PITCH_MAX)
    state.dirty = true
    ensure()
  })
  const endDrag = e => {
    if (!state.dragging) return
    state.dragging = false
    state.releasedAt = performance.now()
    if (reducedMotion()) {
      state.yawV = 0
      state.pitchV = 0
    }
    // a touch double tap closes or opens the lid (a mouse uses dblclick)
    if (e && e.type === 'pointerup' && e.pointerType === 'touch') {
      const now = performance.now()
      if (now - lastTap < 380 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 32) {
        lastTap = 0
        toggleLid()
      } else {
        lastTap = now
        tapX = e.clientX
        tapY = e.clientY
      }
    }
    ensure()
  }
  box.addEventListener('pointerup', endDrag)
  box.addEventListener('pointercancel', endDrag)
  box.addEventListener('dblclick', toggleLid)
  box.addEventListener('pointerenter', e => {
    if (e.pointerType === 'mouse') state.hover = true
  })
  box.addEventListener('pointerleave', () => {
    state.hover = false
    state.parT.x = 0
    state.parT.y = 0
    ensure()
  })
  // the keyboard marker (a short rule under the laptop, css) shows for keys only, never after a click or a touch
  box.addEventListener('keydown', () => (box.dataset.kb = '1'))
  // A Tab onto the box is a key too, but its keydown lands on the element before, so a focus that follows a key
  // sets the marker as well. The last input decides, not :focus-visible: a mouse press focuses the box from script
  // (pointerdown above), and Chrome counts that focus as :focus-visible too.
  let byKey = false
  document.addEventListener('keydown', () => (byKey = true), true)
  document.addEventListener('pointerdown', () => (byKey = false), true)
  box.addEventListener('focus', () => {
    if (byKey) box.dataset.kb = '1'
  })
  box.addEventListener('pointerdown', () => delete box.dataset.kb, true)
  box.addEventListener('blur', () => delete box.dataset.kb)
  box.addEventListener('focus', () => (state.focused = true))
  box.addEventListener('blur', () => (state.focused = false))

  // ---------------------------------------------------------------- keyboard
  /** A step from the keys (or the test hook): same easing and the same spring home as a drag. */
  function nudge(dyaw, dpitch = 0) {
    const now = performance.now()
    if (!state.dragging && now >= state.keyUntil) {
      state.goal.yaw = state.yaw
      state.goal.pitch = state.pitch
      state.yawV = 0
      state.pitchV = 0
    }
    state.goal.yaw = clamp(state.goal.yaw + dyaw, state.rest.yaw - YAW_SPAN, state.rest.yaw + YAW_SPAN)
    state.goal.pitch = clamp(state.goal.pitch + dpitch, PITCH_MIN, PITCH_MAX)
    state.keyUntil = now + 260
    state.releasedAt = state.keyUntil
    ensure()
  }

  const isField = t => t instanceof Element && (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null)
  let runner = null
  const run = async line => {
    runner = runner || (await import('./terminal.js'))
    return runner.execute(line)
  }
  reel.setRunner(run)

  document.addEventListener(
    'keydown',
    e => {
      if (!state.live || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      const own = document.activeElement === box
      if (!own && !state.hover) return
      if (!own && isField(e.target)) return
      if (document.querySelector('dialog[open]')) return // a dialog has the keyboard
      const code = e.code
      const k = e.key
      if (own && (k === 'ArrowLeft' || k === 'ArrowRight')) {
        nudge(k === 'ArrowLeft' ? -0.12 : 0.12, 0)
        e.preventDefault()
        return
      }
      if (own && (k === 'l' || k === 'L') && !reel.live) {
        toggleLid()
        e.preventDefault()
        return
      }
      if (k === 'Escape') {
        if (reel.live) reel.restart()
        return
      }
      const printable = k.length === 1
      if (!printable && k !== 'Backspace' && k !== 'Enter') return
      if (state.lid.deg < 8) return // a closed laptop does not hear you
      pressKey(code)
      if (printable) {
        if (k === ' ' && !reel.live) return // Space keeps scrolling the page until a command is being typed
        if (reel.type(k)) {
          e.stopPropagation()
          if (own) e.preventDefault()
        }
      } else if (k === 'Backspace') {
        if (reel.backspace()) {
          e.stopPropagation()
          if (own) e.preventDefault()
        }
      } else if (k === 'Enter' && reel.live) {
        reel.enter().then(() => ensure())
        e.stopPropagation()
        if (own) e.preventDefault()
      }
      state.dirty = true
      ensure()
    },
    true,
  )

  // ---------------------------------------------------------------- context loss
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault()
    state.live = false
    hook.running = false
    box.dataset.state = box.querySelector('.poster') ? 'poster' : 'standin'
  })
  canvas.addEventListener('webglcontextrestored', () => {
    state.live = true
    reelTex.needsUpdate = true
    box.dataset.state = 'live'
    state.dirty = true
    ensure()
  })

  // ---------------------------------------------------------------- go
  box.setAttribute('tabindex', '0')
  box.setAttribute('role', 'group')
  box.setAttribute('aria-label', 'Interactive 3D MacBook Pro. Drag or use the arrow keys to turn it, press L to close or open the lid, or type to use its terminal.')
  box.append(canvas)
  resize()
  applyTheme()
  document.addEventListener('theme:change', applyTheme)
  reel.update(performance.now())
  reelTex.needsUpdate = true
  state.dirty = true
  await yieldTask()
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera) // shaders compile off the main thread
  // upload each texture in a task of its own, so the first frame is not one long one
  const seen = new Set()
  for (const m of Object.values(mats)) {
    for (const slot of ['map', 'emissiveMap', 'metalnessMap', 'roughnessMap', 'normalMap', 'aoMap']) {
      const t = m[slot]
      if (t && !seen.has(t)) {
        seen.add(t)
        renderer.initTexture(t)
        await yieldTask()
      }
    }
  }
  renderer.render(scene, camera) // one frame before the canvas is shown, so it never appears empty
  hook.frames++
  mark('first frame')
  state.live = true
  box.dataset.state = 'live'
  if (hint) {
    if (matchMedia('(pointer: coarse)').matches) hint.textContent = 'Drag to turn it; double-tap to close the lid.'
    hint.hidden = false
  }

  const controller = {
    box, canvas, reel, renderer, scene, camera, model,
    setLid, toggleLid, pressKey,
    open: () => setLid(defaultOpen, { duration: 1500 }),
    close: () => setLid(0, { duration: 800 }),
    spin() {
      if (reducedMotion()) return false
      state.spin = { t0: performance.now(), dur: 1500 }
      ensure()
      return true
    },
    type: ch => reel.type(ch),
    get capturing() {
      return state.hover || document.activeElement === box
    },
  }
  Object.assign(hook, {
    ready: true,
    running: false,
    setLid,
    toggleLid,
    pressKey,
    spin: controller.spin,
    open: controller.open,
    close: controller.close,
    controller,
    reel,
    drag: nudge,
  })
  // live values are accessors (Object.assign would copy a snapshot)
  Object.defineProperties(hook, {
    yaw: { configurable: true, get: () => state.yaw },
    visible: { configurable: true, get: () => state.visible },
    capturing: { configurable: true, get: () => controller.capturing },
    lidMax: { configurable: true, get: () => maxOpen },
  })
  document.dispatchEvent(new CustomEvent('hero:ready', { detail: { controller } }))
  loadKeys().then(n => {
    if (n) document.dispatchEvent(new CustomEvent('hero:keys', { detail: { count: n } }))
  })
  ensure()
  return controller
}
