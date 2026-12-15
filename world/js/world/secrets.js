/**
 * The world's hidden finds.
 *
 * The ledger is the site's own (js/eggs.js, localStorage "kp.eggs.v1"); the
 * world adds its entries to the list the first time it runs, under ids that
 * start with "isle-" (the prefix the ledger's contract keeps for the world).
 *
 *   isle-sandbar   the sandbar halfway between the two homes: a gap in the
 *                  bridge's median rail, a service ramp down a pier, a strip of
 *                  sand nobody signposted (site id 'secret', world/?at=secret).
 *
 * Driving into the secret's zone records the find and shows a quiet plate; the
 * plate is also the only place that names the place. The page's ledger shows the
 * find in its own list.
 */

const FINDS = [
  {
    id: 'isle-sandbar',
    where: 'island',
    title: 'The sandbar',
    hint: 'Halfway between the two homes there is a place nobody drew on the map.',
  },
]

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const ledger = ctx.eggs
  // The list lives in the ledger module; the world appends its entries once.
  try {
    const module = await import('../../../js/eggs.js')
    if (Array.isArray(module.EGGS)) {
      for (const find of FINDS) if (!module.EGGS.some(entry => entry.id === find.id)) module.EGGS.push({ ...find })
    }
  } catch (error) {
    console.warn('[secrets] the ledger list could not be extended:', error && error.message)
  }

  const secret = (ctx.layout.sites || []).find(site => site.id === 'secret')

  function onEnter({ zone }) {
    if (zone.id !== 'secret') return
    const fresh = ledger.found('isle-sandbar')
    const panels = ctx.ui && ctx.ui.panels
    if (panels && typeof panels.plaque === 'function') {
      panels.plaque(['THE SANDBAR', 'HALFWAY'], {
        note: fresh ? 'Found. Nobody signposted this.' : 'You found it before.',
        ms: fresh ? 7000 : 4000,
      })
    }
    ctx.events.emit('secret:found', { id: 'isle-sandbar', fresh })
  }

  const off = ctx.events.on('zone:enter', onEnter)

  return {
    /** The world's finds as the ledger lists them: [{ id, title, hint, found, at }]. */
    list() {
      return ctx.eggs.list('island')
    },

    /** Where the sandbar lies, for tests: { x, z } or null. */
    get place() {
      return secret ? { x: secret.x, z: secret.z } : null
    },

    dispose() {
      off()
    },
  }
}
