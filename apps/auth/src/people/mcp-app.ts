import {Array, Option, Schema, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {ACTS, AskedAct, PERSON_LABELS, QUESTIONS} from './screen.ts'
import type {AuthRow} from './screen.ts'
import {sessionsCell} from './web.ts'

// Each act is the user's own tap; Auth still proves the caller an admin. Deny and Remove ask first, and every write ends in a fresh read of the people.
const SCRIPT = `
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-act]')
  if (!button || button.disabled) return
  const person = button.closest('[data-person]'), {act} = button.dataset, id = person.dataset.person
  if (act === 'ask' || act === 'keep') {
    const [ask, confirm] = person.querySelectorAll('[data-step]')
    ask.hidden = act === 'ask'
    confirm.hidden = act === 'keep'
    return (act === 'ask' ? confirm : ask).querySelector('button').focus()
  }
  await write(act === 'remove' ? app.call('remove_person', {id}) : app.call('admit_person', {allow: act === 'approve', id}), '[data-person="' + CSS.escape(id) + '"] button')
})
`

export const PEOPLE: AppUri = 'ui://auth/people'

function button(h: WebHost, options: {readonly act: string; readonly danger?: boolean; readonly label: string}) {
	return h.button
		.class('split-button')
		.attrs({'data-act': options.act, 'data-danger': options.danger === true ? '' : undefined, type: 'button'})
		.children(options.label)
}

// The people as list_people returns them, waiting first, with no pictures, since the page loads nothing remote, and no links out of it.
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
		// Each person as the web app draws them: their face and name over the line that tells them apart, their state, their active sessions, since when, and their acts; an admin's acts' place stays empty so the columns line up.
		h.div.attr('role', 'list').children(
			Array.map(people, person =>
				Row.Root(h, {key: person.id})
					.class('auth-people-row')
					.children(
						Row.Content(h).children(
							h.span
								.class('auth-people-name')
								.children(
									Row.Avatar(h, {...person.mark, url: Option.none()}),
									Row.Labels(h).children(Row.Title(h, {text: person.name}), Row.Line(h).children(person.line))
								),
							Row.State(h, person.state.tone, person.state.text),
							sessionsCell(h, person),
							Row.Value(h, {text: person.since})
						),
						// Deny… and Approve while they wait, Remove… for a member, none for an admin; Deny and Remove ask again, naming the handle, before they act.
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

// The page T3 shows beside list_people: the web app's people rows, acted on with one tap.
export const peopleResource = layerMcpView({
	name: 'People',
	read: 'people_rows',
	script: SCRIPT,
	tool: 'list_people',
	uri: PEOPLE
})
