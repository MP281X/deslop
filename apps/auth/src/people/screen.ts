import {Array, DateTime, Filter, Function, Option, Schema, SchemaGetter, String, Struct, Tuple, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {agoOf, countFormat, dayOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {CommandControl, SymbolName} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {UserId, avatarOf} from '@deslop/runtime/shared/auth'

import type {Reader} from '#reads'
import {AuthReadFailure, readValue} from '#reads'

import {ListedPerson, PeopleReadError} from './contract.ts'
import type {Role} from './contract.ts'

export type PeopleRead = typeof PeopleRead.Type
export const PeopleRead = AsyncResult.Schema({
	error: Schema.Union([AuthReadFailure, PeopleReadError]),
	success: Schema.Array(ListedPerson)
})

export class AdmissionTarget extends Schema.Class<AdmissionTarget, {readonly brand: unique symbol}>(
	'auth/AdmissionTarget'
)({id: UserId}) {}

// An admin's write to one person, approve, deny or remove, from when it is sent until it is acknowledged.
export class Admission extends Schema.Class<Admission, {readonly brand: unique symbol}>('auth/Admission')({
	...AdmissionTarget.fields,
	error: Schema.OptionFromOptionalKey(Schema.String),
	pending: Schema.Boolean
}) {
	// A write sent for this person, not yet acknowledged.
	static sent(target: AdmissionTarget) {
		return Admission.make({error: Option.none(), id: target.id, pending: true})
	}

	// A write the server refused stays, with why, until dismissed; an accepted one is gone.
	static settled(admission: Admission, error: Option.Option<string>) {
		return Option.map(error, () => Admission.make({error, id: admission.id, pending: false}))
	}
}

// What an admin can do to a person, as its control names it: `approve:<user>`, `deny:<user>` or `remove:<user>`.
export type PersonAct = typeof PersonAct.Type
export const PersonAct = Schema.Literals(['approve', 'deny', 'remove'])
// The acts that cannot be undone, which ask first.
export type AskedAct = typeof AskedAct.Type
export const AskedAct = Schema.Literals(['deny', 'remove'])
export type Answer = typeof Answer.Type
export const Answer = pipe(
	Schema.TemplateLiteralParser([PersonAct, ':', UserId]),
	Schema.decodeTo(Schema.toType(Schema.Struct({act: PersonAct, id: UserId})), {
		decode: SchemaGetter.transform(parts => ({act: parts[0], id: parts[2]})),
		encode: SchemaGetter.transform(answer => Tuple.make(answer.act, ':', answer.id))
	})
)

// The person an admin is asked to confirm denying or removing.
export class Asking extends Schema.Class<Asking, {readonly brand: unique symbol}>('auth/Asking')({
	act: AskedAct,
	id: UserId
}) {}

// Each act's words and mark, the same on every surface. Those that ask first end in `…`.
export const ACTS = {
	approve: {destructive: false, label: 'Approve', symbol: 'checkmark'},
	deny: {destructive: true, label: 'Deny…', symbol: 'xmark'},
	remove: {destructive: true, label: 'Remove…', symbol: 'trash'}
} as const satisfies Record<
	PersonAct,
	{readonly destructive: boolean; readonly label: string; readonly symbol: SymbolName}
>

// The question before an act that cannot be undone: the word that confirms it, and what it does.
export const QUESTIONS = {
	deny: {confirm: 'Deny', note: 'Their request for access is declined.'},
	remove: {
		confirm: 'Remove',
		note: 'Their browser sessions end. Someone on the tailnet returns with their next request.'
	}
} as const satisfies Record<AskedAct, {readonly confirm: string; readonly note: string}>

// What an admin can do to someone in a role: answer a request, remove a member, nothing to an admin.
export function actsFor(role: Role): readonly PersonAct[] {
	if (role === 'Waiting') return ['approve', 'deny']
	if (role === 'Member') return ['remove']
	return []
}

// The people an admin sees, their write to one and the person they are asked to confirm denying or removing, with the messages that fill them.
export const peopleFields = {
	admission: Schema.OptionFromOptional(Admission),
	asking: Schema.OptionFromOptional(Asking),
	people: PeopleRead
}
export const peopleMessages = {
	Admission: {error: Schema.OptionFromOptionalKey(Schema.String), id: UserId, viewer: UserId},
	Answer: {answer: Answer},
	CancelAsk: {},
	Confirm: {act: AskedAct, id: UserId},
	People: {result: PeopleRead, viewer: UserId}
}

// How a person comes in: a GitHub sign-in, or a sighting on the tailnet.
export type SignInWay = typeof SignInWay.Type
export const SignInWay = Schema.Literals(['GitHub', 'Tailnet'])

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

// A person's state: waiting for an answer, active in the last day and how long ago, or idle. Only waiting asks for attention.
export type PersonState = {readonly text: string; readonly tone: State}

export function stateOf(role: Role, sessions: PersonSessions, now: DateTime.Utc): PersonState {
	if (role === 'Waiting') return {text: 'Waiting', tone: 'warning'}
	return pipe(
		sessions.lastActive,
		Option.filter(() => sessions.active > 0),
		Option.match({
			onNone: () => ({text: 'Idle', tone: 'inactive' as const}),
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
	if (sessions.total === 0) return 'No sessions'
	return `${countFormat.format(sessions.active)} of ${countFormat.format(sessions.total)}`
}

export type PersonFact = {
	readonly id: string
	readonly label: string
	readonly symbol: SymbolName
	readonly value: string
}

// One person as every surface draws them: their face and name over the line that tells them apart, `@handle · Role · Sign-in`, their state, their active sessions, since when, and what an admin can do to them.
export type AuthRow = {
	readonly acts: readonly PersonAct[]
	// Their page's fields, in order.
	readonly facts: readonly PersonFact[]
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

// What a read says instead of its rows, and whether asking again can help.
export type Notice = {retry: boolean; text: string}

function notice(text: string, options: {readonly retry: boolean}) {
	return {retry: options.retry, text} satisfies Notice
}

// An answer is on its way, so no other answer can be given yet.
export function isPending(admission: Option.Option<Admission>) {
	return Option.exists(admission, Struct.get('pending'))
}

export function problem(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	if (isSavedRead(result)) {
		return result.pipe(
			savedNotice,
			Option.toArray,
			Array.map(text => notice(text, {retry: true}))
		)
	}
	return Option.match(blockingFailure(result), {
		onNone: () => (AsyncResult.isFailure(result) ? [notice(`Couldn’t refresh ${reader}`, {retry: true})] : []),
		onSome: failure => {
			if (needsSignInCause(failure)) return [notice('Signing in…', {retry: false})]
			if (isDeniedCause(failure)) return [notice('Access denied', {retry: false})]
			return [notice(`Couldn’t load ${reader}`, {retry: true})]
		}
	})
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
		facts: [
			{id: 'handle', label: PERSON_LABELS.handle, symbol: 'info.circle', value: login},
			...(waiting ? [] : [{id: 'role', label: PERSON_LABELS.role, symbol: 'key', value: person.role} as const]),
			{id: 'sign-in', label: PERSON_LABELS.signIn, symbol: signIn === 'GitHub' ? 'globe' : 'lock', value: signIn},
			{id: 'sessions', label: PERSON_LABELS.sessions, symbol: 'laptopcomputer', value: sessionsText(sessions)},
			{id: 'since', label: PERSON_LABELS.since, symbol: 'clock', value: since}
		],
		handle: login,
		id: person.id,
		// The handle tells apart two people of one name, so it leads; a waiting person's state already says they wait.
		line: pipe([login, !waiting && person.role, signIn], Array.filter(String.isString), Array.join(' · ')),
		// Up to two initials, such as `NV` for Nora Vance, where they have no picture.
		mark: {
			initial: person.fullName.pipe(
				Option.getOrElse(() => person.name),
				String.trim,
				String.split(/\s+/u),
				Array.filter(String.isNonEmpty),
				Array.take(2),
				Array.map(word => String.toUpperCase(String.slice(word, 0, 1))),
				Array.join('')
			),
			url: avatarOf(person.id)
		},
		name: Option.getOrElse(person.fullName, () => person.name),
		role: person.role,
		sessions,
		since,
		state: stateOf(person.role, sessions, now),
		waiting
	} satisfies AuthRow
}

// The question before an admin denies or removes someone, for as long as that act still fits them.
export function questionOf(people: PeopleRead, asking: Option.Option<Asking>) {
	return Option.flatMap(asking, asked =>
		pipe(
			readValue(people),
			Option.flatMap(rows =>
				Array.findFirst(rows, person => person.id === asked.id && Array.contains(actsFor(person.role), asked.act))
			),
			Option.map(person => ({
				act: asked.act,
				confirm: QUESTIONS[asked.act].confirm,
				id: person.id,
				label: `${QUESTIONS[asked.act].confirm} @${person.name}?`,
				note: QUESTIONS[asked.act].note
			}))
		)
	)
}

// Every person as a row, in the order read: those waiting first, then admins, then members.
export function peopleRows(people: readonly ListedPerson[], now: DateTime.Utc) {
	return Array.map(people, person => personRow(person, now))
}

// A waiting person has an answer menu instead of opening a member page.
export function peopleGroups(people: readonly AuthRow[]) {
	const [waiting, members] = Array.partition(
		people,
		Filter.fromPredicate((person: AuthRow) => person.waiting)
	)
	return {members, waiting}
}

// The people an admin lists, themselves included, from the last read.
export function peopleOf(people: PeopleRead, now: DateTime.Utc) {
	return peopleRows(Option.getOrElse(readValue(people), Array.empty<ListedPerson>), now)
}

// What an act's control names, which `Answer` reads back.
export function answerId(act: PersonAct, id: UserId) {
	return `${act}:${id}` as const
}

export function personCommands(
	person: {readonly id: UserId; readonly role: Role},
	options: {readonly disabled: boolean}
) {
	return Array.map(actsFor(person.role), act =>
		Control.cases.Command.make({
			destructive: ACTS[act].destructive,
			disabled: options.disabled,
			id: answerId(act, person.id),
			label: ACTS[act].label,
			primary: true,
			symbol: Option.some(ACTS[act].symbol)
		})
	)
}

// An admin's acts on a person as controls, each with its word, disabled while a write is on its way; each ID names the person it acts on.
export function actsOn(people: PeopleRead, id: UserId, admission: Option.Option<Admission>) {
	const pending = isPending(admission)
	return pipe(
		readValue(people),
		Option.flatMap(rows => Array.findFirst(rows, person => person.id === id)),
		Option.match({onNone: Array.empty<CommandControl>, onSome: person => personCommands(person, {disabled: pending})})
	)
}
