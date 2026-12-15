/**
 * STUB: all sound, synthesised with the Web Audio API.
 * Final interface, no behaviour yet: silence.
 *
 * The real system makes no sound before the visitor's first gesture and none
 * at all under ?mute (ctx.config.flags.mute).
 */

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  return {
    stub: true,

    muted: true,

    /** 0..1 */
    volume: 0,

    /**
     * Play a named one-shot sound: 'ui:tick', 'ui:open', 'ui:close', 'site:enter', 'horn'.
     * @param {string} name
     */
    play(name) {},

    /** @param {boolean} muted */
    setMuted(muted) {},

    /** @param {number} volume 0..1 */
    setVolume(volume) {},
  }
}
