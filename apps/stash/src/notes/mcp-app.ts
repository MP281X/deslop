import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

// Minimal visual rendering of the exact search_notes result shown to the agent, with no refetch and interactive opening of original links.
const SCRIPT = `
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const X_HOSTS = new Set(['twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'x.com', 'www.x.com', 'mobile.x.com', 't.co'])

function safeUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return undefined
  try {
    const parsed = new URL(value)
    return !parsed.username && !parsed.password && (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.href : undefined
  } catch {
    return undefined
  }
}

function sourceLabel(href) {
  if (!href) return 'Note'
  try {
    const host = new URL(href).hostname.toLowerCase()
    if (X_HOSTS.has(host)) return 'X'
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'TikTok'
    if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'YouTube'
    if (host === 'github.com' || host === 'gist.github.com') return 'GitHub'
    return host.replace(/^www\\./u, '')
  } catch {
    return ''
  }
}

function formatSaved(value) {
  if (typeof value !== 'string') return ''
  const match = /^(\\d{4})-(\\d{2})-(\\d{2})$/u.exec(value.trim())
  if (!match) return value.trim()
  const year = Number(match[1])
  const month = Number(match[2]) - 1
  const day = Number(match[3])
  if (!MONTHS[month]) return value.trim()
  return year === new Date().getUTCFullYear() ? day + ' ' + MONTHS[month] : day + ' ' + MONTHS[month] + ' ' + year
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function render(payload, args) {
  const fragment = document.createDocumentFragment()
  const notes = payload.notes
  if (notes.length === 0) {
    const query = typeof args?.query === 'string' ? args.query.trim() : ''
    fragment.append(el('p', 'stash-empty', query ? 'No results for “' + query + '”' : 'No notes yet'))
    return fragment
  }

  const list = el('div', 'stash-list')
  list.setAttribute('role', 'list')

  for (const note of notes) {
    const item = el('div', 'stash-item')
    item.setAttribute('role', 'listitem')

    const href = safeUrl(note?.url)
    const source = sourceLabel(href)
    const saved = formatSaved(note?.saved)
    const titleText = (typeof note?.title === 'string' && note.title.trim()) || source || 'Saved note'

    const head = el('div', 'stash-head')
    if (href) {
      const link = el('a', 'stash-link', titleText)
      link.href = href
      link.rel = 'noopener noreferrer'
      head.append(link)
    } else {
      head.append(el('span', 'stash-title', titleText))
    }

    const meta = el('span', 'stash-meta')
    if (note?.status === 'organizing' || note?.status === 'failed') {
      const state = el('span', 'design-row-status', note.status === 'organizing' ? 'Reading' : 'Failed')
      state.dataset.state = note.status === 'organizing' ? 'progress' : 'error'
      meta.append(state)
    }
    const facts = [source, saved].filter(Boolean).join(' · ')
    if (facts) meta.append(el('span', 'stash-facts', facts))
    if (meta.childNodes.length > 0) head.append(meta)
    item.append(head)

    const summary = typeof note?.summary === 'string' ? note.summary.trim() : ''
    if (summary && summary !== titleText) item.append(el('p', 'stash-summary', summary))

    const tags = Array.isArray(note?.tags)
      ? note.tags.filter(tag => typeof tag === 'string' && tag.trim().length > 0)
      : []
    if (tags.length > 0) {
      const tagRow = el('div', 'stash-tags')
      for (const tag of tags) tagRow.append(el('span', 'stash-tag', '#' + tag.trim()))
      item.append(tagRow)
    }

    list.append(item)
  }

  fragment.append(list)
  if (typeof payload.total === 'number' && payload.total > notes.length) {
    fragment.append(el('p', 'stash-count', notes.length + ' of ' + payload.total))
  }
  return fragment
}

out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (!link) return
  event.preventDefault()
  const href = safeUrl(link.getAttribute('href'))
  if (href) app.open(href).catch(error => failed(error.message))
})
`

export const NOTES: AppUri = 'ui://stash/notes'

// The minimal view T3 shows beside search_notes: renders the exact structured result shown to the agent, with clickable original links and no refetch.
export const notesResource = layerMcpView({
	name: 'Stash notes',
	script: SCRIPT,
	style: `
.stash-list{display:grid;gap:8px}
.stash-item{display:grid;gap:4px;min-width:0;overflow-wrap:anywhere}
.stash-head{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;min-width:0}
.stash-link,.stash-title{min-width:0;font-weight:500;color:var(--ink);overflow-wrap:anywhere}
.stash-link{text-decoration:none}
.stash-link:hover{text-decoration:underline;text-underline-offset:2px}
.stash-link:focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:4px}
.stash-meta{display:inline-flex;align-items:center;gap:8px;flex:0 1 auto;min-width:0;color:var(--ink3);font-size:12px;line-height:16px}
.stash-facts{color:var(--ink3)}
.stash-summary{margin:0;color:var(--ink2);font-size:12px;line-height:18px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.stash-tags{display:flex;flex-wrap:wrap;gap:4px 8px;color:var(--ink3);font-size:12px;line-height:16px}
.stash-count,.stash-empty{margin:8px 0 0;color:var(--ink3);font-size:12px;line-height:16px}
.stash-empty{margin-top:0}
@container view (width < 560px){
.stash-head{flex-direction:column;align-items:flex-start;gap:4px}
.stash-meta{white-space:normal;flex-wrap:wrap}
}
`,
	tool: 'search_notes',
	uri: NOTES
})
