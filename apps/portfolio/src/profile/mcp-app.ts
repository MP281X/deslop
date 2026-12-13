import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let summary, details, problem
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'The profile could not be read.')
  if (typeof result?.structuredContent?.name !== 'string') return
  summary = result.structuredContent
  details = undefined; problem = undefined
  draw()
  app.latest(app.call('profile_details', {})).then(value => { details = value; draw() }).catch(error => { problem = error.message; draw() })
})

const item = (title, sub, lines = []) => '<li><div class="x-row"><span class="x-main"><span>' + esc(title) + '</span><small>' + esc(sub) + '</small>' + lines.map(l => '<small>· ' + esc(l) + '</small>').join('') + '</span></div></li>'
function body() {
  if (!details) return problem ? '<div class="note bad" role="alert">' + esc(problem) + '</div>' : '<div class="note">Loading the profile…</div>'
  const group = (title, rows) => '<section><h2>' + title + '</h2><ul class="x-list">' + rows + '</ul></section>'
  return '<div class="x-tabs">' + details.links.map(l => '<button class="x-btn" data-href="' + esc(l.href) + '">' + esc(l.label) + '</button>').join('') + '</div>'
    + (problem ? '<div class="note bad" role="alert">' + esc(problem) + '</div>' : '')
    + '<div class="columns"><div>' + group('Experience', details.experience.map(j => item(j.company, j.details + ' · ' + j.period, j.highlights)).join('')) + '</div><div>'
    + group('Projects', details.projects.map(p => item(p.name, p.role + ' · ' + p.stack, [p.description])).join(''))
    + group('Skills', details.skills.map(s => item(s.area, s.items)).join('') + item('Languages', details.languages))
    + group('Education', details.education.map(e => item(e.title, e.details + ' · ' + e.period)).join('')) + '</div></div>'
}
function draw() {
  out.innerHTML = '<div class="x-head"><b>' + esc(summary.name) + '</b><span>' + esc(summary.title) + '</span></div><div class="note" style="padding:0 0 6px">' + esc(summary.summary) + '</div>'
    + body()
}
out.addEventListener('click', event => {
  const link = event.target.closest('[data-href]')
  if (link) app.open(link.dataset.href).catch(error => { problem = error.message; draw() })
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const PROFILE: AppUri = 'ui://portfolio/profile'

// The page T3 shows beside show_profile: experience, projects, skills and the CV's links.
export const profileResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading the profile…</div></div>',
		script: SCRIPT,
		style:
			'h2{font-size:13px;margin:12px 0 0}.columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:0 16px}',
		title: 'Portfolio',
		tool: 'show_profile'
	}),
	name: 'Portfolio',
	uri: PROFILE
})
