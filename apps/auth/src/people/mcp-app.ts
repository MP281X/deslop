import {layerMcpApp, mcpAppDocument} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

const SCRIPT = `
const out = document.getElementById('out'), esc = app.esc
let people = [], busy = new Set(), confirming, problem
const ORDER = {Waiting: 0, Member: 1, Admin: 2}
const failed = message => { out.innerHTML = '<div class="note bad" role="alert">' + esc(message) + '</div>' }
const when = at => at ? new Date(at).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : ''

app.onResult(result => {
  if (result?.isError) return failed(app.textOf(result) || 'Auth could not list people.')
  if (!Array.isArray(result?.structuredContent?.people)) return
  people = result.structuredContent.people
  busy = new Set(); confirming = undefined; problem = undefined
  draw()
})

function actions(person) {
  const off = busy.has(person.id) ? ' disabled' : ''
  if (person.role === 'Waiting') return '<button class="x-btn" data-act="allow" data-id="' + esc(person.id) + '"' + off + '>Allow</button> <button class="x-btn" data-act="decline" data-id="' + esc(person.id) + '"' + off + '>Decline</button>'
  if (person.role === 'Admin') return ''
  return confirming === person.id
    ? '<button class="x-btn x-bad" data-act="remove" data-id="' + esc(person.id) + '"' + off + '>Remove ' + esc(person.name) + '</button> <button class="x-btn" data-act="keep" data-id="' + esc(person.id) + '">Keep</button>'
    : '<button class="x-btn" data-act="confirm" data-id="' + esc(person.id) + '"' + off + '>Remove…</button>'
}
function row(person) {
  const sub = person.role === 'Waiting' ? 'Waiting' + (person.requestedAt ? ' since ' + when(person.requestedAt) : '') : person.role + (person.since ? ' since ' + when(person.since) : '')
  return '<li><div class="x-row"><span class="x-dot ' + (person.role === 'Waiting' ? 'x-warn' : 'x-ok') + '" aria-hidden="true"></span><span class="x-main"><span>' + esc(person.fullName ?? person.name) + (person.fullName ? ' <span class="x-dim">@' + esc(person.name) + '</span>' : '') + '</span><small>' + esc(sub) + '</small></span><span>' + actions(person) + '</span></div></li>'
}
function draw() {
  const sorted = [...people].sort((a, b) => ORDER[a.role] - ORDER[b.role] || String(a.requestedAt ?? '').localeCompare(String(b.requestedAt ?? '')) || a.name.localeCompare(b.name))
  const waiting = people.filter(p => p.role === 'Waiting').length
  out.innerHTML = '<div class="x-head"><b>' + (waiting ? waiting + ' waiting' : 'Nobody waiting') + '</b><span>' + people.length + ' people</span></div>'
    + (problem ? '<div class="note bad" role="alert">' + esc(problem) + '</div>' : '')
    + '<ul class="x-list">' + sorted.map(row).join('') + '</ul>'
}

// Each decision is the user's own tap; Auth still checks that the caller is an admin.
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-act]')
  if (!button) return
  const id = button.dataset.id, act = button.dataset.act, person = people.find(p => p.id === id)
  if (act === 'confirm') { confirming = id; return draw() }
  if (act === 'keep') { confirming = undefined; return draw() }
  busy.add(id); problem = undefined; draw()
  try {
    if (act === 'remove') {
      await app.latest(app.call('remove_person', {id}))
      people = people.filter(p => p.id !== id)
    } else {
      const updated = await app.latest(app.call('admit_person', {allow: act === 'allow', id}))
      // A declined browser-only account is gone and answers as it was; a tailnet one stays a member.
      people = updated.role === 'Waiting' ? people.filter(p => p.id !== id) : people.map(p => p.id === id ? updated : p)
    }
    app.tell('In the people list the user ' + (act === 'allow' ? 'allowed' : act === 'decline' ? 'declined' : 'removed') + ' person ' + id + '.').catch(() => {})
  } catch (error) {
    problem = (person ? person.name + ': ' : '') + error.message
  }
  busy.delete(id); confirming = undefined
  draw()
})
app.started.catch(error => failed('The host did not start the app: ' + error.message))
`

export const PEOPLE: AppUri = 'ui://auth/people'

// The page T3 shows beside list_people: who waits for access first, allowed or declined with one tap.
export const peopleResource = layerMcpApp({
	document: mcpAppDocument({
		body: '<div id="out" aria-live="polite"><div class="note">Loading people…</div></div>',
		script: SCRIPT,
		style: '',
		title: 'People',
		tool: 'list_people'
	}),
	name: 'People',
	uri: PEOPLE
})
