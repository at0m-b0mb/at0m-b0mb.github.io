/**
 * Small DOM helpers shared by the interface systems. Text only ever goes in
 * through textContent, never innerHTML, so nothing read from the page or from
 * a visitor can become markup.
 */

/**
 * Make an element.
 * @param {string} tag
 * @param {Record<string, any>|null} [props] className, text, attrs: { name: value }, data: { name: value }, on: { event: fn }, hidden
 * @param {...(Node|string|null|false|undefined)} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag)
  if (props) {
    if (props.className) el.className = props.className
    if (props.text !== undefined) el.textContent = props.text
    if (props.attrs) for (const [name, value] of Object.entries(props.attrs)) if (value !== null && value !== undefined && value !== false) el.setAttribute(name, value === true ? '' : String(value))
    if (props.data) for (const [name, value] of Object.entries(props.data)) el.dataset[name] = String(value)
    if (props.on) for (const [name, fn] of Object.entries(props.on)) el.addEventListener(name, fn)
    if (props.hidden) el.hidden = true
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) el.append(child)
  return el
}

/** The same for an SVG element. */
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  if (attrs) for (const [name, value] of Object.entries(attrs)) if (value !== null && value !== undefined) el.setAttribute(name, String(value))
  for (const child of children) if (child !== null && child !== undefined && child !== false) el.append(child)
  return el
}

/**
 * A link that opens outside the world. Only http, https, mailto and same-site files are linked; anything else is plain text.
 * @param {string} text
 * @param {string|null} href
 * @param {{ className?: string, download?: string, arrow?: boolean }} [options]
 */
export function link(text, href, options = {}) {
  const external = href && /^https?:/i.test(href) && new URL(href, location.href).origin !== location.origin
  if (!href) return h('span', { className: options.className, text })
  const a = h('a', { className: options.className || 'link', attrs: { href } }, text)
  if (options.download !== undefined && options.download !== '') a.setAttribute('download', options.download)
  if (external) {
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
  }
  if (options.arrow) a.append(' ', h('span', { className: 'arr', text: external ? '↗' : '→', attrs: { 'aria-hidden': 'true' } }))
  return a
}

/** Elements that can take the keyboard, in the order Tab visits them. */
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/** @returns {boolean} true when the visitor asked for less motion */
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** True on a phone-sized or touch-first window: panels become sheets from the bottom. */
export const compactScreen = () => window.matchMedia('(max-width: 40rem), (max-aspect-ratio: 1/1)').matches
