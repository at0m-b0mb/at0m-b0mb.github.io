/**
 * What a site's panel shows: the page section's content as read by
 * ui/content.js, drawn with the page's own vocabulary (folio, entry, rule).
 * The open-source list is live from GitHub through the page's own js/github.js;
 * the chai stall's counter is a small terminal over the same content.
 */
import { h, link } from './dom.js'

/** One line of what the stop is, in the voice of the page. */
export const LEAD = Object.freeze({
  home: 'Where the drive begins.',
  studio: 'A rooftop room with a big window: the videos.',
  chai: 'The counter is the screen. Pull up a stool and type a command.',
  road: 'Eight roles, standing beside the road in date order.',
  campus: 'Two degrees, the certificates and the awards.',
  library: 'Open source, live from GitHub.',
  workshop: 'Selected work.',
  harbour: 'The resume, and where to find me.',
})

const meta = (...parts) => parts.filter(Boolean).join('  ·  ')

/** @param {object} item one entry read from the page */
export function renderItem(item, extra = {}) {
  const root = h('article', { className: `wp-item wp-item--${item.kind || 'item'}`, data: extra.index ? { index: extra.index } : null })
  const number = extra.number || item.number
  const head = h('header', { className: 'wp-item__head' }, number ? h('span', { className: 'wp-item__no', text: number }) : null, h('h4', { className: 'wp-item__title', text: item.title || item.org }))
  root.append(head)
  const line = item.kind === 'degree' ? meta(item.org, item.dates) : meta(item.kind === 'video' ? '' : item.org, item.dates, item.place, item.category)
  if (line) root.append(h('p', { className: 'wp-item__meta', text: line }))
  if (item.kind === 'video' && item.org) root.append(h('p', { className: 'wp-item__meta', text: item.org }))
  if (item.summary) root.append(h('p', { className: 'wp-item__text', text: item.summary }))
  if (item.tags.length) root.append(h('ul', { className: 'wp-tags' }, ...item.tags.map(tag => h('li', { text: tag }))))
  for (const detail of item.details) {
    if (!detail.text || detail.text === item.url) continue
    root.append(h('p', { className: 'wp-item__fact' }, h('span', { className: 'wp-label', text: detail.label }), ' ', detail.href ? link(detail.text, detail.href) : detail.text))
  }
  if (item.url) root.append(h('p', { className: 'wp-item__go' }, link(item.kind === 'video' ? 'Watch' : 'Open', item.url, { arrow: true })))
  return root
}

function renderGroups(groups) {
  const list = h('dl', { className: 'wp-groups' })
  for (const group of groups) {
    if (!group.entries.length) continue
    list.append(h('dt', { className: 'wp-label', text: group.label }), h('dd', null, h('ul', { className: 'wp-tags' }, ...group.entries.map(entry => h('li', { text: entry })))))
  }
  return list
}

function renderFacts(facts) {
  const list = h('ul', { className: 'wp-facts' })
  for (const fact of facts) {
    const row = h('li', null, h('span', { className: 'wp-label', text: fact.label }))
    row.append(fact.href ? link(fact.text || fact.label, fact.href, { download: fact.download, arrow: !fact.download }) : h('span', { text: fact.text }))
    if (fact.download && fact.text) row.append(h('span', { className: 'wp-facts__note', text: fact.text }))
    list.append(row)
  }
  return list
}

/**
 * The sections of a site as one element.
 * @param {{ sections: object[] }} content
 * @param {{ order?: (items: object[]) => object[], skipHeadings?: boolean }} [options]
 */
export function renderContent(content, options = {}) {
  const root = h('div', { className: 'wp-content' })
  const many = content.sections.length > 1
  for (const section of content.sections) {
    const part = h('section', { className: 'wp-section', attrs: { 'aria-label': section.heading || null } })
    if (section.heading && (many || options.headings)) part.append(h('h3', { className: 'wp-section__title', text: section.heading }))
    for (const text of section.paragraphs) part.append(h('p', { className: 'wp-text', text }))
    if (section.facts.length) part.append(renderFacts(section.facts))
    const items = options.order ? options.order(section.items) : section.items
    if (items.length) {
      const list = h('div', { className: 'wp-items' })
      let lastKind = ''
      for (const item of items) {
        // The page sets certificates under their own head; the world does the same.
        if (item.kind === 'certificate' && lastKind !== 'certificate') list.append(h('h4', { className: 'wp-label wp-subhead', text: 'Certificates' }))
        lastKind = item.kind
        list.append(renderItem(item, item.__extra))
      }
      part.append(list)
    }
    if (section.groups.length) part.append(renderGroups(section.groups))
    root.append(part)
  }
  return root
}

// -------------------------------------------------------- live repositories

/**
 * Fill `into` with the live repository list. Never throws: a failure becomes one honest sentence.
 * @param {HTMLElement} into
 * @param {string} profileHref the page's own link to the full list
 */
export async function renderRepos(into, profileHref) {
  const status = h('p', { className: 'wp-status', attrs: { role: 'status' }, text: 'Reading the repository list from GitHub.' })
  const filters = h('div', { className: 'wp-filters', attrs: { role: 'group', 'aria-label': 'Filter repositories' }, hidden: true })
  const list = h('ol', { className: 'wp-repos', attrs: { 'aria-label': 'Repositories' } })
  into.append(filters, status, list)
  let api
  try {
    api = await import('../../../js/github.js')
  } catch {
    status.textContent = 'The repository list could not be loaded here.'
    status.after(h('p', { className: 'wp-item__go' }, link('Browse the repositories on GitHub', profileHref, { arrow: true })))
    return
  }
  let data
  try {
    data = await api.loadRepos()
  } catch (error) {
    status.textContent = api.explainError(error)
    status.after(h('p', { className: 'wp-item__go' }, link('Browse the repositories on GitHub', api.PROFILE_URL, { arrow: true })))
    return
  }
  const draw = filter => {
    const rows = api.selectRepos(data.repos, filter)
    list.replaceChildren(
      ...rows.map(repo => {
        const url = api.safeUrl(repo.html_url)
        return h(
          'li',
          { className: 'wp-repo' },
          h('p', { className: 'wp-repo__name' }, url ? link(repo.name, url) : repo.name),
          repo.description ? h('p', { className: 'wp-item__text', text: repo.description }) : null,
          h('p', { className: 'wp-item__meta', text: meta(repo.language, repo.stargazers_count ? `${repo.stargazers_count} stars` : '', repo.pushed_at ? `pushed ${api.timeAgo(repo.pushed_at)}` : '') }),
        )
      }),
    )
    status.textContent = `${rows.length} ${rows.length === 1 ? 'repository' : 'repositories'}${filter === 'all' ? ', most recently pushed first' : ''}.${data.source === 'stale' ? ' Showing an older saved copy.' : ''}`
    for (const button of filters.children) button.setAttribute('aria-pressed', String(button.dataset.filter === filter))
  }
  for (const name of ['all', ...api.MAIN_LANGS]) {
    filters.append(h('button', { className: 'wp-chip', attrs: { type: 'button', 'aria-pressed': String(name === 'all') }, data: { filter: name }, on: { click: () => draw(name) } }, name === 'all' ? 'All' : name))
  }
  filters.hidden = false
  draw('all')
  into.append(h('p', { className: 'wp-item__go' }, link(`View all ${data.total || data.repos.length} on GitHub`, profileHref || api.PROFILE_URL, { arrow: true })))
}

// ------------------------------------------------------- the chai counter

/** Plain words for what each command prints, built from the page's content. */
function terminalLines(ctx, name, args) {
  const content = ctx.ui.content
  const sectionOf = id => (content.get(id) ? content.get(id).sections : [])
  const itemsOf = (id, kind) => sectionOf(id).flatMap(section => section.items.filter(item => item.kind === kind))
  switch (name) {
    case 'help':
      return ['about  roles  work  videos  education  contact', 'go <place>   drive there: ' + ctx.layout.pageSites.filter(site => site.title).map(site => site.id).join(' '), 'clear']
    case 'about':
      return sectionOf('home').flatMap(section => section.paragraphs).slice(0, 2)
    case 'roles':
      return itemsOf('road', 'role').map(item => `${item.dates}   ${item.title}, ${item.org}`)
    case 'work':
      return itemsOf('workshop', 'project').map(item => `${item.number}  ${item.title}`)
    case 'videos':
      return itemsOf('studio', 'video').map(item => `${item.number}  ${item.title}`)
    case 'education':
      return [...itemsOf('campus', 'degree').map(item => `${item.dates}   ${item.title}, ${item.org}`), ...itemsOf('campus', 'certificate').map(item => `       ${item.title}`)]
    case 'contact':
      return sectionOf('harbour').flatMap(section => section.facts.filter(fact => fact.href && !fact.download).map(fact => `${fact.label.padEnd(10)} ${fact.text}`))
    case 'go': {
      const id = ctx.layout.resolveSiteId(args[0] || '')
      const site = id && ctx.layout.sites.find(entry => entry.id === id && entry.id !== 'secret')
      if (!site) return ['go where? Try one of: ' + ctx.layout.pageSites.filter(entry => entry.title).map(entry => entry.id).join(' ')]
      if (site.id === 'chai') return ['You are here.']
      ctx.ui.panels.close()
      ctx.vehicle.teleport({ site: site.id })
      return [`On the way to ${site.title}.`]
    }
    default:
      return null
  }
}

/** @param {object} ctx @param {HTMLElement} into */
export function renderTerminal(ctx, into) {
  const log = h('div', { className: 'wp-term__log', attrs: { role: 'log', 'aria-live': 'polite' } })
  const input = h('input', { className: 'wp-term__input', attrs: { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Command' } })
  const form = h('form', { className: 'wp-term__form' }, h('span', { className: 'wp-term__prompt', text: 'counter:~$', attrs: { 'aria-hidden': 'true' } }), input)
  const print = (text, className = '') => log.append(h('p', { className: `wp-term__line ${className}`.trim(), text }))
  print('Type help for the list of commands.', 'wp-term__dim')
  form.addEventListener('submit', event => {
    event.preventDefault()
    const line = input.value.trim()
    input.value = ''
    if (!line) return
    print(`counter:~$ ${line}`, 'wp-term__echo')
    const [name, ...args] = line.split(/\s+/)
    const key = name.toLowerCase()
    if (key === 'clear') log.replaceChildren()
    else {
      const out = Object.hasOwn({ help: 1, about: 1, roles: 1, work: 1, videos: 1, education: 1, contact: 1, go: 1 }, key) ? terminalLines(ctx, key, args) : null
      if (out === null) print(`${key.slice(0, 24)}: no such command. Type help.`)
      else if (!out.length) print('Nothing here yet.', 'wp-term__dim')
      else for (const text of out) print(text)
    }
    log.scrollTop = log.scrollHeight
  })
  // Enter submits even where a keyboard sends no character with it (some touch keyboards, test drivers).
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    form.requestSubmit()
  })
  into.append(log, form)
  return input
}
