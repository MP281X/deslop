import {Array, Option, Schema, pipe} from 'effect'

import '@deslop/components/web/auth.css'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import {ACTS, AskedAct, QUESTIONS} from '@deslop/runtime/shared/identity'

import {PERSON_LABELS} from './screen.ts'
import type {AuthRow} from './screen.ts'
import {sessionsCell} from './web.ts'

// Only a reader's tap requests private rows. A replay invalidates outstanding reads and writes.
const SCRIPT = `
function render({people, waiting}) {
  if (!Number.isInteger(people) || !Number.isInteger(waiting)) throw new Error()
  const summary = document.createElement('div')
  summary.className = 'auth-summary'
  const total = document.createElement('span')
  total.textContent = people + (people === 1 ? ' person' : ' people')
  summary.append(total)
  if (waiting) {
    const pending = document.createElement('span')
    pending.textContent = waiting + ' waiting'
    pending.style.color = 'var(--warning)'
    summary.append(pending)
  }
  if (people) {
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'split-button'
    open.dataset.act = 'open'
    open.textContent = waiting ? 'Review requests' : 'Manage people'
    summary.append(open)
  }
  return summary
}

out.addEventListener('click', async event => {
  const button = event.target.closest('[data-act]')
  if (!button || button.disabled) return
  const person = button.closest('[data-person]'), {act} = button.dataset, id = person?.dataset.person
  if (act === 'ask' || act === 'keep') {
    const [ask, confirm] = person.querySelectorAll('[data-step]')
    ask.hidden = act === 'ask'
    confirm.hidden = act === 'keep'
    return (act === 'ask' ? confirm : ask).querySelector('button').focus()
  }
  out.setAttribute('aria-busy','true')
  problemBox.textContent = ''
  out.querySelectorAll('button').forEach(item => { item.disabled = true })
  try {
    const read = act === 'open' ? app.call('people_rows', {}) :
      act === 'remove' ? app.call('remove_person', {id}) : app.call('admit_person', {allow: act === 'approve', id})
    const view = await app.latest(read)
    if (typeof view?.html !== 'string') throw new Error('Could not read people.')
    out.innerHTML = view.html
    if (document.activeElement === document.body) out.querySelector('button')?.focus({preventScroll:true})
  } catch (error) {
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.dataset.act = 'open'
    retry.className = 'split-button'
    retry.textContent = 'Reload people'
    out.replaceChildren(retry)
    failed(error.message)
    retry.focus()
  } finally { out.setAttribute('aria-busy','false') }
})
`

export const PEOPLE: AppUri = 'ui://auth/people'

function button(h: WebHost, options: {readonly act: string; readonly danger?: boolean; readonly label: string}) {
	return h.button
		.class('split-button')
		.attrs({'data-act': options.act, 'data-danger': options.danger === true ? '' : undefined, type: 'button'})
		.children(options.label)
}

// Only the app sees these rows. Initials keep the view free of remote requests.
export function peopleView(h: WebHost, people: readonly AuthRow[]) {
	if (Array.isReadonlyArrayEmpty(people)) return h.p.style(caption).children('Nobody yet')
	return h.div.class('auth-people').children(
		h.div
			.class('auth-people-heads')
			.attr('aria-hidden', 'true')
			.children(
				Array.map([PERSON_LABELS.person, PERSON_LABELS.state, PERSON_LABELS.sessions, PERSON_LABELS.since, ''], label =>
					h.span.key(label).children(label)
				)
			),
		// The private MCP directory shows their face and name over the line that tells them apart, their state, their active sessions, since when, and their acts; an admin's acts' place stays empty so the columns line up.
		h.div.attr('role', 'list').children(
			Array.map(people, person =>
				Row.Root(h, {key: person.id})
					.class('auth-people-row')
					.children(
						Row.Content(h).children(
							h.span
								.class('auth-people-name')
								.children(
									Row.Avatar(h, person.mark),
									Row.Labels(h).children(Row.Title(h, {text: person.name}), Row.Line(h).children(person.line))
								),
							Row.State(h, person.state.tone, person.state.text),
							sessionsCell(h, person),
							Row.Value(h, {text: person.since})
						),
						// Deny and Approve while they wait, Remove for a member, none for an admin; Deny and Remove ask again, naming the handle, before they act.
						h.span.class('auth-people-actions').children(
							Option.getOrUndefined(
								pipe(
									person.acts,
									Array.findFirst(Schema.is(AskedAct)),
									Option.map(asked =>
										h.span
											.attr('data-person', person.id)
											.children(
												h.span
													.attr('data-step', 'ask')
													.children(
														Array.map(person.acts, act =>
															button(h, {act: act === 'approve' ? 'approve' : 'ask', label: ACTS[act].label})
														)
													),
												h.span
													.attrs({'data-step': 'confirm', hidden: ''})
													.children(
														button(h, {act: 'keep', label: 'Keep'}),
														button(h, {act: asked, danger: true, label: `${QUESTIONS[asked].confirm} ${person.handle}`})
													)
											)
									)
								)
							)
						)
					)
			)
		)
	)
}

// The exact list_people count in T3, with private management on demand.
export const peopleResource = layerMcpView({
	name: 'People',
	script: SCRIPT,
	style: `
.auth-summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.auth-summary button{margin-inline-start:auto}
#out .auth-people-row{min-height:44px}
#out .auth-people-row .design-row-line{font-family:inherit}
#out .auth-people-actions button{white-space:normal;overflow-wrap:anywhere;max-width:40cqw}
`,
	tool: 'list_people',
	uri: PEOPLE
})
