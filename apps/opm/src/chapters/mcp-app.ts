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
  if (shelf.newer) {
    const count = document.createElement('span')
    count.textContent = shelf.newer + ' new'
    heading.append(count)
  }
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
    status.dataset.reading = chapter.reading
    status.textContent = chapter.reading === 'reading'
      ? 'Page ' + (chapter.page + 1) + ' of ' + chapter.pages
      : (chapter.reading === 'read' ? 'Read' : 'Unread') + ' · ' + chapter.pages + (chapter.pages === 1 ? ' page' : ' pages')
    row.append(name, status)
    if (chapter.pages) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'split-button'
      const read = chapter.reading !== 'read'
      const action = read ? 'Mark read' : 'Mark unread'
      button.textContent = action
      button.setAttribute('aria-label', action + ', ' + shelf.name + ' ' + title)
      button.addEventListener('click', async () => {
        if (section.inert) return
        section.inert = true
        problemBox.textContent = ''
        button.textContent = 'Saving…'
        try {
          const result = await app.latest(app.call('mark_chapter', {series: shelf.series, number: chapter.number, read}))
          const next = shelfView(result.shelf)
          section.replaceWith(next)
          if (document.activeElement === document.body) next.querySelector('button')?.focus({preventScroll:true})
        } catch (error) {
          section.inert = false
          button.textContent = action
          failed(error.message)
          if (document.activeElement === document.body) button.focus({preventScroll:true})
        }
      })
      row.append(button)
    }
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
.shelf+.shelf{margin-top:8px}
.shelf header,.shelf div>span:first-child{color:var(--ink);font-size:13px;overflow-wrap:anywhere}
.shelf header{font-weight:500}
.shelf header span{margin-inline-start:8px;font-size:12px}
.shelf header span,.shelf [data-reading=reading]{color:var(--progress)}
.shelf div{display:grid;grid-template-columns:1fr auto 108px;align-items:center;gap:0 12px;min-height:32px}
@container view (width < 560px){
.shelf div{grid-template-columns:1fr 108px;padding-block:4px}
.shelf button{grid-area:1/2/3/3}
.shelf div span{grid-column:1}
}
`,
	tool: 'latest_chapters',
	uri: LATEST
})
