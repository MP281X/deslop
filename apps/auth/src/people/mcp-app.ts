import {Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {list} from '@deslop/components/web/split'
import {splitCaption} from '@deslop/components/web/styles/split'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {AuthRow} from './screen.ts'
import {peopleSections, personRow} from './web.ts'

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
function answers(h: WebHost, person: AuthRow) {
	if (!person.waiting && person.facts.role === 'Admin') return undefined
	const action = person.waiting ? 'Deny' : 'Remove'
	return h.span
		.attr('data-person', person.item.id)
		.children(
			h.span
				.attr('data-step', 'ask')
				.children(
					button(h, {act: 'ask', label: `${action}…`}),
					person.waiting && button(h, {act: 'allow', label: 'Approve'})
				),
			h.span
				.attrs({'data-step': 'confirm', hidden: ''})
				.children(
					button(h, {act: 'keep', label: 'Keep'}),
					' ',
					button(h, {
						act: person.waiting ? 'deny' : 'remove',
						danger: true,
						label: `${action} ${person.facts.username}`
					})
				)
		)
}

// The people as the web app lists them, waiting first, with no pictures, since the page loads nothing remote, and no links out of it.
export function peopleView(h: WebHost, people: readonly AuthRow[]) {
	const sections = peopleSections(h, people, person =>
		personRow(h, {...person, mark: {...person.mark, url: Option.none()}}, answers(h, person))
	)
	return list(h, {
		key: 'people',
		rows:
			sections.waiting === false && sections.members === false
				? h.p.class('split-caption').style(splitCaption).children('Nobody else yet')
				: [sections.waiting, sections.members]
	})
}

// The page T3 shows beside list_people: the web app's people rows, answered with one tap.
export const peopleResource = layerMcpView({
	name: 'People',
	read: 'people_rows',
	script: SCRIPT,
	tool: 'list_people',
	uri: PEOPLE
})
