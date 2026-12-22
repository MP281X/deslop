import {
	Array,
	Cause,
	DateTime,
	Filter,
	Function,
	Option,
	Predicate,
	Record,
	Schema,
	SchemaGetter,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {confirmTitle} from '@deslop/components/components'
import {RECONNECTING, STATUS, ageOf, agoOf} from '@deslop/components/format'
import {accountLabel} from '@deslop/components/model'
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
	isSameRequest,
	personSessions,
	PersonAct
} from '@deslop/runtime/shared/identity'
import type {Role} from '@deslop/runtime/shared/identity'

import type {Reader} from '#reads'
import {GatewayReadFailure, readValue} from '#reads'

import {RequestTime} from './contract.ts'

import {lastActiveOf} from '#sessions/screen.ts'

// What a button writes for a request or a membership whose time was never recorded.
const UNTIMED = 'untimed'

export type PeopleRead = typeof PeopleRead.Type
export const PeopleRead = AsyncResult.Schema({
	error: Schema.Union([GatewayReadFailure, PeopleReadError]),
	success: Schema.Array(ListedPerson)
})

export class AdmissionTarget extends Schema.Class<AdmissionTarget, {readonly brand: unique symbol}>(
	'gateway/AdmissionTarget'
)({
	act: PersonAct,
	// What it was drawn for: the time of the request an approval or a denial answers, or since when the member a removal takes out has been in. Someone who asked again or came back since is another.
	at: ListedPerson.fields.requestedAt,
	id: UserId
}) {}

// Who an act is about, with the times that tell one request or membership of theirs from the next.
export type Actable = {
	readonly id: UserId
	readonly requestedAt: ListedPerson['requestedAt']
	readonly since: ListedPerson['since']
}

// The time that names what an act on a person is about.
function actedAt(person: Actable, act: PersonAct) {
	return act === 'remove' ? person.since : person.requestedAt
}

// Whether an act was drawn for the person as they stand now.
export function isDrawnFor(person: Actable, answer: Answer) {
	return isSameRequest(actedAt(person, answer.act), answer.at)
}

// An admin's write to one person, approve, deny or remove, from when it is sent until the people read shows it. The list shows it done from the moment it is sent.
export class Admission extends Schema.Class<Admission, {readonly brand: unique symbol}>('gateway/Admission')({
	...AdmissionTarget.fields,
	error: Schema.OptionFromOptionalKey(Schema.String),
	pending: Schema.Boolean
}) {
	// A write sent for this person, not yet acknowledged.
	static sent(target: AdmissionTarget) {
		return Admission.make({...Struct.pick(target, ['act', 'at', 'id']), error: Option.none(), pending: true})
	}

	// A write the server refused stays, with why, until dismissed; an accepted one stays shown until the directory reflects it.
	static settled(admission: Admission, error: Option.Option<string>) {
		return Admission.make({...Struct.pick(admission, ['act', 'at', 'id']), error, pending: false})
	}

	// Whether the people read already shows the accepted write: an answered request no longer waits and a removed member is gone, whether or not that person asked again or came back since.
	static shown(admission: Schema.Struct.Type<typeof AdmissionTarget.fields>, people: readonly ListedPerson[]) {
		return !Array.some(
			people,
			found =>
				found.id === admission.id &&
				(admission.act === 'remove' || found.role === 'Waiting') &&
				isDrawnFor(found, admission)
		)
	}
}

export type Answer = typeof Answer.Type
// A press on a person's button, naming the very request or membership it was drawn for: a newer one of the same person needs its own.
export const Answer = pipe(
	// The time stands last, since an id holds a colon too.
	Schema.TemplateLiteralParser([PersonAct, ':', UserId, ':', Schema.Union([Schema.Literal(UNTIMED), RequestTime])]),
	Schema.decodeTo(Schema.toType(Schema.Struct(AdmissionTarget.fields)), {
		decode: SchemaGetter.transform(parts => ({
			act: parts[0],
			at: parts[4] === UNTIMED ? Option.none() : Option.some(parts[4]),
			id: parts[2]
		})),
		encode: SchemaGetter.transform(answer =>
			Tuple.make(answer.act, ':', answer.id, ':', Option.getOrElse(answer.at, Function.constant(UNTIMED)))
		)
	})
)

// The person an admin is asked to confirm denying or removing.
export class Asking extends Schema.Class<Asking, {readonly brand: unique symbol}>('gateway/Asking')({
	act: AskedAct,
	at: AdmissionTarget.fields.at,
	id: UserId
}) {}

// The people an admin sees, their write to one, the writes accepted on this page, the people as they stood when the first was sent, and the person they are asked to confirm denying or removing, with the messages that fill them.
export const peopleFields = {
	admission: Schema.OptionFromOptional(Admission),
	answered: Schema.Array(AdmissionTarget),
	asking: Schema.OptionFromOptional(Asking),
	// Empty until an answer is sent on this page; an answered row keeps its place in it until the directory reflects it.
	frame: Schema.Array(ListedPerson),
	people: PeopleRead,
	// The requests on screen, in the order they have stood long enough to be seen, so a tap meant for one never answers the next, moved up under the finger.
	standing: Schema.Array(Schema.String)
}
export const peopleMessages = {
	Admission: {error: Schema.OptionFromOptionalKey(Schema.String), id: UserId, viewer: UserId},
	Answer: {answer: Answer},
	CancelAsk: {},
	Confirm: {act: AskedAct, id: UserId},
	People: {result: PeopleRead, viewer: UserId},
	Stood: {requests: Schema.Array(Schema.String)}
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
	return [{text: Option.isSome(blockingFailure(result)) ? RECONNECTING : `Couldn’t refresh ${reader}`}]
}

export type PersonRow = ReturnType<typeof personRow>

// What an answered row says first while the read catches up: the answer, in place of the state it had.
export const ANSWERED = {approve: 'Allowed', deny: 'Denied', remove: 'Removed'} as const satisfies Record<
	PersonAct,
	string
>

// Where a person signed in from, by the account their id names.
export type SignIn = typeof SignIn.Type
export const SignIn = Schema.Literals(['GitHub', 'Tailnet'])

function personRow(person: ListedPerson, now: DateTime.Utc) {
	const waiting = person.role === 'Waiting'
	const source: SignIn = String.startsWith(person.id, 'github:') ? 'GitHub' : 'Tailnet'
	const lastActive = personSessions(person.sessions, now).lastActive
	const asked = Option.orElse(person.requestedAt, () => person.since)
	const waitingFor = Option.match(asked, {
		onNone: () => STATUS.waiting,
		onSome: at => `${STATUS.waiting} ${ageOf(at, now)}`
	})
	const role = person.role === 'Admin' ? ['Admin'] : []
	const active = Option.toArray(Option.map(lastActive, at => `Last active ${lastActiveOf(at, now)}`))
	return {
		age: pipe(
			waiting ? asked : Option.orElse(lastActive, () => person.since),
			Option.map(at => ageOf(at, now)),
			Option.getOrElse(Function.constant('—'))
		),
		// No answer on its way: the row reads as the people read has it.
		answered: Option.none<PersonAct>(),
		// What a request's row says beside its sign-in's logo, on one line however narrow the column: how long it has waited, such as `1 h`, or its answer once given.
		brief: Option.match(asked, {onNone: () => STATUS.waiting, onSome: at => ageOf(at, now)}),
		handle: `@${person.name}`,
		id: person.id,
		// When their latest browser session last made a request, if one has.
		lastActive,
		// The line under the name: a request says it waits and for how long; a member where they signed in from, Admin for an admin, and when they were last active.
		line: Array.join(waiting ? [waitingFor, source] : [source, ...role, ...active], ' · '),
		// Up to two initials, such as `NV` for Nora Vance, where they have no picture.
		mark: {initial: ListedPerson.initials(person), url: Option.none<string>()},
		name: person.name,
		// Which request its buttons answer.
		requestedAt: person.requestedAt,
		role: person.role,
		since: person.since,
		source,
		// How long a request has waited, as its row says it: `2h ago`.
		waited: Option.match(asked, {onNone: () => STATUS.waiting, onSome: at => agoOf(at, now)}),
		waiting
	}
}

// Whether an act fits a person as the rows show them: once answered, nothing does until the read has it, so a second press never sends another.
export function fits(person: Actable & {readonly role: Role}, act: PersonAct, answers: readonly Answer[]) {
	return (
		Array.contains(actsFor(person.role), act) &&
		!Array.some(answers, answer => answer.id === person.id && isDrawnFor(person, answer))
	)
}

// The question before an admin denies or removes someone, for as long as that act still fits them as the rows show them.
export function questionOf(people: PeopleRead, asking: Option.Option<Asking>, answers: readonly Answer[]) {
	return Option.flatMap(asking, asked =>
		pipe(
			readValue(people),
			Option.flatMap(rows =>
				Array.findFirst(
					rows,
					person => person.id === asked.id && isDrawnFor(person, asked) && fits(person, asked.act, answers)
				)
			),
			Option.map(person => ({
				act: asked.act,
				confirm: QUESTIONS[asked.act].confirm,
				id: person.id,
				label: confirmTitle(QUESTIONS[asked.act].confirm, accountLabel(person.name)),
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

// The rows as the admin's answers leave them, from the moment each is sent until a refusal or the directory reflects them: each answered row keeps its place in `frame`, the rows as they stood when the first answer was sent, and says its answer first, Allowed, Denied or Removed, even once the read has moved it. Every other row is the read's, those the frame lacks after it.
export function answeredRows(rows: readonly PersonRow[], answers: readonly Answer[], frame: readonly PersonRow[] = []) {
	// The latest answer to each person.
	const latest = Record.fromIterableWith(answers, answer => Tuple.make(answer.id, answer.act))
	const read = Record.fromIterableWith(rows, row => Tuple.make(row.id, row))
	const framed = Record.fromIterableWith(frame, row => Tuple.make(row.id, row.id))
	return Array.map(
		[
			...Array.flatMap(frame, row => (Record.has(latest, row.id) ? [row] : Option.toArray(Record.get(read, row.id)))),
			...Array.filter(rows, row => !Record.has(framed, row.id))
		],
		row =>
			pipe(
				Record.get(latest, row.id),
				Option.map(act => ({
					...row,
					answered: Option.some(act),
					brief: ANSWERED[act],
					line: `${ANSWERED[act]} · ${row.source}`,
					waited: ANSWERED[act]
				})),
				Option.getOrElse(() => row)
			)
	)
}

// The people as they stood when each of the page's answers was sent: the frame already kept, in its order, then anyone the read has added since, such as a request that arrived after the first answer.
export function frameOf(model: {readonly frame: readonly ListedPerson[]; readonly people: PeopleRead}) {
	const kept = Record.fromIterableWith(model.frame, person => Tuple.make(person.id, person.id))
	return [
		...model.frame,
		...pipe(
			readValue(model.people),
			Option.getOrElse(Array.empty<ListedPerson>),
			Array.filter(person => !Record.has(kept, person.id))
		)
	]
}

// Keep requests separate from members without changing the order Gateway returned.
export function peopleGroups(people: readonly PersonRow[]) {
	const [waiting, members] = Array.partition(
		people,
		Filter.fromPredicate((person: PersonRow) => person.waiting)
	)
	return {members, waiting}
}

// Who still waits and how many members there are as the admin's answers leave them, for every count: from the moment an answer is sent, an answered request no longer waits, an approved one is a member and a removed member is gone, while each answered row keeps its place.
export function standingOf(people: {readonly members: readonly PersonRow[]; readonly waiting: readonly PersonRow[]}) {
	const waiting = Array.filter(people.waiting, person => Option.isNone(person.answered))
	return {
		members:
			people.members.length -
			Array.countBy(people.members, person => Option.contains(person.answered, 'remove')) +
			Array.countBy(people.waiting, person => Option.contains(person.answered, 'approve')),
		waiting
	}
}

// The people an admin lists from the last read; the admin is the header's, not a row.
export function peopleOf(people: PeopleRead, now: DateTime.Utc, viewer: Option.Option<UserId> = Option.none()) {
	return peopleRows(
		pipe(
			readValue(people),
			Option.getOrElse(Array.empty<ListedPerson>),
			Array.filter(person => !Option.contains(viewer, person.id))
		),
		now
	)
}

export function actionLabel(act: PersonAct) {
	return act === 'approve' ? 'Allow' : ACTS[act].label
}

// What an act's control names, which `Answer` reads back.
export function answerId(act: PersonAct, person: Actable) {
	return `${act}:${person.id}:${Option.match(actedAt(person, act), {onNone: Function.constant(UNTIMED), onSome: DateTime.toEpochMillis})}` as const
}

// Whom an admin's screen lists: the read, with the page's answers done in it.
export type Listing = {
	readonly admission: Option.Option<Admission>
	readonly answered: readonly AdmissionTarget[]
	readonly frame: readonly ListedPerson[]
	readonly people: PeopleRead
}
export function listedRows(model: Listing, now: DateTime.Utc, viewer: Option.Option<UserId> = Option.none()) {
	return answeredRows(
		peopleOf(model.people, now, viewer),
		shownAnswers(model.answered, model.admission),
		peopleRows(
			Array.filter(model.frame, person => !Option.contains(viewer, person.id)),
			now
		)
	)
}

// The requests on screen: an answered one keeps its row under the finger until its answer is in.
export function requestRows(rows: readonly PersonRow[], admission: Option.Option<Admission>) {
	return Array.filter(
		peopleGroups(rows).waiting,
		person =>
			Option.isNone(person.answered) || Option.exists(admission, found => found.pending && found.id === person.id)
	)
}

// Each request on screen by what its button names, in the order the rows stand; when it is does not matter to that.
export function requestsOf(model: Listing) {
	return Array.map(requestRows(listedRows(model, DateTime.makeUnsafe(0)), model.admission), person =>
		answerId('approve', person)
	)
}

// Whether a request has stood in its place long enough to be the one a tap means.
export function hasStood(model: Listing & {readonly standing: readonly string[]}, target: AdmissionTarget) {
	const named = answerId('approve', {id: target.id, requestedAt: target.at, since: Option.none()})
	return pipe(
		requestsOf(model),
		Array.findFirstIndex(found => found === named),
		Option.exists(index =>
			pipe(
				model.standing,
				Array.get(index),
				Option.exists(stood => stood === named)
			)
		)
	)
}
