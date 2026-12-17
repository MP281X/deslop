import type {DateTime} from 'effect'
import {Array, Function, Option, Schema, String, pipe} from 'effect'

import {STATUS, agoOf, countFormat, dayOf, noneOf} from '@deslop/components/format'
import type {State} from '@deslop/components/tokens'
import type {UserId} from '@deslop/runtime/shared/auth'
import {
	ListedPerson,
	actsFor,
	personSessions,
	type PersonAct,
	type PersonSessions,
	type Role
} from '@deslop/runtime/shared/identity'

// How a person comes in: a GitHub sign-in, or a sighting on the tailnet.
export type SignInWay = typeof SignInWay.Type
export const SignInWay = Schema.Literals(['GitHub', 'Tailnet'])

// A person's state: waiting for an answer, active in the last day and how long ago, or idle. Only waiting asks for attention.
export type PersonState = {readonly text: string; readonly tone: State}

export function stateOf(role: Role, sessions: PersonSessions, now: DateTime.Utc): PersonState {
	if (role === 'Waiting') return {text: STATUS.waiting, tone: 'warning'}
	return pipe(
		sessions.lastActive,
		Option.filter(() => sessions.active > 0),
		Option.match({
			onNone: () => ({text: STATUS.idle, tone: 'inactive' as const}),
			onSome: at => ({text: `Active ${agoOf(at, now)}`, tone: 'healthy' as const})
		})
	)
}

// Each fact's one word, in lists, columns and a person's page alike.
export const PERSON_LABELS = {
	handle: 'Handle',
	person: 'Person',
	role: 'Role',
	sessions: 'Active sessions',
	signIn: 'Sign-in',
	since: 'Since',
	state: 'State'
} as const

// How many of a person's sessions made a request in the last day, out of all of them.
export function sessionsText(sessions: PersonSessions) {
	if (sessions.total === 0) return noneOf('sessions')
	return `${countFormat.format(sessions.active)} of ${countFormat.format(sessions.total)}`
}

// One person as every surface draws them: their face and name over the line that tells them apart, `@handle · Role · Sign-in`, their state, their active sessions, since when, and what an admin can do to them.
export type AuthRow = {
	readonly acts: readonly PersonAct[]
	readonly handle: string
	readonly id: UserId
	readonly line: string
	readonly mark: {initial: string; url: Option.Option<string>}
	readonly name: string
	readonly role: Role
	readonly sessions: PersonSessions
	// The day they asked or joined, as `24 Nov`.
	readonly since: string
	readonly state: PersonState
	readonly waiting: boolean
}

function personRow(person: ListedPerson, now: DateTime.Utc) {
	const waiting = person.role === 'Waiting'
	const login = `@${person.name}`
	const signIn: SignInWay = String.startsWith(person.id, 'github:') ? 'GitHub' : 'Tailnet'
	const sessions = personSessions(person.sessions, now)
	// One form for every row: the day they asked, or the day they joined.
	const since = pipe(
		waiting ? Option.orElse(person.requestedAt, () => person.since) : person.since,
		Option.map(at => dayOf(at, now)),
		Option.getOrElse(Function.constant('—'))
	)
	return {
		acts: actsFor(person.role),
		handle: login,
		id: person.id,
		// The handle tells apart two people of one name, so it leads; a waiting person's state already says they wait.
		line: pipe([login, !waiting && person.role, signIn], Array.filter(String.isString), Array.join(' · ')),
		// Up to two initials, such as `NV` for Nora Vance, where they have no picture.
		mark: {initial: ListedPerson.initials(person), url: Option.none<string>()},
		name: Option.getOrElse(person.fullName, () => person.name),
		role: person.role,
		sessions,
		since,
		state: stateOf(person.role, sessions, now),
		waiting
	} satisfies AuthRow
}

// Every person as a row, in the order read: those waiting first, then admins, then members.
export function peopleRows(people: readonly ListedPerson[], now: DateTime.Utc) {
	return Array.map(people, person => personRow(person, now))
}
