/*
  polish.js - the finishing layer of the portfolio page (styles in css/polish.css).

    cursor    a ring and a dot that follow the pointer, grow over links and rows (pointer devices only)
    magnet    buttons lean a few pixels toward the pointer
    spot      a soft gold light that follows the pointer across the hero
    band      the three roles in large type under the hero, moved by the scroll (it does not loop)
    iris      "Enter the world" opens with a gold circle growing from the click

  Nothing here adds words: the band repeats the role line that is already in the hero. Everything pointer-driven
  is off on touch screens, and everything that moves is off for reduced motion. It only uses transform, opacity.
*/
const root = document.documentElement
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const fine = matchMedia('(hover: hover) and (pointer: fine)')
const lerp = (a, b, t) => a + (b - a) * t
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

// ---------------------------------------------------------------- cursor and magnet
function cursor() {
  if (!fine.matches || calm.matches) return
  const ring = document.createElement('div')
  ring.className = 'kp-cur'
  ring.setAttribute('aria-hidden', 'true')
  ring.innerHTML = '<i></i>'
  const dot = document.createElement('div')
  dot.className = 'kp-dot'
  dot.setAttribute('aria-hidden', 'true')
  document.body.append(ring, dot)
  let tx = -100
  let ty = -100
  let x = tx
  let y = ty
  let raf = 0
  let seen = false
  const LINKS = 'a, button, [role="button"], summary, label, .work, .entry, .repo, select'
  const TEXT = 'input, textarea, [contenteditable="true"]'

  const draw = () => {
    raf = 0
    x = lerp(x, tx, 0.2)
    y = lerp(y, ty, 0.2)
    ring.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
    dot.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`
    if (Math.abs(x - tx) > 0.15 || Math.abs(y - ty) > 0.15) raf = requestAnimationFrame(draw)
  }
  const state = target => {
    if (!(target instanceof Element)) return ''
    if (target.closest(TEXT)) return 'text'
    if (target.closest('#hero-laptop')) return 'drag'
    if (target.closest(LINKS)) return 'link'
    return ''
  }
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return
    tx = e.clientX
    ty = e.clientY
    if (!seen) {
      seen = true
      x = tx
      y = ty
      root.classList.add('kp-cursor-on')
    }
    const st = state(e.target)
    if (st) ring.dataset.state = st
    else delete ring.dataset.state
    if (!raf) raf = requestAnimationFrame(draw)
  }, { passive: true })
  addEventListener('pointerdown', () => (ring.dataset.down = '1'), { passive: true })
  addEventListener('pointerup', () => delete ring.dataset.down, { passive: true })
  document.addEventListener('mouseleave', () => root.classList.remove('kp-cursor-on'))
  document.addEventListener('mouseenter', () => seen && root.classList.add('kp-cursor-on'))

  // buttons lean toward the pointer (the individual `translate` property: it does not fight their own transform)
  const MAG = '.btn, .tool, .brand, .nav a'
  let held = null
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return
    const el = e.target instanceof Element ? e.target.closest(MAG) : null
    if (held && held !== el) {
      held.style.translate = ''
      held = null
    }
    if (!el) return
    held = el
    const r = el.getBoundingClientRect()
    const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2)
    const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2)
    el.style.translate = `${(clamp(dx, -1, 1) * 5).toFixed(1)}px ${(clamp(dy, -1, 1) * 4).toFixed(1)}px`
  }, { passive: true })
  document.addEventListener('mouseleave', () => {
    if (held) held.style.translate = ''
    held = null
  })
}

// ---------------------------------------------------------------- the pointer light on the hero
function spot() {
  const hero = document.querySelector('.hero')
  if (!hero || !fine.matches || calm.matches) return
  const el = document.createElement('div')
  el.className = 'kp-spot'
  el.setAttribute('aria-hidden', 'true')
  hero.prepend(el)
  let tx = 0
  let ty = 0
  let x = 0
  let y = 0
  let raf = 0
  let first = true
  const draw = () => {
    raf = 0
    x = lerp(x, tx, 0.07)
    y = lerp(y, ty, 0.07)
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
    if (Math.abs(x - tx) > 0.3 || Math.abs(y - ty) > 0.3) raf = requestAnimationFrame(draw)
  }
  hero.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return
    const r = hero.getBoundingClientRect()
    tx = e.clientX - r.left
    ty = e.clientY - r.top
    if (first) {
      first = false
      x = tx
      y = ty
      root.classList.add('kp-spot-on')
    }
    if (!raf) raf = requestAnimationFrame(draw)
  }, { passive: true })
  hero.addEventListener('pointerleave', () => root.classList.remove('kp-spot-on'))
  hero.addEventListener('pointerenter', () => !first && root.classList.add('kp-spot-on'))
}

// ---------------------------------------------------------------- the band
function band() {
  const hero = document.querySelector('.hero')
  const role = document.getElementById('headline')
  if (!hero || !role) return
  const words = role.textContent.split('|').map(w => w.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!words.length) return
  const make = cls => {
    const row = document.createElement('div')
    row.className = 'row ' + cls
    for (let k = 0; k < 2; k++) {
      for (const w of words) {
        const s = document.createElement('span')
        s.className = 'word'
        s.textContent = w
        const g = document.createElement('span')
        g.className = 'gem'
        row.append(s, g)
      }
    }
    return row
  }
  const el = document.createElement('div')
  el.className = 'kp-band'
  el.setAttribute('aria-hidden', 'true')
  const a = make('row-a')
  const b = make('row-b')
  el.append(a, b)
  hero.after(el)
  if (calm.matches) return
  // No layout is read while scrolling: the band's place on the page and its travel are measured when the
  // size changes, and each frame only does arithmetic on scrollY. The motion eases toward the scroll
  // position (a wheel moves in steps; the band glides over them), and the loop sleeps once it has arrived
  // or the band is far off screen.
  let top = 0
  let height = 1
  let span = 0
  let cur = -1
  let raf = 0
  let near = true
  const measure = () => {
    top = el.getBoundingClientRect().top + scrollY
    height = el.offsetHeight || 1
    span = Math.max(0, a.scrollWidth - el.clientWidth)
    const first = cur < 0
    cur = first ? target() : cur
    paint()
  }
  const target = () => clamp((scrollY + innerHeight - top) / (innerHeight + height), 0, 1) // 0 entering at the bottom, 1 leaving at the top
  const paint = () => {
    a.style.transform = `translate3d(${(-cur * span * 0.5).toFixed(1)}px, 0, 0)`
    b.style.transform = `translate3d(${(-span * 0.5 + cur * span * 0.5).toFixed(1)}px, 0, 0)`
  }
  const step = () => {
    raf = 0
    const goal = target()
    cur += (goal - cur) * 0.14
    if (Math.abs(goal - cur) < 0.0005) cur = goal
    paint()
    if (cur !== goal && near) raf = requestAnimationFrame(step)
    else a.classList.remove('is-live'), b.classList.remove('is-live')
  }
  const ask = () => {
    if (raf || !near) return
    a.classList.add('is-live')
    b.classList.add('is-live')
    raf = requestAnimationFrame(step)
  }
  addEventListener('scroll', ask, { passive: true })
  addEventListener('resize', measure)
  new IntersectionObserver(entries => {
    near = entries[entries.length - 1].isIntersecting
    if (near) {
      cur = target()
      paint()
    }
  }, { rootMargin: '25% 0px' }).observe(el)
  measure()
  document.fonts && document.fonts.ready.then(measure)
  // the fonts' style sheet never holds back the page: a face can land after "ready" and after load
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', measure)
  addEventListener('load', measure)
}

// ---------------------------------------------------------------- the way into the world
function iris() {
  if (calm.matches) return
  let busy = false
  document.addEventListener('click', e => {
    const a = e.target instanceof Element ? e.target.closest('a[data-world-link]') : null
    if (!a || e.defaultPrevented || busy) return
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    if (a.target && a.target !== '_self') return
    e.preventDefault()
    busy = true
    const dot = document.createElement('div')
    dot.className = 'kp-iris'
    dot.setAttribute('aria-hidden', 'true')
    const x = e.clientX || innerWidth / 2
    const y = e.clientY || innerHeight / 2
    dot.style.transform = `translate3d(${x}px, ${y}px, 0) scale(0)`
    // far enough to cover the corner that is furthest away
    const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    dot.style.setProperty('--grow', String(Math.ceil((far * 2) / 32) + 2))
    document.body.append(dot)
    dot.getBoundingClientRect()
    dot.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${Math.ceil((far * 2) / 32) + 2})`
    setTimeout(() => {
      location.href = a.href
    }, 560)
    // coming back (the back button restores the page from the cache): the circle must not still cover it
    addEventListener('pageshow', () => {
      dot.remove()
      busy = false
    }, { once: true })
  })
}

// ---------------------------------------------------------------- the navigation underline
function glide() {
  const nav = document.querySelector('.nav')
  const list = nav && nav.querySelector('ul')
  if (!list || calm.matches) return
  const bar = document.createElement('i')
  bar.className = 'nav-glide'
  bar.setAttribute('aria-hidden', 'true')
  list.append(bar)
  nav.dataset.glide = ''
  const items = () => [...list.querySelectorAll('a')]
  const to = a => {
    if (!a || !a.offsetWidth) {
      bar.style.transform = `translateX(${bar.dataset.x || 0}px) scaleX(0)`
      return
    }
    bar.dataset.x = a.offsetLeft
    bar.style.transform = `translateX(${a.offsetLeft}px) scaleX(${a.offsetWidth / 100})`
  }
  const home = () => to(items().find(a => a.getAttribute('aria-current') === 'true'))
  list.addEventListener('pointerover', e => {
    const a = e.target instanceof Element ? e.target.closest('a') : null
    if (a && e.pointerType === 'mouse') to(a)
  })
  list.addEventListener('pointerleave', home)
  new MutationObserver(home).observe(list, { attributes: true, attributeFilter: ['aria-current'], subtree: true })
  addEventListener('resize', home)
  document.fonts && document.fonts.ready.then(home)
  if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', home)
  home()
}

function start() {
  glide()
  cursor()
  spot()
  band()
  iris()
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
else start()
