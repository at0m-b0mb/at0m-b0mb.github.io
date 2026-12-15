/**
 * On-screen driving controls for touch screens.
 *
 * A stick on the left (push up to drive, down to reverse, sideways to steer),
 * Boost and Brake held on the right, and a Read button that appears inside a
 * stop's zone. They appear once a real touch has been seen (or when the primary
 * pointer is coarse) and step aside while a panel, the map or the pause sheet
 * is open. What they say goes into ctx.input.feed('touch', ...).
 *
 * Dragging and pinching on the canvas already belong to core/input.js (orbit
 * and zoom): the controls sit beside the canvas, not over it, and handle only
 * their own pointers.
 *
 * Sets <html data-input="touch"> while the last input was a touch, so that the
 * interface can hide its keyboard hints.
 */
import { h } from './dom.js'

const DEAD = 0.14
const STEER_GAIN = 1.3

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const root = ctx.ui.root
  const { events } = ctx
  // Only once the controls are on screen: a feed from here counts as 'the last input was a touch'.
  const feed = partial => api.active && ctx.input && ctx.input.feed('touch', partial)

  const knob = h('span', { className: 'wt-knob' })
  const stick = h('div', { className: 'wt-stick', attrs: { role: 'group', 'aria-label': 'Drive: push up to go, down to reverse, sideways to steer' } }, h('span', { className: 'wt-stick__ring' }), knob)
  const boost = h('button', { className: 'wt-btn wt-btn--boost', attrs: { type: 'button', 'aria-label': 'Boost, hold' } }, 'Boost')
  const brake = h('button', { className: 'wt-btn wt-btn--brake', attrs: { type: 'button', 'aria-label': 'Brake, hold' } }, 'Brake')
  const read = h('button', { className: 'wt-btn wt-btn--read', attrs: { type: 'button' }, hidden: true, on: { click: () => feed({ interact: true }) } }, 'Read')
  const pad = h('div', { className: 'wt', hidden: true }, stick, h('div', { className: 'wt-side' }, read, brake, boost))
  root.append(pad)

  let activePointer = null
  let quiet = 0
  const api = {
    /** True once a real touch has been seen and the controls are on screen. */
    active: false,
    dispose,
  }

  function show() {
    if (api.active) return
    api.active = true
    document.documentElement.dataset.input = 'touch'
    sync()
  }

  function sync() {
    pad.hidden = !api.active || quiet > 0 || !ctx.input || !ctx.input.enabled
  }

  // ------------------------------------------------------------------ stick

  function drive(event) {
    const box = stick.getBoundingClientRect()
    const radius = box.width / 2
    let dx = (event.clientX - (box.left + radius)) / radius
    let dy = (event.clientY - (box.top + radius)) / radius
    const length = Math.hypot(dx, dy)
    if (length > 1) {
      dx /= length
      dy /= length
    }
    knob.style.transform = `translate(${(dx * radius * 0.62).toFixed(1)}px, ${(dy * radius * 0.62).toFixed(1)}px)`
    const steer = Math.abs(dx) < DEAD ? 0 : Math.max(-1, Math.min(1, dx * STEER_GAIN))
    const throttle = Math.abs(dy) < DEAD ? 0 : Math.max(-1, Math.min(1, -dy * 1.15))
    feed({ steer, throttle })
  }

  function release() {
    activePointer = null
    knob.style.transform = ''
    feed({ steer: 0, throttle: 0 })
  }

  stick.addEventListener('pointerdown', event => {
    if (activePointer !== null) return
    activePointer = event.pointerId
    stick.setPointerCapture(event.pointerId)
    drive(event)
    event.preventDefault()
  })
  stick.addEventListener('pointermove', event => {
    if (event.pointerId === activePointer) drive(event)
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    stick.addEventListener(type, event => {
      if (event.pointerId === activePointer) release()
    })
  }

  // ---------------------------------------------------------------- buttons

  function hold(button, name) {
    const set = on => {
      button.classList.toggle('is-held', on)
      feed({ [name]: on })
    }
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId)
      set(true)
      event.preventDefault()
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => set(false))
    button.addEventListener('contextmenu', event => event.preventDefault())
  }
  hold(boost, 'boost')
  hold(brake, 'brake')

  // ----------------------------------------------------------------- events

  const onTouch = event => {
    if (event.pointerType === 'touch') show()
  }
  window.addEventListener('pointerdown', onTouch, { passive: true })
  const coarse = window.matchMedia('(pointer: coarse)')
  const onCoarse = () => {
    if (coarse.matches) show()
  }
  coarse.addEventListener('change', onCoarse)

  const onDevice = ({ device }) => {
    document.documentElement.dataset.input = device
    if (device === 'touch') show()
  }

  function hasRead(zone) {
    return Boolean(zone) && ((zone.kind === 'site' && zone.id !== 'secret') || zone.kind === 'milestone')
  }
  const syncRead = () => {
    read.hidden = !hasRead(ctx.zones && ctx.zones.current)
  }

  const offs = [
    events.on('input:device', onDevice),
    events.on('start', () => {
      onCoarse()
      sync()
    }),
    events.on('zone:enter', syncRead),
    events.on('zone:leave', syncRead),
    events.on('panel:open', () => {
      quiet++
      release()
      sync()
    }),
    events.on('panel:close', () => {
      quiet = Math.max(0, quiet - 1)
      sync()
      syncRead()
    }),
    events.on('map:open', () => {
      quiet++
      release()
      sync()
    }),
    events.on('map:close', () => {
      quiet = Math.max(0, quiet - 1)
      sync()
    }),
    events.on('pause', ({ paused }) => {
      quiet = Math.max(0, quiet + (paused ? 1 : -1))
      release()
      sync()
    }),
  ]

  function dispose() {
    for (const off of offs) off()
    window.removeEventListener('pointerdown', onTouch)
    coarse.removeEventListener('change', onCoarse)
    pad.remove()
  }

  return api
}
