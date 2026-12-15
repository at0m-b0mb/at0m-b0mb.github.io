// Repository fetching and caching for the portfolio, and for the world's library.
// A small ES module with no dependencies and no DOM: it returns data, callers draw it.
//
//   import { loadRepos, selectRepos, explainError, timeAgo } from './github.js'
//   const { repos, total, source, at } = await loadRepos()
//   const rows = selectRepos(repos, 'Python')         // the page's filters
//
// Why a cache: unauthenticated GitHub calls are limited to 60 an hour per IP, and a load costs
// two or three. Without a cache a few reloads, or a few visitors behind one campus or carrier
// NAT, empty the section. So:
//   - a payload younger than 30 minutes is served with no request at all ("cache")
//   - a failed request falls back to a payload of any age ("stale")
//   - with neither, loadRepos rejects and explainError() words an honest message
// Every response is checked with response.ok before it is read as data.

export const USER = 'at0m-b0mb'
export const CACHE_KEY = 'kp.gh.cache.v2' // v2: entries carry `homepage`
export const CACHE_TTL = 30 * 60 * 1000
export const PROFILE_URL = `https://github.com/${USER}?tab=repositories`

/** Topics that mark a repository as one of the security tools (drives the "tools built" figure). */
export const SECURITY_TOPICS = new Set([
  'cybersecurity', 'ethical-hacking', 'penetration-testing', 'security', 'forensics', 'osint',
  'network-security', 'malware-analysis', 'red-teaming', 'ctf', 'infosec', 'password-cracker',
  'brute-force', 'wifi-security', 'iot-security', 'anti-vm', 'stealth', 'hacking-tools',
  'kali-linux', 'oscp', 'htb', 'pentesting', 'vulnerability-analysis', 'arp-spoofing', 'mitm',
  'dos', 'keylogger', 'digital-forensics', 'security-tool', 'privacy', 'encryption', 'uac', 'hardening',
])

/** Language marks (GitHub's own colours); anything else gets a neutral grey. */
export const LANG_COLOURS = {
  Python: '#3572A5', Go: '#00ADD8', Shell: '#89e051', PowerShell: '#012456', JavaScript: '#f1e05a',
  Java: '#b07219', 'Jupyter Notebook': '#DA5B0B', C: '#555555', 'C++': '#f34b7d', Batchfile: '#C1F12E',
  HTML: '#e34c26', PHP: '#4F5D95', R: '#198CE7',
}
export const MAIN_LANGS = ['Python', 'Go', 'Shell', 'PowerShell']

function store() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readCache(maxAge = CACHE_TTL) {
  try {
    const raw = store()?.getItem(CACHE_KEY)
    if (!raw) return null
    const hit = JSON.parse(raw)
    if (!hit || !Array.isArray(hit.repos)) return null
    if (maxAge !== Infinity && Date.now() - hit.at > maxAge) return null
    return hit
  } catch {
    return null // blocked storage or bad JSON
  }
}

export function writeCache(repos, total) {
  try {
    // only the fields the interface reads, so the entry stays far below any quota
    const slim = repos.map(r => ({
      name: r.name, description: r.description, html_url: r.html_url, language: r.language,
      stargazers_count: r.stargazers_count, forks_count: r.forks_count, pushed_at: r.pushed_at,
      fork: r.fork, homepage: r.homepage, topics: Array.isArray(r.topics) ? r.topics : [],
    }))
    store()?.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), total, repos: slim }))
  } catch {
    // quota or private mode: caching is best effort
  }
}

async function getJson(url, signal) {
  const resp = await fetch(url, { headers: { Accept: 'application/vnd.github+json' }, signal })
  if (!resp.ok) {
    const err = new Error('GitHub API ' + resp.status)
    err.status = resp.status
    err.rateLimited = (resp.status === 403 || resp.status === 429) && resp.headers.get('x-ratelimit-remaining') === '0'
    err.resetAt = resp.headers.get('x-ratelimit-reset')
    throw err
  }
  return resp.json()
}

/**
 * Resolves to { repos, total, source: 'cache' | 'network' | 'stale' | 'snapshot', at, error? }.
 * `stale` carries the error that made the network unusable. Rejects only when there is neither
 * a network answer nor any cached copy.
 * @param {{ user?: string, force?: boolean, timeout?: number }} [opts] force skips a fresh cache hit
 */
export async function loadRepos({ user = USER, force = false, timeout = 12000 } = {}) {
  if (!force) {
    const fresh = readCache(CACHE_TTL)
    if (fresh) return { repos: fresh.repos, total: fresh.total, source: 'cache', at: fresh.at }
  }
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : 0
  try {
    const base = `https://api.github.com/users/${user}`
    const [first, who] = await Promise.all([getJson(`${base}/repos?sort=updated&per_page=100&page=1`, ctl?.signal), getJson(base, ctl?.signal)])
    if (!Array.isArray(first)) throw new Error('Unexpected repository payload')
    let repos = first
    const total = Number(who && who.public_repos) || 0
    if (total > 100) {
      const pages = Math.ceil((total - 100) / 100)
      // allSettled: one failed page must not throw away the pages that arrived
      const more = await Promise.allSettled(Array.from({ length: pages }, (_, i) => getJson(`${base}/repos?sort=updated&per_page=100&page=${i + 2}`, ctl?.signal)))
      for (const m of more) if (m.status === 'fulfilled' && Array.isArray(m.value)) repos = repos.concat(m.value)
    }
    writeCache(repos, total)
    return { repos, total, source: 'network', at: Date.now() }
  } catch (error) {
    const stale = readCache(Infinity)
    if (stale && stale.repos.length) return { repos: stale.repos, total: stale.total, source: 'stale', at: stale.at, error }
    // Last resort: the copy shipped with the site (tools/snapshot_repos.py), so a first visit on a network
    // whose GitHub limit is used up still shows the work.
    const saved = await loadSnapshot()
    if (saved) return { ...saved, source: 'snapshot', error }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** The repository list saved with the site; null when it is missing or unreadable. */
async function loadSnapshot() {
  try {
    const resp = await fetch(new URL('../assets/data/repos.json', import.meta.url))
    if (!resp.ok) return null
    const data = await resp.json()
    return Array.isArray(data.repos) && data.repos.length ? { repos: data.repos, total: Number(data.total) || data.repos.length, at: Number(data.at) || 0 } : null
  } catch {
    return null
  }
}

/** One honest sentence for a failure; never blames the wrong party. */
export function explainError(e) {
  if (e && e.rateLimited) {
    let when = ''
    if (e.resetAt) {
      const mins = Math.ceil((Number(e.resetAt) * 1000 - Date.now()) / 60000)
      if (mins > 0) when = ` Resets in about ${mins} minute${mins === 1 ? '' : 's'}.`
    }
    return 'GitHub’s hourly limit for this network is used up.' + when
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'You appear to be offline, so the live repository list cannot load.'
  return 'Could not reach the GitHub API' + (e && e.status ? ` (HTTP ${e.status})` : '') + '.'
}

export function timeAgo(iso, now = Date.now()) {
  const diff = (now - new Date(iso)) / 1000
  if (!(diff >= 0)) return 'just now'
  if (diff < 60) return 'just now'
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago'
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago'
  if (diff < 2592000) return Math.floor(diff / 86400) + 'd ago'
  if (diff < 31536000) return Math.floor(diff / 2592000) + 'mo ago'
  return Math.floor(diff / 31536000) + 'y ago'
}

/** How many non-fork repositories carry at least one security topic. */
export function securityCount(repos) {
  return repos.filter(r => !r.fork && Array.isArray(r.topics) && r.topics.some(t => SECURITY_TOPICS.has(t))).length
}

/**
 * The page's filters. Forks never appear.
 *   all / recent   the twelve most recently pushed
 *   starred        the twelve with most stars
 *   Python | Go | Shell | PowerShell   every repository in that language, by stars
 *   Other          every repository with some other language, by stars (no language: never listed)
 */
export function selectRepos(repos, filter = 'all') {
  let list = repos.filter(r => !r.fork)
  if (filter === 'all' || filter === 'recent') {
    list.sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
    return list.slice(0, 12)
  }
  list.sort((a, b) => b.stargazers_count - a.stargazers_count)
  if (filter === 'starred') return list.slice(0, 12)
  if (filter === 'Other') return list.filter(r => r.language && !MAIN_LANGS.includes(r.language))
  return list.filter(r => r.language === filter)
}

/** Only http(s) URLs may become links; anything else (javascript:, data:) is dropped. */
export function safeUrl(u) {
  try {
    const url = new URL(String(u))
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
  } catch {
    return ''
  }
}
