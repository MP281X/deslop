import {Array, DateTime, Function, Option, pipe} from 'effect'

import {Figure, countFormat} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row, quantity} from '@deslop/components/web/row'
import {caption, muted} from '@deslop/components/web/styles'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {AuthRow} from './screen.ts'
import {roleMark} from './web.ts'

import {activityOf} from '#sessions/screen.ts'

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

// What a person's browser sessions say of them: how many, how many made requests in the last day, and when the latest did.
export type PersonSessions = {
	readonly active: number
	readonly lastActive: Option.Option<DateTime.Utc>
	readonly total: number
}

// A person's sessions from when each last made a request, if it has.
export function personSessions(activity: readonly Option.Option<DateTime.Utc>[], now: DateTime.Utc) {
	const seen = Array.getSomes(activity)
	const dayAgo = DateTime.subtract(now, {days: 1})
	return {
		active: Array.length(Array.filter(seen, at => DateTime.isGreaterThan(at, dayAgo))),
		lastActive: Array.isReadonlyArrayNonEmpty(seen) ? Option.some(Array.max(seen, DateTime.Order)) : Option.none(),
		total: activity.length
	} satisfies PersonSessions
}

// One row of list_people's view.
export type PersonEntry = {readonly person: AuthRow; readonly sessions: PersonSessions}

// A person's state: waiting for an answer, active in the last day and how long ago, or idle.
function stateOf(h: WebHost, person: AuthRow, sessions: PersonSessions, now: DateTime.Utc) {
	if (person.waiting) return Row.State(h, 'warning', 'Waiting')
	return pipe(
		sessions.lastActive,
		Option.filter(() => sessions.active > 0),
		Option.match({
			onNone: () => Row.State(h, 'inactive', 'Idle'),
			onSome: at => Row.State(h, 'healthy', `Active ${activityOf(at, now)}`)
		})
	)
}

// One person: their face, name and role, their state, their active sessions as a share of all of them, and since when they have been in, with the answers they can be given.
function personLine(h: WebHost, person: AuthRow, sessions: PersonSessions, now: DateTime.Utc) {
	const since = Option.getOrElse(person.item.trailing, Function.constant('—'))
	return Row.Root(h, {key: person.item.id})
		.class('auth-people-row')
		.children(
			Row.Content(h).children(
				h.span
					.class('auth-people-name')
					.children(
						Row.Avatar(h, {...person.mark, url: Option.none()}),
						Row.Labels(h).children(
							h.span
								.class('auth-people-name')
								.children(h.b.children(person.item.title), !person.waiting && roleMark(h, person)),
							h.span.class('auth-people-since').children(`${person.waiting ? 'Asked' : 'Since'} ${since}`)
						)
					),
				stateOf(h, person, sessions, now),
				sessions.total === 0
					? h.span.style(muted).children('No sessions')
					: quantity(
							h,
							sessions.active / sessions.total,
							Figure.make({
								prefix: '',
								slot: 'none',
								unit: '',
								value: `${countFormat.format(sessions.active)} of ${countFormat.format(sessions.total)}`
							}),
							{tone: 'healthy', width: 56}
						),
				h.span.style(muted).children(since)
			),
			// Every row keeps the answers' place, an admin's empty, so the columns line up.
			h.span.class('auth-people-actions').children(answers(h, person))
		)
}

// The people as list_people returns them, waiting first, with no pictures, since the page loads nothing remote, and no links out of it.
export function peopleView(h: WebHost, people: readonly PersonEntry[], now: DateTime.Utc) {
	if (Array.isReadonlyArrayEmpty(people)) return h.p.style(caption).children('Nobody yet')
	return h.div.class('auth-people').children(
		h.div
			.class('auth-people-heads')
			.attr('aria-hidden', 'true')
			.children(
				Array.map(['People', 'State', 'Active sessions', 'Since', ''], label => h.span.key(label).children(label))
			),
		h.div.attr('role', 'list').children(Array.map(people, entry => personLine(h, entry.person, entry.sessions, now)))
	)
}

// The page T3 shows beside list_people: the web app's people rows, answered with one tap.
export const peopleResource = layerMcpView({
	name: 'People',
	read: 'people_rows',
	script: SCRIPT,
	tool: 'list_people',
	uri: PEOPLE
})
