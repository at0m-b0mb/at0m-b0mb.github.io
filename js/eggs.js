// The site's ledger of hidden finds (its easter eggs), shared by the portfolio
// page and the island. It only remembers and announces: each page draws its own
// notice and its own list of finds.
//
//   import { eggs } from './js/eggs.js'          (from the island: '../../js/eggs.js')
//   eggs.found('page-konami')                    true the first time, false afterwards or for an unknown id
//   eggs.onChange(({ id, egg, count, total }) => { ... })
//   window.addEventListener('egg:found', e => e.detail)    the same news, for code that does not import this file
//
// Storage: localStorage "kp.eggs.v1" = {"v":1,"found":{"<id>":"<ISO date>"}}.
// Every access is guarded, so with storage blocked the ledger still works for
// the length of the visit. Two tabs stay in step through the storage event.

const KEY = 'kp.eggs.v1'

/**
 * Every find on the site, in the order the list of finds shows them.
 *   id      kebab-case, starts with "page-" or "isle-"
 *   where   'page' | 'island'
 *   title   shown once it has been found
 *   hint    shown before it has been found: a nudge, never the answer
 *   sha256  optional: lower-case hex SHA-256 of a code hidden somewhere on the
 *           site; eggs.claim(code) marks the find when a visitor enters it
 * @type {{id:string, where:'page'|'island', title:string, hint:string, sha256?:string}[]}
 */
export const EGGS = []

// The portfolio page's finds (js/finds.js makes them happen; 404.html, robots.txt and humans.txt hold three of them).
// A code is only ever stored here as its SHA-256. page-keys is added at runtime by js/finds.js, and only when the
// laptop's keyboard map has loaded, so the list never shows a find that cannot be had.
EGGS.push(
  { id: 'page-source', where: 'page', title: 'A note in the source', hint: 'Some pages keep a note for people who read the source.', sha256: 'c1bc5e9673e138cabe16173ea07ce84e71cb22c952253a5d220848338c2caaef' },
  { id: 'page-console', where: 'page', title: 'A word in the console', hint: 'The developer console has something to say.' },
  { id: 'page-robots', where: 'page', title: 'What the crawlers are told', hint: 'Crawlers are given instructions at the front gate.', sha256: 'c1bddc8f32ce3a118f75b8bc76439f77a444cded626d517b96ef8925cf0e5ba3' },
  { id: 'page-humans', where: 'page', title: 'The file for humans', hint: 'There is a plain-text file written for people, not crawlers.', sha256: '4b582b1c361536fba31c022d7c8e7dec81f0e095779491804b168c85d82fd8db' },
  { id: 'page-404', where: 'page', title: 'Off the map', hint: 'Not every address on this site exists.' },
  { id: 'page-terminal', where: 'page', title: 'A word help does not list', hint: 'The terminal knows more words than its help admits.' },
  { id: 'page-dotfile', where: 'page', title: 'A dotfile', hint: 'Hidden files start with a dot. Read one.' },
  { id: 'page-konami', where: 'page', title: 'The old code', hint: 'Some codes are older than the web, and typed on the arrow keys.' },
  { id: 'page-monogram', where: 'page', title: 'Five knocks', hint: 'The monogram answers to persistence.' },
  { id: 'page-word', where: 'page', title: 'Say the word', hint: 'A few words work when no field is listening.' },
  { id: 'page-palette', where: 'page', title: 'Nothing happens', hint: 'The jump bar has an old reply for an old word.' },
  { id: 'page-lid', where: 'page', title: 'Lights out', hint: 'A laptop can be closed.' },
  { id: 'page-idle', where: 'page', title: 'The screensaver', hint: 'Leave the laptop alone for a little while.' },
  { id: 'page-print', where: 'page', title: 'Paper trail', hint: 'Some pages are made for paper.' },
  { id: 'page-night', where: 'page', title: 'The night watch', hint: 'The page keeps different hours after midnight.' },
  { id: 'page-bottom', where: 'page', title: 'Past the end', hint: 'Keep pushing at the bottom of the page.' },
  { id: 'page-chart', where: 'page', title: 'The unmarked spot', hint: 'Every chart has a place nobody labelled.' },
  { id: 'page-theme', where: 'page', title: 'Day and night', hint: 'The colour theme, changed in a hurry.' },
  { id: 'page-both', where: 'page', title: 'Both versions', hint: 'Two resumes exist for a reason.' },
  { id: 'page-log', where: 'page', title: 'The whole log', hint: 'Every role in the log has more to say.' },
  { id: 'page-all', where: 'page', title: 'The gilded seal', hint: 'Everything else on this page, found.' },
)

// The island's finds. The world's own modules append these too, each guarded against a duplicate, so that a visitor
// who only ever loads the island still gets a list. Holding them here as well is what lets the page count them.
EGGS.push(
  { id: 'isle-sandbar', where: 'island', title: 'The sandbar', hint: 'Halfway between the two homes there is a place nobody drew on the map.' },
  { id: 'isle-coins', where: 'island', title: 'The coins', hint: 'Gold, face up on the road.' },
)

/** @type {Map<string, string>} id -> ISO date; ids this version does not know are kept, not dropped */
const state = new Map()
const listeners = new Set()
let loaded = false

function store() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function load() {
  loaded = true
  state.clear()
  try {
    const raw = store()?.getItem(KEY)
    const found = raw ? JSON.parse(raw)?.found : null
    if (found && typeof found === 'object') {
      for (const id of Object.keys(found)) if (typeof found[id] === 'string') state.set(id, found[id])
    }
  } catch {
    // unreadable or blocked storage: start empty
  }
}

function save() {
  try {
    store()?.setItem(KEY, JSON.stringify({ v: 1, found: Object.fromEntries(state) }))
  } catch {
    // quota or private mode: the find still counts for this visit
  }
}

function ready() {
  if (!loaded) load()
}

function known(id) {
  return EGGS.find(e => e.id === id) || null
}

function inScope(egg, where) {
  return !where || egg.where === where
}

function notify(id) {
  const detail = { id, egg: id ? known(id) : null, count: eggs.count(), total: eggs.total() }
  for (const fn of [...listeners]) {
    try {
      fn(detail)
    } catch {
      // a listener must never break the ledger
    }
  }
  if (id && typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('egg:found', { detail }))
  }
}

export const eggs = {
  /** All finds, each with `found` and `at` (ISO date or null). Pass 'page' or 'island' to narrow the list. */
  list(where) {
    ready()
    return EGGS.filter(e => inScope(e, where)).map(e => ({ ...e, found: state.has(e.id), at: state.get(e.id) || null }))
  },

  has(id) {
    ready()
    return state.has(id) && !!known(id)
  },

  /** Marks a find. Returns true only the first time; unknown ids are ignored. */
  found(id) {
    ready()
    if (!known(id) || state.has(id)) return false
    state.set(id, new Date().toISOString())
    save()
    notify(id)
    return true
  },

  /**
   * Checks a code a visitor typed against the finds that carry a `sha256`.
   * Resolves to { egg, fresh } (fresh is false when it was already found) or null.
   */
  async claim(code) {
    const text = String(code ?? '').trim()
    const subtle = globalThis.crypto?.subtle
    if (!text || !subtle) return null
    let hex
    try {
      const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text))
      hex = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
    } catch {
      return null
    }
    const egg = EGGS.find(e => e.sha256 === hex)
    return egg ? { egg, fresh: eggs.found(egg.id) } : null
  },

  count(where) {
    ready()
    return EGGS.reduce((n, e) => n + (inScope(e, where) && state.has(e.id) ? 1 : 0), 0)
  },

  total(where) {
    return EGGS.reduce((n, e) => n + (inScope(e, where) ? 1 : 0), 0)
  },

  /** Forgets every find. */
  reset() {
    state.clear()
    loaded = true
    try {
      store()?.removeItem(KEY)
    } catch {
      // nothing to remove
    }
    notify(null)
  },

  /** Calls fn({ id, egg, count, total }) after every change; id is null for a reset or a change made in another tab. */
  onChange(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (e.key !== null && e.key !== KEY) return
    load()
    notify(null)
  })
}

export default eggs
