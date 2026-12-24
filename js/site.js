// The portfolio's behaviour, as progressive enhancement. Everything on the page is readable
// without this file; each init step is isolated so one failure cannot take the others down.
//
// What lives here (first-load JavaScript, kept small; heavier things load on first use):
//   theme, dialogs (one scroll lock, one focus trap), menu, experience and work disclosure,
//   the work detail dialog, repositories + figures, LinkedIn headline sync, the hero loader.
// Loaded on first use or when idle: terminal.js, hero3d.js (with three.js), and part 3's
// motion.js / finds.js.
//
// For other modules (finds.js, terminal.js)
//   import { openSheet, closeSheet, openTerminal } from './site.js'
//   openSheet(dialog, { opener })             showModal + a scroll lock + a focus trap; focus returns to the opener on close;
//                                             the dialog then fires "sheet:closed" (listen to that, not "close")
//   document event "kp:open"                  detail { what: 'palette' | 'finds', opener }: the part-3 finds
//                                             module listens; buttons carry data-open="palette|finds"
//   window.kpTheme                            { get, resolved, set(choice, el), transition }
//   document event "theme:change"             detail { choice, resolved }
//
// Zoom and pinch: nothing here reads the visual viewport, listens for gesture events or
// calls preventDefault on a wheel event.


// ---------------------------------------------------------------- theme
const KEY = 'kp.theme'
const CHOICES = ['auto', 'light', 'dark']
const COLOURS = { light: '#F3F1EC', dark: '#000000' }
const root = document.documentElement
const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function readChoice() {
  try {
    const c = localStorage.getItem(KEY)
    return c === 'light' || c === 'dark' ? c : 'auto'
  } catch {
    return 'auto'
  }
}

function resolvedFor(choice) {
  if (choice === 'light' || choice === 'dark') return choice
  return mq && mq.matches ? 'dark' : 'light'
}

function syncControls(choice) {
  for (const b of document.querySelectorAll('[data-theme-choice]')) {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice))
  }
}

function syncMeta(choice) {
  for (const m of document.querySelectorAll('meta[name="theme-color"][data-theme-color]')) {
    if (choice === 'auto') m.setAttribute('content', (m.getAttribute('media') || '').includes('dark') ? COLOURS.dark : COLOURS.light)
    else m.setAttribute('content', COLOURS[choice])
  }
}

function applyTheme(choice) {
  if (!CHOICES.includes(choice)) choice = 'auto'
  if (choice === 'auto') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', choice)
  try {
    localStorage.setItem(KEY, choice)
  } catch {
    // storage blocked: the choice holds for this visit
  }
  syncControls(choice)
  syncMeta(choice)
  document.dispatchEvent(new CustomEvent('theme:change', { detail: { choice, resolved: resolvedFor(choice) } }))
}

const kpTheme = {
  get: readChoice,
  resolved: () => resolvedFor(readChoice()),
  transition: null,
  set(choice, el) {
    if (readChoice() === choice) {
      syncControls(choice)
      return
    }
    const run = () => applyTheme(choice)
    if (typeof kpTheme.transition === 'function') {
      try {
        kpTheme.transition(run, el || null)
        return
      } catch {
        // fall through to an instant change
      }
    }
    run()
  },
}

function initTheme() {
  window.kpTheme = kpTheme
  const choice = readChoice()
  syncControls(choice)
  syncMeta(choice)
  document.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('[data-theme-choice]') : null
    if (b) kpTheme.set(b.dataset.themeChoice, b)
  })
  // Auto follows the system live; tell listeners (the 3D laptop retints its aluminium)
  mq?.addEventListener?.('change', () => {
    if (readChoice() === 'auto') {
      document.dispatchEvent(new CustomEvent('theme:change', { detail: { choice: 'auto', resolved: resolvedFor('auto') } }))
    }
  })
}

// ---------------------------------------------------------------- shared helpers
const $ = (sel, scope = document) => scope.querySelector(sel)
const $$ = (sel, scope = document) => [...scope.querySelectorAll(sel)]
const text = (el, sel) => ($(sel, el)?.textContent || '').trim()
const PROFILE_URL = 'https://github.com/at0m-b0mb?tab=repositories'
/** Only http(s) URLs may become links; anything else (javascript:, data:) is dropped. */
function safeUrl(u) {
  try {
    const url = new URL(String(u))
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch {
    return ''
  }
}
let gh = null // js/github.js, loaded when the repositories are first wanted, so a failure there costs nothing else
const idle = cb => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 2500 }) : setTimeout(cb, 1200))

/** One reference-counted lock on page scrolling; any number of dialogs can hold it at once. */
const lockKeys = new Set()
const scrollLock = {
  acquire(key) {
    if (lockKeys.has(key)) return
    lockKeys.add(key)
    if (lockKeys.size !== 1) return
    const bar = window.innerWidth - root.clientWidth // keeps the page from jumping sideways when a classic scrollbar goes
    root.classList.add('is-locked')
    root.style.overflow = 'hidden'
    if (bar > 0) root.style.paddingRight = bar + 'px'
  },
  release(key) {
    if (!lockKeys.delete(key) || lockKeys.size) return
    root.classList.remove('is-locked')
    root.style.overflow = ''
    root.style.paddingRight = ''
  },
  get locked() {
    return lockKeys.size > 0
  },
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'

/** Keeps Tab and Shift+Tab inside `container`. Returns a function that removes the trap. */
function trapFocus(container) {
  const onKey = e => {
    if (e.key !== 'Tab' || e.defaultPrevented) return
    const items = $$(FOCUSABLE, container).filter(visible)
    if (!items.length) {
      e.preventDefault()
      return
    }
    const first = items[0]
    const last = items[items.length - 1]
    const at = document.activeElement
    if (e.shiftKey && (at === first || !container.contains(at))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (at === last || !container.contains(at))) {
      e.preventDefault()
      first.focus()
    }
  }
  container.addEventListener('keydown', onKey)
  return () => container.removeEventListener('keydown', onKey)
}

const sheets = new WeakMap() // dialog -> { opener, release, pointerOnBackdrop }

function wireSheet(dlg) {
  if (dlg.dataset.wired) return
  dlg.dataset.wired = '1'
  // close buttons
  dlg.addEventListener('click', e => {
    const t = e.target
    if (t instanceof Element && t.closest('[data-close]')) dlg.close()
  })
  // a click that starts and ends on the backdrop closes; a text selection dragged out of the sheet does not
  let down = false
  dlg.addEventListener('pointerdown', e => {
    down = e.target === dlg
  })
  dlg.addEventListener('click', e => {
    if (e.target === dlg && down) dlg.close()
    down = false
  })
}

/**
 * Opens a native <dialog> as a modal: scroll lock, focus trap, and focus back to the opener on close.
 * When the sheet closes (Escape, a button, the backdrop or code) it runs its cleanup exactly once and
 * fires "sheet:closed" on the dialog, which is what other modules should listen to: the native
 * "close" event is not delivered in every case in Chromium (a close racing a fragment navigation).
 */
export function openSheet(dlg, { opener = null, restoreFocus = true } = {}) {
  if (!dlg || dlg.open) return false
  wireSheet(dlg)
  const state = { opener: opener || (document.activeElement instanceof HTMLElement ? document.activeElement : null), restoreFocus, finish: null }
  sheets.set(dlg, state)
  dlg.showModal()
  scrollLock.acquire(dlg.id)
  const untrap = trapFocus(dlg)
  let done = false
  const onToggle = e => {
    if (e.newState === 'closed' || !dlg.open) finish()
  }
  function finish() {
    if (done) return
    done = true
    dlg.removeEventListener('close', finish)
    dlg.removeEventListener('toggle', onToggle)
    untrap()
    scrollLock.release(dlg.id)
    const back = state.restoreFocus && state.opener
    sheets.delete(dlg)
    if (back && document.contains(back) && visible(back)) back.focus({ preventScroll: true })
    dlg.dispatchEvent(new Event('sheet:closed'))
  }
  state.finish = finish
  dlg.addEventListener('close', finish)
  dlg.addEventListener('toggle', onToggle)
  return true
}

export function closeSheet(dlg, { restoreFocus } = {}) {
  if (!dlg || !dlg.open) return
  const s = sheets.get(dlg)
  if (s && restoreFocus === false) s.restoreFocus = false
  dlg.close()
  if (s && s.finish) s.finish() // do not wait for an event: the lock is released at once
}

export function openTerminal(opener) {
  return import('./terminal.js').then(m => m.openTerminal(opener))
}

function init(name, fn) {
  try {
    fn()
  } catch (err) {
    console.warn(`[site] ${name} failed`, err)
  }
}

// ---------------------------------------------------------------- menu
function initMenu() {
  const dlg = $('#menu-dialog')
  const toggle = $('#menu-toggle')
  if (!dlg || !toggle) return
  toggle.addEventListener('click', e => {
    e.preventDefault()
    openSheet(dlg, { opener: toggle })
  })
  // choosing a section closes the sheet and lets the anchor scroll; focus stays with the page
  dlg.addEventListener('click', e => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null
    if (a) closeSheet(dlg, { restoreFocus: false })
  })
}

// ---------------------------------------------------------------- disclosure (experience and work)
function setOpen(item, open) {
  item.dataset.open = String(open)
  const b = $('[aria-expanded]', item)
  if (b) b.setAttribute('aria-expanded', String(open))
}

function initDisclosure() {
  const log = $('.log')
  if (log) {
    const entries = $$('.entry[data-item="role"]', log)
    entries.forEach((en, i) => setOpen(en, i === 0))
    log.setAttribute('data-collapsible', '')
    log.addEventListener('click', e => {
      const b = e.target instanceof Element ? e.target.closest('.e-toggle') : null
      if (!b) return
      const en = b.closest('.entry')
      setOpen(en, en.dataset.open !== 'true')
    })
  }
  const works = $('#works')
  if (works) {
    for (const w of $$('.work', works)) {
      const h = $('.w-title', w)
      const body = $('.w-body', w)
      if (!h || !body) continue
      if (!body.id) body.id = w.id + '-body'
      // the title becomes the toggle; its text (and data-field) stay where the world's panels read them
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'w-toggle'
      b.setAttribute('aria-controls', body.id)
      b.setAttribute('aria-expanded', 'false')
      b.append(...h.childNodes)
      const chev = document.createElement('span')
      chev.className = 'e-chev'
      chev.setAttribute('aria-hidden', 'true')
      b.append(chev)
      h.append(b)
    }
    $$('.work', works).forEach((w, i) => setOpen(w, i === 0))
    works.setAttribute('data-collapsible', '')
    works.addEventListener('click', e => {
      const t = e.target
      if (!(t instanceof Element) || t.closest('a, .w-open')) return
      const w = t.closest('.work')
      if (!w || (!t.closest('.w-toggle') && t.closest('.w-body'))) return
      if (window.getSelection && !window.getSelection().isCollapsed) return // selecting text is not a click
      setOpen(w, w.dataset.open !== 'true')
    })
  }
  const reveal = () => {
    const target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null
    const item = target && target.closest ? target.closest('.entry[data-item="role"], .work') : null
    if (item) {
      setOpen(item, true)
      item.scrollIntoView({ block: 'start' })
    }
  }
  reveal()
  addEventListener('hashchange', reveal)
}

// ---------------------------------------------------------------- work detail dialog
function initWork() {
  const dlg = $('#work-dialog')
  const items = $$('#works .work[data-item="project"]')
  if (!dlg || !items.length) return
  const slot = name => $$(`[data-slot="${name}"]`, dlg)
  const live = $('#work-live', dlg)
  const prev = $('[data-step="-1"]', dlg)
  const next = $('[data-step="1"]', dlg)
  let index = 0

  // everything is read from the clicked item's markup, so a new entry needs no second table
  function fill(i) {
    const it = items[i]
    index = i
    const set = (name, value) => slot(name).forEach(el => (el.textContent = value))
    const number = text(it, '[data-field="number"]') || String(i + 1).padStart(2, '0')
    const title = text(it, '[data-field="title"]')
    set('category', text(it, '[data-field="category"]'))
    set('number', number)
    set('title', title)
    set('summary', text(it, '[data-field="summary"]'))
    set('counter', `${i + 1} / ${items.length}`)
    for (const ul of slot('tags')) {
      ul.replaceChildren(...$$('[data-field="tags"] li', it).map(li => Object.assign(document.createElement('li'), { textContent: li.textContent })))
    }
    const cover = it.dataset.cover ? safeUrl(it.dataset.cover) : ''
    for (const fig of slot('cover')) {
      const img = $('img', fig)
      if (!img) continue
      if (cover) {
        img.onerror = () => (fig.hidden = true)
        img.alt = `${title} cover art`
        img.src = cover
        fig.hidden = false
      } else {
        fig.hidden = true
        img.removeAttribute('src')
        img.alt = ''
      }
    }
    const url = safeUrl(it.dataset.url || $('a[data-field="url"]', it)?.href || '')
    for (const a of slot('url')) {
      if (url) a.href = url
    }
    if (prev) prev.disabled = i === 0
    if (next) next.disabled = i === items.length - 1
    if (live) live.textContent = `${title}, ${i + 1} of ${items.length}`
    dlg.querySelector('.sheet-in')?.scrollTo?.(0, 0)
    dlg.scrollTop = 0
  }

  function step(d) {
    const i = index + d
    if (i < 0 || i >= items.length) return
    fill(i)
    // keep focus on a control that still works when an end is reached
    if ((d < 0 && prev?.disabled) || (d > 0 && next?.disabled)) $('[data-close]', dlg)?.focus()
  }

  function open(i, opener) {
    fill(i)
    openSheet(dlg, { opener, restoreFocus: false })
    $('[data-close]', dlg)?.focus()
  }

  dlg.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('[data-step]') : null
    if (b && !b.disabled) step(Number(b.dataset.step))
  })
  dlg.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'ArrowLeft') step(-1)
    else if (e.key === 'ArrowRight') step(1)
    else return
    e.preventDefault()
  })
  // on close, focus goes to the opener of the entry now shown (its row is opened if it was folded)
  dlg.addEventListener('sheet:closed', () => {
    const it = items[index]
    setOpen(it, true)
    $('.w-open', it)?.focus({ preventScroll: false })
  })
  document.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('.w-open[data-open="work"]') : null
    if (!b) return
    const it = b.closest('.work')
    open(Math.max(0, items.indexOf(it)), b)
  })
}

// ---------------------------------------------------------------- figures (count up once)
const counted = new WeakSet()
function setFigure(el, value) {
  el.dataset.count = String(value)
  const w = String(value).length
  if (w > Number(el.style.getPropertyValue('--w') || 0)) el.style.setProperty('--w', String(w))
  if (counted.has(el)) el.textContent = String(value)
}

function initFigures() {
  const figs = $$('.fig-n[data-count]')
  if (!figs.length) return
  const run = el => {
    if (counted.has(el)) return
    counted.add(el)
    const to = Number(el.dataset.count) || 0
    if (reduced() || !to) {
      el.textContent = String(to)
      return
    }
    const t0 = performance.now()
    const dur = 1100
    const tick = now => {
      const k = Math.min(1, (now - t0) / dur)
      const eased = 1 - Math.pow(1 - k, 3)
      el.textContent = String(Math.round(Number(el.dataset.count) * eased))
      if (k < 1) requestAnimationFrame(tick)
      else el.textContent = el.dataset.count
    }
    el.textContent = '0'
    requestAnimationFrame(tick)
  }
  if (!('IntersectionObserver' in window) || reduced()) {
    figs.forEach(run) // instant: the final figures, and later API values replace them in place
    return
  }
  const inView = el => {
    const r = el.getBoundingClientRect()
    return r.bottom > 0 && r.top < innerHeight
  }
  const io = new IntersectionObserver(entries => {
    const seen = new Set()
    for (const e of entries) if (e.isIntersecting) seen.add(e.target) // every entry, not just the first
    for (const el of seen) {
      run(el)
      io.unobserve(el)
    }
  })
  for (const el of figs) {
    if (inView(el)) run(el)
    else io.observe(el)
  }
}

// ---------------------------------------------------------------- open source (live from GitHub)
const repoState = { filter: 'all', data: null, error: null, ready: false, source: null }

function repoRow(r, view) {
  const li = document.createElement('li')
  li.className = 'repo'
  const art = document.createElement('article')
  art.setAttribute('data-item', 'repo')
  const h = document.createElement('h3')
  h.className = 'repo-name'
  const a = document.createElement('a')
  a.className = 'link'
  a.href = safeUrl(r.html_url) || PROFILE_URL
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.textContent = r.name
  a.setAttribute('data-field', 'title')
  h.append(a)
  const d = document.createElement('p')
  d.className = 'repo-desc'
  d.textContent = r.description || 'No description available.'
  d.setAttribute('data-field', 'summary')
  const meta = document.createElement('p')
  meta.className = 'repo-meta'
  if (r.language) {
    const l = document.createElement('span')
    l.className = 'repo-lang'
    const mark = document.createElement('i')
    mark.className = 'lang-mark'
    mark.setAttribute('aria-hidden', 'true')
    mark.style.background = gh.LANG_COLOURS[r.language] || '#8b949e'
    l.append(mark, r.language)
    meta.append(l)
  }
  const bit = (cls, t) => {
    const s = document.createElement('span')
    s.className = cls
    s.textContent = t
    meta.append(s)
  }
  if (r.stargazers_count) bit('repo-stars', `${r.stargazers_count} ${r.stargazers_count === 1 ? 'star' : 'stars'}`)
  if (view !== 'all' && r.forks_count) bit('repo-forks', `${r.forks_count} ${r.forks_count === 1 ? 'fork' : 'forks'}`)
  const site = safeUrl(r.homepage)
  if (site) {
    const s = document.createElement('a')
    s.className = 'link repo-site'
    s.href = site
    s.target = '_blank'
    s.rel = 'noopener noreferrer'
    s.append('Site ')
    const arr = document.createElement('span')
    arr.className = 'arr'
    arr.setAttribute('aria-hidden', 'true')
    arr.textContent = '↗'
    s.append(arr)
    meta.append(s)
  }
  if (view === 'all' && r.pushed_at) bit('repo-time', `pushed ${gh.timeAgo(r.pushed_at)}`)
  art.append(h, d, meta)
  li.append(art)
  return li
}

function repoMessage(filter, shown, total) {
  const n = shown.length
  const noun = c => (c === 1 ? 'repository' : 'repositories')
  if (filter === 'all') return `Showing the ${n} most recently pushed of ${total} repositories. Forks are left out.`
  if (filter === 'starred') return `Showing the ${n} most starred of ${total} repositories.`
  const lang = filter === 'Other' ? 'other languages' : filter
  if (!n) return `No repositories in ${lang}.`
  return `Showing ${n} ${noun(n)} in ${lang}, most starred first.`
}

function renderRepos() {
  const list = $('#repo-list')
  const status = $('#repo-status')
  if (!list) return
  const { data, filter } = repoState
  if (!data) return
  const shown = gh.selectRepos(data.repos, filter)
  const own = data.repos.filter(r => !r.fork).length
  list.setAttribute('aria-busy', 'false')
  list.replaceChildren(...shown.map(r => repoRow(r, filter === 'all' ? 'all' : 'sorted')))
  let msg = repoMessage(filter, shown, own)
  if (data.source === 'stale') {
    const mins = Math.max(1, Math.round((Date.now() - data.at) / 60000))
    msg += ` This is a saved copy from ${mins} ${mins === 1 ? 'minute' : 'minutes'} ago; GitHub could not be reached.`
  } else if (data.source === 'snapshot') {
    const when = data.at ? new Date(data.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : ''
    msg += ` GitHub could not be reached, so this is the list as it stood${when ? ` on ${when}` : ''}.`
  }
  if (status) status.textContent = msg
  const fb = $('#repo-fallback')
  if (fb) fb.hidden = true
}

function applyTotals(data) {
  const total = data.total || data.repos.length
  const stat = $('#stat-repos')
  if (stat && total) setFigure(stat, total)
  const tools = gh.securityCount(data.repos)
  const t = $('#stat-tools')
  if (t && tools > 0) setFigure(t, tools)
  const c = $('#repo-count')
  if (c) c.textContent = String(total)
}

function repoFailure(err) {
  const list = $('#repo-list')
  const status = $('#repo-status')
  if (list) {
    list.replaceChildren()
    list.setAttribute('aria-busy', 'false')
  }
  if (status) status.textContent = gh ? gh.explainError(err) : 'The repository list could not be loaded.'
  const fb = $('#repo-fallback')
  if (fb) fb.hidden = false
}

async function refreshRepos({ force = false } = {}) {
  const list = $('#repo-list')
  if (!list) return
  list.setAttribute('aria-busy', 'true')
  if (!list.children.length) {
    list.replaceChildren(...Array.from({ length: 12 }, () => Object.assign(document.createElement('li'), { className: 'repo repo-wait' })))
    for (const li of list.children) li.setAttribute('aria-hidden', 'true')
  }
  try {
    gh = gh || (await import('./github.js'))
    const data = await gh.loadRepos({ force })
    repoState.data = data
    repoState.error = data.error || null
    repoState.source = data.source
    applyTotals(data)
    renderRepos()
  } catch (err) {
    repoState.data = null
    repoState.error = err
    repoState.source = 'error'
    repoFailure(err)
  }
  repoState.ready = true
}

function initRepos() {
  const list = $('#repo-list')
  if (!list) return
  const filters = $('#repo-filters')
  filters?.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('button[data-filter]') : null
    if (!b) return
    repoState.filter = b.dataset.filter
    for (const o of $$('button[data-filter]', filters)) o.setAttribute('aria-pressed', String(o === b))
    if (repoState.data) renderRepos()
  })
  // test and world hook
  window.__repos = { state: repoState, refresh: refreshRepos, render: renderRepos }
  idle(() => init('repos fetch', refreshRepos))
}

// ---------------------------------------------------------------- LinkedIn headline sync
// profile.json is published by a separate repository. Everything it says is untrusted text:
// it is only ever written with textContent, length-limited, and any failure leaves the page as is.
function initLinkedIn() {
  const target = $('#headline')
  if (!target || typeof fetch !== 'function') return
  idle(async () => {
    try {
      const resp = await fetch('https://raw.githubusercontent.com/at0m-b0mb/linkedin-sync/main/profile.json')
      if (!resp.ok) return
      const profile = await resp.json()
      const headline = profile && typeof profile.headline === 'string' ? profile.headline.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : ''
      if (headline && headline.length <= 160 && headline !== target.textContent.trim()) {
        const parts = headline.split('|').map(p => p.trim()).filter(Boolean)
        const nodes = []
        parts.forEach((p, i) => {
          if (i) {
            const sep = document.createElement('span')
            sep.className = 'sep'
            sep.textContent = '|'
            nodes.push('\u00a0', sep, ' ') // no break before the bar, so a wrapped line never starts with one
          }
          nodes.push(p)
        })
        if (nodes.length) target.replaceChildren(...nodes)
      }
    } catch {
      // offline, blocked or malformed: the static headline stands
    }
  })
}

// ---------------------------------------------------------------- the hero laptop
function showPoster(box) {
  if (box.querySelector('.poster')) return
  const img = document.createElement('img')
  img.className = 'poster'
  img.alt = ''
  img.width = 1600
  img.height = 1000
  img.decoding = 'async'
  const pick = () => `assets/img/macbook-poster-${kpTheme.resolved()}.webp`
  img.addEventListener('load', () => {
    if (box.dataset.state !== 'live') box.dataset.state = 'poster'
  })
  // a missing file simply leaves the drawn stand-in in place
  img.src = pick()
  document.addEventListener('theme:change', () => {
    img.src = pick()
  })
  box.append(img)
}

/** Fetches the laptop's files side by side as soon as the hero starts. Without it each file waits for the one that
 *  asks for it: hero3d.js, then three.js, then the loaders, then the model, then the Draco decoder. Module URLs come
 *  from the import map (import.meta.resolve), so they are always the URLs the imports load; a preload under any other
 *  URL would download the file a second time. The model, the key map and the decoder are read with fetch(), a CORS
 *  request, so their preloads say crossorigin, or the browser would not reuse them. A browser that has WebGL 2 but
 *  cannot open a context (no GPU, or WebGL turned off) gets the still render and fetches none of it. If a URL cannot
 *  be worked out, nothing is fetched early and the laptop loads as it always did. */
function warmLaptop() {
  if (typeof WebGL2RenderingContext === 'undefined' || typeof import.meta.resolve !== 'function') return
  let modules, files
  try {
    if (!document.createElement('canvas').getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'high-performance' })) return
    const three = import.meta.resolve('three')
    const here = p => new URL(p, import.meta.url).href
    const draco = here('../vendor/three/addons/libs/draco/gltf/')
    modules = [here('./hero3d.js'), here('./reel.js'), here('./reel-data.js'), three, new URL('three.core.js', three).href]
    for (const p of ['loaders/GLTFLoader.js', 'utils/BufferGeometryUtils.js', 'utils/SkeletonUtils.js', 'loaders/DRACOLoader.js', 'environments/RoomEnvironment.js']) {
      modules.push(import.meta.resolve('three/addons/' + p))
    }
    files = [here('../assets/models/macbook-pro-14.glb'), draco + 'draco_wasm_wrapper.js', draco + 'draco_decoder.wasm', here('../assets/models/macbook-pro-14.keys.json')]
  } catch {
    return
  }
  const add = (href, rel) => {
    const link = document.createElement('link')
    link.rel = rel
    if (rel === 'preload') {
      link.as = 'fetch'
      link.crossOrigin = 'anonymous'
    }
    link.href = href
    document.head.append(link)
  }
  for (const href of modules) add(href, 'modulepreload')
  for (const href of files) add(href, 'preload')
}

function initHero() {
  const box = $('#hero-laptop')
  if (!box) return
  // ?hero=still shows the still render and ?hero=off keeps the drawn stand-in (also how the fallbacks are tested)
  const forced = new URLSearchParams(location.search).get('hero')
  if (forced === 'off') return
  if (forced === 'still') {
    showPoster(box)
    return
  }
  const conn = navigator.connection
  const lowData = (conn && conn.saveData) || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-data: reduce)').matches)
  if (lowData) {
    showPoster(box)
    return
  }
  let started = false
  const start = () => {
    if (started) return
    started = true
    idle(() => {
      try {
        warmLaptop()
      } catch {
        // the early fetches are only a head start: if anything in them throws, the laptop loads as it always did
      }
      import('./hero3d.js')
        .then(m => m.mountHero(box))
        .then(ctl => {
          if (!ctl) showPoster(box) // no WebGL2 or the model did not load: the still render takes over
        })
        .catch(err => {
          console.warn('[site] hero3d failed', err)
          showPoster(box)
        })
    })
  }
  const near = () => {
    const r = box.getBoundingClientRect()
    return r.bottom > -300 && r.top < innerHeight + 300
  }
  if (near()) start()
  else if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      entries => {
        const last = entries[entries.length - 1]
        if (last && last.isIntersecting) {
          io.disconnect()
          start()
        }
      },
      { rootMargin: '300px' },
    )
    io.observe(box)
  } else start()
}

// ---------------------------------------------------------------- openers: terminal, palette, finds
function initOpeners() {
  const menu = $('#menu-dialog')
  let warmed = false
  const warm = e => {
    if (warmed || !(e.target instanceof Element) || !e.target.closest('[data-open="terminal"]')) return
    warmed = true
    import('./terminal.js').catch(() => {})
  }
  document.addEventListener('pointerover', warm, { passive: true })
  document.addEventListener('focusin', warm)
  document.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('[data-open="terminal"], [data-open="palette"], [data-open="finds"]') : null
    if (!b) return
    let opener = b
    if (menu && menu.open && menu.contains(b)) {
      opener = $('#menu-toggle') || b
      closeSheet(menu, { restoreFocus: false })
    }
    const what = b.dataset.open
    if (what === 'terminal') openTerminal(opener).catch(err => console.warn('[site] terminal failed', err))
    else document.dispatchEvent(new CustomEvent('kp:open', { detail: { what, opener } }))
  })
}

// ---------------------------------------------------------------- boot
init('theme', initTheme)
init('menu', initMenu)
init('disclosure', initDisclosure)
init('work', initWork)
init('figures', initFigures)
init('repos', initRepos)
init('linkedin', initLinkedIn)
init('hero', initHero)
init('openers', initOpeners)
