/**
 * The portfolio's content, read at runtime from the portfolio page so that
 * there is one source of truth.
 *
 * The page marks what the world reads (dev/contracts/PAGE-CONTRACT.md):
 *   <section id="..." data-world="<site id>">   one page section for one site (several sections may share an id)
 *   [data-item="role|project|video|certificate|degree"]   one entry
 *   [data-field="title|org|dates|summary|tags|url|category|number"]   its fields
 * Nothing about the owner is written in this file: no text, no address, no name.
 *
 * ctx.ui.content:
 *   ready      Promise, settled when the page has been read (or could not be); never rejects
 *   ok         true when the page was read and holds at least one section
 *   sites      { [siteId]: { id, sections: [Section] } }
 *   get(id)    that site's content or null (old ids and aliases resolve through the layout)
 *   page       { href, sectionHref(id) }  where the page lives, and the link to one of its sections
 *
 * Section = { id, anchor, href, heading, paragraphs: [string], groups: [{ label, entries: [string] }],
 *             items: [Item], facts: [{ label, text, href?, download? }] }
 * Item    = { kind, number, title, org, dates, place, summary, category, tags: [string], url, details: [{ label, text, href? }] }
 *
 * Every string is plain text (textContent); every link has been checked: http, https, mailto or a file of this site.
 * Announces 'content:ready' { ok }.
 */

const PAGE_URL = '../index.html'
const FETCH_TIMEOUT_MS = 10000
const MAX_SECTIONS = 40
const MAX_ITEMS = 60

const clean = text => String(text ?? '').replace(/\s+/g, ' ').trim()

/** A link the world will put in front of a visitor: http(s), mailto, or a file next to the page. */
function safeHref(raw, base) {
  if (!raw) return null
  try {
    const url = new URL(raw, base)
    if (url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:') return url.href
  } catch {
    // no link
  }
  return null
}

/** The visible text of an element without the screen-reader-only comma and the decorative arrows. */
function textOf(el) {
  if (!el) return ''
  const copy = el.cloneNode(true)
  for (const junk of copy.querySelectorAll('.vh, .arr, [aria-hidden="true"], script, style')) junk.remove()
  return clean(copy.textContent)
}

function fieldOf(root, name) {
  return root.querySelector(`[data-field="${name}"]`)
}

function readItem(article, base) {
  const kind = article.getAttribute('data-item')
  const tags = [...(fieldOf(article, 'tags')?.querySelectorAll('li') || [])].map(textOf).filter(Boolean)
  const urlField = fieldOf(article, 'url')
  const url = safeHref(urlField?.getAttribute('href') || article.getAttribute('data-url'), base)
  const details = []
  for (const row of article.querySelectorAll('dl > div')) {
    const label = textOf(row.querySelector('dt'))
    const value = row.querySelector('dd')
    // The tags and the link are shown on their own; the rest of a definition list is a labelled fact.
    if (!label || !value || value.querySelector('[data-field="tags"]') || value.querySelector('[data-field="url"]')) continue
    const link = value.querySelector('a[href]')
    details.push({ label, text: textOf(value), href: link ? safeHref(link.getAttribute('href'), base) : null })
  }
  return {
    kind,
    number: textOf(fieldOf(article, 'number')),
    title: textOf(fieldOf(article, 'title')),
    org: textOf(fieldOf(article, 'org')),
    dates: textOf(fieldOf(article, 'dates')),
    place: textOf(article.querySelector('.e-place')),
    summary: textOf(fieldOf(article, 'summary')),
    category: textOf(fieldOf(article, 'category')),
    tags,
    url,
    details,
  }
}

function readSection(section, base) {
  const id = section.getAttribute('id') || ''
  const heading = textOf(section.querySelector('.folio-title, h2'))
  const paragraphs = []
  for (const p of section.querySelectorAll('.prose p, .statement, .contact-lead')) {
    if (p.closest('[data-item]')) continue
    const text = textOf(p)
    if (text) paragraphs.push(text)
  }
  const groups = []
  for (const row of section.querySelectorAll('.skills-row')) {
    groups.push({ label: textOf(row.querySelector('dt')), entries: [...row.querySelectorAll('li')].map(textOf).filter(Boolean) })
  }
  const awards = [...section.querySelectorAll('.award-list li')].map(textOf).filter(Boolean)
  if (awards.length) groups.push({ label: 'Awards', entries: awards })

  const facts = []
  for (const link of section.querySelectorAll('a.download')) {
    facts.push({
      label: textOf(link.querySelector('.download-name')) || 'Download',
      text: [textOf(link.querySelector('.download-desc')), textOf(link.querySelector('.download-meta'))].filter(Boolean).join('. '),
      href: safeHref(link.getAttribute('href'), base),
      download: link.getAttribute('download') || '',
    })
  }
  for (const row of section.querySelectorAll('.contact-list li')) {
    const link = row.querySelector('a[href]')
    facts.push({
      label: textOf(row.querySelector('.label')),
      text: textOf(link || row),
      href: link ? safeHref(link.getAttribute('href'), base) : null,
      download: '',
    })
  }

  const items = [...section.querySelectorAll('[data-item]')].slice(0, MAX_ITEMS).map(el => readItem(el, base))
  return { id, anchor: id, href: id ? new URL(`#${encodeURIComponent(id)}`, base).href : base.href, heading, paragraphs, groups, items, facts }
}

/**
 * @param {object} ctx
 */
export async function create(ctx) {
  const base = new URL(PAGE_URL, location.href)
  const sites = {}
  const page = {
    href: base.href,
    /** @param {string} anchor a section id on the page */
    sectionHref: anchor => (anchor ? new URL(`#${encodeURIComponent(anchor)}`, base).href : base.href),
  }

  async function read() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      const response = await fetch(base.href, { signal: controller.signal, credentials: 'same-origin' })
      if (!response.ok) throw new Error(`the page answered ${response.status}`)
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
      for (const section of [...doc.querySelectorAll('section[data-world]')].slice(0, MAX_SECTIONS)) {
        const siteId = section.getAttribute('data-world')
        if (!siteId) continue
        const entry = sites[siteId] || (sites[siteId] = { id: siteId, sections: [] })
        entry.sections.push(readSection(section, base))
      }
    } catch (error) {
      // Opened from a file, offline, or the page moved: the panels fall back to a link.
      console.warn('[content] the portfolio page could not be read:', error && error.message)
    } finally {
      clearTimeout(timer)
    }
  }

  const api = {
    sites,
    ok: false,
    page,
    ready: null,

    /**
     * @param {string} siteId a site id or an old alias
     * @returns {{ id: string, sections: object[] }|null}
     */
    get(siteId) {
      const id = ctx.layout && typeof ctx.layout.resolveSiteId === 'function' ? ctx.layout.resolveSiteId(siteId) || siteId : siteId
      return Object.hasOwn(sites, id) ? sites[id] : null
    },
  }

  api.ready = read().then(() => {
    api.ok = Object.keys(sites).length > 0
    ctx.events.emit('content:ready', { ok: api.ok })
  })
  return api
}
