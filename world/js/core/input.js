/**
 * One action state from keyboard, gamepad, pointer and fed sources (touch UI).
 *
 * main.js calls poll() at the top of every frame, before the fixed steps, so
 * physics always sees this frame's input. Edge actions (interact, reset, map,
 * pause) are true for exactly one frame: read them in update(), not in
 * fixedUpdate().
 *
 * steer is -1 (left) to +1 (right). lookX / lookY are this frame's drag in
 * fractions of the viewport height. zoom is this frame's wheel or pinch
 * amount, positive zooms out: one unit is one wheel notch, and
 * ZOOM_UNITS_PER_DOUBLING units stand for a factor of two (a pinch that
 * doubles the distance between two fingers yields minus that many).
 *
 * Gestures on the canvas belong to the world: drag orbits, wheel and pinch
 * zoom the camera, and the page does not zoom. The one exception keeps a
 * visitor from getting stuck: while the page itself is pinch-zoomed (it can be,
 * from the loader or the interface), wheel and touch gestures on the canvas go
 * back to the browser until the page is at its normal scale again.
 */

export const ZOOM_UNITS_PER_DOUBLING = 5

const HELD_KEYS = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'brake',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
}
const EDGE_KEYS = { KeyE: 'interact', Enter: 'interact', NumpadEnter: 'interact', KeyR: 'reset', KeyM: 'map', KeyG: 'garage', Escape: 'pause' }
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'])
const ACTIVATION_KEYS = new Set(['Space', 'Enter', 'NumpadEnter'])
const EDGES = ['interact', 'reset', 'map', 'garage', 'pause']
const DEVICES = new Set(['keyboard', 'gamepad', 'touch'])

const PAD_DEADZONE = 0.15
const PAD_LOOK_RATE = 0.9
// Standard mapping: A interact, B brake, X boost, Y reset, Back map, Start pause, LT/RT throttle.
const PAD = { a: 0, b: 1, x: 2, y: 3, lt: 6, rt: 7, back: 8, start: 9 }
const PAD_EDGES = [
  [PAD.a, 'interact'],
  [PAD.y, 'reset'],
  [PAD.back, 'map'],
  [PAD.start, 'pause'],
]

// A trackpad pinch arrives as wheel events with ctrlKey set, scaled so that the fingers' spread is
// exp(-deltaY / 100). The gain turns that into the same amount a touch pinch of that spread gives.
const PINCH_WHEEL_GAIN = ZOOM_UNITS_PER_DOUBLING / Math.LN2
// A mouse wheel turned with Ctrl held sends whole notches the same way: one event never zooms further than this.
const PINCH_WHEEL_MAX = 1.5
const PAGE_ZOOMED_ABOVE = 1.01

function deadzone(value) {
  const magnitude = Math.abs(value)
  if (magnitude < PAD_DEADZONE) return 0
  return (Math.sign(value) * (magnitude - PAD_DEADZONE)) / (1 - PAD_DEADZONE)
}

function stronger(a, b) {
  return Math.abs(b) > Math.abs(a) ? b : a
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const canvas = ctx.renderer.canvas
  const viewport = window.visualViewport || null

  const actions = {
    throttle: 0,
    steer: 0,
    brake: false,
    boost: false,
    interact: false,
    reset: false,
    map: false,
    garage: false,
    pause: false,
    lookX: 0,
    lookY: 0,
    zoom: 0,
  }
  const keys = { up: false, down: false, left: false, right: false, brake: false, boost: false }
  const pad = { throttle: 0, steer: 0, brake: false, boost: false, lookX: 0, lookY: 0, buttons: new Uint8Array(17) }
  const pending = { interact: false, reset: false, map: false, garage: false, pause: false }
  const look = { x: 0, y: 0, zoom: 0 }
  /** @type {Array<{ source: string, throttle: number, steer: number, brake: boolean, boost: boolean }>} */
  const feeds = []
  /** @type {Map<number, { x: number, y: number }>} */
  const pointers = new Map()
  let pinchDistance = 0
  let gestureScale = 1
  let padCount = 0
  let enabled = false
  let zoomedPage = false

  const api = { actions, enabled, lastDevice: 'keyboard', poll, feed, setEnabled, dispose }

  function setDevice(device) {
    if (api.lastDevice === device) return
    api.lastDevice = device
    ctx.events.emit('input:device', { device })
  }

  function releaseKeys() {
    for (const name of Object.keys(keys)) keys[name] = false
  }

  /** 'world' when nothing else wants the keyboard, 'control' on a button or link, 'blocked' while typing or in a dialog. */
  function focusKind() {
    const el = document.activeElement
    if (!el || el === document.body || el === canvas) return 'world'
    if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return 'blocked'
    if (el.closest('dialog, [role="dialog"], [aria-modal="true"]')) return 'blocked'
    return 'control'
  }

  function pageZoomed() {
    return viewport !== null && viewport.scale > PAGE_ZOOMED_ABOVE
  }

  /** The stylesheet gives the canvas touch-action: none; a zoomed page gets its gestures back. */
  function syncTouchAction() {
    zoomedPage = pageZoomed()
    canvas.style.touchAction = zoomedPage ? 'pan-x pan-y pinch-zoom' : ''
  }

  function onKeyDown(event) {
    if (event.key === 'Meta') {
      // macOS swallows key-up events while Command is held: let go of everything.
      releaseKeys()
      return
    }
    if (!enabled || event.metaKey || event.ctrlKey || event.altKey) return
    const held = HELD_KEYS[event.code]
    const edge = EDGE_KEYS[event.code]
    if (!held && !edge) return
    const focus = focusKind()
    if (focus === 'blocked') return
    // Space and Enter belong to the focused button or link.
    if (focus === 'control' && ACTIVATION_KEYS.has(event.code)) return
    if (focus === 'world' && SCROLL_KEYS.has(event.code)) event.preventDefault()
    if (held) keys[held] = true
    if (edge && !event.repeat) pending[edge] = true
    setDevice('keyboard')
  }

  function onKeyUp(event) {
    const held = HELD_KEYS[event.code]
    if (held) keys[held] = false
  }

  function onPointerDown(event) {
    if (!enabled || (event.pointerType === 'mouse' && event.button !== 0)) return
    try {
      canvas.setPointerCapture(event.pointerId)
    } catch {
      // The pointer is gone already: the drag simply ends at the canvas edge.
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    pinchDistance = 0
    if (event.pointerType === 'touch') setDevice('touch')
  }

  function onPointerMove(event) {
    const point = pointers.get(event.pointerId)
    if (!point) return
    const dx = event.clientX - point.x
    const dy = event.clientY - point.y
    point.x = event.clientX
    point.y = event.clientY
    const height = canvas.clientHeight || 1
    if (pointers.size === 1) {
      look.x += dx / height
      look.y += dy / height
    } else if (pointers.size === 2) {
      let distance = 0
      let first = null
      for (const other of pointers.values()) {
        if (first === null) first = other
        else distance = Math.hypot(first.x - other.x, first.y - other.y)
      }
      if (pinchDistance > 0 && distance > 0) look.zoom += Math.log2(pinchDistance / distance) * ZOOM_UNITS_PER_DOUBLING
      pinchDistance = distance
    }
  }

  function onPointerUp(event) {
    pointers.delete(event.pointerId)
    pinchDistance = 0
  }

  function onWheel(event) {
    if (!enabled || pageZoomed()) return
    event.preventDefault()
    // Lines (old mice) and pixels (trackpads) on one scale: one wheel notch is about 1.
    const amount = event.deltaY * (event.deltaMode === 1 ? 1 / 3 : 1 / 100)
    look.zoom += event.ctrlKey ? Math.max(-PINCH_WHEEL_MAX, Math.min(PINCH_WHEEL_MAX, amount * PINCH_WHEEL_GAIN)) : amount
  }

  // Safari reports a trackpad pinch as gesture events instead of ctrl-wheel. On a
  // touch screen the same events accompany the pointers, which already do the job.
  function onGestureStart(event) {
    if (!enabled || pageZoomed()) return
    event.preventDefault()
    gestureScale = 1
  }

  function onGestureChange(event) {
    if (!enabled || pageZoomed()) return
    event.preventDefault()
    if (pointers.size === 0 && event.scale > 0) look.zoom += Math.log2(gestureScale / event.scale) * ZOOM_UNITS_PER_DOUBLING
    gestureScale = event.scale || 1
  }

  function onContextMenu(event) {
    if (enabled) event.preventDefault()
  }

  function onBlur() {
    releaseKeys()
  }

  function onVisibility() {
    if (document.hidden) releaseKeys()
  }

  function onPadConnected() {
    padCount++
  }

  function onPadDisconnected() {
    padCount = Math.max(0, padCount - 1)
    pad.throttle = 0
    pad.steer = 0
    pad.brake = false
    pad.boost = false
    pad.lookX = 0
    pad.lookY = 0
  }

  function pollGamepad(dt) {
    if (padCount === 0) return
    const pads = navigator.getGamepads()
    let gamepad = null
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) {
        gamepad = pads[i]
        break
      }
    }
    if (!gamepad) return
    const buttons = gamepad.buttons
    const value = i => (buttons[i] ? buttons[i].value : 0)
    const pressed = i => Boolean(buttons[i] && buttons[i].pressed)

    pad.steer = deadzone(gamepad.axes[0] || 0)
    pad.throttle = value(PAD.rt) - value(PAD.lt)
    pad.brake = pressed(PAD.b)
    pad.boost = pressed(PAD.x)
    pad.lookX = deadzone(gamepad.axes[2] || 0) * PAD_LOOK_RATE * dt
    pad.lookY = deadzone(gamepad.axes[3] || 0) * PAD_LOOK_RATE * dt

    let active = pad.steer !== 0 || pad.throttle !== 0 || pad.brake || pad.boost || pad.lookX !== 0 || pad.lookY !== 0
    for (let i = 0; i < PAD_EDGES.length; i++) {
      const button = PAD_EDGES[i][0]
      const down = pressed(button) ? 1 : 0
      if (down && !pad.buttons[button]) {
        pending[PAD_EDGES[i][1]] = true
        active = true
      }
      pad.buttons[button] = down
    }
    if (active) setDevice('gamepad')
  }

  /**
   * Merge every source into `actions`. Called once per frame by main.js.
   * @param {number} dt seconds since the last frame
   */
  function poll(dt) {
    // The viewport's resize event is the usual messenger, but a missed one would leave the canvas deaf to touch.
    if (pageZoomed() !== zoomedPage) syncTouchAction()
    if (!enabled) return
    pollGamepad(dt)

    let throttle = stronger((keys.up ? 1 : 0) - (keys.down ? 1 : 0), pad.throttle)
    let steer = stronger((keys.right ? 1 : 0) - (keys.left ? 1 : 0), pad.steer)
    let brake = keys.brake || pad.brake
    let boost = keys.boost || pad.boost
    for (let i = 0; i < feeds.length; i++) {
      const fed = feeds[i]
      throttle = stronger(throttle, fed.throttle)
      steer = stronger(steer, fed.steer)
      brake = brake || fed.brake
      boost = boost || fed.boost
    }
    actions.throttle = Math.max(-1, Math.min(1, throttle))
    actions.steer = Math.max(-1, Math.min(1, steer))
    actions.brake = brake
    actions.boost = boost

    for (let i = 0; i < EDGES.length; i++) {
      const name = EDGES[i]
      actions[name] = pending[name]
      pending[name] = false
    }

    actions.lookX = look.x + pad.lookX
    actions.lookY = look.y + pad.lookY
    actions.zoom = look.zoom
    look.x = 0
    look.y = 0
    look.zoom = 0
  }

  /**
   * Feed actions from another source, typically the touch UI.
   * Held values (throttle, steer, brake, boost) stay until fed again; edge
   * actions fire once; lookX, lookY and zoom are added to this frame's amount.
   * @param {string} source 'touch', 'gamepad', or any label for scripted input
   * @param {Partial<typeof actions>} partial
   */
  function feed(source, partial) {
    if (!enabled) return
    let fed = feeds.find(entry => entry.source === source)
    if (!fed) {
      fed = { source, throttle: 0, steer: 0, brake: false, boost: false }
      feeds.push(fed)
    }
    if (partial.throttle !== undefined) fed.throttle = Number(partial.throttle) || 0
    if (partial.steer !== undefined) fed.steer = Number(partial.steer) || 0
    if (partial.brake !== undefined) fed.brake = Boolean(partial.brake)
    if (partial.boost !== undefined) fed.boost = Boolean(partial.boost)
    for (const name of EDGES) if (partial[name]) pending[name] = true
    look.x += partial.lookX || 0
    look.y += partial.lookY || 0
    look.zoom += partial.zoom || 0
    if (DEVICES.has(source)) setDevice(source)
  }

  /**
   * Turn all input on or off. Off means neutral actions and untouched browser defaults.
   * @param {boolean} on
   */
  function setEnabled(on) {
    enabled = Boolean(on)
    api.enabled = enabled
    if (enabled) return
    releaseKeys()
    pointers.clear()
    feeds.length = 0
    look.x = look.y = look.zoom = 0
    actions.throttle = actions.steer = actions.lookX = actions.lookY = actions.zoom = 0
    actions.brake = actions.boost = false
    for (const name of EDGES) {
      pending[name] = false
      actions[name] = false
    }
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('gamepadconnected', onPadConnected)
  window.addEventListener('gamepaddisconnected', onPadDisconnected)
  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })
  canvas.addEventListener('gesturestart', onGestureStart)
  canvas.addEventListener('gesturechange', onGestureChange)
  canvas.addEventListener('gestureend', onGestureStart)
  canvas.addEventListener('contextmenu', onContextMenu)
  if (viewport) viewport.addEventListener('resize', syncTouchAction)
  syncTouchAction()

  function dispose() {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('gamepadconnected', onPadConnected)
    window.removeEventListener('gamepaddisconnected', onPadDisconnected)
    canvas.removeEventListener('pointerdown', onPointerDown)
    canvas.removeEventListener('pointermove', onPointerMove)
    canvas.removeEventListener('pointerup', onPointerUp)
    canvas.removeEventListener('pointercancel', onPointerUp)
    canvas.removeEventListener('wheel', onWheel)
    canvas.removeEventListener('gesturestart', onGestureStart)
    canvas.removeEventListener('gesturechange', onGestureChange)
    canvas.removeEventListener('gestureend', onGestureStart)
    canvas.removeEventListener('contextmenu', onContextMenu)
    if (viewport) viewport.removeEventListener('resize', syncTouchAction)
    canvas.style.touchAction = ''
  }

  return api
}
