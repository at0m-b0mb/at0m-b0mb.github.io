/**
 * Loading screen and start gate.
 *
 * The markup is static HTML in index.html, so it paints before any script
 * runs. loaderView() wraps that markup (no three.js, no ctx: the boot code uses
 * it from the first line); create() is the system that runs the gate once the
 * world is ready.
 *
 * States, mirrored in #loader[data-state]:
 *   loading  progress line and status
 *   ready    the Enter button
 *   failed   one sentence, the portfolio link, optionally the error text
 *   hidden   faded out, then removed from layout
 */

const COPY = Object.freeze({
  loading: 'Loading the world',
  slow: 'Still loading. The portfolio page holds everything, without the wait.',
  ready: 'The road is ready',
  noWebGL: 'This world needs WebGL 2, which this browser or device does not offer. Everything in it is also on the portfolio page.',
  failed: 'The world could not start. Everything in it is also on the portfolio page.',
})

const FADE_MS = 450
const PAD_START_BUTTONS = [0, 9]

let view = null

/**
 * The loading screen's DOM, wrapped once.
 * @returns {{
 *   root: HTMLElement|null, state: string, copy: typeof COPY,
 *   progress(fraction: number): void, status(text: string): void, slow(): void,
 *   ready(onEnter: () => void): void, hide(): void, fail(message: string, detail?: string): void
 * }}
 */
export function loaderView() {
  if (view) return view

  const root = document.getElementById('loader')
  const find = id => document.getElementById(id)
  const bar = find('loader-bar')
  const fill = find('loader-fill')
  const statusLine = find('loader-status')
  const enter = find('loader-enter')
  const detailLine = find('loader-detail')
  let shown = 0
  let enterHandler = null

  function setState(state) {
    view.state = state
    if (root) root.dataset.state = state
  }

  view = {
    root,
    state: 'loading',
    copy: COPY,

    /** Move the progress line; it never runs backwards. */
    progress(fraction) {
      shown = Math.max(shown, Math.min(1, fraction || 0))
      if (fill) fill.style.transform = `scaleX(${shown.toFixed(4)})`
      // The drawn road in the loader fills with the same figure (see .loader__route in world.css).
      if (root) root.style.setProperty('--progress', shown.toFixed(4))
      if (bar) bar.setAttribute('aria-valuenow', String(Math.round(shown * 100)))
    },

    status(text) {
      if (statusLine && statusLine.textContent !== text) statusLine.textContent = text
    },

    /** Say that the load is taking long; the portfolio link is already on screen. */
    slow() {
      if (view.state === 'loading') view.status(COPY.slow)
    },

    /** Show the Enter button. */
    ready(onEnter) {
      if (view.state !== 'loading') return
      setState('ready')
      view.progress(1)
      view.status(COPY.ready)
      if (!enter) return
      enterHandler = () => onEnter()
      enter.addEventListener('click', enterHandler)
      enter.hidden = false
      // Take focus only when nothing else has it: someone reading the skip link keeps their place.
      const active = document.activeElement
      if (!active || active === document.body) enter.focus({ preventScroll: true })
    },

    /** Fade out, then leave the layout so nothing lies over the canvas. */
    hide() {
      if (view.state === 'hidden' || view.state === 'failed' || !root) return
      setState('hidden')
      if (enter && enterHandler) enter.removeEventListener('click', enterHandler)
      if (root.contains(document.activeElement)) document.activeElement.blur()
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const remove = () => {
        root.hidden = true
      }
      if (still) remove()
      else setTimeout(remove, FADE_MS + 50)
    },

    /** Replace the loader by one sentence, the portfolio link and, when given, the error text. */
    fail(message, detail) {
      if (!root) return
      root.hidden = false
      setState('failed')
      view.status(message)
      if (enter) enter.hidden = true
      if (detailLine && detail) {
        detailLine.textContent = detail
        detailLine.hidden = false
      }
    },
  }
  return view
}

/**
 * The start gate: Enter appears on 'ready', the screen leaves on 'start'.
 * @param {object} ctx
 */
export async function create(ctx) {
  const screen = loaderView()
  let padSeen = false

  const offReady = ctx.events.on('ready', () => screen.ready(() => ctx.start()))
  const offStart = ctx.events.on('start', () => screen.hide())

  const onPad = () => {
    padSeen = true
  }
  window.addEventListener('gamepadconnected', onPad)

  /** A gamepad cannot press a DOM button: A or Start passes the gate. */
  function update() {
    if (!padSeen || screen.state !== 'ready') return
    const pads = navigator.getGamepads()
    for (let i = 0; i < pads.length; i++) {
      const pad = pads[i]
      if (!pad) continue
      for (let b = 0; b < PAD_START_BUTTONS.length; b++) {
        const button = pad.buttons[PAD_START_BUTTONS[b]]
        if (button && button.pressed) {
          ctx.start()
          return
        }
      }
    }
  }

  function dispose() {
    offReady()
    offStart()
    window.removeEventListener('gamepadconnected', onPad)
  }

  return { view: screen, update, dispose }
}
