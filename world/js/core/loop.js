/**
 * Frame loop: fixed-step physics accumulator, interpolation alpha, pause when
 * the page is hidden, frame statistics.
 *
 * Order inside a frame: begin (input poll) -> fixed steps -> update -> late
 * update -> render. Frozen means the simulation stands still while the camera
 * and the renderer keep running; paused means nothing runs at all.
 */

const MAX_DT = 0.1
const STALL_MS = 250
const EMA_TAU_MS = 500
// Frame intervals jitter around the display's period. Snapped to the period they
// feed the accumulator whole steps, instead of an irregular 0-1-2 steps a frame.
const REFRESH_PERIODS = [1 / 30, 1 / 60, 1 / 90, 1 / 120, 1 / 144]
const SNAP_TOLERANCE = 0.0004

/**
 * @param {object} ctx
 * @returns loop api (see the engine contract) plus start, stop, freeze, step
 */
export async function create(ctx) {
  const h = ctx.config.physics.step
  const maxSubSteps = ctx.config.physics.maxSubSteps
  const reasons = new Set()

  let handlers = null
  let raf = 0
  let last = 0
  let accumulator = 0
  let windowStart = 0
  let windowFrames = 0
  let windowWorst = 0
  let previousWorst = 0

  const api = {
    time: 0,
    dt: 0,
    frame: 0,
    alpha: 0,
    paused: false,
    frozen: false,
    stats: { fps: 0, frameMs: 0, worstMs: 0 },
    start,
    stop,
    pause,
    resume,
    freeze,
    step,
    dispose,
  }

  function frame(now) {
    raf = requestAnimationFrame(frame)
    const elapsed = Math.max(0, now - last)
    last = now
    measure(elapsed, now)

    const dt = snap(Math.min(elapsed / 1000, MAX_DT))
    api.dt = dt
    api.frame++
    handlers.begin(dt)

    if (!api.frozen) {
      accumulator += dt
      let steps = 0
      while (accumulator >= h && steps < maxSubSteps) {
        handlers.fixed(h)
        accumulator -= h
        steps++
      }
      // Drop a backlog instead of spiralling after a long frame.
      if (accumulator >= h) accumulator %= h
      api.alpha = accumulator / h
      api.time += dt
      handlers.update(dt, api.time)
    }

    handlers.late(dt, api.time)
    handlers.render()
  }

  function snap(dt) {
    for (let i = 0; i < REFRESH_PERIODS.length; i++) {
      if (Math.abs(dt - REFRESH_PERIODS[i]) < SNAP_TOLERANCE) return REFRESH_PERIODS[i]
    }
    return dt
  }

  function measure(elapsed, now) {
    const stats = api.stats
    // A stall (resume, tab switch) says nothing about rendering cost.
    if (elapsed > 0 && elapsed < STALL_MS) {
      stats.frameMs =
        stats.frameMs === 0 ? elapsed : stats.frameMs + (elapsed - stats.frameMs) * (1 - Math.exp(-elapsed / EMA_TAU_MS))
      if (elapsed > windowWorst) windowWorst = elapsed
    }
    windowFrames++
    const span = now - windowStart
    if (span >= 1000) {
      stats.fps = Math.round((windowFrames * 1000) / span)
      stats.worstMs = Math.max(windowWorst, previousWorst)
      previousWorst = windowWorst
      windowWorst = 0
      windowFrames = 0
      windowStart = now
    }
  }

  function run() {
    if (raf || !handlers || reasons.size > 0) return
    last = performance.now()
    windowStart = last
    windowFrames = 0
    raf = requestAnimationFrame(frame)
  }

  function halt() {
    if (raf) cancelAnimationFrame(raf)
    raf = 0
  }

  /**
   * Begin calling the frame handlers.
   * @param {{ begin(dt), fixed(h), update(dt, t), late(dt, t), render() }} frameHandlers
   */
  function start(frameHandlers) {
    handlers = frameHandlers
    run()
  }

  /** Stop for good. */
  function stop() {
    halt()
    handlers = null
  }

  /**
   * Stop the loop completely until every reason is resumed.
   * @param {string} [reason]
   */
  function pause(reason = 'user') {
    if (reasons.has(reason)) return
    reasons.add(reason)
    if (reasons.size === 1) {
      halt()
      api.paused = true
      ctx.events.emit('pause', { reason })
    }
  }

  /**
   * Lift one pause reason; the loop restarts without a time jump.
   * @param {string} [reason]
   */
  function resume(reason = 'user') {
    if (!reasons.delete(reason) || reasons.size > 0) return
    api.paused = false
    run()
    ctx.events.emit('resume', { reason })
  }

  /**
   * Hold the simulation still while rendering continues.
   * @param {boolean} [on]
   */
  function freeze(on = true) {
    api.frozen = Boolean(on)
    accumulator = 0
  }

  /**
   * Advance by whole fixed steps, then draw once. Meant for tests while
   * frozen: each step is a complete frame of exactly h seconds (begin, fixed,
   * update, late update), only the drawing is left for the end.
   * @param {number} [count]
   */
  function step(count = 1) {
    if (!handlers) return
    for (let i = 0; i < count; i++) {
      handlers.begin(h)
      handlers.fixed(h)
      api.time += h
      api.dt = h
      api.alpha = 1
      api.frame++
      handlers.update(h, api.time)
      handlers.late(h, api.time)
    }
    handlers.render()
  }

  function onVisibility() {
    if (document.hidden) pause('hidden')
    else resume('hidden')
  }
  document.addEventListener('visibilitychange', onVisibility)
  if (document.hidden) pause('hidden')

  function dispose() {
    document.removeEventListener('visibilitychange', onVisibility)
    stop()
  }

  return api
}
