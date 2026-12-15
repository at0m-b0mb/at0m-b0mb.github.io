/**
 * The panels: one part of the portfolio at each page site, the monuments'
 * plaques and the road's milestone cards.
 *
 *   arrival     a page site, driven into: a small card (what this is, Read here, the page link)
 *               a page site, reached by the map or by ?at=: the panel itself
 *   interact    E, Enter, A or the touch button inside a site's zone opens its panel
 *   attraction  the two plaque lines for a moment (the first time in this visit a little longer)
 *   milestone   a card with the role; inside the open road panel the role is brought into view
 *
 * Events: 'panel:open' { siteId }, 'panel:close' { siteId }.
 * The panel never takes the car off the screen: on a wide window it is a side sheet and the camera
 * moves the car into the middle of what is left; on a narrow one it is a sheet from the bottom.
 *
 * ctx.ui.panels: current, open(siteId, { index }), close(), plaque(lines, { note, ms }), hideCard(), isOpen.
 */
import { h, link, reducedMotion, compactScreen } from './dom.js'
import { LEAD, renderContent, renderRepos, renderTerminal } from './panel-body.js'

const TELEPORT_WINDOW_MS = 2500
const FIRST_CARD_DELAY_MS = 1400
const PLAQUE_MS = 4200
const PLAQUE_FIRST_MS = 6000

/** What a page site holds, as the card says it. */
const HOLDS = Object.freeze({
  about: 'About',
  videos: 'Videos',
  terminal: 'The terminal',
  experience: 'Experience',
  education: 'Education and certificates',
  'open source': 'Open source',
  'selected work': 'Selected work',
  'resume and contact': 'Resume and contact',
})

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const { events, layout } = ctx
  const root = ctx.ui.root
  const content = ctx.ui.content
  const sitesById = new Map(layout.sites.map(site => [site.id, site]))
  const seenPlaques = new Set()

  // ------------------------------------------------------------ elements

  const card = h('section', { className: 'w-card plate', attrs: { 'aria-live': 'polite', 'aria-label': 'Where you are' }, hidden: true })
  const plaque = h('div', { className: 'w-plaque plate', attrs: { role: 'status' }, hidden: true })
  const title = h('h2', { className: 'wp-title', attrs: { id: 'wp-title' } })
  const eyebrow = h('p', { className: 'wp-eyebrow' })
  const closeButton = h('button', { className: 'w-btn wp-close', attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => close() } }, 'Close')
  const body = h('div', { className: 'wp-body', attrs: { tabindex: '0' } })
  const foot = h('p', { className: 'wp-foot' })
  const panel = h(
    'aside',
    { className: 'w-panel plate', attrs: { role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'wp-title', tabindex: '-1' }, hidden: true },
    h('header', { className: 'wp-head' }, h('div', { className: 'wp-head__text' }, eyebrow, title), closeButton),
    body,
    foot,
  )
  root.append(card, plaque, panel)

  let current = null
  let openFor = null
  let returnFocus = null
  let teleportedAt = -Infinity
  let firstFrom = ctx.config.flags.at && ctx.config.flags.at.site ? layout.resolveSiteId(ctx.config.flags.at.site) : null
  let plaqueTimer = 0
  let cardZone = null
  let cardTimer = 0
  let started = false

  // ---------------------------------------------------------------- helpers

  const touchFirst = () => ctx.input && ctx.input.lastDevice === 'touch'
  const holdsLabel = site => HOLDS[site.holds] || site.holds || ''
  const roleOf = title => {
    const found = content.get('road')
    if (!found) return null
    for (const section of found.sections) for (const item of section.items) if (item.title === title) return item
    return null
  }

  function applyCameraOffset() {
    const camera = ctx.camera
    if (!camera || typeof camera.setOffset !== 'function') return
    if (!openFor) return camera.setOffset(0, 0)
    const box = panel.getBoundingClientRect()
    if (compactScreen()) camera.setOffset(0, Math.min(0.36, box.height / window.innerHeight / 2 + 0.06))
    else camera.setOffset(-Math.min(0.3, box.width / window.innerWidth / 2), 0)
  }

  function pageLink(siteId) {
    const found = content.get(siteId)
    return found && found.sections.length ? found.sections[0].href : content.page.href
  }

  // ------------------------------------------------------------------- card

  function showCard(zone) {
    const site = sitesById.get(zone.data && zone.data.site ? zone.data.site : zone.id)
    clearTimeout(cardTimer)
    cardZone = zone
    card.replaceChildren()
    const actions = h('p', { className: 'w-card__actions' })
    const read = h('button', { className: 'w-btn w-btn--solid', attrs: { type: 'button' }, on: { click: () => (zone.kind === 'milestone' ? open('road', { index: zone.data.index }) : open(site.id)) } }, zone.kind === 'milestone' ? 'Read the road' : 'Read here')
    if (!touchFirst()) read.append(' ', h('kbd', { className: 'kbd', text: 'E' }))
    actions.append(read, link('On the page', pageLink(site.id), { className: 'w-btn', arrow: true }))
    if (zone.kind === 'milestone') {
      const role = roleOf(zone.data.role)
      card.append(
        h('p', { className: 'w-card__eyebrow', text: `Milestone ${zone.data.index} of ${layout.milestones.length}` }),
        h('h2', { className: 'w-card__title', text: zone.data.role }),
        h('p', { className: 'w-card__line', text: role ? [role.org, role.dates].filter(Boolean).join('  ·  ') : LEAD.road }),
        actions,
      )
    } else {
      card.append(
        h('p', { className: 'w-card__eyebrow', text: `Page section  ·  ${holdsLabel(site)}` }),
        h('h2', { className: 'w-card__title', text: site.title }),
        h('p', { className: 'w-card__line', text: LEAD[site.id] || '' }),
        actions,
      )
    }
    card.hidden = false
    card.dataset.shown = 'true'
  }

  function hideCard() {
    clearTimeout(cardTimer)
    cardZone = null
    if (card.hidden) return
    card.dataset.shown = 'false'
    cardTimer = setTimeout(() => {
      if (!cardZone) card.hidden = true
    }, reducedMotion() ? 0 : 260)
  }

  // ----------------------------------------------------------------- plaque

  /**
   * A small stone-coloured plate, for a moment.
   * @param {string[]} lines the plaque's capitals, one or two
   * @param {{ note?: string, ms?: number }} [options]
   */
  function showPlaque(lines, options = {}) {
    clearTimeout(plaqueTimer)
    plaque.replaceChildren(h('p', { className: 'w-plaque__name', text: lines[0] || '' }))
    if (lines[1]) plaque.append(h('p', { className: 'w-plaque__place', text: lines[1] }))
    if (options.note) plaque.append(h('p', { className: 'w-plaque__note', text: options.note }))
    plaque.hidden = false
    plaque.dataset.shown = 'true'
    plaqueTimer = setTimeout(hidePlaque, options.ms || PLAQUE_MS)
  }

  function hidePlaque() {
    clearTimeout(plaqueTimer)
    if (plaque.hidden) return
    plaque.dataset.shown = 'false'
    plaqueTimer = setTimeout(() => {
      plaque.hidden = true
    }, reducedMotion() ? 0 : 320)
  }

  // ------------------------------------------------------------------ panel

  /**
   * Open a site's panel.
   * @param {string} siteId
   * @param {{ index?: number }} [options] a milestone to bring into view (1-based)
   * @returns {boolean} false when there is no such panel
   */
  function open(siteId, options = {}) {
    const id = layout.resolveSiteId(siteId)
    const site = id ? sitesById.get(id) : null
    if (!site || site.kind !== 'site' || !site.title) return false
    hideCard()
    hidePlaque()
    if (openFor === site.id) {
      markStone(options.index)
      return true
    }
    if (!openFor) returnFocus = document.activeElement
    openFor = site.id
    current = site.id
    api.current = current
    eyebrow.textContent = `Page section  ·  ${holdsLabel(site)}`
    title.textContent = site.title
    body.replaceChildren(h('p', { className: 'wp-text wp-lead', text: LEAD[site.id] || '' }), h('p', { className: 'wp-status', text: 'Reading the page.' }))
    foot.replaceChildren(link('Read this on the page', content.page.sectionHref(''), { arrow: true }))
    panel.hidden = false
    panel.dataset.shown = 'true'
    body.scrollTop = 0
    applyCameraOffset()
    // Focus inside a dialog hands the keyboard to the panel; the car holds still until it is closed.
    panel.focus({ preventScroll: true })
    events.emit('panel:open', { siteId: site.id })
    if (ctx.audio && !ctx.audio.stub) ctx.audio.play('ui:open')
    fill(site, options)
    return true
  }

  async function fill(site, options) {
    await content.ready
    if (openFor !== site.id) return
    const found = content.get(site.id)
    const lead = h('p', { className: 'wp-text wp-lead', text: LEAD[site.id] || '' })
    const fresh = h('div', { className: 'wp-flow' }, lead)
    let focusTarget = null
    if (site.id === 'chai') {
      focusTarget = renderTerminal(ctx, fresh)
    } else if (!found) {
      fresh.append(h('p', { className: 'wp-text', text: 'The page could not be read from here. Everything in this stop is on the portfolio page.' }))
    } else {
      const order = site.id === 'road' ? orderRoad : null
      fresh.append(renderContent(found, { order }))
    }
    body.replaceChildren(fresh)
    foot.replaceChildren(link('Read this on the page', pageLink(site.id), { arrow: true }))
    if (site.id === 'library') renderRepos(fresh, null)
    markStone(options.index)
    if (focusTarget && !compactScreen()) focusTarget.focus({ preventScroll: true })
  }

  /** The roles in date order, numbered like the stones. */
  function orderRoad(items) {
    const ordered = []
    for (const stone of layout.milestones) {
      const item = items.find(entry => entry.title === stone.title)
      if (item) {
        item.__extra = { index: stone.index, number: String(stone.index).padStart(2, '0') }
        ordered.push(item)
      }
    }
    return ordered.length ? ordered : items
  }

  function markStone(index) {
    if (openFor !== 'road') return
    for (const el of body.querySelectorAll('.wp-item[data-index]')) el.classList.toggle('is-here', Number(el.dataset.index) === index)
    const target = index ? body.querySelector(`.wp-item[data-index="${index}"]`) : null
    if (target) target.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  /** Close the open panel, if any. */
  function close() {
    if (!openFor) return
    const siteId = openFor
    openFor = null
    current = null
    api.current = null
    panel.dataset.shown = 'false'
    applyCameraOffset()
    setTimeout(() => {
      if (!openFor) panel.hidden = true
    }, reducedMotion() ? 0 : 260)
    if (panel.contains(document.activeElement)) {
      const back = returnFocus && document.contains(returnFocus) && !panel.contains(returnFocus) ? returnFocus : null
      if (back) back.focus({ preventScroll: true })
      else document.activeElement.blur()
    }
    returnFocus = null
    events.emit('panel:close', { siteId })
    if (ctx.audio && !ctx.audio.stub) ctx.audio.play('ui:close')
    // The visitor may still be inside the zone: bring the card back.
    const zone = ctx.zones && ctx.zones.current
    if (zone && zone.kind !== 'attraction' && zone.id !== 'secret') showCard(zone)
  }

  // ---------------------------------------------------------------- events

  const handlesZone = zone => zone && (zone.kind === 'site' || zone.kind === 'milestone') && zone.id !== 'secret'

  function onEnter({ zone }) {
    if (!started) return
    if (zone.kind === 'attraction') {
      const site = sitesById.get(zone.id)
      if (site && site.plaque) {
        showPlaque(site.plaque, { ms: seenPlaques.has(zone.id) ? PLAQUE_MS : PLAQUE_FIRST_MS })
        seenPlaques.add(zone.id)
      }
      return
    }
    if (!handlesZone(zone)) return
    const teleported = performance.now() - teleportedAt < TELEPORT_WINDOW_MS || firstFrom === zone.id
    if (zone.id === firstFrom) firstFrom = null
    if (zone.kind === 'milestone') {
      if (openFor === 'road') markStone(zone.data.index)
      else if (!openFor) showCard(zone)
      return
    }
    // Set down here by the map or a link: this panel replaces the one that was open.
    if (teleported) open(zone.id)
    // Driven here with another panel open: the card comes once that one is closed.
    else if (!openFor) showCard(zone)
  }

  function onLeave({ zone }) {
    if (cardZone === zone) hideCard()
    const next = ctx.zones && ctx.zones.current
    if (!openFor && handlesZone(next) && cardZone !== next) showCard(next)
  }

  function onInteract({ zone }) {
    if (!zone) return
    if (zone.kind === 'milestone') open('road', { index: zone.data.index })
    else if (zone.kind === 'site' && handlesZone(zone)) open(zone.id)
    else if (zone.kind === 'attraction') {
      const site = sitesById.get(zone.id)
      if (site && site.plaque) showPlaque(site.plaque)
    }
  }

  const offs = [
    events.on('vehicle:teleport', () => {
      teleportedAt = performance.now()
    }),
    events.on('zone:enter', onEnter),
    events.on('zone:leave', onLeave),
    events.on('interact', onInteract),
    events.on('start', () => {
      // Hold the first card back a moment, so the opening picture is seen first.
      setTimeout(() => {
        started = true
        const zone = ctx.zones && ctx.zones.current
        if (handlesZone(zone) && !openFor && !cardZone) onEnter({ zone })
      }, FIRST_CARD_DELAY_MS)
      started = Boolean(ctx.config.flags.at && ctx.config.flags.at.site)
    }),
    events.on('resize', applyCameraOffset),
  ]

  /** Escape closes the panel; the stamp tells the pause sheet that this press was spent. */
  function onKey(event) {
    if (event.key !== 'Escape' || !openFor) return
    event.preventDefault()
    ctx.ui.escapedAt = performance.now()
    close()
  }
  window.addEventListener('keydown', onKey)

  function dispose() {
    for (const off of offs) off()
    window.removeEventListener('keydown', onKey)
    clearTimeout(plaqueTimer)
    clearTimeout(cardTimer)
    card.remove()
    plaque.remove()
    panel.remove()
  }

  const api = {
    /** Id of the site whose panel is open, or null. */
    current: null,
    get isOpen() {
      return openFor !== null
    },
    open,
    close,
    plaque: showPlaque,
    hideCard,
    dispose,
  }
  return api
}
