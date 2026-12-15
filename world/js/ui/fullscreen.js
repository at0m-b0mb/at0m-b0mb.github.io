/**
 * The full screen button. Where the browser allows it (computers, iPad,
 * Android) it switches the page in and out. iPhone Safari does not let a web
 * page do that, so there the button says how to add the world to the Home
 * Screen, which opens it without the browser's bars. Opened that way, there is
 * no button. On a touch screen it pulses until it has been pressed once.
 */
import { h } from './dom.js'

/**
 * @param {object} ctx
 * @returns {HTMLButtonElement | null}
 */
export function createFullscreenButton(ctx) {
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches
  if (installed) return null

  const page = document.documentElement
  const request = page.requestFullscreen || page.webkitRequestFullscreen
  const exit = document.exitFullscreen || document.webkitExitFullscreen
  const allowed = Boolean(request && (document.fullscreenEnabled || document.webkitFullscreenEnabled))
  const current = () => document.fullscreenElement || document.webkitFullscreenElement

  const label = h('span', { text: 'Full screen' })
  const button = h('button', { className: 'w-btn w-full', attrs: { type: 'button' }, on: { click: press } }, label)
  let sheet = null

  async function press() {
    button.blur()
    button.classList.add('is-used')
    if (!allowed) return explain()
    try {
      if (current()) await exit.call(document)
      else await request.call(page, { navigationUI: 'hide' })
    } catch {
      explain()
    }
  }

  function explain() {
    if (!sheet) {
      const close = h('button', { className: 'w-btn w-btn--solid', attrs: { type: 'button' }, on: { click: () => shut() } }, 'Back to the drive')
      const steps = h('ol', { className: 'ws-steps' }, h('li', { text: 'Tap the Share button in Safari (it may be inside the ••• menu).' }), h('li', { text: 'Choose “Add to Home Screen”, and leave “Open as Web App” on.' }), h('li', { text: 'Open “The drive” from your Home Screen.' }))
      sheet = h(
        'div',
        { className: 'w-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wf-title', tabindex: '-1' }, on: { keydown: event => { if (event.key === 'Escape') { event.preventDefault(); ctx.ui.escapedAt = performance.now(); shut() } } } },
        h('div', { className: 'w-sheet__card plate' }, h('h2', { className: 'ws-title', attrs: { id: 'wf-title' }, text: 'Play in full screen' }), h('p', { className: 'ws-lede', text: 'This browser keeps its bars on a web page. From the Home Screen there are none.' }), steps, h('p', { className: 'ws-actions' }, close)),
      )
      ctx.ui.root.append(sheet)
    }
    ctx.loop.freeze(true)
    sheet.hidden = false
    sheet.querySelector('button').focus({ preventScroll: true })
  }

  function shut() {
    sheet.hidden = true
    ctx.loop.freeze(false)
  }

  const follow = () => {
    label.textContent = current() ? 'Exit full screen' : 'Full screen'
  }
  document.addEventListener('fullscreenchange', follow)
  document.addEventListener('webkitfullscreenchange', follow)

  return button
}
