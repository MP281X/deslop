import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const PROFILE: AppUri = 'ui://portfolio/profile'

export const profileResource = layerMcpView({
	name: 'Profile',
	script: `
function link(title, href) {
  const url = new URL(href)
  if (url.protocol !== 'https:') throw new Error()
  const anchor = document.createElement('a')
  anchor.textContent = title
  anchor.href = url.href
  anchor.rel = 'noopener noreferrer'
  return anchor
}

function render(profile) {
  const view = document.createElement('section')
  view.className = 'profile'
  const head = document.createElement('header')
  const title = document.createElement('span')
  title.textContent = profile.title
  head.append(link(profile.name, new URL('/', profile.cv)), title, link('CV ↗', profile.cv))
  const current = document.createElement('div')
  current.textContent = profile.current
  const summary = document.createElement('div')
  summary.textContent = profile.summary
  const projects = document.createElement('nav')
  projects.setAttribute('aria-label', 'Projects')
  for (const project of profile.projects) projects.append(link(project.name + ' ↗', project.href))
  view.append(head, current, summary, projects)
  return view
}

out.addEventListener('click', event => {
  const anchor = event.target.closest('a[href]')
  if (!anchor) return
  event.preventDefault()
  problemBox.textContent = ''
  app.latest(app.open(anchor.href)).then(result => {
    if (result?.isError) failed('Could not open the link.')
  }, error => failed(error.message))
})
`,
	style: `
.profile{display:grid;gap:4px;overflow-wrap:anywhere}
.profile header,.profile nav{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 12px}
.profile header span,.profile div{color:var(--ink2)}
.profile header a:last-child{margin-inline-start:auto}
.profile a{color:var(--ink);font-weight:500;line-height:28px;text-decoration:none}
.profile a:hover{text-decoration:underline;text-underline-offset:2px}
.profile a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
@container view (width < 560px){
.profile header span{order:1;flex-basis:100%}
.profile a{line-height:32px}
}
`,
	tool: 'show_profile',
	uri: PROFILE
})
