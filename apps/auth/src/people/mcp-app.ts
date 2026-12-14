import {Array, Option} from 'effect'

import {inZone} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {caption} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {Person} from './contract.ts'

// Each answer is the user's own tap; Auth still proves the caller an admin. Deny and Remove ask first, and every write ends in a fresh read of the people.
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
  await write(act === 'remove' ? app.call('remove_person', {id}) : app.call('admit_person', {allow: act === 'allow', id}), '[data-person="' + CSS.escape(id) + '"] button')
})
`

export const PEOPLE: AppUri = 'ui://auth/people'

function button(h: WebHost, options: {readonly act: string; readonly danger?: boolean; readonly label: string}) {
	return h.button
		.class('split-button')
		.attrs({'data-act': options.act, 'data-danger': options.danger === true ? '' : undefined, type: 'button'})
		.children(options.label)
}

// A person's answers: Approve or Deny while they wait, Remove for a member after a second tap, none for an admin.
function answers(h: WebHost, person: Person) {
	if (person.role === 'Admin') return undefined
	const waiting = person.role === 'Waiting'
	const action = waiting ? 'Deny' : 'Remove'
	return h.span
		.attr('data-person', person.id)
		.children(
			h.span
				.attr('data-step', 'ask')
				.children(button(h, {act: 'ask', label: `${action}…`}), waiting && button(h, {act: 'allow', label: 'Approve'})),
			h.span
				.attrs({'data-step': 'confirm', hidden: ''})
				.children(
					button(h, {act: 'keep', label: 'Keep'}),
					' ',
					button(h, {act: waiting ? 'deny' : 'remove', danger: true, label: `${action} @${person.name}`})
				)
		)
}

export function peopleView(h: WebHost, people: readonly Person[]) {
	if (Array.isReadonlyArrayEmpty(people)) return h.p.style(caption).children('Nobody yet')
	return h.div.attr('role', 'list').children(
		Array.map(people, person => {
			const waiting = person.role === 'Waiting'
			return Row.Root(h, {key: person.id})
				.class('auth-person')
				.children(
					Row.Content(h).children(
						h.span.children(person.name),
						Row.Value(h, {
							text: waiting ? 'Waiting for approval' : person.role,
							tone: waiting ? 'warning' : 'secondary'
						}),
						...Option.toArray(
							Option.map(waiting ? person.requestedAt : person.since, at =>
								Row.Value(h, {
									text: `${waiting ? 'Requested' : 'Since'} ${inZone(at, 'day')}`,
									tone: 'secondary'
								}).class('auth-since')
							)
						)
					),
					answers(h, person)
				)
		})
	)
}

// The directory beside list_people keeps approvals and revocations in the host.
export const peopleResource = layerMcpView({
	name: 'People',
	read: 'people_rows',
	script: SCRIPT,
	tool: 'list_people',
	uri: PEOPLE
})
