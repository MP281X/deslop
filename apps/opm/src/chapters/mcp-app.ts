import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const LATEST: AppUri = 'ui://opm/latest'

export const latestResource = layerMcpView({
	name: 'Latest chapters',
	script: `
function shelfView(shelf) {
  const section = document.createElement('section')
  section.className = 'shelf'
  const heading = document.createElement('header')
  heading.textContent = shelf.name
  section.append(heading)
  if (!shelf.latest) section.append('No chapters yet')
  for (const chapter of [shelf.latest, shelf.resume]) {
    if (!chapter) continue
    const row = document.createElement('div')
    const name = document.createElement('span')
    const title = 'Chapter ' + chapter.number
    const label = chapter.title && chapter.title !== title ? title + ' · ' + chapter.title : title
    name.textContent = chapter === shelf.resume && chapter.reading === 'unread' ? 'Next · ' + label : label
    const status = document.createElement('span')
    const reading = chapter.reading === 'reading' && chapter.pages > 0
    const fresh = chapter === shelf.latest && chapter.reading === 'unread' && shelf.newer > 0
    status.setAttribute('role','img')
    status.setAttribute('aria-label', reading ? 'Page ' + (chapter.page + 1) + ' of ' + chapter.pages : fresh ? 'New' : chapter.reading)
    if (reading) {
      status.className = 'design-meter'
      status.dataset.ring = ''
      status.style.setProperty('--amount', (chapter.page + 1) * 100 / chapter.pages + '%')
    } else if (fresh) status.className = 'new-release'
    row.append(name, status)
    section.append(row)
  }
  return section
}
function render(payload) {
  const view = document.createDocumentFragment()
  for (const shelf of payload.series) view.append(shelfView(shelf))
  return view
}
`,
	style: `
.shelf{color:var(--ink3);font-size:12px}
.shelf+.shelf{margin-top:12px}
.shelf div{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px;color:var(--ink);font-size:13px;overflow-wrap:anywhere}
.shelf div+div{border-top:1px solid var(--hairline)}
.shelf .design-meter{color:var(--progress);width:16px}
.new-release{flex:none;width:9px;height:9px;border-radius:50%;margin-inline:4px;background:var(--progress)}
`,
	tool: 'latest_chapters',
	uri: LATEST
})
