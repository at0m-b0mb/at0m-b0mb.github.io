/**
 * The thin interface over the world: the way back to the portfolio, the place
 * name, the map and sound buttons, the controls legend and the pause sheet.
 *
 * Markup is appended to ctx.ui.root (<div id="ui">). Once the visitor has passed
 * the start gate it sets <html data-hud>, because it then offers its own link
 * back to the portfolio and the page's static "Skip to the portfolio" link
 * steps aside.
 *
 * Place names follow 'region:change' { segment } from core/chunks.js, which
 * follows the camera's look-at point (the car while driving).
 *
 * ctx.ui.hud: setVisible(bool), placeName, pause(), resume(), isPaused.
 */
import { h, svg, FOCUSABLE, reducedMotion } from './dom.js'
import { createFullscreenButton } from './fullscreen.js'

/** The words the HUD uses for each stretch of road (layout.segments ids). */
export const PLACE_NAMES = Object.freeze({
  delhi: 'Delhi lanes',
  market: 'The market',
  countryside: 'The highway',
  river: 'The river',
  coast: 'The coast',
  crossing: 'The bridge',
  newyork: 'New York harbour',
  timessquare: 'Times Square',
  cut: 'The cut',
  harbour: 'Baltimore harbour',
  rowhouses: 'Baltimore',
  campus: 'The campus',
  parkway: 'The parkway',
  mall: 'The Mall',
})

const COUNTRY = Object.freeze({ in: 'India', seam: 'Between', us: 'United States' })
const LEGEND_MS = 16000
const METER_INTERVAL = 0.25

const CONTROLS = [
  ['W A S D', 'or the arrow keys: drive'],
  ['Shift', 'boost'],
  ['Space', 'brake'],
  ['E', 'read what is here'],
  ['M', 'the map'],
  ['R', 'set the car upright'],
  ['G', 'change the car or driver'],
  ['F', 'get out and walk, or back in'],
  ['Drag, wheel', 'turn and zoom the camera'],
  ['Esc', 'close a panel, or pause'],
]

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const root = ctx.ui.root
  const { events, layout } = ctx
  const total = layout.route.planLength || layout.route.length || 1

  // ---------------------------------------------------------------- the bar

  const back = h('a', { className: 'w-btn w-back', attrs: { href: '../index.html' } }, h('span', { className: 'arr', text: '←', attrs: { 'aria-hidden': 'true' } }), ' ', h('span', { className: 'w-back__text', text: 'Portfolio' }))
  const mapButton = h('button', { className: 'w-btn', attrs: { type: 'button', 'aria-haspopup': 'dialog' }, on: { click: () => ctx.ui.map && ctx.ui.map.open() } }, 'Map', ' ', h('kbd', { className: 'kbd', text: 'M' }))
  const soundButton = h('button', { className: 'w-btn', attrs: { type: 'button', 'aria-pressed': 'true' }, hidden: true, on: { click: toggleSound } }, 'Sound')
  // Walking and the garage, in view: a key alone (F, G) is easy to never find, and a phone has neither.
  const walkLabel = h('span', { text: 'Walk' })
  const walkButton = ctx.systems.onfoot
    ? h('button', { className: 'w-btn', attrs: { type: 'button' }, on: { click: event => { event.currentTarget.blur(); ctx.systems.onfoot.toggle() } } }, walkLabel, ' ', h('kbd', { className: 'kbd', text: 'F' }))
    : null
  events.on('onfoot:change', ({ active }) => { walkLabel.textContent = active ? 'Drive' : 'Walk' })
  const carsButton = ctx.systems.garage
    ? h('button', { className: 'w-btn', attrs: { type: 'button', 'aria-haspopup': 'dialog' }, on: { click: event => { event.currentTarget.blur(); ctx.systems.garage.show() } } }, 'Garage', ' ', h('kbd', { className: 'kbd', text: 'G' }))
    : null
  const helpButton = h('button', { className: 'w-btn', attrs: { type: 'button', 'aria-haspopup': 'dialog' }, on: { click: () => pause() } }, 'Menu')
  // The coin count: a glyph and n / total, nothing else. Absent when the coins system is.
  const coins = ctx.systems.coins || null
  const coinCount = h('span', { className: 'w-coins__n' })
  const coinChip = coins
    ? h(
        'span',
        { className: 'w-coins', attrs: { role: 'status', 'aria-label': 'Coins' } },
        svg('svg', { class: 'w-coins__glyph', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, svg('circle', { cx: 8, cy: 8, r: 6.5 }), svg('circle', { cx: 8, cy: 8, r: 3.6, class: 'w-coins__face' })),
        coinCount,
      )
    : null
  const bar = h('div', { className: 'w-bar' }, back, h('div', { className: 'w-bar__tools' }, ...(coinChip ? [coinChip] : []), ...[createFullscreenButton(ctx), walkButton, carsButton].filter(Boolean), mapButton, soundButton, helpButton))
  function syncCoins() {
    if (!coins) return
    coinCount.textContent = `${coins.count} / ${coins.total}`
    coinChip.setAttribute('aria-label', `${coins.count} of ${coins.total} coins`)
  }
  syncCoins()

  const country = h('span', { className: 'w-place__country' })
  const name = h('span', { className: 'w-place__name' })
  const meter = h('span', { className: 'w-place__meter' })
  const line = h('span', { className: 'w-place__line', attrs: { 'aria-hidden': 'true' } }, h('span', { className: 'w-place__fill' }))
  const place = h('p', { className: 'w-place plate', attrs: { 'aria-live': 'polite', 'aria-atomic': 'true' } }, country, name, meter, line)
  const fill = line.firstChild

  const legend = h('ul', { className: 'w-legend plate', attrs: { 'aria-label': 'Controls' } }, ...CONTROLS.slice(0, 8).map(([key, what]) => h('li', null, h('kbd', { className: 'kbd', text: key }), ' ', what)))

  // Until the visitor passes the start gate only the way back is on screen.
  const hud = h('div', { className: 'w-hud is-gated' }, bar, place, legend)
  root.append(hud)

  // ---------------------------------------------------------------- the sheet

  const sheetTitle = h('h2', { className: 'ws-title', attrs: { id: 'ws-title' }, text: 'Paused' })
  const resume = h('button', { className: 'w-btn w-btn--solid', attrs: { type: 'button' }, on: { click: () => resumeGame() } }, 'Back to the drive')
  const sheetMap = h('button', { className: 'w-btn', attrs: { type: 'button' }, on: { click: () => { resumeGame(); ctx.ui.map && ctx.ui.map.open() } } }, 'Open the map')
  // Held by the key the coins give; hidden until then.
  const digitalButton = h('button', { className: 'w-btn', attrs: { type: 'button', 'aria-pressed': 'false' }, hidden: !(coins && coins.hasKey), on: { click: () => toggleDigital() } }, 'Digital world')
  // The garage, for touch screens too (no G key there).
  const sheetWalk = h('button', { className: 'w-btn', attrs: { type: 'button' }, on: { click: () => { resumeGame(); ctx.systems.onfoot && ctx.systems.onfoot.toggle() } } }, 'Walk / back in the car')
  const sheetGarage = h('button', { className: 'w-btn', attrs: { type: 'button' }, on: { click: () => { resumeGame(); ctx.systems.garage && ctx.systems.garage.show() } } }, 'Change the car')
  const sheetBack = h('a', { className: 'w-btn', attrs: { href: '../index.html' } }, 'Back to the portfolio')
  const controls = h('dl', { className: 'ws-controls' })
  for (const [key, what] of CONTROLS) controls.append(h('dt', null, h('kbd', { className: 'kbd', text: key })), h('dd', { text: what }))
  const touchNote = h('p', { className: 'ws-note', text: 'On a touch screen: the stick on the left drives, the buttons on the right boost, brake and read. Drag anywhere else to turn the camera, and pinch to zoom.' })
  // Graphics: how much is drawn. 'Auto' watches the frame rate; a choice is remembered.
  const LEVELS = [['auto', 'Auto'], ['low', 'Fast'], ['medium', 'Balanced'], ['high', 'Best']]
  const levelButtons = LEVELS.map(([tier, text]) => h('button', { className: 'w-btn', attrs: { type: 'button' }, on: { click: () => { ctx.quality.set(tier, { remember: true }); syncLevels() } } }, text))
  const levelNote = h('p', { className: 'ws-note' })
  const graphics = ctx.quality
    ? h('div', { className: 'ws-graphics', attrs: { role: 'group', 'aria-label': 'Graphics' } }, h('p', { className: 'ws-graphics__title', text: 'Graphics' }), h('div', { className: 'ws-graphics__row' }, ...levelButtons), levelNote)
    : null
  function syncLevels() {
    if (!ctx.quality) return
    const chosen = ctx.quality.adaptive ? 'auto' : ctx.quality.tier
    LEVELS.forEach(([tier], i) => levelButtons[i].setAttribute('aria-pressed', String(tier === chosen)))
    const now = LEVELS.find(([tier]) => tier === ctx.quality.tier)[1]
    levelNote.textContent = chosen === 'auto' ? `Chosen for this device: ${now}. If it stutters, pick Fast.` : 'Fast draws less and runs smoother. Best draws the most.'
  }
  events.on('quality:change', syncLevels)

  const sheet = h(
    'div',
    { className: 'w-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ws-title', tabindex: '-1' }, hidden: true },
    h('div', { className: 'w-sheet__card plate' }, h('button', { className: 'w-btn ws-close', attrs: { type: 'button' }, on: { click: () => resumeGame() } }, 'Close'), sheetTitle, h('p', { className: 'ws-lede', text: 'The drive is held still. Nothing is lost.' }), ...(graphics ? [graphics] : []), controls, touchNote, h('p', { className: 'ws-actions' }, resume, sheetMap, sheetGarage, sheetWalk, digitalButton, sheetBack)),
  )
  root.append(sheet)

  function toggleDigital() {
    if (!coins) return
    coins.setDigital(!coins.digital)
    digitalButton.setAttribute('aria-pressed', String(coins.digital))
  }

  let paused = false
  let before = null

  function pause() {
    if (paused) return
    paused = true
    syncLevels()
    before = document.activeElement
    ctx.loop.freeze(true)
    sheet.hidden = false
    sheet.focus({ preventScroll: true })
    resume.focus({ preventScroll: true })
    events.emit('pause', { paused: true })
  }

  function resumeGame() {
    if (!paused) return
    paused = false
    sheet.hidden = true
    ctx.loop.freeze(false)
    if (before && document.contains(before) && !sheet.contains(before)) before.focus({ preventScroll: true })
    else if (document.activeElement) document.activeElement.blur()
    before = null
    events.emit('pause', { paused: false })
  }

  sheet.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault()
      ctx.ui.escapedAt = performance.now()
      resumeGame()
    } else if (event.key === 'Tab') {
      const items = [...sheet.querySelectorAll(FOCUSABLE)].filter(el => !el.hidden && el.offsetParent !== null)
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
  })

  // --------------------------------------------------------------- the words

  let shownSegment = null
  function setPlace(segment) {
    if (!segment || segment === shownSegment) return
    shownSegment = segment
    const text = PLACE_NAMES[segment.id] || segment.name
    country.textContent = COUNTRY[segment.country] || ''
    place.dataset.country = segment.country
    if (name.textContent !== text) {
      name.textContent = text
      if (!reducedMotion()) {
        place.classList.remove('is-new')
        void place.offsetWidth
        place.classList.add('is-new')
      }
    }
    api.placeName = text
  }

  let sinceMeter = METER_INTERVAL
  function updateMeter(s) {
    const clamped = Math.max(0, Math.min(total, s))
    meter.textContent = `${(clamped / 1000).toFixed(2)} km`
    fill.style.transform = `scaleX(${(clamped / total).toFixed(4)})`
  }

  // --------------------------------------------------------------- the sound

  function toggleSound() {
    const audio = ctx.audio
    if (!audio || audio.stub) return
    audio.setMuted(!audio.muted)
    soundButton.setAttribute('aria-pressed', String(!audio.muted))
    soundButton.textContent = audio.muted ? 'Sound off' : 'Sound on'
  }

  function syncSound() {
    const audio = ctx.audio
    const real = Boolean(audio && !audio.stub)
    if (soundButton.hidden === real) {
      soundButton.hidden = !real
      if (real) {
        soundButton.setAttribute('aria-pressed', String(!audio.muted))
        soundButton.textContent = audio.muted ? 'Sound off' : 'Sound on'
      }
    }
  }

  // ----------------------------------------------------------------- frames

  function update(dt) {
    syncSound()
    const input = ctx.input
    if (input && input.actions.pause && !paused) {
      // Escape that closed a panel or the map a moment ago was spent there.
      const spent = performance.now() - (ctx.ui.escapedAt || -Infinity) < 400
      const busy = (ctx.ui.panels && ctx.ui.panels.isOpen) || (ctx.ui.map && ctx.ui.map.isOpen)
      if (!spent && !busy) pause()
    }
    const region = ctx.region
    if (region) {
      // chunks.js names the segment; when another system owns ctx.region the road says it instead.
      const segment = region.segment || (ctx.route && ctx.route.segmentAt(region.s)) || null
      if (segment !== shownSegment) setPlace(segment)
      sinceMeter += dt
      if (sinceMeter >= METER_INTERVAL) {
        sinceMeter = 0
        updateMeter(region.s)
      }
    }
  }

  const offs = [
    events.on('region:change', ({ segment }) => setPlace(segment)),
    events.on('coins:change', () => {
      syncCoins()
      if (coins) digitalButton.hidden = !coins.hasKey
    }),
    events.on('coins:mood', () => digitalButton.setAttribute('aria-pressed', String(Boolean(coins && coins.digital)))),
    events.on('panel:open', () => hud.classList.add('is-reading')),
    events.on('panel:close', () => hud.classList.remove('is-reading')),
    events.on('start', () => {
      hud.classList.remove('is-gated')
      // From here the HUD's own link stands in for the page's static one, which sits under the start gate until then.
      document.documentElement.setAttribute('data-hud', '')
      legend.dataset.shown = 'true'
      setTimeout(() => {
        legend.dataset.shown = 'false'
      }, LEGEND_MS)
    }),
  ]

  const api = {
    placeName: PLACE_NAMES[layout.segments[0].id] || layout.segments[0].name,
    get isPaused() {
      return paused
    },
    pause,
    resume: resumeGame,
    update,

    /**
     * Show or hide the whole layer (a full-window sheet such as the map hides it).
     * @param {boolean} visible
     */
    setVisible(visible) {
      hud.hidden = !visible
    },

    dispose() {
      for (const off of offs) off()
      hud.remove()
      sheet.remove()
      document.documentElement.removeAttribute('data-hud')
    },
  }

  // The first segment may be set before any region event: read it straight away.
  setPlace((ctx.region && ctx.region.segment) || layout.segments[0])
  updateMeter(0)
  return api
}
