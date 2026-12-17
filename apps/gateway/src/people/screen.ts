import type {DateTime} from 'effect'
import {
	Array,
	Cause,
	Filter,
	Function,
	Option,
	Predicate,
	Schema,
	SchemaGetter,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {ageOf} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import type {CommandControl} from '@deslop/components/model'
import {blockingFailure, isDeniedCause, needsSignInCause} from '@deslop/runtime/client/live-stream'
import {savedNotice, isSavedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
import {
	ACTS,
	AskedAct,
	QUESTIONS,
	ListedPerson,
	PeopleReadError,
	actsFor,
	personSessions,
	PersonAct
} from '@deslop/runtime/shared/identity'
import type {Role} from '@deslop/runtime/shared/identity'

import type {Reader} from '#reads'
import {GatewayReadFailure, readValue} from '#reads'

export type PeopleRead = typeof PeopleRead.Type
export const PeopleRead = AsyncResult.Schema({
	error: Schema.Union([GatewayReadFailure, PeopleReadError]),
	success: Schema.Array(ListedPerson)
})

export class AdmissionTarget extends Schema.Class<AdmissionTarget, {readonly brand: unique symbol}>(
	'gateway/AdmissionTarget'
)({act: PersonAct, id: UserId}) {}

// An admin's write to one person, approve, deny or remove, from when it is sent until the people read shows it. The list shows it done from the moment it is sent.
export class Admission extends Schema.Class<Admission, {readonly brand: unique symbol}>('gateway/Admission')({
	...AdmissionTarget.fields,
	error: Schema.OptionFromOptionalKey(Schema.String),
	pending: Schema.Boolean
}) {
	// A write sent for this person, not yet acknowledged.
	static sent(target: AdmissionTarget) {
		return Admission.make({act: target.act, error: Option.none(), id: target.id, pending: true})
	}

	// A write the server refused stays, with why, until dismissed; an accepted one stays shown until the read catches up.
	static settled(admission: Admission, error: Option.Option<string>) {
		return Admission.make({act: admission.act, error, id: admission.id, pending: false})
	}

	// Whether the people read already shows the accepted write: an answered request no longer waits, and a removed member is gone.
	static shown(admission: Answer, people: readonly ListedPerson[]) {
		const person = Array.findFirst(people, found => found.id === admission.id)
		if (admission.act === 'remove') return Option.isNone(person)
		return !Option.exists(person, found => found.role === 'Waiting')
	}
}

export type Answer = typeof Answer.Type
export const Answer = pipe(
	Schema.TemplateLiteralParser([PersonAct, ':', UserId]),
	Schema.decodeTo(Schema.toType(Schema.Struct({act: PersonAct, id: UserId})), {
		decode: SchemaGetter.transform(parts => ({act: parts[0], id: parts[2]})),
		encode: SchemaGetter.transform(answer => Tuple.make(answer.act, ':', answer.id))
	})
)

// The person an admin is asked to confirm denying or removing.
export class Asking extends Schema.Class<Asking, {readonly brand: unique symbol}>('gateway/Asking')({
	act: AskedAct,
	id: UserId
}) {}

// The people an admin sees, their write to one, the writes accepted but not yet in the read, and the person they are asked to confirm denying or removing, with the messages that fill them.
export const peopleFields = {
	admission: Schema.OptionFromOptional(Admission),
	answered: Schema.Array(AdmissionTarget),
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

// An answer is on its way, so no other answer can be given yet.
export function isPending(admission: Option.Option<Admission>) {
	return Option.exists(admission, Struct.get('pending'))
}

export function problem(result: AsyncResult.AsyncResult<unknown, unknown>, reader: Reader) {
	if (!AsyncResult.isFailure(result)) return []
	if (isSavedRead(result)) {
		return pipe(
			result,
			savedNotice,
			Option.toArray,
			Array.map(text => ({text}))
		)
	}
	if (needsSignInCause(result.cause)) return [{text: 'Sign in to continue.'}]
	if (isDeniedCause(result.cause)) return [{text: 'This account does not have access.'}]
	const error = Option.getOrUndefined(Cause.findErrorOption(result.cause))
	if (Schema.is(AuthError)(error) && Predicate.isTagged(error.reason, 'Failed')) return [{text: error.message}]
	return [{text: Option.isSome(blockingFailure(result)) ? 'Reconnecting…' : `Couldn’t refresh ${reader}`}]
}

export type AuthRow = ReturnType<typeof personRow>

function personRow(person: ListedPerson, now: DateTime.Utc) {
	const waiting = person.role === 'Waiting'
	const login = `@${person.name}`
	return {
		age: pipe(
			waiting
				? Option.orElse(person.requestedAt, () => person.since)
				: Option.orElse(personSessions(person.sessions, now).lastActive, () => person.since),
			Option.map(at => ageOf(at, now)),
			Option.getOrElse(Function.constant('—'))
		),
		handle: login,
		id: person.id,
		// Up to two initials, such as `NV` for Nora Vance, where they have no picture.
		mark: {initial: ListedPerson.initials(person), url: Option.none<string>()},
		name: person.name,
		role: person.role,
		source: String.startsWith(person.id, 'github:') ? 'GitHub' : 'Tailnet',
		waiting
	}
}

// Whether an act fits a person as the rows show them: a request approved and not refused is a member until the read says so, so Remove already fits.
export function fits(person: {readonly id: UserId; readonly role: Role}, act: PersonAct, answers: readonly Answer[]) {
	const approved =
		person.role === 'Waiting' && Array.some(answers, answer => answer.id === person.id && answer.act === 'approve')
	return Array.contains(actsFor(approved ? 'Member' : person.role), act)
}

// The question before an admin denies or removes someone, for as long as that act still fits them as the rows show them.
export function questionOf(people: PeopleRead, asking: Option.Option<Asking>, answers: readonly Answer[]) {
	return Option.flatMap(asking, asked =>
		pipe(
			readValue(people),
			Option.flatMap(rows =>
				Array.findFirst(rows, person => person.id === asked.id && fits(person, asked.act, answers))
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

// The writes the rows show done: every accepted one the read does not show yet, and the one on its way unless refused.
export function shownAnswers(answered: readonly AdmissionTarget[], admission: Option.Option<Admission>) {
	return Array.appendAll<Answer, Answer>(
		answered,
		Option.toArray(Option.filter(admission, found => Option.isNone(found.error)))
	)
}

// The rows as the admin's answers leave them, from the moment each is sent until a refusal: an approved request joins the members after the admins, as Auth lists the newest member, and a denied request or a removed member leaves.
export function answeredRows(rows: readonly AuthRow[], answers: readonly Answer[], now: DateTime.Utc) {
	return Array.reduce(answers, rows, (shown, target) => {
		const others = Array.filter(shown, row => row.id !== target.id)
		if (target.act !== 'approve') return others
		return pipe(
			Array.findFirst(shown, row => row.id === target.id && row.waiting),
			Option.flatMap(row =>
				Array.insertAt(
					others,
					Array.countBy(others, found => found.waiting || found.role === 'Admin'),
					{...row, age: ageOf(now, now), role: 'Member' as const, waiting: false}
				)
			),
			Option.getOrElse(() => shown)
		)
	})
}

// Keep requests separate from members without changing the order Auth returned.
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
