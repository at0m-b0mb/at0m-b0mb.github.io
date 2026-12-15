/**
 * Event bus. Systems never import each other: they meet here.
 *
 * Contract events: ready, start, pause, resume, resize, quality:change,
 * mood:change, zone:enter, zone:leave, interact, vehicle:reset,
 * vehicle:impact, vehicle:water, progress.
 */

/**
 * @param {{ onError?: (type: string, error: unknown) => void }} [options]
 */
export function createEvents({ onError } = {}) {
  /** @type {Map<string, Set<Function>>} */
  const listeners = new Map()

  /**
   * Subscribe to an event.
   * @returns {() => void} unsubscribe
   */
  function on(type, fn) {
    let set = listeners.get(type)
    if (!set) listeners.set(type, (set = new Set()))
    set.add(fn)
    return () => set.delete(fn)
  }

  /** Subscribe for a single emission. */
  function once(type, fn) {
    const off = on(type, detail => {
      off()
      fn(detail)
    })
    return off
  }

  /** Call every listener of `type`; one throwing listener never stops the rest. */
  function emit(type, detail) {
    const set = listeners.get(type)
    if (!set) return
    for (const fn of set) {
      try {
        fn(detail)
      } catch (error) {
        if (onError) onError(type, error)
        else console.error(`[events] listener for "${type}" threw`, error)
      }
    }
  }

  return { on, once, emit }
}

/** System entry point: the bus is created by main.js before anything else. */
export async function create(ctx) {
  return ctx.events
}
