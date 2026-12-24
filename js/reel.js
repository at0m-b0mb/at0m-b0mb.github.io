// The terminal reel: the scripted engagements, drawn onto a 2D canvas.
// The 3D laptop uses the canvas as its screen texture; nothing here touches WebGL or the page.
//
//   const reel = createReel({ width: 2048 })            // canvas: reel.canvas
//   const changed = reel.update(performance.now())     // call once per frame; true when the canvas was redrawn
//   reel.sleep() / reel.wake()                         // the lid closed / opened: black screen, playback frozen
//   reel.screensaver(true | false)                     // a constellation that joins up into the monogram
//   reel.type('a'), reel.backspace(), reel.enter()     // the visitor's own keystrokes (the live prompt)
//   reel.setRunner(async line => ({ lines: [{ text, cls }] }))   what Enter runs (the real terminal)
//   reel.snapshot(i)                                   one finished frame of script i, for a still
//   reel.onType = ch => {}                              called for each character the script types
//   reel.onFonts = () => {}                             called when a web font lands and the letters were measured again
//
// The canvas is redrawn at a modest rate (about 20 frames a second while something moves, and not at all
// while it would look the same). A time step is clamped, so a hidden tab never fast-forwards the reel.

import { SCRIPTS } from './reel-data.js'

const FONT = '"JetBrains Mono", ui-monospace, Menlo, Consolas, monospace'
const COLOUR = {
  tp: '#D9B54E', tc: '#F1ECE0', to: '#C9C2B6', td: '#8F897D', tg: '#E9D08A',
  ty: '#E3A857', tm: '#F1ECE0', tmt: '#D9B54E', ta: '#C8604A',
}
const LIVE_PROMPT = 'kp@at0m-b0mb:~$ '
const MIN_FRAME = 48 // ms between redraws: about 20 frames a second

function shuffled(n) {
  const a = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** Turns a script into timed events: { t, kind: 'line' | 'char' | 'end', ... } */
function schedule(script) {
  const ev = []
  let t = 0
  for (const e of script.e) {
    if (e[0] === 'o') {
      t += e[3]
      const rows = String(e[2]).split('\n')
      rows.forEach(r => ev.push({ t, kind: 'line', runs: [{ text: r, cls: e[1] }] }))
    } else {
      t += e[4]
      ev.push({ t, kind: 'line', runs: [{ text: e[2], cls: e[1] }, { text: '', cls: 'tc' }], typing: true })
      for (const ch of e[3]) {
        t += 40 + Math.random() * 50
        ev.push({ t, kind: 'char', ch })
      }
      t += 200
    }
  }
  ev.push({ t, kind: 'line', runs: [{ text: script.final[1], cls: script.final[0] }], final: true })
  ev.push({ t: t + 4200, kind: 'end' })
  return ev
}

// ---- the monogram, as a few strokes; the screensaver's stars end up on them
const KP = [
  [[0.0, 0.0], [0.0, 1.0]],
  [[0.0, 0.58], [0.42, 0.0]],
  [[0.12, 0.42], [0.46, 1.0]],
  [[0.62, 1.0], [0.62, 0.0]],
  [[0.62, 0.0], [0.86, 0.02], [1.0, 0.18], [0.98, 0.34], [0.84, 0.48], [0.62, 0.5]],
]

function strokePoints(count) {
  const segs = []
  let total = 0
  for (const s of KP) {
    for (let i = 0; i < s.length - 1; i++) {
      const len = Math.hypot(s[i + 1][0] - s[i][0], s[i + 1][1] - s[i][1])
      segs.push({ a: s[i], b: s[i + 1], len })
      total += len
    }
  }
  const pts = []
  for (let i = 0; i < count; i++) {
    let d = (i / count) * total
    for (const sg of segs) {
      if (d <= sg.len || sg === segs[segs.length - 1]) {
        const k = sg.len ? Math.min(1, d / sg.len) : 0
        pts.push([sg.a[0] + (sg.b[0] - sg.a[0]) * k, sg.a[1] + (sg.b[1] - sg.a[1]) * k])
        break
      }
      d -= sg.len
    }
  }
  return pts
}

export function createReel({ width = 2048, textScale = 1 } = {}) {
  const W = Math.round(width)
  const H = Math.round((W * 1964) / 3024)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { alpha: false })

  const px = W / 2048 // everything is laid out for 2048 and scaled
  const fontSize = Math.round(37 * px * textScale) // a phone shows the screen small: larger type, fewer columns
  const lineH = Math.round(fontSize * 1.52)
  const win = { x: Math.round(46 * px), y: Math.round(86 * px), w: W - Math.round(92 * px), h: H - Math.round(132 * px) }
  const titleH = Math.round(58 * px)
  const pad = Math.round(30 * px)
  const rows = Math.max(4, Math.floor((win.h - titleH - pad * 1.6) / lineH))
  ctx.font = `500 ${fontSize}px ${FONT}`
  let charW = ctx.measureText('M').width

  const reel = {
    canvas,
    width: W,
    height: H,
    onType: null,
    onFonts: null,
    live: false,
    state: 'play', // play | sleep | saver
  }

  let deck = []
  let last = -1
  let scriptNo = 0
  let events = []
  let cursor = 0
  let elapsed = 0
  let lines = []
  let lastNow = 0
  let lastDraw = -1e9
  let dirty = true
  let saverOn = false
  let saverT = 0
  let asleep = false
  let liveText = ''
  let liveBusy = false
  let liveAt = 0
  let runner = null
  let fontsReady = false

  function nextScript() {
    if (!deck.length) {
      deck = shuffled(SCRIPTS.length)
      if (deck[0] === last && deck.length > 1) deck.push(deck.shift()) // never the same one twice in a row
    }
    scriptNo = deck.shift()
    last = scriptNo
    events = schedule(SCRIPTS[scriptNo])
    cursor = 0
    elapsed = 0
    lines = []
    dirty = true
  }

  function apply(e) {
    if (e.kind === 'line') lines.push({ runs: e.runs.map(r => ({ ...r })), typing: !!e.typing, final: !!e.final })
    else if (e.kind === 'char') {
      const l = lines[lines.length - 1]
      if (l && l.typing) l.runs[1].text += e.ch
      if (typeof reel.onType === 'function') reel.onType(e.ch)
    } else if (e.kind === 'end') nextScript()
    if (lines.length > 400) lines.splice(0, lines.length - 400)
    dirty = true
  }

  // ------------------------------------------------------------ drawing
  function drawMenuBar(now) {
    const h = Math.round(46 * px)
    ctx.fillStyle = '#17150F'
    ctx.fillRect(0, 0, W, h)
    ctx.font = `500 ${Math.round(23 * px)}px ${FONT}`
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#C9C2B6'
    const y = h / 2 + 1
    ctx.fillStyle = '#D9B54E'
    ctx.fillRect(Math.round(32 * px), Math.round(h / 2 - 5 * px), Math.round(10 * px), Math.round(10 * px))
    ctx.fillStyle = '#C9C2B6'
    let x = Math.round(70 * px)
    for (const item of ['Terminal', 'Shell', 'Edit', 'View', 'Window', 'Help']) {
      ctx.fillText(item, x, y)
      x += ctx.measureText(item).width + 36 * px
    }
    const d = new Date(now)
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]
    const hr = d.getHours() % 12 || 12
    const clock = `${day} ${mon} ${d.getDate()}  ${hr}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
    ctx.textAlign = 'right'
    ctx.fillText(clock, W - 34 * px, y)
    ctx.textAlign = 'left'
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
  }

  function drawDesktop() {
    const g = ctx.createLinearGradient(0, 0, W, H)
    g.addColorStop(0, '#2B2416')
    g.addColorStop(0.55, '#14110C')
    g.addColorStop(1, '#0A0907')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }

  function drawWindow(now, blinkOn) {
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,.55)'
    ctx.shadowBlur = 40 * px
    ctx.shadowOffsetY = 14 * px
    ctx.fillStyle = '#0E0D0B'
    roundRect(win.x, win.y, win.w, win.h, 16 * px)
    ctx.fill()
    ctx.restore()
    ctx.strokeStyle = '#2E2B24'
    ctx.lineWidth = Math.max(1, 2 * px)
    roundRect(win.x, win.y, win.w, win.h, 16 * px)
    ctx.stroke()
    // title bar
    ctx.save()
    roundRect(win.x, win.y, win.w, win.h, 16 * px)
    ctx.clip()
    ctx.fillStyle = '#1A1813'
    ctx.fillRect(win.x, win.y, win.w, titleH)
    ctx.fillStyle = '#2E2B24'
    ctx.fillRect(win.x, win.y + titleH - 1, win.w, Math.max(1, 2 * px))
    const cy = win.y + titleH / 2
    ;['#C8604A', '#D9B54E', '#7E9B6A'].forEach((c, i) => {
      ctx.fillStyle = c
      ctx.beginPath()
      ctx.arc(win.x + 36 * px + i * 34 * px, cy, 9 * px, 0, Math.PI * 2)
      ctx.fill()
    })
    ctx.font = `500 ${Math.round(23 * px)}px ${FONT}`
    ctx.fillStyle = '#9C968B'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(reel.live ? 'kp@at0m-b0mb — -zsh — 180×50' : 'root@kali — -zsh — 180×50', win.x + win.w / 2, cy + 1)
    ctx.textAlign = 'left'
    // text
    ctx.beginPath()
    ctx.rect(win.x, win.y + titleH, win.w, win.h - titleH)
    ctx.clip()
    ctx.font = `500 ${fontSize}px ${FONT}`
    ctx.textBaseline = 'alphabetic'
    const cols = Math.max(20, Math.floor((win.w - pad * 2) / charW))
    const rowsOut = []
    for (const l of lines.slice(-rows)) {
      // long lines wrap onto the next row
      let cur = []
      let used = 0
      for (const r of l.runs) {
        let t = r.text
        while (used + t.length > cols) {
          const take = cols - used
          if (take > 0) cur.push({ text: t.slice(0, take), cls: r.cls })
          rowsOut.push({ runs: cur, line: l })
          cur = []
          used = 0
          t = t.slice(Math.max(take, 0))
          if (!t.length) break
        }
        if (t.length) {
          cur.push({ text: t, cls: r.cls })
          used += t.length
        }
      }
      rowsOut.push({ runs: cur, line: l })
    }
    const shown = rowsOut.slice(-rows)
    let y = win.y + titleH + pad + fontSize
    for (let li = 0; li < shown.length; li++) {
      let x = win.x + pad
      const row = shown[li]
      const l = row.line
      for (const r of row.runs) {
        ctx.fillStyle = COLOUR[r.cls] || COLOUR.to
        ctx.fillText(r.text, x, y)
        x += r.text.length * charW
      }
      const isLast = li === shown.length - 1
      if (isLast && blinkOn && (l.typing || l.final || reel.live)) {
        ctx.fillStyle = reel.live ? '#D9B54E' : '#E9D08A'
        ctx.fillRect(x + 2 * px, y - fontSize * 0.82, charW * 0.62, fontSize * 0.95)
      }
      y += lineH
    }
    ctx.restore()
  }

  function drawSaver(now) {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    const n = 64
    if (!drawSaver.pts) {
      const home = strokePoints(n)
      drawSaver.pts = home.map((h, i) => ({ h, a: Math.random() * Math.PI * 2, r: 0.04 + Math.random() * 0.1, sx: Math.random(), sy: Math.random(), k: 0.4 + Math.random() * 0.6, i }))
    }
    // the picture holds for a while, then the stars drift off again, over about a minute
    const cyc = (saverT / 1000) % 52
    const join = cyc < 22 ? cyc / 22 : cyc < 40 ? 1 : 1 - (cyc - 40) / 12
    const e = join * join * (3 - 2 * join)
    const gw = W * 0.2
    const gh = gw * 1.18
    const ox = W / 2 - gw / 2
    const oy = H / 2 - gh / 2
    const pts = drawSaver.pts.map(p => {
      const dx = Math.cos(p.a + saverT / (9000 / p.k)) * p.r * W * 0.5
      const dy = Math.sin(p.a * 1.3 + saverT / (11000 / p.k)) * p.r * H * 0.5
      const fx = p.sx * W + dx
      const fy = p.sy * H + dy
      const hx = ox + p.h[0] * gw
      const hy = oy + p.h[1] * gh
      return { x: fx + (hx - fx) * e, y: fy + (hy - fy) * e }
    })
    ctx.lineWidth = Math.max(1, 1.5 * px)
    const reach = (W * 0.14) * (1 - e) + gw * 0.09 * e
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)
        if (d < reach) {
          ctx.strokeStyle = `rgba(217,181,78,${(1 - d / reach) * (0.16 + 0.4 * e)})`
          ctx.beginPath()
          ctx.moveTo(pts[i].x, pts[i].y)
          ctx.lineTo(pts[j].x, pts[j].y)
          ctx.stroke()
        }
      }
    }
    ctx.fillStyle = '#E9D08A'
    for (const p of pts) {
      ctx.fillRect(p.x - 2.5 * px, p.y - 2.5 * px, 5 * px, 5 * px)
    }
  }

  function draw(now) {
    if (asleep) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, W, H)
      return
    }
    if (saverOn) return drawSaver(now)
    drawDesktop()
    drawMenuBar(Date.now())
    const blinkOn = Math.floor(now / 420) % 2 === 0
    drawWindow(now, blinkOn)
  }

  // ------------------------------------------------------------ public
  reel.update = now => {
    const dt = Math.min(100, Math.max(0, now - lastNow || 0))
    lastNow = now
    if (!asleep && !saverOn && !reel.live) {
      elapsed += dt
      while (cursor < events.length && events[cursor].t <= elapsed) apply(events[cursor++])
    } else if (reel.live && now - liveAt > 25000 && !liveBusy) {
      reel.live = false // the visitor wandered off: the reel picks up with a fresh engagement
      liveText = ''
      nextScript()
    }
    if (saverOn) saverT += dt
    const blinking = !asleep && !saverOn
    const frameDue = now - lastDraw >= MIN_FRAME
    const blinkNow = Math.floor(now / 420)
    if (!frameDue) return false
    if (!dirty && !saverOn && !(blinking && blinkNow !== reel._blink)) return false
    reel._blink = blinkNow
    lastDraw = now
    dirty = false
    draw(now)
    return true
  }

  reel.sleep = () => {
    asleep = true
    dirty = true
  }
  reel.wake = () => {
    asleep = false
    dirty = true
  }
  reel.screensaver = on => {
    on = !!on
    if (on === saverOn) return
    saverOn = on
    saverT = 0
    dirty = true
  }
  reel.setRunner = fn => {
    runner = typeof fn === 'function' ? fn : null
  }

  function enterLive() {
    if (!reel.live) {
      reel.live = true
      lines.push({ runs: [{ text: '', cls: 'to' }] })
      lines.push({ runs: [{ text: LIVE_PROMPT, cls: 'tp' }, { text: '', cls: 'tc' }], typing: true })
    }
    liveAt = lastNow
    dirty = true
  }
  const liveLine = () => lines[lines.length - 1]

  reel.type = ch => {
    if (asleep || liveBusy || typeof ch !== 'string' || ch.length !== 1) return false
    saverOn = false
    enterLive()
    const l = liveLine()
    if (l.runs[1].text.length < 120) l.runs[1].text += ch
    liveText = l.runs[1].text
    return true
  }
  reel.backspace = () => {
    if (asleep || liveBusy || !reel.live) return false
    const l = liveLine()
    l.runs[1].text = l.runs[1].text.slice(0, -1)
    liveText = l.runs[1].text
    liveAt = lastNow
    dirty = true
    return true
  }
  reel.enter = async () => {
    if (asleep || liveBusy) return false
    enterLive()
    const l = liveLine()
    const line = l.runs[1].text
    l.typing = false
    liveText = ''
    liveBusy = true
    dirty = true
    try {
      if (line.trim() === 'clear' || line.trim() === 'cls') lines = []
      else if (line.trim() && runner) {
        const res = await runner(line)
        for (const o of (res && res.lines) || []) lines.push({ runs: [{ text: String(o.text), cls: o.cls === 'error' ? 'ty' : o.cls === 'dim' ? 'td' : o.cls === 'info' || o.cls === 'success' ? 'tg' : 'to' }] })
      }
    } catch {
      lines.push({ runs: [{ text: 'Internal error running that command.', cls: 'ty' }] })
    } finally {
      liveBusy = false
      if (lines.length > 400) lines.splice(0, lines.length - 400)
      lines.push({ runs: [{ text: LIVE_PROMPT, cls: 'tp' }, { text: '', cls: 'tc' }], typing: true })
      liveAt = lastNow
      dirty = true
    }
    return true
  }

  /** One finished frame of script i (default: the first), for a still image of the screen. */
  reel.snapshot = (i = 0) => {
    const script = SCRIPTS[Math.max(0, Math.min(SCRIPTS.length - 1, i))]
    const ev = schedule(script)
    lines = []
    for (const e of ev) {
      if (e.kind === 'end') break
      if (e.kind === 'line') lines.push({ runs: e.runs.map(r => ({ ...r })), typing: false, final: !!e.final })
      else if (e.kind === 'char') lines[lines.length - 1].runs[1].text += e.ch
    }
    draw(performance.now() - (performance.now() % 840)) // cursor on
    return canvas
  }

  reel.setFontsReady = () => {
    ctx.font = `500 ${fontSize}px ${FONT}`
    charW = ctx.measureText('M').width
    fontsReady = true
    dirty = true
    if (typeof reel.onFonts === 'function') reel.onFonts()
  }
  reel.get = () => ({ script: scriptNo, lines: lines.length, live: reel.live, asleep, saver: saverOn, fontsReady })
  reel.restart = () => {
    reel.live = false
    nextScript()
  }

  nextScript()
  // the typeface may not be here yet: measure again, and redraw, when it arrives
  try {
    document.fonts.load(`500 ${fontSize}px "JetBrains Mono"`).then(reel.setFontsReady, () => {})
    // the fonts' style sheet itself may still be on its way (it never holds back the page): measure again as each face lands
    document.fonts.addEventListener('loadingdone', () => reel.setFontsReady())
  } catch {
    // system monospace it is
  }
  return reel
}
