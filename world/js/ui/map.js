/**
 * The map: a drawn strip of the whole drive, not a geography.
 *
 * The road runs left to right from the courtyard to the Capitol, its length
 * stretched to the strip (distance along the road, s, is the horizontal axis;
 * the road's sideways wander is the real one, shrunk). The eight page sites
 * are numbered, labelled markers; the nine monuments are small pins with their
 * plaque names; the eight milestone stones are gold ticks on the road; the car
 * is a gold diamond that moves while the map is open. Tapping a marker, or a
 * row of the lists below the strip (which is also the keyboard and screen-reader
 * way), sets the car down at that stop. A corner note says that the journey is
 * compressed and not to scale.
 *
 * ctx.ui.map: isOpen, open(), close(), toggle(), travel(siteId).
 * Events: 'map:open', 'map:close', 'map:travel' { siteId }.
 */
import { h, svg, FOCUSABLE } from './dom.js'

const K = 0.4 // strip units per metre of road
const PAD_X = 64
const WAVE = 30 // the road's sideways wander, strip units
const PAGE_Y = -26 // a page marker's height above the road
const PIN_Y = 23 // a monument pin's depth below the road
const TOP_STEP = 22
const BOTTOM_STEP = 17
const MAX_LEVELS = 6
const PAGE_ORDER = ['home', 'studio', 'chai', 'road', 'campus', 'library', 'workshop', 'harbour']
const HOLDS = { about: 'About', videos: 'Videos', terminal: 'The terminal', experience: 'Experience', education: 'Education', 'open source': 'Open source', 'selected work': 'Selected work', 'resume and contact': 'Resume and contact' }
/** Water the strip draws as a band beside or under the road: [from s, to s, where]. */
const WATER = [
  [1076, 1352, 'below', 'River'],
  [1352, 1530, 'below', 'Sea'],
  [1530, 1790, 'under', 'Sea'],
  [1790, 2013, 'below', 'Harbour'],
  [2248, 2450, 'below', 'Basin'],
  [2834, 3038, 'below', 'River'],
]

const titleCase = text => text.toLowerCase().replace(/(^|[\s.])([a-z])/g, (m, a, b) => a + b.toUpperCase()).replace(/ Of /g, ' of ')

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { layout, events } = ctx
  const road = ctx.route
  const length = road.length
  const width = Math.round(length * K + PAD_X * 2)
  const xOf = s => PAD_X + s * K
  let roadY = 200
  const yOf = s => roadY + Math.max(-WAVE, Math.min(WAVE, road.pointAt(s).z * 0.085))

  /** Page sites and monuments with their place along the road. */
  const stops = layout.sites
    .filter(site => site.id !== 'secret' && site.title && !(site.kind === 'attraction' && site.priority === 'C'))
    .map(site => {
      const at = site.arrive || site
      const s = road.nearest(at.x, at.z).s
      return { site, s, x: xOf(s), page: site.kind === 'site', number: site.kind === 'site' ? String(PAGE_ORDER.indexOf(site.id) + 1).padStart(2, '0') : '' }
    })
  const pageStops = PAGE_ORDER.map(id => stops.find(stop => stop.site.id === id)).filter(Boolean)
  const sights = stops.filter(stop => !stop.page).sort((a, b) => a.s - b.s)

  let built = false
  let opened = false
  let sheet = null
  let scroller = null
  let carMark = null
  let carSpan = null
  let returnFocus = null
  let carX = -1
  let coinLayer = null

  // --------------------------------------------------------- label placement

  /** Greedy lanes: the lowest level whose labels do not touch this one. */
  function placeLabels(items, levels) {
    const lanes = Array.from({ length: levels }, () => [])
    for (const item of items.sort((a, b) => a.x - b.x)) {
      const half = item.w / 2
      const x0 = Math.max(8, Math.min(width - 8 - item.w, item.x - half))
      let level = lanes.findIndex(lane => lane.every(([a, b]) => x0 > b + 8 || x0 + item.w < a - 8))
      if (level === -1) level = levels - 1
      lanes[level].push([x0, x0 + item.w])
      item.level = level
      item.lx = x0 + half
    }
    return items
  }

  // ---------------------------------------------------------------- drawing

  function drawStrip() {
    // Labels first: how many rows they need decides how tall the strip is.
    const pageLabels = placeLabels(pageStops.map(stop => ({ stop, x: stop.x, w: stop.site.title.length * 7.8 + 4 })), MAX_LEVELS)
    const sightLabels = placeLabels(sights.map(stop => ({ stop, x: stop.x, w: titleCase(stop.site.plaque[0]).length * 6.9 + 4 })), MAX_LEVELS)
    const topRows = Math.max(...pageLabels.map(label => label.level)) + 1
    const bottomRows = Math.max(...sightLabels.map(label => label.level)) + 1
    roadY = 44 + topRows * TOP_STEP + WAVE + 38
    const topY0 = roadY - WAVE - 52
    const bottomY0 = roadY + WAVE + PIN_Y + 22
    const rulerY = bottomY0 + (bottomRows - 1) * BOTTOM_STEP + 30
    const height = rulerY + 34
    const root = svg('svg', { class: 'wm-svg', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': 'A drawn strip of the drive from the courtyard in Delhi to the Capitol, with the page sites and the sights marked along it.' })
    const defs = svg('defs')
    const blend = layout.blend.light
    const gradient = svg('linearGradient', { id: 'wm-wash', gradientUnits: 'userSpaceOnUse', x1: xOf(blend.a - 160), x2: xOf(blend.b + 60), y1: 0, y2: 0 })
    gradient.append(svg('stop', { offset: 0, class: 'wm-wash-in' }), svg('stop', { offset: 1, class: 'wm-wash-us' }))
    defs.append(gradient)
    root.append(defs, svg('rect', { class: 'wm-wash', x: 0, y: 0, width, height: rulerY + 14, fill: 'url(#wm-wash)' }))

    // The three stretches by name, along the top.
    const seam = layout.segments.find(segment => segment.id === 'crossing')
    root.append(
      svg('text', { class: 'wm-region', x: xOf(0), y: 18 }, 'INDIA'),
      svg('text', { class: 'wm-region', x: (xOf(seam.from) + xOf(seam.to)) / 2, y: 18, 'text-anchor': 'middle' }, 'THE BRIDGE'),
      svg('text', { class: 'wm-region', x: xOf(length), y: 18, 'text-anchor': 'end' }, 'UNITED STATES'),
    )

    // Water, kept quiet: thin wave lines beside the road, and a soft band under the bridge.
    for (const [from, to, where, name] of WATER) {
      const steps = Math.max(8, Math.round((to - from) / 18))
      const wave = (offset, phase) => {
        const points = []
        for (let i = 0; i <= steps; i++) {
          const s = from + ((to - from) * i) / steps
          points.push([xOf(s).toFixed(1), (yOf(s) + offset + Math.sin(i * 0.9 + phase) * 1.6).toFixed(1)])
        }
        return points
      }
      const line = points => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ')
      if (where === 'under') {
        const band = [...wave(-15, 0), ...wave(15, 2).reverse()]
        root.append(svg('path', { class: 'wm-water', d: `${line(band)} Z` }, svg('title', null, name)))
      }
      for (const [offset, phase] of where === 'under' ? [[-15, 0], [15, 2]] : [[13, 0], [19, 1.5], [25, 3]]) {
        root.append(svg('path', { class: 'wm-wave', d: line(wave(offset, phase)) }, svg('title', null, name)))
      }
    }

    // The road: a wide pale ribbon, an ink edge, a gold centre line.
    let d = ''
    const samples = Math.round(length / 12)
    for (let i = 0; i <= samples; i++) {
      const s = (length * i) / samples
      d += `${i ? 'L' : 'M'}${xOf(s).toFixed(1)} ${yOf(s).toFixed(1)} `
    }
    root.append(svg('path', { class: 'wm-road-edge', d }), svg('path', { class: 'wm-road', d }), svg('path', { class: 'wm-road-line', d }))

    // The bridge as two short piers' worth of ticks, the milestone stones as gold ticks.
    for (const stone of layout.milestones) {
      root.append(svg('circle', { class: 'wm-stone', cx: xOf(stone.s).toFixed(1), cy: (yOf(stone.s) - 1).toFixed(1), r: 2.6 }, svg('title', null, `Milestone ${stone.index}: ${stone.title}`)))
    }

    // Coins not yet found: small dots on the road, drawn when the map opens.
    coinLayer = svg('g', { class: 'wm-coins', 'aria-hidden': 'true' })
    root.append(coinLayer)

    // Start and end.
    root.append(svg('circle', { class: 'wm-end', cx: xOf(0), cy: yOf(0), r: 5 }), svg('circle', { class: 'wm-end', cx: xOf(length), cy: yOf(length), r: 5 }))

    // Page sites above, numbered; sights below, as pins.
    for (const label of pageLabels) {
      const { stop, level } = label
      const my = yOf(stop.s) + PAGE_Y
      const ly = topY0 - level * TOP_STEP
      const g = svg('g', { class: 'wm-stop wm-stop--page', 'data-site': stop.site.id, tabindex: -1, 'aria-hidden': 'true' })
      g.append(
        svg('line', { class: 'wm-leader', x1: stop.x, y1: my - 10, x2: label.lx, y2: ly + 5 }),
        svg('circle', { class: 'wm-dot', cx: stop.x, cy: my, r: 10 }),
        svg('text', { class: 'wm-num', x: stop.x, y: my + 3.4, 'text-anchor': 'middle' }, stop.number),
        svg('text', { class: 'wm-name', x: label.lx, y: ly, 'text-anchor': 'middle' }, stop.site.title),
        svg('circle', { class: 'wm-hit', cx: stop.x, cy: my, r: 17 }),
      )
      root.append(g)
    }
    for (const label of sightLabels) {
      const { stop, level } = label
      const py = yOf(stop.s) + PIN_Y
      const ly = bottomY0 + level * BOTTOM_STEP
      const g = svg('g', { class: 'wm-stop wm-stop--sight', 'data-site': stop.site.id, tabindex: -1, 'aria-hidden': 'true' })
      g.append(
        svg('line', { class: 'wm-leader', x1: stop.x, y1: py + 6, x2: label.lx, y2: ly - 10 }),
        svg('circle', { class: 'wm-pin', cx: stop.x, cy: py, r: 6 }),
        svg('circle', { class: 'wm-pin-core', cx: stop.x, cy: py, r: 2.2 }),
        svg('text', { class: 'wm-sight', x: label.lx, y: ly, 'text-anchor': 'middle' }, titleCase(stop.site.plaque[0])),
        svg('circle', { class: 'wm-hit', cx: stop.x, cy: py, r: 14 }),
      )
      root.append(g)
    }

    // The ruler, in kilometres of road.
    root.append(svg('line', { class: 'wm-ruler', x1: xOf(0), y1: rulerY, x2: xOf(length), y2: rulerY }))
    for (let km = 0; km * 1000 <= length; km++) {
      root.append(svg('line', { class: 'wm-tick', x1: xOf(km * 1000), y1: rulerY - 4, x2: xOf(km * 1000), y2: rulerY + 4 }), svg('text', { class: 'wm-km', x: xOf(km * 1000), y: rulerY + 18, 'text-anchor': 'middle' }, km === 0 ? '0 km' : String(km)))
    }
    root.append(svg('text', { class: 'wm-km', x: xOf(length), y: rulerY + 18, 'text-anchor': 'end' }, `${(length / 1000).toFixed(2)} km`))

    // You are here.
    carMark = svg('g', { class: 'wm-car', 'aria-hidden': 'true' }, svg('path', { d: 'M0 -11 L8 0 L0 11 L-8 0 Z' }))
    root.append(carMark)

    root.addEventListener('click', event => {
      const stop = event.target instanceof Element ? event.target.closest('.wm-stop') : null
      if (stop) travel(stop.dataset.site)
    })
    return root
  }

  function row(stop, kind) {
    const site = stop.site
    const first = kind === 'page' ? stop.number : ''
    const name = kind === 'page' ? site.title : titleCase(site.plaque[0])
    const note = kind === 'page' ? HOLDS[site.holds] || site.holds : titleCase(site.plaque[1])
    return h('li', null, h('button', { className: 'wm-row', attrs: { type: 'button' }, data: { site: site.id }, on: { click: () => travel(site.id) } }, h('span', { className: 'wm-row__no', text: first || '·' }), h('span', { className: 'wm-row__name', text: name }), h('span', { className: 'wm-row__note', text: note })))
  }

  function build() {
    built = true
    const title = h('h2', { className: 'wm-title', attrs: { id: 'wm-title' }, text: 'The route' })
    const closeButton = h('button', { className: 'w-btn', attrs: { type: 'button' }, on: { click: () => close() } }, 'Close ', h('kbd', { className: 'kbd', text: 'Esc' }))
    carSpan = h('span', { className: 'wm-here', attrs: { 'aria-live': 'off' } })
    scroller = h('div', { className: 'wm-scroll', attrs: { tabindex: '0', role: 'group', 'aria-label': 'The strip, scrolls sideways' } })
    scroller.append(drawStrip())
    const note = h('p', { className: 'wm-note' }, h('strong', { text: 'Compressed, not to scale.' }), ' The sights stand much closer together here than they do on Earth, and Delhi, Baltimore and Washington are not on one road. The drive is.')
    const key = h('p', { className: 'wm-key', attrs: { 'aria-hidden': 'true' } }, h('span', { className: 'wm-key__dot' }), ' page sections ', h('span', { className: 'wm-key__pin' }), ' sights ', h('span', { className: 'wm-key__stone' }), ' milestones ', h('span', { className: 'wm-key__car' }), ' you')
    const pageList = h('ol', { className: 'wm-list' }, ...pageStops.map(stop => row(stop, 'page')))
    const sightList = h('ol', { className: 'wm-list' }, ...sights.map(stop => row(stop, 'sight')))
    sheet = h(
      'div',
      { className: 'w-map', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wm-title', tabindex: '-1' }, hidden: true },
      h('div', { className: 'wm-card plate' }, h('header', { className: 'wm-head' }, h('div', null, h('p', { className: 'wm-eyebrow', text: 'From the courtyard to the Capitol' }), title, carSpan), closeButton), h('figure', { className: 'wm-figure' }, scroller, h('figcaption', { className: 'wm-caption' }, key, note)), h('div', { className: 'wm-lists' }, h('section', { attrs: { 'aria-labelledby': 'wm-h-pages' } }, h('h3', { className: 'wm-sub', attrs: { id: 'wm-h-pages' }, text: 'Page sections' }), pageList), h('section', { attrs: { 'aria-labelledby': 'wm-h-sights' } }, h('h3', { className: 'wm-sub', attrs: { id: 'wm-h-sights' }, text: 'On the way' }), sightList))),
    )
    sheet.addEventListener('keydown', onSheetKey)
    ctx.ui.root.append(sheet)
  }

  /** One small dot for every coin still on the road. */
  function drawCoins() {
    const coins = ctx.systems.coins
    if (!coinLayer || !coins) return
    coinLayer.replaceChildren()
    for (const coin of coins.list()) {
      if (coin.got) continue
      const near = road.nearest(coin.x, coin.z)
      const lift = Math.max(-9, Math.min(9, near.offset * 0.4))
      coinLayer.append(svg('circle', { class: 'wm-coin', cx: xOf(near.s).toFixed(1), cy: (yOf(near.s) + lift).toFixed(1), r: 1.9 }))
    }
  }

  // ------------------------------------------------------------ open / close

  function onSheetKey(event) {
    if (event.key === 'Escape' || event.key === 'm' || event.key === 'M') {
      event.preventDefault()
      ctx.ui.escapedAt = performance.now()
      close()
    } else if (event.key === 'Tab') {
      const items = [...sheet.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null)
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
  }

  function open() {
    if (opened) return
    if (!built) build()
    if (ctx.ui.hud && ctx.ui.hud.isPaused) return
    opened = true
    api.isOpen = true
    returnFocus = document.activeElement
    if (ctx.ui.panels) {
      ctx.ui.panels.close()
      ctx.ui.panels.hideCard()
    }
    sheet.hidden = false
    sheet.dataset.shown = 'true'
    if (ctx.ui.hud) ctx.ui.hud.setVisible(false)
    drawCar(true)
    drawCoins()
    sheet.focus({ preventScroll: true })
    // The strip opens on the car.
    requestAnimationFrame(() => {
      if (scroller) scroller.scrollLeft = Math.max(0, (carX / width) * scroller.scrollWidth - scroller.clientWidth / 2)
    })
    events.emit('map:open', {})
    if (ctx.audio && !ctx.audio.stub) ctx.audio.play('ui:open')
  }

  function close() {
    if (!opened) return
    opened = false
    api.isOpen = false
    sheet.dataset.shown = 'false'
    sheet.hidden = true
    if (ctx.ui.hud) ctx.ui.hud.setVisible(true)
    if (returnFocus && document.contains(returnFocus) && !sheet.contains(returnFocus)) returnFocus.focus({ preventScroll: true })
    else if (document.activeElement) document.activeElement.blur()
    returnFocus = null
    events.emit('map:close', {})
    if (ctx.audio && !ctx.audio.stub) ctx.audio.play('ui:close')
  }

  /**
   * Take the visitor to a stop.
   * @param {string} siteId
   * @returns {boolean} false when there is no such stop
   */
  function travel(siteId) {
    const id = layout.resolveSiteId(siteId)
    if (!id || id === 'secret' || !ctx.vehicle) return false
    if (!layout.sites.some(site => site.id === id)) return false
    close()
    if (ctx.ui.panels) ctx.ui.panels.close()
    if (ctx.camera && typeof ctx.camera.setMode === 'function') ctx.camera.setMode('follow', { seconds: 0 })
    ctx.vehicle.teleport({ site: id })
    events.emit('map:travel', { siteId: id })
    return true
  }

  // ------------------------------------------------------------------ the car

  const _near = {}
  function drawCar(force) {
    if (!carMark || !ctx.vehicle) return
    const p = ctx.vehicle.position
    const near = road.nearest(p.x, p.z, _near)
    const x = xOf(near.s)
    const y = yOf(near.s)
    if (!force && Math.abs(x - carX) < 0.3) return
    carX = x
    carMark.setAttribute('transform', `translate(${x.toFixed(1)} ${(y - 2).toFixed(1)})`)
    const place = ctx.ui.hud && ctx.ui.hud.placeName
    carSpan.textContent = `${place ? `${place}, ` : ''}${(near.s / 1000).toFixed(2)} km along the road`
  }

  function poll() {
    if (opened) drawCar(false)
    const input = ctx.input
    if (input && input.actions.map && !(ctx.ui.hud && ctx.ui.hud.isPaused)) api.toggle()
  }

  const onResize = () => {
    if (opened && scroller) scroller.scrollLeft = Math.max(0, (carX / width) * scroller.scrollWidth - scroller.clientWidth / 2)
  }
  const offResize = events.on('resize', onResize)
  const offCoins = events.on('coins:change', () => {
    if (opened) drawCoins()
  })

  const api = {
    /** True while the map is on screen. */
    isOpen: false,
    open,
    close,
    toggle: () => (opened ? close() : open()),
    travel,
    poll,
    stops,
    dispose() {
      offResize()
      offCoins()
      if (sheet) sheet.remove()
    },
  }
  return api
}
