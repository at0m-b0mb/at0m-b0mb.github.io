// The motion layer: the opening sequence, line-by-line reveals, hairlines that draw, the
// reading mark, the section index, the selected-work preview plate and the theme sweep.
//
// Progressive enhancement and removable without loss: the page is complete and visible without
// this file. The head's inline script arms the hidden starting states by adding
// html.motion-armed (and a safety timer that removes it again); this module clears that timer
// once it is running and removes the class itself if anything here fails.
//
// One language (css/tokens.css): --ease-out for entrances, --ease-in-out for hairlines and
// sweeps, --dur-3 for a reveal, --dur-4 for the opening. Only transform and opacity move.
// Nothing here runs when nothing is moving: no timers or frames at rest, only event-driven work.
//
//   window.__motion = { armed, played, revealCount, split }

const root = document.documentElement
const $ = (sel, scope = document) => scope.querySelector(sel)
const $$ = (sel, scope = document) => [...scope.querySelectorAll(sel)]
const mq = q => typeof matchMedia === 'function' && matchMedia(q).matches
const reduced = () => mq('(prefers-reduced-motion: reduce)')
const pinched = () => !!(window.visualViewport && window.visualViewport.scale > 1.01)

const hook = (window.__motion = window.__motion || { armed: false, played: false, revealCount: 0, split: 0 })

function guard(name, fn) {
  try {
    return fn()
  } catch (err) {
    console.warn(`[motion] ${name} failed`, err)
    return undefined
  }
}

function disarm() {
  root.classList.remove('motion-armed')
  hook.armed = false
}

// ---------------------------------------------------------------- lines
const WORD = /([ \t\r\n\f]+)/

/** The heading's text as one string, for assistive technology. */
const plainText = html => {
  const d = document.createElement('div')
  d.innerHTML = html
  return d.textContent.replace(/\s+/g, ' ').trim()
}

/** Splits an element's text into lines (as they break right now) inside masks. Idempotent. */
function splitLines(el) {
  if (el.querySelector(':scope > .line')) return // the hero name carries its own mask markup
  const orig = el.dataset.kpOrig != null ? el.dataset.kpOrig : (el.dataset.kpOrig = el.innerHTML)
  const label = plainText(orig)
  el.innerHTML = orig
  el.classList.remove('is-split')
  const units = []
  const frag = document.createDocumentFragment()
  let gap = false // whitespace came before the next unit
  const wrap = node => {
    const w = document.createElement('span')
    w.append(node)
    if (gap) w.dataset.sp = '1'
    gap = false
    units.push(w)
    frag.append(w)
  }
  for (const n of [...el.childNodes]) {
    if (n.nodeType === 3) {
      for (const tok of n.textContent.split(WORD)) {
        if (!tok) continue
        if (/^[ \t\r\n\f]+$/.test(tok)) {
          gap = true
          frag.append(document.createTextNode(' '))
        } else for (const piece of tok.split(/(?<=[-\u2010\u2013\u2014])(?=[^\s])/)) wrap(document.createTextNode(piece)) // a hyphen is a place the browser may break
      }
    } else {
      wrap(n)
    }
  }
  el.replaceChildren(frag)
  const lines = []
  let top = null
  for (const u of units) {
    const t = Math.round(u.getBoundingClientRect().top)
    if (top === null || Math.abs(t - top) > 3) {
      lines.push([])
      top = t
    }
    lines[lines.length - 1].push(u)
  }
  const out = document.createDocumentFragment()
  lines.forEach((group, i) => {
    const ln = document.createElement('span')
    ln.className = 'ln'
    ln.setAttribute('aria-hidden', 'true')
    ln.style.setProperty('--l', String(i))
    const inner = document.createElement('span')
    inner.className = 'ln-in'
    group.forEach((u, k) => {
      if (k && u.dataset.sp) inner.append(' ')
      while (u.firstChild) inner.append(u.firstChild)
    })
    ln.append(inner)
    out.append(ln)
  })
  el.replaceChildren(out)
  if (/^H[1-6]$/.test(el.tagName)) el.setAttribute('aria-label', label)
  else {
    const copy = document.createElement('span')
    copy.className = 'vh'
    copy.textContent = label
    el.prepend(copy)
  }
  el.dataset.kpWidth = String(Math.round(el.getBoundingClientRect().width))
  el.classList.add('is-split')
  hook.split++
}

function initSplit(targets) {
  const run = () => {
    for (const el of targets) guard('split', () => splitLines(el))
  }
  const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()
  const cap = new Promise(r => setTimeout(r, 1400)) // a slow font must not keep headings hidden
  Promise.race([fontsReady, cap]).then(run)
  // re-split when the width changes (window or browser zoom) and when a web font arrives late
  let timer = 0
  const again = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = 0
      for (const el of targets) {
        if (!el.classList.contains('is-split') || el.querySelector(':scope > .line')) continue
        const w = Math.round(el.getBoundingClientRect().width)
        if (String(w) !== el.dataset.kpWidth) guard('resplit', () => splitLines(el))
      }
    }, 120)
  }
  addEventListener('resize', again, { passive: true })
  if (document.fonts && document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', () => {
      for (const el of targets) if (el.classList.contains('is-split')) guard('resplit', () => splitLines(el))
    })
  }
}

// ---------------------------------------------------------------- reveals and the opening
function opened() {
  try {
    return sessionStorage.getItem('kp.opened') === '1'
  } catch {
    return false
  }
}
function markOpened() {
  try {
    sessionStorage.setItem('kp.opened', '1')
  } catch {
    // the sequence may play again on reload: harmless
  }
}

function show(el, { instant = false, i = 0, d = 0 } = {}) {
  if (el.classList.contains('is-in')) return
  if (instant) el.setAttribute('data-instant', '')
  if (i) el.style.setProperty('--i', String(i))
  if (d) el.style.setProperty('--d', `${d}ms`)
  el.classList.add('is-in')
  hook.revealCount++
}

function initReveals() {
  const all = $$('[data-reveal], [data-split]').filter(el => !(el.matches('[data-split]') && !el.matches('[data-reveal]') && el.closest('.folio[data-reveal]')))
  const hero = $('#home')
  const inView = el => {
    const r = el.getBoundingClientRect()
    return r.bottom > 0 && r.top < innerHeight * 0.96
  }
  const above = el => el.getBoundingClientRect().bottom <= 0
  const open = !reduced() && !opened() && !location.hash && (window.scrollY || 0) < 40
  hook.played = open
  const queue = []
  const watch = []
  for (const el of all) {
    if (above(el)) show(el, { instant: true })
    else if (inView(el)) queue.push(el)
    else watch.push(el)
  }
  if (open && hero) {
    markOpened()
    // the opening: hairline, then the name line by line, the plate, the rest of the title page
    const plan = [
      ['.name', 0, 120],
      ['.plate-hero', 3, 260],
      ['#headline', 7, 520],
      ['.motto', 9, 520],
      ['.cta', 11, 520],
    ]
    for (const [sel, i, d] of plan) {
      const el = $(sel, hero)
      if (!el) continue
      const k = queue.indexOf(el)
      if (k >= 0) queue.splice(k, 1)
      show(el, { i, d })
    }
  }
  // everything else on screen reveals with a small stagger
  queue.forEach((el, n) => show(el, { i: Math.min(n, 5), instant: reduced() }))

  if (!watch.length) return
  if (!('IntersectionObserver' in window)) {
    watch.forEach(el => show(el, { instant: true }))
    return
  }
  const io = new IntersectionObserver(
    entries => {
      const last = new Map()
      for (const e of entries) last.set(e.target, e) // the last entry per target, never entries[0]
      let n = 0
      for (const [el, e] of last) {
        if (!e.isIntersecting) continue
        show(el, { i: Math.min(n++, 5) })
        io.unobserve(el)
      }
    },
    { rootMargin: '0px 0px -6% 0px' },
  )
  watch.forEach(el => io.observe(el))
}

// ---------------------------------------------------------------- the section index follows along
function initIndex() {
  const links = $$('#site-nav a[href^="#"]')
  if (!links.length || !('IntersectionObserver' in window)) return
  const byId = new Map(links.map(a => [a.getAttribute('href').slice(1), a]))
  let current = null
  const set = id => {
    if (id === current) return
    current = id
    for (const [k, a] of byId) {
      if (k === id) a.setAttribute('aria-current', 'true')
      else a.removeAttribute('aria-current')
    }
  }
  const secs = [...byId.keys()].map(id => document.getElementById(id)).filter(Boolean)
  // the section that holds a line 40% of the way down the screen is the current one; the observer only says when to look
  const look = () => {
    const band = innerHeight * 0.4
    let id = null
    for (const s of secs) {
      const r = s.getBoundingClientRect()
      if (r.top <= band && r.bottom > band) id = s.id
    }
    set(id)
  }
  const io = new IntersectionObserver(look, { rootMargin: '-38% 0px -57% 0px' })
  secs.forEach(s => io.observe(s))
  look()
}

// ---------------------------------------------------------------- reading mark (fallback)
function initProgress() {
  const bar = $('#read-progress')
  if (!bar) return
  const css = window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()')
  if (css && !reduced()) return // the stylesheet drives it on the compositor
  let queued = false
  const paint = () => {
    queued = false
    const max = root.scrollHeight - innerHeight
    bar.style.transform = `scaleX(${max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0})`
  }
  addEventListener(
    'scroll',
    () => {
      if (queued) return
      queued = true
      requestAnimationFrame(paint)
    },
    { passive: true },
  )
  paint()
}

// ---------------------------------------------------------------- selected work: the plate that follows the pointer
function initPeek() {
  if (reduced() || !mq('(hover: hover) and (pointer: fine)')) return
  const works = $('#works')
  if (!works) return
  const peek = document.createElement('div')
  peek.className = 'w-peek'
  peek.setAttribute('aria-hidden', 'true')
  peek.innerHTML = '<span class="w-peek-no"></span><span class="w-peek-cat label"></span><span class="w-peek-tags"></span><span class="w-peek-rule"></span>'
  works.append(peek)
  const no = $('.w-peek-no', peek)
  const cat = $('.w-peek-cat', peek)
  const tags = $('.w-peek-tags', peek)
  let row = null
  let x = 0
  let y = 0
  let tx = 0
  let ty = 0
  let pw = 0 // the plate's measured size
  let ph = 0
  let raf = 0
  const fill = el => {
    no.textContent = (el.querySelector('[data-field="number"]') || {}).textContent || ''
    cat.textContent = (el.querySelector('[data-field="category"]') || {}).textContent || ''
    tags.replaceChildren(...$$('[data-field="tags"] li', el).slice(0, 5).map(li => Object.assign(document.createElement('span'), { textContent: li.textContent })))
  }
  const tick = () => {
    raf = 0
    x += (tx - x) * 0.2
    y += (ty - y) * 0.2
    peek.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
    if (Math.abs(tx - x) > 0.4 || Math.abs(ty - y) > 0.4) raf = requestAnimationFrame(tick)
  }
  works.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse' || pinched()) return
    const r = works.getBoundingClientRect()
    const el = e.target instanceof Element ? e.target.closest('.work') : null
    const on = !!el && el.dataset.open !== 'true'
    const changed = el !== row
    if (changed) {
      row = el
      if (on) fill(el)
    }
    peek.classList.toggle('is-on', on)
    if (!on) return
    if (changed || !pw) {
      pw = peek.offsetWidth // measured when the row changes, not on every pointer move (a read forces layout)
      ph = peek.offsetHeight
    }
    const px = e.clientX - r.left
    const py = e.clientY - r.top
    const nx = Math.min(Math.max(px + 36, r.width * 0.6), r.width - pw - 4)
    const ny = Math.min(Math.max(py - ph / 2, 0), Math.max(0, r.height - ph))
    if (!peek.dataset.placed) {
      peek.dataset.placed = '1'
      x = nx
      y = ny
    }
    tx = nx
    ty = ny
    if (!raf) raf = requestAnimationFrame(tick)
  })
  works.addEventListener('pointerleave', () => {
    row = null
    peek.classList.remove('is-on')
  })
  works.addEventListener('click', () => peek.classList.remove('is-on'))
}

// ---------------------------------------------------------------- theme sweep
function initThemeSweep() {
  const t = window.kpTheme
  if (!t) return
  t.transition = (apply, el) => {
    if (reduced() || pinched() || typeof document.startViewTransition !== 'function') return apply()
    const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null
    const x = r ? r.left + r.width / 2 : innerWidth - 40
    const y = r ? r.top + r.height / 2 : 24
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    root.classList.add('kp-sweep')
    let vt
    try {
      vt = document.startViewTransition(() => {
        apply()
      })
    } catch {
      root.classList.remove('kp-sweep')
      return apply()
    }
    vt.ready
      .then(() => {
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 760, easing: 'cubic-bezier(.65, 0, .35, 1)', pseudoElement: '::view-transition-new(root)' },
        )
      })
      .catch(() => {})
    const done = () => root.classList.remove('kp-sweep')
    vt.finished.then(done, done)
  }
}

// ---------------------------------------------------------------- start
function start() {
  hook.armed = root.classList.contains('motion-armed')
  if (reduced() || !('IntersectionObserver' in window)) {
    // no hidden starting states at all
    disarm()
    clearTimeout(window.__kpMotionSafety)
    guard('index', initIndex)
    guard('progress', initProgress)
    return
  }
  if (window.__kpMotionLate) {
    // the safety timer already showed everything (this script arrived late): do not hide it again
    guard('index', initIndex)
    guard('progress', initProgress)
    return
  }
  if (!hook.armed) {
    root.classList.add('motion-armed')
    hook.armed = true
  }
  try {
    const targets = $$('[data-split]').filter(el => !el.querySelector(':scope > .line'))
    initSplit(targets)
    initReveals()
  } catch (err) {
    console.warn('[motion] reveals failed; showing everything', err)
    disarm()
  }
  clearTimeout(window.__kpMotionSafety)
  guard('index', initIndex)
  guard('progress', initProgress)
  guard('peek', initPeek)
  guard('theme sweep', initThemeSweep)
}

guard('start', start)
if (!hook.armed && root.classList.contains('motion-armed')) disarm()
