// The page's hidden finds and their interface: the notice, the list of finds, the command
// palette, and one small handler per find. Loaded once the page is idle (or at the first input),
// never on the way to first paint. Every handler waits for its trigger and does nothing until then:
// no timers or frames at rest, no assets fetched up front.
//
// The ledger is js/eggs.js (the entries live there; a claim code is only stored as a SHA-256).
// Test hook: window.__finds = { ready, list(), trigger(id), setClock(hours), setIdle(ms) }.

import { eggs, EGGS } from './eggs.js'
import { openSheet, closeSheet } from './site.js'

const root = document.documentElement
const $ = (sel, scope = document) => scope.querySelector(sel)
const $$ = (sel, scope = document) => [...scope.querySelectorAll(sel)]
const mq = q => typeof matchMedia === 'function' && matchMedia(q).matches
const reduced = () => mq('(prefers-reduced-motion: reduce)')
const pinched = () => !!(window.visualViewport && window.visualViewport.scale > 1.01)
const touchOnly = mq('(any-hover: none) and (any-pointer: coarse)')
const isField = t => t instanceof Element && t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null
const modalOpen = () => !!document.querySelector('dialog[open]')
const hero = () => window.__hero || null

// Finds that need a keyboard-and-devtools visitor are left out of the list on a touch-only device
const NEEDS_DESKTOP = new Set(['page-console', 'page-source'])
const listed = e => !(touchOnly && NEEDS_DESKTOP.has(e.id))

const api = (window.__finds = window.__finds || {})
api.ready = false
const triggers = {} // id -> the same function the real trigger ends in
let clockHour = null
let idleMs = 45000

function guard(name, fn) {
  try {
    return fn()
  } catch (err) {
    console.warn(`[finds] ${name} failed`, err)
    return undefined
  }
}

// ------------------------------------------------------------------ the ledger, the notice, the seal
const notice = $('#find-notice')
let noticeTimer = 0

function announce(egg) {
  if (!notice || !egg) return
  const mark = document.createElement('i')
  mark.className = 'find-mark'
  mark.setAttribute('aria-hidden', 'true')
  const num = document.createElement('span')
  num.className = 'find-num'
  num.textContent = `Find ${eggs.list().filter(e => e.found && listed(e)).length} of ${eggs.list().filter(listed).length}`
  const title = document.createElement('span')
  title.className = 'find-title'
  title.textContent = egg.title
  notice.replaceChildren(mark, num, ' ', title)
  notice.classList.remove('is-on')
  void notice.offsetWidth
  notice.classList.add('is-on')
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.classList.remove('is-on')
    noticeTimer = setTimeout(() => {
      noticeTimer = 0
      notice.replaceChildren()
    }, 500)
  }, 5200)
}

const ALL_EXCEPT = new Set(['page-all', 'page-night']) // the night find needs a real midnight visit

function checkAll() {
  const need = eggs.list('page').filter(e => !ALL_EXCEPT.has(e.id) && listed(e))
  if (need.length && need.every(e => e.found)) eggs.found('page-all')
}

function syncSeal() {
  const seal = $('#mark-seal')
  if (seal) seal.hidden = !eggs.has('page-all')
}

function found(id) {
  return eggs.found(id)
}

eggs.onChange(({ id, egg }) => {
  if (id && egg) {
    announce(egg)
    if (id !== 'page-all') checkAll()
  }
  syncSeal()
  if (findsDlg && findsDlg.open) renderFinds()
})

// ------------------------------------------------------------------ the list of finds
const findsDlg = $('#finds-dialog')

function when(iso) {
  try {
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  } catch {
    return ''
  }
}

function findRow(e) {
  const li = document.createElement('li')
  const box = document.createElement('div')
  if (e.found) {
    li.className = 'is-found'
    const t = document.createElement('p')
    t.className = 'find-title'
    t.textContent = e.title
    const w = document.createElement('p')
    w.className = 'find-when'
    w.textContent = `Found ${when(e.at)}`
    box.append(t, w)
  } else {
    const h = document.createElement('p')
    h.className = 'find-hint'
    h.textContent = e.hint
    box.append(h)
  }
  li.append(box)
  return li
}

function renderFinds() {
  const page = eggs.list('page').filter(listed)
  const isle = eggs.list('island')
  const c = $('#finds-count')
  if (c) {
    const here = page.filter(e => e.found).length
    c.textContent = `${here + eggs.count('island')} of ${page.length + isle.length} found. ${here} of ${page.length} on this page.`
  }
  const pl = $('#finds-page')
  if (pl) pl.replaceChildren(...page.map(findRow))
  const wl = $('#finds-world')
  if (wl) {
    if (isle.length) wl.replaceChildren(...isle.map(findRow))
    else {
      const li = document.createElement('li')
      li.className = 'finds-empty'
      li.textContent = 'Nothing is listed from the world yet.'
      wl.replaceChildren(li)
    }
  }
  const u = $('#finds-unlock')
  if (u) {
    u.hidden = false
    u.textContent = eggs.has('page-all')
      ? 'The seal is yours. In the world the car now wears a gilded trim.'
      : 'Find everything on this page and the car in the world gets a gilded trim.'
  }
}

function openFinds(opener) {
  if (!findsDlg) return
  renderFinds()
  openSheet(findsDlg, { opener: opener || null })
}

// ------------------------------------------------------------------ the command palette
const palDlg = $('#palette-dialog')
const palIn = $('#palette-input')
const palList = $('#palette-list')
const palEmpty = $('#palette-empty')
const KONAMI_WORDS = 'up up down down left right left right b a'
let palItems = []
let palShown = []
let palActive = 0
let palOpener = null

const goHash = id => {
  const el = document.getElementById(id)
  if (!el) return
  if (location.hash === '#' + id) el.scrollIntoView({ block: 'start' })
  else location.hash = '#' + id
}

function goWorld(at) {
  const a = (at && $(`a[data-world-link][data-at="${at}"]`)) || $('a[data-world-link]')
  if (a) a.click()
  else location.href = at ? `world/?at=${at}` : 'world/'
}

function openTerminalNow(opener) {
  return import('./site.js').then(m => m.openTerminal(opener || document.activeElement))
}

function buildItems() {
  const out = []
  const add = (label, kind, run, keys = '') => out.push({ label, kind, run, hay: `${label} ${kind} ${keys}`.toLowerCase() })
  for (const a of $$('#contents .contents-list a[href^="#"]')) {
    const id = a.getAttribute('href').slice(1)
    add(a.textContent.trim(), id === 'home' ? 'Top' : 'Section', () => goHash(id), id)
  }
  for (const w of $$('#works .work[data-item="project"]')) {
    const t = ($('[data-field="title"]', w) || {}).textContent || ''
    const cat = ($('[data-field="category"]', w) || {}).textContent || ''
    const tags = $$('[data-field="tags"] li', w).map(li => li.textContent).join(' ')
    add(t.trim(), 'Selected work', () => goHash(w.id), `${cat} ${tags} project`)
  }
  for (const a of $$('a[data-resume]')) {
    const g = a.dataset.resume === 'us' ? 'Resume (US)' : 'Resume (Global)'
    add(`Download ${g}`, 'Resume', () => a.click(), 'pdf cv')
  }
  add('Enter the world', 'World', () => goWorld(), 'drive road explore 3d')
  for (const a of $$('#route-map a[data-at]:not([data-secret])')) {
    const t = a.querySelector('title')
    add((t ? t.textContent : a.textContent).trim(), 'In the world', () => goWorld(a.dataset.at), 'landmark world')
  }
  for (const c of ['auto', 'light', 'dark']) add(`Theme: ${c[0].toUpperCase()}${c.slice(1)}`, 'Action', () => window.kpTheme && window.kpTheme.set(c), `colour ${c} mode`)
  add('Open the terminal', 'Action', () => openTerminalNow(palOpener), 'kp shell command line')
  add('Open the list of finds', 'Action', () => openFinds(palOpener), 'easter eggs hidden secrets')
  add('Print the resume', 'Action', () => window.print(), 'paper pdf')
  return out
}

function filterItems(q) {
  const toks = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!toks.length) return palItems.filter(i => i.kind === 'Section' || i.kind === 'Top' || i.kind === 'Action').slice(0, 14)
  const scored = []
  palItems.forEach((it, idx) => {
    let score = 0
    for (const t of toks) {
      const at = it.hay.indexOf(t)
      if (at < 0) return
      score += it.label.toLowerCase().startsWith(t) ? 0 : /(^|[\s(:])/.test(it.hay[at - 1] || ' ') ? 1 : 2
    }
    scored.push([score, idx, it])
  })
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 40).map(s => s[2])
}

function paintPalette(msg) {
  if (!palList) return
  palList.replaceChildren(
    ...palShown.map((it, i) => {
      const li = document.createElement('li')
      li.setAttribute('role', 'option')
      li.id = `pal-${i}`
      li.setAttribute('aria-selected', i === palActive ? 'true' : 'false')
      const l = document.createElement('span')
      l.className = 'p-label'
      l.textContent = it.label
      const k = document.createElement('span')
      k.className = 'p-kind'
      k.textContent = it.kind
      li.append(l, k)
      li.addEventListener('click', () => runPalette(it))
      return li
    }),
  )
  if (palIn) palIn.setAttribute('aria-activedescendant', palShown.length ? `pal-${palActive}` : '')
  if (palEmpty) {
    palEmpty.hidden = !(msg || !palShown.length)
    palEmpty.textContent = msg || (palShown.length ? '' : 'Nothing matches. Try a section, a project or a landmark.')
  }
}

function updatePalette() {
  const q = palIn ? palIn.value : ''
  palShown = filterItems(q)
  palActive = 0
  paintPalette()
}

function moveActive(delta) {
  if (!palShown.length) return
  palActive = (palActive + delta + palShown.length) % palShown.length
  $$('[role="option"]', palList).forEach((li, i) => li.setAttribute('aria-selected', i === palActive ? 'true' : 'false'))
  if (palIn) palIn.setAttribute('aria-activedescendant', `pal-${palActive}`)
  const li = $(`#pal-${palActive}`, palList)
  if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' })
}

function runPalette(it) {
  if (!it) return
  const opener = palOpener
  closeSheet(palDlg, { restoreFocus: false })
  guard('palette action', () => it.run(opener))
}

function palSecret(q) {
  const t = q.trim().toLowerCase()
  if (t === 'xyzzy') {
    triggers['page-palette']()
    paintPalette('Nothing happens.')
    return true
  }
  if (t === KONAMI_WORDS) {
    closeSheet(palDlg, { restoreFocus: false })
    triggers['page-konami']()
    return true
  }
  if (/^claim\s+\S/.test(t)) {
    eggs.claim(q.trim().replace(/^claim\s+/i, '').toLowerCase()).then(hit => {
      paintPalette(hit ? (hit.fresh ? `Claimed: ${hit.egg.title}` : `Already claimed: ${hit.egg.title}`) : 'That code opens nothing.')
    })
    return true
  }
  return false
}

function openPalette(opener) {
  if (!palDlg || !palIn) return
  if (palDlg.open) {
    palIn.focus()
    return
  }
  palOpener = opener || (document.activeElement instanceof HTMLElement ? document.activeElement : null)
  palItems = buildItems()
  palIn.value = ''
  palShown = filterItems('')
  palActive = 0
  paintPalette()
  openSheet(palDlg, { opener: palOpener })
  palIn.focus()
}

function initPalette() {
  if (!palDlg || !palIn) return
  palIn.addEventListener('input', () => {
    updatePalette()
    if (palIn.value.trim().toLowerCase() === 'xyzzy') palSecret(palIn.value)
  })
  palIn.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') (e.preventDefault(), moveActive(1))
    else if (e.key === 'ArrowUp') (e.preventDefault(), moveActive(-1))
    else if (e.key === 'Home' && palShown.length) (e.preventDefault(), moveActive(-palActive))
    else if (e.key === 'End' && palShown.length) (e.preventDefault(), moveActive(palShown.length - 1 - palActive))
    else if (e.key === 'Enter') {
      e.preventDefault()
      if (palSecret(palIn.value)) return
      const t = palIn.value.trim().toLowerCase()
      if (['world', 'drive', 'dark', 'light', 'kp'].includes(t)) found('page-word')
      runPalette(palShown[palActive])
    }
  })
  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (modalOpen() && !palDlg.open) return
      e.preventDefault()
      if (palDlg.open) closeSheet(palDlg)
      else openPalette(document.activeElement)
    } else if (e.key === '/' && !mod && !e.altKey && !isField(e.target) && !modalOpen()) {
      e.preventDefault()
      openPalette(document.activeElement)
    }
  })
  document.addEventListener('kp:open', e => {
    const d = e.detail || {}
    if (d.what === 'palette') openPalette(d.opener)
    else if (d.what === 'finds') openFinds(d.opener)
  })
}

// ------------------------------------------------------------------ the finds
// Each handler waits for its trigger. `triggers[id]` is the function the real trigger ends in, so
// window.__finds.trigger(id) takes the same path (a claim-code find has no code in this file: it just marks the find).

triggers['page-source'] = () => found('page-source')
triggers['page-robots'] = () => found('page-robots')
triggers['page-humans'] = () => found('page-humans')
triggers['page-404'] = () => found('page-404')
triggers['page-palette'] = () => found('page-palette')

// page-console: a greeting, and window.kp
function initConsole() {
  const kp = {
    help() {
      found('page-console')
      const lines = [
        'kp.help()          this list',
        'kp.finds()         what has been found so far',
        'kp.world()         drive off to the world',
        'kp.theme(name)     auto, light or dark',
        '',
        'Other places to look: the terminal (a button in the header), the jump bar (Cmd or Ctrl + K), and /robots.txt.',
      ]
      console.log(lines.join('\n'))
      return 'ok'
    },
    finds() {
      const list = eggs.list()
      console.table(list.map(e => ({ find: e.found ? e.title : '?', hint: e.found ? '' : e.hint, found: e.found ? e.at.slice(0, 10) : '' })))
      return `${eggs.count()} of ${eggs.total()}`
    },
    world() {
      goWorld()
      return 'opening the world'
    },
    theme(name) {
      const c = String(name || '').toLowerCase()
      if (!['auto', 'light', 'dark'].includes(c)) return 'theme(name): auto, light or dark'
      if (window.kpTheme) window.kpTheme.set(c)
      return c
    },
  }
  window.kp = kp
  triggers['page-console'] = () => kp.help()
  console.log('%c KP %c Hello from the console. Type kp.help() for what it understands.', 'background:#C9A227;color:#1B1915;font-weight:700;padding:2px 6px', 'color:#7A5C14;font-weight:600')
}

// page-terminal and page-dotfile: watch the shell once it has loaded
function attachTerminal(t) {
  if (!t || attachTerminal.done) return
  attachTerminal.done = true
  t.onRun(e => {
    if (!e.ok) return
    if (e.hidden) found('page-terminal')
    if (e.name === 'cat' && e.args.join(' ').toLowerCase().replace(/\//g, '') === '.plan') found('page-dotfile')
  })
}
triggers['page-terminal'] = () => found('page-terminal')
triggers['page-dotfile'] = () => found('page-dotfile')

// page-konami: up up down down left right left right B A, outside a text field
function squaresFall() {
  if (reduced() || pinched() || !document.body.animate) return
  const host = document.createElement('div')
  host.className = 'kp-fall'
  host.setAttribute('aria-hidden', 'true')
  const n = 22
  const anims = []
  for (let i = 0; i < n; i++) {
    const s = document.createElement('i')
    s.style.left = `${((i + 0.5) / n) * 100}vw`
    host.append(s)
    anims.push(
      s.animate(
        [
          { transform: 'translate3d(0, -12px, 0)', opacity: 0 },
          { transform: 'translate3d(0, 10vh, 0)', opacity: 1, offset: 0.18 },
          { transform: 'translate3d(0, 105vh, 0)', opacity: 0.9 },
        ],
        { duration: 1000, delay: Math.abs(i - n / 2) * 26, easing: 'cubic-bezier(.5, 0, .9, .6)', fill: 'both' },
      ),
    )
  }
  document.body.append(host)
  Promise.all(anims.map(a => a.finished.catch(() => {}))).then(() => host.remove())
  setTimeout(() => host.remove(), 2600) // a hidden tab never finishes an animation
}

triggers['page-konami'] = () => {
  found('page-konami')
  const h = hero()
  if (h && typeof h.spin === 'function') h.spin()
  squaresFall()
}

function initKonami() {
  const seq = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']
  let at = 0
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || isField(e.target)) return
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    if (k === seq[at]) {
      at++
      if (at === seq.length) {
        at = 0
        triggers['page-konami']()
      }
    } else at = k === seq[0] ? 1 : 0
  })
}

// page-monogram: five presses on the monogram within three seconds
function initMonogram() {
  const mark = $('#monogram')
  if (!mark) return
  const times = []
  mark.addEventListener('click', () => {
    const now = performance.now()
    times.push(now)
    while (times.length && now - times[0] > 3000) times.shift()
    if (times.length >= 5) {
      times.length = 0
      triggers['page-monogram']()
    }
  })
}
triggers['page-monogram'] = () => {
  const first = found('page-monogram')
  const svg = $('#monogram .mark-svg')
  if (first && svg && !reduced() && svg.animate) {
    svg.animate(
      [{ transform: 'rotate(0deg) scale(1)' }, { transform: 'rotate(180deg) scale(1.22)', offset: 0.5 }, { transform: 'rotate(360deg) scale(1)' }],
      { duration: 900, easing: 'cubic-bezier(.65, 0, .35, 1)' },
    )
  }
  setTimeout(() => openFinds($('#monogram')), first && !reduced() ? 700 : 0)
}

// page-word: type a word while no field has focus
function initWords() {
  const buf = []
  const words = {
    world: () => goWorld(),
    drive: () => goWorld(),
    dark: () => window.kpTheme && window.kpTheme.set('dark'),
    light: () => window.kpTheme && window.kpTheme.set('light'),
    kp: () => openTerminalNow(document.activeElement),
  }
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1 || isField(e.target) || modalOpen()) return
    const h = hero()
    if (h && h.capturing) return // the laptop is taking the typing
    const now = performance.now()
    if (buf.length && now - buf[buf.length - 1].t > 1500) buf.length = 0
    buf.push({ k: e.key.toLowerCase(), t: now })
    if (buf.length > 8) buf.shift()
    const typed = buf.map(b => b.k).join('')
    for (const w of Object.keys(words)) {
      if (typed.endsWith(w)) {
        buf.length = 0
        triggers['page-word'](w)
        return
      }
    }
  })
  triggers['page-word'] = w => {
    found('page-word')
    const run = words[w] || words.kp
    guard('word', run)
  }
}

// page-keys: the laptop's keys light, and typing lands at its prompt
function initKeys() {
  if (touchOnly || initKeys.done) return
  const register = () => {
    if (initKeys.done) return
    initKeys.done = true
    if (!EGGS.some(e => e.id === 'page-keys')) {
      const egg = { id: 'page-keys', where: 'page', title: 'Keys that light', hint: 'The laptop hears the keyboard. Hover it, or focus it, and type.' }
      const at = EGGS.findIndex(e => e.id === 'page-lid')
      EGGS.splice(at < 0 ? EGGS.length : at, 0, egg)
    }
    triggers['page-keys'] = () => found('page-keys')
    document.addEventListener(
      'keydown',
      e => {
        const h = hero()
        if (!h || !h.ready || e.metaKey || e.ctrlKey || e.altKey || !h.capturing || h.lidDeg < 8) return
        if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Enter') triggers['page-keys']()
      },
      true,
    )
    if (findsDlg && findsDlg.open) renderFinds()
    syncSeal()
  }
  const h = hero()
  if (h && h.keys) register()
  else document.addEventListener('hero:keys', register, { once: true })
}

// page-lid: closing the lid puts the page to sleep; opening it wakes both
function initLid() {
  triggers['page-lid'] = () => found('page-lid')
  document.addEventListener('hero:lid', e => {
    const closed = !!(e.detail && e.detail.closed)
    const h = hero()
    root.classList.toggle('is-asleep', closed)
    if (h && h.reel) closed ? h.reel.sleep() : h.reel.wake()
    if (closed) triggers['page-lid']()
  })
}

// page-idle: after a while without input, the laptop's screen becomes a screensaver
function initIdle() {
  if (reduced()) return
  const box = $('#hero-laptop')
  if (!box) return
  let last = performance.now()
  let timer = 0
  let saver = false
  let visible = false
  const stamp = () => {
    last = performance.now()
    if (saver) stop()
  }
  const inputs = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']
  const start = () => {
    const h = hero()
    if (!h || !h.reel || !h.ready || h.lidDeg < 8 || h.reel.live) return false
    saver = true
    root.classList.add('is-saver')
    h.reel.screensaver(true)
    found('page-idle')
    return true
  }
  function stop() {
    saver = false
    root.classList.remove('is-saver')
    const h = hero()
    if (h && h.reel) h.reel.screensaver(false)
  }
  const arm = remaining => {
    clearTimeout(timer)
    timer = 0
    if (!visible) return
    timer = setTimeout(
      () => {
        timer = 0
        const left = idleMs - (performance.now() - last)
        if (left > 50) return arm(left)
        if (!saver) start()
      },
      Math.max(0, remaining == null ? idleMs - (performance.now() - last) : remaining),
    )
  }
  for (const t of inputs) addEventListener(t, stamp, { passive: true, capture: true })
  triggers['page-idle'] = () => {
    if (!start()) found('page-idle')
  }
  api.setIdle = ms => {
    idleMs = Number(ms) || 45000
    last = performance.now()
    arm()
  }
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      visible = entries[entries.length - 1].isIntersecting
      arm()
    })
    io.observe(box)
  }
  const r = box.getBoundingClientRect()
  visible = r.bottom > 0 && r.top < innerHeight
  arm()
}

// page-print: printing the page (the print stylesheet makes it the clean resume)
function initPrint() {
  triggers['page-print'] = () => found('page-print')
  addEventListener('beforeprint', () => triggers['page-print']())
}

// page-night: arriving between midnight and five, local time
function hourNow() {
  return clockHour == null ? new Date().getHours() : clockHour
}
function checkNight() {
  const h = hourNow()
  if (!(h >= 0 && h < 5)) return false
  const line = $('#night-line')
  if (line) {
    line.textContent = 'The night watch. It is after midnight where you are, and this page noticed.'
    line.hidden = false
  }
  found('page-night')
  return true
}
triggers['page-night'] = () => {
  if (!checkNight()) found('page-night')
}
api.setClock = h => {
  clockHour = h == null ? null : Number(h)
  checkNight()
}

// page-bottom: three more pushes against the end of the page within two seconds
function initBottom() {
  const attempts = []
  let lastAt = -1e9
  let touchY = null
  const atEnd = () => scrollY + innerHeight >= root.scrollHeight - 3
  const attempt = () => {
    if (!atEnd()) {
      attempts.length = 0
      return
    }
    const now = performance.now()
    if (now - lastAt < 180) return // one swipe is one attempt, however many events it sends
    lastAt = now
    attempts.push(now)
    while (attempts.length && now - attempts[0] > 2000) attempts.shift()
    if (attempts.length >= 3) {
      attempts.length = 0
      triggers['page-bottom']()
    }
  }
  addEventListener('wheel', e => e.deltaY > 0 && !e.ctrlKey && attempt(), { passive: true })
  addEventListener('keydown', e => {
    if (!isField(e.target) && !modalOpen() && ['ArrowDown', 'PageDown', 'End', ' '].includes(e.key)) attempt()
  })
  addEventListener('touchstart', e => (touchY = e.touches[0] ? e.touches[0].clientY : null), { passive: true })
  addEventListener(
    'touchmove',
    e => {
      const y = e.touches[0] ? e.touches[0].clientY : null
      if (touchY != null && y != null && touchY - y > 24) {
        touchY = y
        attempt()
      }
    },
    { passive: true },
  )
}
triggers['page-bottom'] = () => {
  const line = $('#last-line')
  if (line && line.hidden) {
    line.replaceChildren()
    line.append('That is the last line. One more place is on the map: ')
    const a = document.createElement('a')
    a.className = 'link'
    a.href = 'world/?at=secret'
    a.setAttribute('data-world-link', '')
    a.textContent = 'a spot nobody labelled'
    line.append(a, '.')
    line.hidden = false
    if (line.scrollIntoView) line.scrollIntoView({ block: 'nearest' })
  }
  found('page-bottom')
}

// page-chart: the unlabelled spot on the route map
function initChart() {
  triggers['page-chart'] = () => found('page-chart')
  document.addEventListener('click', e => {
    if (e.target instanceof Element && e.target.closest('[data-secret]')) triggers['page-chart']()
  })
}

// page-theme: three changes of theme within five seconds
function initTheme() {
  const times = []
  triggers['page-theme'] = () => found('page-theme')
  document.addEventListener('theme:change', () => {
    const now = performance.now()
    times.push(now)
    while (times.length && now - times[0] > 5000) times.shift()
    if (times.length >= 3) {
      times.length = 0
      triggers['page-theme']()
    }
  })
}

// page-both: download both resumes
function initBoth() {
  const got = new Set()
  triggers['page-both'] = () => found('page-both')
  document.addEventListener('click', e => {
    const a = e.target instanceof Element ? e.target.closest('a[data-resume]') : null
    if (!a) return
    got.add(a.dataset.resume)
    if (got.has('us') && got.has('global')) triggers['page-both']()
  })
}

// page-log: open every role in the experience log
function initLog() {
  const log = $('.log')
  triggers['page-log'] = () => found('page-log')
  if (!log || !('MutationObserver' in window)) return
  const check = () => {
    const rows = $$('.entry[data-item="role"]', log)
    if (rows.length && rows.every(r => r.dataset.open === 'true')) triggers['page-log']()
  }
  new MutationObserver(check).observe(log, { attributes: true, attributeFilter: ['data-open'], subtree: true })
}

// ------------------------------------------------------------------ start
function boot() {
  guard('console', initConsole)
  guard('palette', initPalette)
  guard('konami', initKonami)
  guard('monogram', initMonogram)
  guard('words', initWords)
  guard('keys', initKeys)
  guard('lid', initLid)
  guard('idle', initIdle)
  guard('print', initPrint)
  guard('bottom', initBottom)
  guard('chart', initChart)
  guard('theme', initTheme)
  guard('both', initBoth)
  guard('log', initLog)
  // the shell may load before or after this file
  if (window.__kpTerminal) attachTerminal(window.__kpTerminal)
  window.addEventListener('kp:terminal', () => attachTerminal(window.__kpTerminal))
  // a finished list of finds, a seal, a night line
  syncSeal()
  checkNight()
  checkAll()
  api.list = () => eggs.list().map(e => ({ id: e.id, title: e.title, found: e.found, at: e.at }))
  api.trigger = id => {
    const fn = triggers[id]
    if (typeof fn !== 'function') return false
    fn()
    return true
  }
  api.open = what => (what === 'palette' ? openPalette(document.activeElement) : openFinds(document.activeElement))
  api.ready = true
}

boot()
