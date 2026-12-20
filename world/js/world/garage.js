/**
 * The garage: which car you drive and who you are, in the car and on foot.
 *
 * One choice of person. The six characters (Student, Office worker, Jogger, Professor, Salwar kameez, Sari)
 * each come in three outfits; whoever you pick walks (onfoot.js) AND sits at the wheel (pack drivers), in the
 * same clothes. The six original drivers stay as "Classic" figures that only exist in the car.
 *
 * Opening it moves the camera into a slow showroom orbit round the car (or round you, on foot) so every change
 * is seen on the real thing, applied as you move down the list. Keys: up and down choose, Q and E (or left and
 * right on the car list) change tab, left and right change the outfit, Enter keeps it, Esc or G closes.
 * It also owns the small prompts of the world: the "F  Get in / Get out" hint, the marker over your car when you
 * walk, and the vehicle name that appears as you take the wheel.
 *
 * Everything it can offer must follow dev/contracts/GARAGE-NODES.md; rig.js loads a pack and vehicle.js drives
 * it. A pack that is missing is left out, so the Runabout and the Driver are always there to fall back on.
 * The choice is kept in localStorage under 'kp.world.garage.v1' as { vehicle, hero } (hero 'student-2' is
 * the Student in outfit 2; 'driver', 'riya'... are the Classics).
 */
import * as THREE from 'three'
import { h, reducedMotion } from '../ui/dom.js'

const STORE_KEY = 'kp.world.garage.v1'
const MODELS = '../assets/models/world/'
const HERO_PACK = `${MODELS}hero.glb`
const CAST_PACK = `${MODELS}cast.glb`
const DRIVERS_PACK = `${MODELS}drivers.glb`

/**
 * The vehicles. `pack` and `car` are the contract; the rest is only what the picker shows before the
 * pack is loaded, and the pack's own display_name / blurb win once it is.
 */
const VEHICLES = [
  { id: 'runabout', pack: HERO_PACK, car: 'Runabout', label: 'hero', name: 'Runabout', blurb: 'The one you arrived in.', always: true },
  { id: 'rickshaw', pack: `${MODELS}car-rickshaw.glb`, car: 'Rickshaw', name: 'Auto Rickshaw', blurb: 'Three wheels, no doors.' },
  { id: 'ambassador', pack: `${MODELS}car-ambassador.glb`, car: 'Ambassador', name: 'Delhi Taxi', blurb: 'Soft springs, long bonnet.' },
  { id: 'pickup', pack: `${MODELS}car-pickup.glb`, car: 'Pickup', name: 'Pickup', blurb: 'A bed full of rope and crates.' },
]

/** The people: model key of the seated driver, and the two colours of each outfit (top, trousers or skirt). */
const PEOPLE = [
  { id: 'student', key: 'Student', name: 'Student', blurb: 'Backpack, a long way from home.', outfits: [['#9E4A36', '#1F4E8C'], ['#D9A23A', '#2A2826'], ['#3F6650', '#B8A584']] },
  { id: 'office', key: 'Office', name: 'Office worker', blurb: 'Tiffin carrier, on time.', outfits: [['#6FA8DC', '#6A5F58'], ['#A9D3B8', '#1F4E8C'], ['#F3EEDF', '#2A2826']] },
  { id: 'jogger', key: 'Jogger', name: 'Jogger', blurb: 'Always in a hurry, never late.', outfits: [['#D9472B', '#2A2826'], ['#1F4E8C', '#6A5F58'], ['#A9D3B8', '#1F4E8C']] },
  { id: 'professor', key: 'Professor', name: 'Professor', blurb: 'Books under one arm.', outfits: [['#B8432F', '#6A5F58'], ['#A0522D', '#B8A584'], ['#3F6650', '#C9B9A3']] },
  { id: 'salwar', key: 'Salwar', name: 'Salwar kameez', blurb: 'A dupatta in the wind.', outfits: [['#4FA9A6', '#F3EEDF'], ['#E8B4A8', '#D98C86'], ['#D9A44E', '#3F6650']] },
  { id: 'sari', key: 'Sari', name: 'Sari', blurb: 'The pallu over one shoulder.', outfits: [['#A9D3B8', '#E07B1F'], ['#F3EEDF', '#9E4A36'], ['#E8B4A8', '#3F6650']] },
]
const OUTFITS = [1, 2, 3]

/** The Classics (cast.glb and the hero pack): seated figures from before the outfits, car only. */
const CLASSICS = [
  { id: 'driver', pack: HERO_PACK, driver: 'Driver', name: 'The Driver', blurb: 'Goggles, scarf, and a long way to go.', always: true },
  { id: 'riya', pack: CAST_PACK, driver: 'DriverRiya', name: 'Riya', blurb: 'Salwar kameez, dupatta over one shoulder.' },
  { id: 'dadaji', pack: CAST_PACK, driver: 'DriverDadaji', name: 'Dadaji', blurb: 'Kurta, waistcoat and a flat cap.' },
  { id: 'dadi', pack: CAST_PACK, driver: 'DriverDadi', name: 'Dadi', blurb: 'Sari, spectacles, no hurry at all.' },
  { id: 'coder', pack: CAST_PACK, driver: 'DriverCoder', name: 'Coder', blurb: 'Hoodie, headphones, a bag of cables.' },
  { id: 'ranger', pack: CAST_PACK, driver: 'DriverRanger', name: 'Hiker', blurb: 'Wide brim, for the American half.' },
]

/** Every driver the car can hold: the 18 outfits first, then the Classics. */
const HEROES = [
  ...PEOPLE.flatMap(p =>
    OUTFITS.map(o => ({ id: `${p.id}-${o}`, pack: DRIVERS_PACK, driver: `Driver${p.key}${o}`, name: `${p.name} ${o}`, blurb: p.blurb, person: p.id, outfit: o }))
  ),
  ...CLASSICS,
]

const IN_REACH = 3.8 // metres from the car's centre: onfoot.js lets you in within 3.6
const compact = () => matchMedia('(max-width: 40rem), (max-aspect-ratio: 1/1)').matches
const coarse = () => matchMedia('(pointer: coarse)').matches

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const events = ctx.events
  const stored = read()
  /** Packs already checked: url -> boolean. A pack is only ever probed once. */
  const probed = new Map([[HERO_PACK, true]])
  let open = false
  let busy = false
  let dom = null
  let lastFocus = null
  let tab = 'car'
  let applyTimer = 0
  let showroom = null

  const state = {
    vehicle: VEHICLES.find(entry => entry.id === stored.vehicle) ? stored.vehicle : 'runabout',
    hero: (id => (HEROES.find(entry => entry.id === id) ? id : 'driver'))(stored.hero === 'sardar' ? 'dadaji' : stored.hero), // a saved pick of the retired id keeps its seat
  }

  function read() {
    try {
      const raw = localStorage.getItem(STORE_KEY)
      if (!raw) return {}
      const value = JSON.parse(raw)
      return value && typeof value === 'object' ? value : {}
    } catch {
      return {}
    }
  }

  function write() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ vehicle: state.vehicle, hero: state.hero }))
    } catch {
      // A visitor with storage switched off simply starts in the Runabout every time.
    }
  }

  /** Is this pack actually on the server? Asked once per pack, with a HEAD so nothing is downloaded twice. */
  async function available(url) {
    if (probed.has(url)) return probed.get(url)
    let ok = false
    try {
      const response = await fetch(url, { method: 'HEAD' })
      ok = response.ok
    } catch {
      ok = false
    }
    probed.set(url, ok)
    return ok
  }

  const heroOf = id => HEROES.find(entry => entry.id === id) || HEROES[HEROES.length - 6]
  const carOf = id => VEHICLES.find(entry => entry.id === id) || VEHICLES[0]

  /** The spec vehicle.setVehicle() wants, for the current choice of car and driver. */
  function spec(vehicleId = state.vehicle, heroId = state.hero) {
    const car = carOf(vehicleId)
    const hero = heroOf(heroId)
    return {
      id: car.id,
      pack: car.pack,
      car: car.car,
      label: car.label || car.id,
      driver: hero.driver,
      driverPack: hero.pack === car.pack ? undefined : hero.pack,
    }
  }

  /** Make the walker the person at the wheel (the clothes follow in both places). */
  function syncWalker(heroId) {
    const hero = heroOf(heroId)
    const onfoot = ctx.systems.onfoot
    if (!hero.person || !onfoot) return
    if (onfoot.choice.character !== hero.person || onfoot.choice.outfit !== hero.outfit) onfoot.choose(hero.person, hero.outfit)
  }

  /**
   * Put a choice under the visitor. Falls back to what is already there if the pack will not load.
   * @returns {Promise<boolean>} true when something changed
   */
  async function select(vehicleId, heroId) {
    if (busy || !ctx.vehicle || !ctx.vehicle.setVehicle) return false
    const nextVehicle = VEHICLES.find(entry => entry.id === vehicleId) ? vehicleId : state.vehicle
    const nextHero = HEROES.find(entry => entry.id === heroId) ? heroId : state.hero
    if (nextVehicle === state.vehicle && nextHero === state.hero) {
      syncWalker(nextHero)
      return false
    }
    busy = true
    render()
    const previous = { vehicle: state.vehicle, hero: state.hero }
    try {
      await ctx.vehicle.setVehicle(spec(nextVehicle, nextHero))
      state.vehicle = nextVehicle
      state.hero = nextHero
      write()
      syncWalker(nextHero)
      seatVisible()
      events.emit('garage:change', { vehicle: state.vehicle, hero: state.hero })
      return true
    } catch (error) {
      console.warn('garage: that one could not be loaded, keeping the one you are in', error)
      probed.set(spec(nextVehicle, nextHero).pack, false)
      state.vehicle = previous.vehicle
      state.hero = previous.hero
      return false
    } finally {
      busy = false
      render()
    }
  }

  /** A new car arrives with its driver in it: while you are on foot the seat stays empty. */
  function seatVisible() {
    const onfoot = ctx.systems.onfoot
    if (!onfoot || !onfoot.active) return
    const car = ctx.vehicle && ctx.vehicle.object
    if (!car) return
    car.traverse(node => {
      if (/^Driver/.test(node.name) && node.parent && !/^Driver/.test(node.parent.name)) node.visible = false
    })
  }

  // ------------------------------------------------------------------ the picker

  function build() {
    const sheet = h('div', { className: 'gx', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Garage', hidden: '' } })
    const title = h('h2', { className: 'gx-title' })
    const sub = h('p', { className: 'gx-sub' })
    const kicker = h('p', { className: 'gx-kicker' }, h('span', { className: 'gx-pip' }), 'Garage')
    const tabCar = h('button', { className: 'gx-tab', attrs: { type: 'button', role: 'tab' }, on: { click: () => setTab('car') } }, h('span', { className: 'gx-tab-k' }, 'Q'), 'Vehicle')
    const tabWho = h('button', { className: 'gx-tab', attrs: { type: 'button', role: 'tab' }, on: { click: () => setTab('who') } }, h('span', { className: 'gx-tab-k' }, 'E'), 'Character')
    const tabs = h('div', { className: 'gx-tabs', attrs: { role: 'tablist' } }, tabCar, tabWho)
    const list = h('div', { className: 'gx-list', attrs: { role: 'listbox' } })
    const outfit = h('div', { className: 'gx-outfits' })
    const done = h('button', { className: 'gx-done', attrs: { type: 'button' }, on: { click: () => hide() } }, 'Done')
    const keys = h('div', { className: 'gx-keys' })
    const panel = h('aside', { className: 'gx-panel' }, h('header', { className: 'gx-head' }, kicker, title, sub), tabs, list, outfit, done)
    sheet.append(h('div', { className: 'gx-bar gx-bar--top' }), panel, keys, h('div', { className: 'gx-bar gx-bar--bottom' }))
    document.body.append(sheet)
    sheet.addEventListener('click', event => {
      if (event.target === sheet) hide()
    })
    // On the document, not the sheet: picking an entry redraws the list, which drops the focus out of the
    // sheet, and the keys must still work then. Escape is kept from also pausing the drive.
    document.addEventListener('keydown', onKey, true)
    return { sheet, title, sub, tabs, tabCar, tabWho, list, outfit, keys }
  }

  function onKey(event) {
    if (!open || event.altKey || event.ctrlKey || event.metaKey) return
    const key = event.key
    const stop = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    if (key === 'Escape' || key === 'g' || key === 'G') return stop(), hide()
    if (key === 'q' || key === 'Q') return stop(), setTab('car')
    if (key === 'e' || key === 'E') return stop(), setTab('who')
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      stop()
      const rows = [...dom.list.querySelectorAll('.gx-row:not([disabled])')]
      if (!rows.length) return
      const at = rows.indexOf(document.activeElement)
      const next = rows[(at + (key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]
      next.focus()
      schedule(next.dataset.id)
      return
    }
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      stop()
      const dir = key === 'ArrowRight' ? 1 : -1
      if (tab === 'car') return setTab(dir > 0 ? 'who' : 'car')
      const hero = heroOf(state.hero)
      if (hero.person) pickPerson(hero.person, ((hero.outfit - 1 + dir + 3) % 3) + 1)
      else if (document.activeElement && document.activeElement.dataset.person) pickPerson(document.activeElement.dataset.person, 1)
    }
  }

  /** Moving down the list tries each one on the car after a short pause, so a quick pass does not load all of them. */
  function schedule(id) {
    clearTimeout(applyTimer)
    if (!id) return
    applyTimer = setTimeout(() => choose(id), 320)
  }

  function choose(id) {
    if (tab === 'car') return select(id, state.hero)
    // on the character tab ids are person ids ('student') or Classic ids ('driver')
    const person = PEOPLE.find(p => p.id === id)
    if (person) return pickPerson(person.id, heroOf(state.hero).person === person.id ? heroOf(state.hero).outfit : 1)
    return select(state.vehicle, id)
  }

  function pickPerson(personId, outfit) {
    clearTimeout(applyTimer)
    const id = `${personId}-${outfit}`
    const onfoot = ctx.systems.onfoot
    if (onfoot) onfoot.choose(personId, outfit)
    return select(state.vehicle, id)
  }

  function setTab(next) {
    if (tab === next) return
    tab = next
    render()
    focusCurrent()
  }

  function focusCurrent() {
    const row = dom.list.querySelector('.gx-row.is-on:not([disabled])') || dom.list.querySelector('.gx-row:not([disabled])')
    if (row) row.focus({ preventScroll: false })
  }

  function swatch(colours) {
    return h('span', { className: 'gx-sw', attrs: { 'aria-hidden': 'true' } }, h('i', { attrs: { style: `background:${colours[0]}` } }), h('i', { attrs: { style: `background:${colours[1]}` } }))
  }

  function row(entry, isOn, extra) {
    const ready = entry.always || probed.get(entry.pack) === true
    const unknown = !entry.always && !probed.has(entry.pack)
    // One whose pack is not built is left out: a greyed entry that does nothing reads as unfinished.
    if (!ready && !unknown) return null
    return h(
      'button',
      {
        className: `gx-row${isOn ? ' is-on' : ''}`,
        attrs: { type: 'button', role: 'option', 'aria-selected': String(isOn) },
        data: { id: entry.id, ...(extra && extra.person ? { person: extra.person } : {}) },
        on: { click: () => (clearTimeout(applyTimer), choose(entry.id)) },
      },
      h('span', { className: 'gx-row-n' }, extra && extra.n ? extra.n : ''),
      h('span', { className: 'gx-row-t' }, h('span', { className: 'gx-row-name' }, entry.name), h('span', { className: 'gx-row-blurb' }, entry.blurb)),
      extra && extra.swatch ? extra.swatch : null,
      h('span', { className: 'gx-row-tick', attrs: { 'aria-hidden': 'true' } })
    )
  }

  function render() {
    if (!dom) return
    const focused = document.activeElement
    const keepId = focused && dom.sheet.contains(focused) ? focused.dataset.id : null
    dom.sheet.classList.toggle('is-busy', busy)
    dom.tabCar.classList.toggle('is-on', tab === 'car')
    dom.tabWho.classList.toggle('is-on', tab === 'who')
    dom.tabCar.setAttribute('aria-selected', String(tab === 'car'))
    dom.tabWho.setAttribute('aria-selected', String(tab === 'who'))
    const hero = heroOf(state.hero)
    const car = carOf(state.vehicle)
    dom.list.replaceChildren()
    dom.outfit.replaceChildren()
    if (tab === 'car') {
      dom.title.textContent = car.name
      dom.sub.textContent = car.blurb
      VEHICLES.forEach((entry, i) => {
        const node = row(entry, entry.id === state.vehicle, { n: String(i + 1).padStart(2, '0') })
        if (node) dom.list.append(node)
      })
      dom.keys.replaceChildren(...keyHints([['↑ ↓', 'Choose'], ['← →', 'Tab'], ['Enter', 'Keep'], ['Esc', 'Close']]))
    } else {
      dom.title.textContent = hero.person ? PEOPLE.find(p => p.id === hero.person).name : hero.name
      dom.sub.textContent = hero.person ? `Outfit ${hero.outfit}. The same person walks and drives.` : hero.blurb
      PEOPLE.forEach((p, i) => {
        const outfitNow = hero.person === p.id ? hero.outfit : 1
        const node = row({ id: p.id, name: p.name, blurb: p.blurb, pack: DRIVERS_PACK }, hero.person === p.id, { n: String(i + 1).padStart(2, '0'), swatch: swatch(p.outfits[outfitNow - 1]), person: p.id })
        if (node) dom.list.append(node)
      })
      if (probed.get(CAST_PACK) !== false) {
        dom.list.append(h('p', { className: 'gx-group' }, 'Classics (car only)'))
        for (const c of CLASSICS) {
          const node = row(c, hero.id === c.id, { n: '' })
          if (node) dom.list.append(node)
        }
      }
      if (hero.person) {
        const p = PEOPLE.find(x => x.id === hero.person)
        dom.outfit.append(h('p', { className: 'gx-group' }, 'Outfit'))
        const chips = h('div', { className: 'gx-chips' })
        OUTFITS.forEach(o => {
          chips.append(
            h('button', { className: `gx-chip${o === hero.outfit ? ' is-on' : ''}`, attrs: { type: 'button', 'aria-pressed': String(o === hero.outfit), 'aria-label': `Outfit ${o}` }, on: { click: () => pickPerson(p.id, o) } }, swatch(p.outfits[o - 1]), h('span', { text: String(o) }))
          )
        })
        dom.outfit.append(chips)
      }
      dom.keys.replaceChildren(...keyHints([['↑ ↓', 'Person'], ['← →', 'Outfit'], ['Q E', 'Tab'], ['Esc', 'Close']]))
    }
    if (keepId) {
      const again = [...dom.list.querySelectorAll('.gx-row')].find(b => b.dataset.id === keepId)
      if (again) again.focus({ preventScroll: true })
    }
  }

  function keyHints(pairs) {
    return pairs.map(([k, label]) => h('span', { className: 'gx-hint' }, h('kbd', { className: 'gx-kbd' }, k), label))
  }

  // ------------------------------------------------------------------ the showroom

  function focusPoint() {
    const onfoot = ctx.systems.onfoot
    if (onfoot && onfoot.active && ctx.player && ctx.player.position) return new THREE.Vector3(ctx.player.position.x, ctx.player.position.y + 0.95, ctx.player.position.z)
    const v = ctx.vehicle
    return v && v.position ? new THREE.Vector3(v.position.x, v.position.y + 0.9, v.position.z) : null
  }

  function enterShowroom() {
    const cam = ctx.camera
    const centre = focusPoint()
    if (!cam || !centre || !cam.setMode) return
    const v = ctx.vehicle
    const onfoot = ctx.systems.onfoot && ctx.systems.onfoot.active
    showroom = { mode: cam.mode, parked: v ? v.parked : false }
    if (v && !onfoot) v.parked = true
    cam.setMode('cinematic', {
      orbit: { center: centre, distance: onfoot ? 3.4 : 6.6, pitch: onfoot ? 0.12 : 0.2, speed: reducedMotion() ? 0 : 0.28, heading: (v ? v.heading : 0) + 2.5 },
      fov: 38,
      seconds: reducedMotion() ? 0 : 0.9,
      frameY: compact() ? 0.36 : 0,
    })
  }

  function leaveShowroom() {
    const cam = ctx.camera
    if (!showroom) return
    const v = ctx.vehicle
    if (v) v.parked = showroom.parked
    if (cam && cam.setMode) cam.setMode(showroom.mode === 'cinematic' || showroom.mode === 'free' ? 'follow' : showroom.mode || 'follow', { seconds: reducedMotion() ? 0 : 0.8 })
    showroom = null
  }

  async function show() {
    if (open) return
    if (!dom) dom = build()
    open = true
    lastFocus = document.activeElement
    dom.sheet.removeAttribute('hidden')
    document.documentElement.classList.add('gx-open')
    dom.sheet.classList.toggle('is-still', reducedMotion())
    tab = 'car'
    render()
    if (ctx.input) ctx.input.enabled = false
    enterShowroom()
    hidePrompt()
    // Find out what is really on the server, then redraw: a pack built since the last visit appears now.
    await Promise.all([...VEHICLES, ...HEROES].filter(entry => !entry.always).map(entry => available(entry.pack)))
    if (open) {
      render()
      focusCurrent()
    }
  }

  function hide() {
    if (!open) return
    open = false
    clearTimeout(applyTimer)
    dom.sheet.setAttribute('hidden', '')
    document.documentElement.classList.remove('gx-open')
    if (ctx.input) ctx.input.enabled = true
    leaveShowroom()
    if (lastFocus && lastFocus.isConnected) lastFocus.blur && lastFocus.blur()
  }

  function toggle() {
    if (open) hide()
    else show()
  }

  // The stored choice is put under the visitor once, after the world has settled.
  let applied = false
  async function applyStored() {
    applied = true
    // a person chosen on foot before the garage existed with this id: the walker's choice stands in the car too
    if (state.vehicle === 'runabout' && state.hero === 'driver') return
    const chosen = spec()
    if (!(await available(chosen.pack))) {
      state.hero = state.hero.includes('-') ? 'driver' : state.hero
      if (!(await available(spec().pack))) {
        state.vehicle = 'runabout'
        state.hero = 'driver'
      }
      write()
      return
    }
    // The state already holds the saved pick, but the car still holds what it started with (the Runabout
    // and the Driver), and select() does nothing for a pick equal to the state: start from what the car holds.
    const saved = { vehicle: state.vehicle, hero: state.hero }
    state.vehicle = 'runabout'
    state.hero = 'driver'
    await select(saved.vehicle, saved.hero).catch(() => {})
    syncWalker(state.hero)
  }

  // ------------------------------------------------------------------ the prompts of the world

  let prompt = null
  let marker = null
  let banner = null
  let blink = null
  let stillFor = 0
  let promptKey = ''
  const _p = new THREE.Vector3()

  function buildPrompts() {
    prompt = h('div', { className: 'gx-prompt', attrs: { role: 'status', 'aria-live': 'polite' }, hidden: true })
    marker = h('div', { className: 'gx-marker', attrs: { 'aria-hidden': 'true' }, hidden: true }, h('span', { className: 'gx-marker-d' }), h('span', { className: 'gx-marker-t' }))
    banner = h('div', { className: 'gx-banner', attrs: { 'aria-hidden': 'true' } }, h('span', { className: 'gx-banner-k' }), h('span', { className: 'gx-banner-n' }), h('span', { className: 'gx-banner-s' }))
    blink = h('div', { className: 'gx-blink', attrs: { 'aria-hidden': 'true' } })
    document.body.append(prompt, marker, banner, blink)
  }

  function setPrompt(key, keyLabel, text, sub) {
    const id = `${key}|${keyLabel}|${text}|${sub || ''}`
    if (id === promptKey) return
    promptKey = id
    if (!key) {
      prompt.hidden = true
      return
    }
    prompt.replaceChildren(h('kbd', { className: 'gx-kbd gx-kbd--big' }, keyLabel), h('span', { className: 'gx-prompt-t' }, text), sub ? h('span', { className: 'gx-prompt-s' }, sub) : null)
    prompt.hidden = false
  }

  function hidePrompt() {
    setPrompt('', '', '')
    if (marker) marker.hidden = true
  }

  function showBanner() {
    if (!banner) return
    const car = carOf(state.vehicle)
    const hero = heroOf(state.hero)
    banner.querySelector('.gx-banner-k').textContent = 'Vehicle'
    banner.querySelector('.gx-banner-n').textContent = car.name
    banner.querySelector('.gx-banner-s').textContent = hero.person ? `${PEOPLE.find(p => p.id === hero.person).name}, outfit ${hero.outfit}` : hero.name
    banner.classList.remove('is-on')
    void banner.offsetWidth
    banner.classList.add('is-on')
  }

  let pausedNow = false
  events.on('pause', ({ paused }) => {
    pausedNow = Boolean(paused)
    if (paused) hidePrompt()
  })
  /** A short dip of the picture: hides the one frame where the figure appears or the seat fills. */
  function dip() {
    if (!blink || reducedMotion()) return
    blink.classList.remove('is-on')
    void blink.offsetWidth
    blink.classList.add('is-on')
  }

  events.on('onfoot:change', ({ active }) => {
    if (!prompt) buildPrompts()
    dip()
    if (!active) setTimeout(showBanner, 250)
  })
  events.on('garage:change', () => {
    if (!open) showBanner()
  })

  /** Per frame: the F prompt, the marker over the car. */
  function prompts(dt) {
    if (!prompt) buildPrompts()
    const onfoot = ctx.systems.onfoot
    const v = ctx.vehicle
    if (open || pausedNow || document.querySelector('dialog[open]') || !v || !v.position || !onfoot) {
      hidePrompt()
      return
    }
    const carName = carOf(state.vehicle).name
    if (onfoot.active) {
      const p = ctx.player && ctx.player.position
      if (!p) return hidePrompt()
      const d = Math.hypot(v.position.x - p.x, v.position.z - p.z)
      if (!coarse()) setPrompt('in', 'F', d < IN_REACH ? 'Get in' : 'Call the car', carName)
      else setPrompt('', '', '')
      // the marker: a diamond over the car with its name and distance
      _p.set(v.position.x, v.position.y + 2.4, v.position.z).project(ctx.renderer.camera)
      const visible = _p.z < 1 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1 && d > 2.2
      marker.hidden = !visible
      if (visible) {
        marker.style.transform = `translate3d(${((_p.x * 0.5 + 0.5) * innerWidth).toFixed(1)}px, ${((-_p.y * 0.5 + 0.5) * innerHeight).toFixed(1)}px, 0)`
        marker.querySelector('.gx-marker-t').textContent = `${carName} · ${Math.round(d)} m`
      }
      stillFor = 0
      return
    }
    marker.hidden = true
    const speed = Math.hypot(v.velocity ? v.velocity.x : 0, v.velocity ? v.velocity.z : 0)
    stillFor = speed < 1 ? stillFor + dt : 0
    if (stillFor > 1.4 && !coarse()) setPrompt('out', 'F', 'Get out', 'G  Garage')
    else setPrompt('', '', '')
  }

  function poll(dt) {
    if (!applied && ctx.vehicle && ctx.vehicle.setVehicle) applyStored()
    if (ctx.input && ctx.input.actions.garage) toggle()
    try {
      prompts(dt || 0.016)
    } catch (error) {
      // the prompts are a nicety: never let one stop the frame
    }
  }

  function dispose() {
    document.removeEventListener('keydown', onKey, true)
    for (const node of [dom && dom.sheet, prompt, marker, banner]) if (node) node.remove()
  }

  return {
    vehicles: VEHICLES,
    heroes: HEROES,
    people: PEOPLE,
    state,
    select,
    spec,
    show,
    hide,
    toggle,
    get isOpen() {
      return open
    },
    poll,
    dispose,
  }
}
