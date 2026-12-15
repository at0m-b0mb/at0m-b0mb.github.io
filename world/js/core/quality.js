/**
 * Quality tiers and the adaptive step down / step up.
 *
 * The first tier comes from cheap device signals; after that the frame-time
 * average decides: above 24 ms for 3 s steps down one tier, below 12 ms for
 * 12 s steps up one tier, once. `?quality=` or set(tier) pins a tier and stops
 * the adaptation; set('auto') hands the choice back.
 *
 * Frame time is the interval between animation frames, so on a 60 Hz screen it
 * never reads below 16.7 ms: only a faster display can show the headroom that
 * earns the step up.
 */
import { QUALITY_TIERS, QUALITY_SETTINGS } from '../config.js'

// The world's own settings per tier (drawDistance, lodScale, scatterDensity) live in config.js.
const TIERS = Object.freeze({
  high: Object.freeze({ dprCap: 2, shadowSize: 2048, shadowDistance: 60, grassDensity: 1, post: true, particles: 1, ...QUALITY_SETTINGS.high }),
  medium: Object.freeze({ dprCap: 1.5, shadowSize: 2048, shadowDistance: 48, grassDensity: 0.6, post: true, particles: 0.6, ...QUALITY_SETTINGS.medium }),
  low: Object.freeze({ dprCap: 1, shadowSize: 1024, shadowDistance: 36, grassDensity: 0.3, post: false, particles: 0.3, ...QUALITY_SETTINGS.low }),
})

const SLOW_MS = 24
const SLOW_SECONDS = 3
const FAST_MS = 12
const FAST_SECONDS = 12
const SETTLE_SECONDS = 4
const STORAGE_KEY = 'kp.world.quality'

/**
 * Guess a starting tier from the device.
 * @param {WebGL2RenderingContext} gl
 * @returns {'high'|'medium'|'low'}
 */
function detectTier(gl) {
  const ua = navigator.userAgent
  // iPadOS reports itself as a Mac with a touch screen.
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)
  const cores = navigator.hardwareConcurrency || 4
  const memory = navigator.deviceMemory || 8
  const maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE)
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : ''

  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu) || maxTexture < 4096) return 'low'

  let score = 2
  if (mobile) score--
  if (cores <= 4) score--
  if (memory <= 4) score--
  if (memory <= 2) score--
  if (maxTexture < 8192) score--
  return score >= 2 ? 'high' : score === 1 ? 'medium' : 'low'
}

/** A tier the visitor picked on an earlier visit, or null. Storage may be blocked: then there is none. */
function remembered() {
  try {
    const tier = localStorage.getItem(STORAGE_KEY)
    return Object.hasOwn(TIERS, tier) ? tier : null
  } catch {
    return null
  }
}

function remember(tier) {
  try {
    if (tier) localStorage.setItem(STORAGE_KEY, tier)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // The choice still holds for this visit.
  }
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const detected = detectTier(ctx.renderer.instance.getContext())
  const pinned = ctx.config.flags.quality || remembered()
  const listeners = new Set()
  let upgraded = false
  let slowFor = 0
  let fastFor = 0
  let settle = SETTLE_SECONDS

  const api = {
    tier: pinned || detected,
    settings: null,
    /** False while a tier is pinned by the URL, by set(tier) or by a remembered choice. */
    adaptive: !pinned,
    detected,
    tiers: TIERS,
    set,
    onChange,
    update,
  }
  api.settings = TIERS[api.tier]

  function apply(tier) {
    if (tier === api.tier) return
    const previous = api.tier
    api.tier = tier
    api.settings = TIERS[tier]
    slowFor = 0
    fastFor = 0
    settle = SETTLE_SECONDS
    for (const fn of listeners) fn(api)
    ctx.events.emit('quality:change', { tier, settings: api.settings, previous })
  }

  /**
   * Pin a tier, or hand the choice back to the adaptation with 'auto'.
   * @param {'high'|'medium'|'low'|'auto'} tier
   * @param {{ remember?: boolean }} [options] remember: keep the choice for later visits ('auto' forgets it)
   * @returns {boolean} false for an unknown tier
   */
  function set(tier, { remember: keep = false } = {}) {
    if (tier === 'auto') {
      api.adaptive = true
      upgraded = false
      if (keep) remember(null)
      apply(detected)
      return true
    }
    if (!Object.hasOwn(TIERS, tier)) return false
    api.adaptive = false
    if (keep) remember(tier)
    apply(tier)
    return true
  }

  /**
   * @param {(quality: object) => void} fn receives this api
   * @returns {() => void} unsubscribe
   */
  function onChange(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }

  function update(dt) {
    if (!api.adaptive) return
    if (settle > 0) {
      settle -= dt
      return
    }
    const ms = ctx.loop.stats.frameMs
    const index = QUALITY_TIERS.indexOf(api.tier)
    if (ms > SLOW_MS) {
      fastFor = 0
      slowFor += dt
      if (slowFor >= SLOW_SECONDS && index > 0) apply(QUALITY_TIERS[index - 1])
    } else if (ms < FAST_MS) {
      slowFor = 0
      fastFor += dt
      if (fastFor >= FAST_SECONDS && !upgraded && index < QUALITY_TIERS.length - 1) {
        upgraded = true
        apply(QUALITY_TIERS[index + 1])
      }
    } else {
      slowFor = 0
      fastFor = 0
    }
  }

  // The renderer exists before this system: hand it the first pixel-ratio cap.
  ctx.renderer.setQuality(api)
  return api
}
