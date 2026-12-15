// The terminal: an interactive fake shell in a dialog, loaded on first use.
//
// Output is built from DOM nodes and textContent, never innerHTML, so nothing a visitor types
// can become markup. Static output uses a tiny markup of its own:
//     [[g|gold]]  [[d|dim]]  [[k|bright]]  [[a|label|https://link]]   (a segment ends at the first ]])
// Text that came from the visitor goes through ctx.raw(), which never parses it.
//
// Other modules (finds.js, the laptop's prompt) use:
//   registerCommand(name, { hidden, help, run })   run(ctx) may be async; ctx = { name, args, arg, raw, print, raw(), clear, close, history }
//   onRun(fn)                       fn({ name, args, raw, hidden, ok }) after every line the visitor runs
//   execute(line)                   runs a line without the dialog and resolves to { lines: [{ text, cls }] }
//   plain(markup)                   strips the markup, for plain-text consumers
//   openTerminal(opener), closeTerminal(), commandNames({ hidden })
//
// Lookups are own-property only (a Map for commands, hasOwnProperty for topics), and the
// dispatcher runs inside try/catch: the prompt is a permanent form field, so it can never be lost.

import { openSheet, closeSheet } from './site.js'

const $ = id => document.getElementById(id)
const PROMPT = 'kp@at0m-b0mb:~$'
const MAX_LINES = 600

// ------------------------------------------------------------------ markup
const MARK = /\[\[(?:(g|d|k)\|((?:(?!\]\]).)*)|a\|([^\]|]*)\|([^\]]*))\]\]/g
const CLASS = { g: 't-gold', d: 't-dim', k: 't-ink' }

function renderInto(el, markup) {
  let last = 0
  MARK.lastIndex = 0
  let m
  while ((m = MARK.exec(markup))) {
    if (m.index > last) el.append(markup.slice(last, m.index))
    if (m[1]) {
      const s = document.createElement('span')
      s.className = CLASS[m[1]]
      s.textContent = m[2]
      el.append(s)
    } else {
      const a = document.createElement('a')
      a.textContent = m[3]
      try {
        const u = new URL(m[4], location.href)
        if (u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:') a.href = u.href
      } catch {
        // no link, just the label
      }
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      el.append(a)
    }
    last = m.index + m[0].length
  }
  if (last < markup.length) el.append(markup.slice(last))
}

export function plain(markup) {
  return String(markup).replace(MARK, (_, k, t, label) => (k ? t : label))
}

// ------------------------------------------------------------------ content (ported from the earlier page)
const TOPICS = {
  education: [
    '  [[g|Johns Hopkins University]]',
    '     Master of Science — Security Informatics',
    '     Expected May 2027',
    '',
    '  [[g|Vellore Institute of Technology (VIT-AP)]]',
    '     BTech — Computer Science',
    '     Specialization: Ethical Hacking & Penetration Testing',
    '     2021 — 2025',
  ],
  experience: [
    '  [[g|[2025]]]  Cyber Security Research Intern — IIT Madras',
    '          HSM research, FIDO biometric auth, Shakti IC',
    '',
    '  [[g|[2023-25]]] Co-Founder (mIsolate) — DigitalFortress Pvt Ltd',
    '          Secure DaaS, Zero-Trust Browser Isolation',
    '',
    '  [[g|[2023-25]]] Penetration Tester — DigitalFortress Pvt Ltd',
    '          40% security posture improvement, ISO 27001/GDPR/NIST',
    '',
    '  [[g|[2023]]]  Critical Infra Cyber Security Engineer — NHPC Ltd',
    '          Power grid security, ICS/SCADA protection',
    '',
    '  [[g|[2023+]]] YouTube Educator — HackProKP',
    '          Free ethical hacking & cybersecurity education',
    '',
    '  [[g|[2022-23]]] Head of Technical Dept — Null (InfoSec) Chapter',
    '',
    '  [[g|[2021-23]]] Security Analyst — Mukham India',
    '',
    '  [[g|[2021-25]]] Community Lead — IIC VITAP',
  ],
  projects: [
    '  01  [[g|Slot Machine Vulnerability Analysis]] [[d|[Go, Python, Shell]]]',
    '      JHU project: 5 critical vulns, OWASP/CWE mapping, automated exploitation',
    '',
    '  02  [[g|Smart Thermostat Security]] [[d|[Go, SQLite]]]',
    '      Secure-by-design IoT system with RBAC, OWASP Top 10, audit logging',
    '',
    '  03  [[g|HackPiDefender]] [[d|[RPi 5, Python]]]',
    '      Award-winning cybersecurity tool, Flipper Zero alternative',
    '',
    '  04  [[g|NmapAutomator]] [[d|[Python]]]',
    '      11 scan profiles for OSCP/HTB-style pen testing',
    '',
    '  05  [[g|Windows Security Enhancer]] [[d|[PowerShell]]]',
    '      66 security controls across 16 categories',
    '',
    '  06  [[g|SIEM Threat Detection Platform]] [[d|[ELK, Sysmon, KQL]]]',
    '      End-to-end SIEM for real-time threat detection',
    '',
    '  07  [[g|Alexa ARP MITM]] [[d|[Python, Scapy]]]',
    '      IoT security research targeting Amazon Echo devices',
    '',
    '  08  [[g|Wifi-Killer]] [[d|[Python, Scapy]]]',
    '      Network analysis toolkit with ARP, MITM, CLI+GUI',
    '',
    '  09  [[g|H4ck3r\'s Pie]] [[d|[RPi 400, Kali]]]',
    '      "Most Emerging Project" award — multi-instrument cyber device',
    '',
    '  10  [[g|Parrot Bebop 2 Drone Exploits]] [[d|[Python, Bash]]]',
    '      DoS PoC against drones: UDP flood + WiFi deauth',
    '',
    '  [[g|  20+ cybersecurity repositories on GitHub]]',
  ],
  skills: [
    '  ┌──────────────────────────────────────────────────┐',
    '  │  [[g|PROGRAMMING]]                                        │',
    '  │  Python (Expert), Go (Advanced), Bash/PowerShell │',
    '  │  (Expert), Java/C/C++, Rust, Ruby, SQL, Assembly │',
    '  ├──────────────────────────────────────────────────┤',
    '  │  [[g|SECURITY TOOLS]]                                     │',
    '  │  Nmap, Metasploit, Burp Suite, Wireshark,        │',
    '  │  Splunk, ELK/SIEM, Wazuh, Nessus, Shodan,        │',
    '  │  Volatility, Aircrack-ng, Hashcat, Kali Linux     │',
    '  ├──────────────────────────────────────────────────┤',
    '  │  [[g|PLATFORMS & INFRA]]                                  │',
    '  │  Docker, Kubernetes, AWS, Raspberry Pi,           │',
    '  │  ICS/SCADA, Git/GitHub, CI/CD                     │',
    '  ├──────────────────────────────────────────────────┤',
    '  │  [[g|DOMAINS]]                                            │',
    '  │  Pen Testing, Vulnerability Assessment, OSINT,    │',
    '  │  Threat Intel, SIEM, Incident Response,           │',
    '  │  Digital Forensics, Malware Analysis, IoT,        │',
    '  │  Cloud Security, Red Teaming, DevSecOps           │',
    '  └──────────────────────────────────────────────────┘',
  ],
  certifications: [
    '  - Practical Ethical Hacking - Complete Course [[d|(Udemy)]]',
    '  - Offensive Security Engineering [[d|(Udemy)]]',
    '  - Reverse Engineering, Debugging & Malware Analysis [[d|(Udemy)]]',
    '  - Start Kali Linux, Ethical Hacking & Pen Testing [[d|(Udemy)]]',
    '  - Learn Ethical Hacking: Beginner to Advanced [[d|(Udemy)]]',
    '  - Java Programming: Complete Beginner to Advanced [[d|(Udemy)]]',
    '  - Codeclectic Coding Competition 2020 Winner [[d|(DPS)]]',
  ],
  contact: [
    '  Email:    [[g|kailashparshad7724@gmail.com]]',
    '  Edu:      [[g|kparsha2@jh.edu]]',
    '  LinkedIn: [[a|linkedin.com/in/kailash-parshad/|https://linkedin.com/in/kailash-parshad/]]',
    '  GitHub:   [[a|github.com/at0m-b0mb|https://github.com/at0m-b0mb]]',
    '  YouTube:  [[a|youtube.com/@HackProKP|https://youtube.com/@HackProKP]]',
  ],
  social: [
    '  GitHub:   [[a|github.com/at0m-b0mb|https://github.com/at0m-b0mb]]',
    '  LinkedIn: [[a|linkedin.com/in/kailash-parshad/|https://linkedin.com/in/kailash-parshad/]]',
    '  YouTube:  [[a|youtube.com/@HackProKP|https://youtube.com/@HackProKP]]',
    '  Linktree: [[a|linktr.ee/HackProKP|https://linktr.ee/HackProKP]]',
    '  Website:  [[a|at0m-b0mb.great-site.net|https://at0m-b0mb.great-site.net/]]',
  ],
}

const NEOFETCH = [
  '[[g|            .--.            ]]  [[g|kp@at0m-b0mb]]',
  '[[g|           |o_o |           ]]  [[d|─────────────────]]',
  '[[g|           |:_/ |           ]]  [[g|OS:]] Kali Linux 2025.1',
  '[[g|          //   \\ \\          ]]  [[g|Host:]] at0m-b0mb',
  "[[g|         (|     | )         ]]  [[g|Kernel:]] Security Informatics (JHU)",
  "[[g|        /'\\_   _/`\\        ]]  [[g|Uptime:]] 3+ years in cybersecurity",
  '[[g|        \\___)=(___/        ]]  [[g|Shell:]] Python/Go/Bash/PowerShell',
  '                              [[g|Resolution:]] 1337x1337',
  '                              [[g|DE:]] Hacker Terminal v2.0',
  '                              [[g|WM:]] i3 + tmux',
  '                              [[g|Terminal:]] KP-Terminal',
  '                              [[g|CPU:]] Brain @ ∞ GHz',
  '                              [[g|GPU:]] Curiosity-Driven Engine',
  '                              [[g|Memory:]] 31 repos / ∞ ideas',
  '                              [[g|Disk:]] 6000+ followers indexed',
  '',
  '                              [[g|██]][[k|██]][[d|██]][[g|██]][[k|██]][[d|██]][[g|██]]',
]

const HELP = [
  '  [[g|Available commands:]]',
  '  ─────────────────────────────────────────',
  '  [[g|whoami]]          Who am I?',
  '  [[g|ls]]              List directories',
  '  [[g|cat [topic]]]     View: education, experience, projects,',
  '                  skills, certifications, contact, social',
  '  [[g|neofetch]]        System info display',
  '  [[g|pwd]]             Print working directory',
  '  [[g|date]]            Show current date/time',
  '  [[g|echo [text]]]     Echo text back',
  '  [[g|history]]         Command history',
  '  [[g|clear / cls]]     Clear terminal',
  '  [[g|ping [host]]]     Simulate ping',
  '  [[g|resume]]          View full resume',
  '  [[g|hack]]            Try your luck',
  '  [[g|exit]]            Close terminal',
  '  ─────────────────────────────────────────',
  '  [[d|Type any command and press Enter. Use Tab for hints.]]',
]

const BOOT = [
  '[[g|[  OK  ]]] Starting Hacker Terminal v2.0...',
  '[[g|[  OK  ]]] Loading kernel modules...',
  '[[g|[  OK  ]]] Initializing network interfaces...',
  '[[g|[  OK  ]]] Mounting encrypted filesystems...',
  '[[g|[  OK  ]]] Starting OpenSSH server...',
  '[[g|[  OK  ]]] Loading profile: kailash@at0m-b0mb...',
  '[[g|[  OK  ]]] Verifying security clearance...',
  '[[d|[ INFO ]]] All systems operational.',
  '',
  ' [[g|██╗  ██╗██████╗ ]]',
  ' [[g|██║ ██╔╝██╔══██╗]]',
  ' [[g|█████╔╝ ██████╔╝]]',
  ' [[g|██╔═██╗ ██╔═══╝ ]]',
  ' [[g|██║  ██╗██║     ]]',
  ' [[g|╚═╝  ╚═╝╚═╝     ]]',
  '',
  " Welcome to Kailash Parshad's Terminal.",
  ' Type [[g|help]] for available commands.',
  '',
]

const RESUME = [
  '',
  '  [[g|╔══════════════════════════════════════════════════╗]]',
  '  [[g|║          KAILASH PARSHAD — RESUME                ║]]',
  '  [[g|╚══════════════════════════════════════════════════╝]]',
  '',
  '  [[g|EDUCATION]]',
  '    M.S. Security Informatics — Johns Hopkins University [Expected May 2027]',
  '    B.Tech CS (Cyber Security) — VIT-AP [2021-2025]',
  '',
  '  [[g|EXPERIENCE]]',
  '    [[g|[2025]]]    Cyber Security Research Intern — IIT Madras',
  '    [[g|[2023-25]]] Co-Founder & Pen Tester — DigitalFortress (mIsolate)',
  '    [[g|[2023]]]    Critical Infra Cybersecurity — NHPC Limited',
  '    [[g|[2023+]]]   YouTube Educator — HackProKP',
  '    [[g|[2022-23]]] Head of Technical Dept — Null InfoSec',
  '    [[g|[2021-23]]] Security Analyst — Mukham India',
  '',
  '  [[g|SKILLS]]',
  '    Languages: Python, Go, Bash, PowerShell, C/C++, Rust, Java, SQL',
  '    Tools:     Nmap, Metasploit, Burp Suite, Wireshark, Splunk, ELK/SIEM',
  '    Platforms: Docker, Kubernetes, AWS, Raspberry Pi, ICS/SCADA, Kali',
  '    Domains:   Pen Testing, OSINT, Threat Intel, IR, Forensics, IoT',
  '',
  '  [[g|AWARDS]]',
  '    HackPiDefender Award (x2) — VIT, 2024',
  "    Most Emerging Project (H4ck3r's Pie) — VIT, 2023",
  '    Codeclectic Coding Winner — DPS, 2020',
  '',
  '  [[g|CONTACT]]',
  '    kailashparshad7724@gmail.com',
  '    kparsha2@jh.edu',
  '    [[a|linkedin.com/in/kailash-parshad|https://linkedin.com/in/kailash-parshad/]]',
  '    [[a|github.com/at0m-b0mb|https://github.com/at0m-b0mb]]',
  '    [[a|youtube.com/@HackProKP|https://youtube.com/@HackProKP]]',
  '',
  '  [[d|Tip: Use "cat experience" or "cat skills" for detailed sections.]]',
]

// A dotfile for people who run ls -a.
const DOTFILES = {
  '.plan': [
    '  Plan: write tools that say what they do not know.',
    '  The interesting files on a site are rarely linked. Try /robots.txt.',
  ],
}

// ------------------------------------------------------------------ commands
const commands = new Map()
const listeners = new Set()
const history = []

/** @param {string} name @param {{ hidden?: boolean, help?: string, run: (ctx: any) => any }} def */
export function registerCommand(name, def) {
  const key = String(name).toLowerCase()
  if (!key || typeof def?.run !== 'function') throw new TypeError('registerCommand needs a name and a run function')
  commands.set(key, { hidden: !!def.hidden, help: def.help || '', run: def.run })
}

export function commandNames({ hidden = true } = {}) {
  return [...commands].filter(([, d]) => hidden || !d.hidden).map(([n]) => n)
}

export function onRun(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const lines = (ctx, list, cls) => list.forEach(l => ctx.print(l, cls))
const reg = (names, run, hidden = false) => (Array.isArray(names) ? names : [names]).forEach(n => registerCommand(n, { run, hidden }))

reg('help', c => lines(c, HELP))
reg('whoami', c => c.print('  Kailash Parshad — Ethical Hacker, Penetration Tester, YouTube Educator', 'info'))
reg('ls', c => {
  const all = c.args.some(a => /^-[a-z]*a/.test(a))
  const dirs = ['education/', 'experience/', 'projects/', 'skills/', 'certifications/', 'contact/', 'social/']
  const names = all ? ['.', '..', ...Object.keys(DOTFILES), ...dirs] : dirs
  c.print('  ' + names.map(n => `[[g|${n}]]`).join('  '))
})
reg('cat', c => {
  if (!c.arg) return c.print('  Usage: cat [education|experience|projects|skills|certifications|contact|social]', 'error')
  const t = c.arg
  if (Object.prototype.hasOwnProperty.call(TOPICS, t) && Array.isArray(TOPICS[t])) return lines(c, TOPICS[t])
  if (Object.prototype.hasOwnProperty.call(DOTFILES, t)) return lines(c, DOTFILES[t])
  c.raw('  cat: ' + t + ': No such file or directory', 'error')
})
reg('neofetch', c => lines(c, NEOFETCH))
reg('pwd', c => c.print('  /home/kailash/portfolio'))
reg('date', c => c.raw('  ' + new Date().toString()))
reg('echo', c => c.raw('  ' + c.args.join(' ')))
reg('history', c => {
  if (!c.history.length) return c.print('  No commands in history.')
  c.history.forEach((h, i) => c.raw('  ' + (i + 1) + '  ' + h))
})
reg(['clear', 'cls'], c => c.clear())
reg('exit', c => c.close())
reg('hack', c => {
  c.print('  [[g|Access Denied.]] Just kidding!', 'success')
  c.print('  Check out my YouTube channel: [[a|youtube.com/@HackProKP|https://youtube.com/@HackProKP]]', 'info')
})
reg('ping', c => {
  const host = c.args[0] || 'localhost'
  c.raw('  PING ' + host + ' (93.184.216.34) 56(84) bytes of data.')
  for (let i = 0; i < 4; i++) c.raw('  64 bytes from ' + host + ': icmp_seq=' + (i + 1) + ' ttl=56 time=' + (Math.random() * 20 + 10).toFixed(1) + ' ms')
  c.raw('  --- ' + host + ' ping statistics ---')
  c.print('  4 packets transmitted, 4 received, 0% packet loss')
})
reg('resume', c => lines(c, RESUME))

// the ones help does not list
reg('sudo', c => {
  if (c.raw_line.includes('rm -rf')) c.print('  Nice try! But this system is protected by ethical hacking principles.', 'error')
  else c.print('  [sudo] password for kp: Access denied. This is a portfolio, not a server.', 'error')
}, true)
reg('id', c => c.print('  uid=1337(kp) gid=1337(hackers) groups=1337(hackers),27(sudo),1000(pentesters)'), true)
reg('uname', c => c.print('  Linux at0m-b0mb 6.1.0-kali5 #1 SMP x86_64 GNU/Linux'), true)
reg('hostname', c => c.print('  at0m-b0mb'), true)
reg('uptime', c => {
  const t = new Date()
  const mins = Math.floor(performance.now() / 60000)
  c.raw(`  ${t.toTimeString().slice(0, 8)} up 3+ years in the field, ${mins} min on this page, 1 user, load average: 1.33, 0.37, 0.00`)
}, true)
reg('cd', c => c.print('  bash: cd: restricted: cannot change directory', 'error'), true)
reg('rm', c => {
  const rest = c.args.join(' ')
  if (/-\w*r\w*f|-\w*f\w*r/.test(rest) && /(^|\s)\/(\s|\*|$)/.test(rest)) {
    c.print("  rm: it is dangerous to operate recursively on '/'", 'error')
    c.print('  rm: use --no-preserve-root to override this failsafe. (It would not help.)', 'error')
  } else c.print('  rm: permission denied. Nice try though!', 'error')
}, true)
reg('matrix', c => c.print('  [[g|Follow the white rabbit...]]', 'success'), true)
reg('coffee', c => {
  c.print("  HTTP/1.1 418 I'm a teapot", 'error')
  c.print('  The server refuses to brew coffee because it is, permanently, a teapot.', 'dim')
}, true)
reg('fortune', c => {
  const quotes = ['“Arise, awake, and stop not till the goal is reached.”', '“Sharing knowledge has been the driving force behind my journey.”']
  c.raw('  ' + quotes[Math.floor(Math.random() * quotes.length)])
}, true)
reg('xyzzy', c => c.print('  Nothing happens.', 'dim'), true)
reg('man', c => c.raw('  No manual entry for ' + (c.args[0] || 'nothing') + '. Try help, or read the source.', 'dim'), true)
reg('ssh', c => {
  const host = (c.args[0] || '').toLowerCase()
  if (host !== 'world') return c.raw('  ssh: Could not resolve hostname ' + (c.args[0] || '') + ': Name or service not known', 'error')
  c.print('  Connecting to [[g|world]] ... road open, headlights on.', 'success')
  enterWorld(c)
}, true)
reg('world', c => {
  c.print('  Opening the world ...', 'success')
  enterWorld(c)
}, true)
reg('theme', c => {
  const choice = (c.args[0] || '').toLowerCase()
  if (!['auto', 'light', 'dark'].includes(choice)) return c.print('  Usage: theme <auto|light|dark>', 'error')
  if (window.kpTheme) window.kpTheme.set(choice)
  c.raw('  Theme: ' + choice)
}, true)
reg('finds', async c => {
  const { eggs } = await import('./eggs.js')
  const list = eggs.list()
  if (!list.length) return c.print('  No finds are registered yet.', 'dim')
  c.raw(`  Finds: ${eggs.count()} of ${eggs.total()}`)
  for (const e of list) c.raw(e.found ? `  [x] ${e.title}` : `  [ ] ${e.hint}`, e.found ? 'success' : 'dim')
}, true)
reg('claim', async c => {
  if (!c.arg) return c.print('  Usage: claim <code>', 'error')
  const { eggs } = await import('./eggs.js')
  const hit = await eggs.claim(c.args.join(' ').toLowerCase())
  if (!hit) return c.print('  That code opens nothing.', 'error')
  c.raw((hit.fresh ? '  Claimed: ' : '  Already claimed: ') + hit.egg.title, 'success')
}, true)

function enterWorld(c) {
  c.close()
  // a click on the page's own world link, so any transition the motion layer adds takes part
  const a = document.querySelector('a[data-world-link]')
  if (a) a.click()
  else location.href = 'world/'
}

const HINTS = [
  'help', 'whoami', 'ls', 'cat education', 'cat experience', 'cat projects', 'cat skills', 'cat certifications',
  'cat contact', 'cat social', 'resume', 'neofetch', 'pwd', 'date', 'echo', 'history', 'clear', 'cls', 'ping', 'hack', 'exit',
  'sudo', 'id', 'uname', 'hostname', 'uptime',
]

// ------------------------------------------------------------------ running a line
function makeContext(line, sink) {
  const parts = line.split(/\s+/)
  const name = parts[0].toLowerCase()
  return {
    name,
    args: parts.slice(1),
    arg: parts.slice(1).join(' ').toLowerCase().replace(/\//g, ''),
    raw_line: line,
    history,
    print: (markup, cls) => sink.add(markup, cls, true),
    raw: (text, cls) => sink.add(text, cls, false),
    clear: () => sink.clear(),
    close: () => sink.close(),
  }
}

async function runLine(line, sink) {
  const trimmed = line.trim()
  if (!trimmed) return
  const ctx = makeContext(trimmed, sink)
  const def = commands.get(ctx.name) // a Map: 'constructor' or '__proto__' are just unknown words
  let ok = true
  try {
    if (!def) {
      ok = false
      ctx.raw('  Command not found: ' + ctx.name + '. Type help for available commands.', 'error')
    } else {
      await def.run(ctx)
    }
  } catch (err) {
    ok = false
    console.warn('[terminal] command failed:', err)
    ctx.raw('  Internal error running that command.', 'error')
  }
  for (const fn of [...listeners]) {
    try {
      fn({ name: ctx.name, args: ctx.args, raw: trimmed, hidden: !!(def && def.hidden), ok: ok && !!def })
    } catch {
      // a listener must never break the shell
    }
  }
}

/** Runs one line without the dialog. Resolves to { lines: [{ text, cls }] } with the markup stripped. */
export async function execute(line) {
  const out = []
  const sink = {
    add: (t, cls, markup) => out.push({ text: markup ? plain(t) : String(t), cls: cls || 'output' }),
    clear: () => (out.length = 0),
    close: () => {},
  }
  history.push(String(line).trim())
  await runLine(String(line), sink)
  return { lines: out }
}

// ------------------------------------------------------------------ the dialog
let ui = null
let histIndex = 0

function build() {
  const dlg = $('terminal-dialog')
  const out = $('term-output')
  const form = $('term-form')
  const input = $('term-input')
  if (!dlg || !out || !form || !input) return null
  const sink = {
    add(text, cls, markup) {
      const div = document.createElement('div')
      div.className = 't-line' + (cls && cls !== 'output' ? ' t-' + cls : '')
      if (markup) renderInto(div, text)
      else div.textContent = text
      out.append(div)
      while (out.childElementCount > MAX_LINES) out.firstElementChild.remove()
      out.scrollTop = out.scrollHeight
    },
    clear: () => out.replaceChildren(),
    close: () => closeSheet(dlg),
  }
  form.addEventListener('submit', async e => {
    e.preventDefault()
    const value = input.value
    input.value = ''
    const echo = document.createElement('div')
    echo.className = 't-line t-echo'
    const p = document.createElement('span')
    p.className = 't-gold'
    p.textContent = PROMPT + ' '
    echo.append(p, value)
    out.append(echo)
    if (value.trim()) {
      history.push(value.trim())
    }
    histIndex = history.length
    await runLine(value, sink)
    out.scrollTop = out.scrollHeight
    if (dlg.open) input.focus()
  })
  input.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey) {
      const v = input.value.toLowerCase()
      const hit = v && HINTS.find(h => h.startsWith(v) && h !== v)
      if (hit) {
        e.preventDefault()
        input.value = hit
      } else if (v) {
        e.preventDefault() // a half-typed command stays put; Tab never walks out of the dialog by accident
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (histIndex > 0) input.value = history[--histIndex] || ''
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (histIndex < history.length - 1) input.value = history[++histIndex] || ''
      else {
        histIndex = history.length
        input.value = ''
      }
    }
  })
  // clicking the output focuses the prompt, unless the visitor is selecting text to copy
  out.addEventListener('click', () => {
    const sel = getSelection()
    if (sel && !sel.isCollapsed) return
    input.focus()
  })
  return { dlg, out, input, sink }
}

export function openTerminal(opener) {
  ui = ui || build()
  if (!ui) return false
  if (ui.dlg.open) {
    ui.input.focus()
    return true
  }
  history.length = 0
  histIndex = 0
  ui.sink.clear()
  BOOT.forEach(l => ui.sink.add(l, l.includes('[ INFO ]') ? 'info' : 'success', true))
  openSheet(ui.dlg, { opener })
  ui.input.value = ''
  ui.input.focus()
  return true
}

export function closeTerminal() {
  if (ui) closeSheet(ui.dlg)
}

// js/finds.js listens for this to watch hidden commands (it may load before or after this file)
window.__kpTerminal = { registerCommand, onRun, execute, plain, commandNames }
window.dispatchEvent(new Event('kp:terminal'))
