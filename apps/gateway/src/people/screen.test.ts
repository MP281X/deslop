import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError, AuthReason, UserId} from '@deslop/runtime/shared/auth'
import {ListedPerson, PeopleReadError, actsFor} from '@deslop/runtime/shared/identity'
import type {PersonAct, Role} from '@deslop/runtime/shared/identity'

import {
	Admission,
	AdmissionTarget,
	Asking,
	answeredRows,
	fits,
	hasStood,
	questionOf,
	requestsOf,
	shownAnswers,
	peopleGroups,
	peopleOf,
	peopleRows,
	problem,
	standingOf
} from './screen.ts'
import type {PersonRow} from './screen.ts'

const HOUR = 3_600_000

const NOW = DateTime.makeUnsafe(40 * 24 * HOUR)

function hoursAgo(hours: number) {
	return DateTime.makeUnsafe(DateTime.toEpochMillis(NOW) - hours * HOUR)
}

function personOf(id: string, name: string, role: Role, fields: Partial<ListedPerson> = {}) {
	return ListedPerson.make({
		admin: role === 'Admin',
		fullName: Option.none(),
		id: UserId.make(id),
		name,
		requestedAt: Option.none(),
		role,
		sessions: [],
		since: Option.none(),
		...fields
	})
}

it('a failed directory refresh keeps the permitted person but an actual refusal clears it', () => {
	const person = personOf('github:2', 'waiting', 'Waiting')
	const previousSuccess = Option.some(AsyncResult.success([person]))
	const stale = AsyncResult.failure(Cause.fail(PeopleReadError.make({message: 'Cannot read people'})), {
		previousSuccess
	})
	assert.deepStrictEqual(Array.map(peopleOf(stale, DateTime.makeUnsafe(0)), Struct.get('id')), [person.id])
	assert.deepStrictEqual(problem(stale, 'people'), [{text: 'Couldn’t refresh people'}])
	const refused = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
		{previousSuccess}
	)
	assert.deepStrictEqual(peopleOf(refused, DateTime.makeUnsafe(0)), [])
	assert.deepStrictEqual(problem(refused, 'people'), [{text: 'This account does not have access.'}])
})

it('an admin answers a waiting person, removes a member and does nothing to another admin', () => {
	assert.deepStrictEqual(actsFor('Waiting'), ['approve', 'deny'])
	assert.deepStrictEqual(actsFor('Member'), ['remove'])
	assert.deepStrictEqual(actsFor('Admin'), [])
})

it('dates requests from sign-in, and members from their latest activity', () => {
	const rows = peopleRows(
		[
			personOf('github:2', 'alex', 'Waiting', {
				fullName: Option.some('Alex Test'),
				requestedAt: Option.some(hoursAgo(2))
			}),
			personOf('github:3', 'sam', 'Member', {sessions: [Option.some(hoursAgo(1)), Option.some(hoursAgo(3))]})
		],
		NOW
	)
	assert.deepStrictEqual(
		Array.map(rows, row => [row.handle, row.age, row.mark.initial]),
		[
			['@alex', '2h', 'AT'],
			['@sam', '1h', 'S']
		]
	)
})

it('only waiting people go to the request menu, preserving the order of the other people', () => {
	const groups = peopleGroups(
		peopleRows(
			[
				personOf('github:1', 'owner', 'Admin'),
				personOf('github:2', 'alex', 'Waiting'),
				personOf('github:3', 'sam', 'Member')
			],
			NOW
		)
	)
	assert.deepStrictEqual(Array.map(groups.waiting, Struct.get('handle')), ['@alex'])
	assert.deepStrictEqual(Array.map(groups.members, Struct.get('handle')), ['@owner', '@sam'])
})

it('keeps actionable service failures visible', () => {
	const message = 'This account is asking for access; deny the request instead'
	const error = AuthError.make({message, reason: AuthReason.cases.Failed.make({})})
	assert.deepStrictEqual(problem(AsyncResult.failure(Cause.fail(error)), 'people'), [{text: message}])
})

function sentAnswer(act: PersonAct, id: string) {
	return Option.some(Admission.sent(AdmissionTarget.make({act, at: Option.none(), id: UserId.make(id)})))
}

function shownAfter(act: PersonAct, id: string) {
	return shownAnswers([], sentAnswer(act, id))
}

function lines(shown: readonly PersonRow[]) {
	return Array.map(shown, row => `${row.name}: ${row.line}`)
}

it('shows an answer as done in its row, in place, from the moment it is sent, and as it was again once refused', () => {
	const rows = peopleRows(
		[
			personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(hoursAgo(1))}),
			personOf('github:1', 'admin', 'Admin'),
			personOf('github:3', 'ken', 'Member', {sessions: [Option.some(hoursAgo(3))]})
		],
		NOW
	)
	assert.deepStrictEqual(lines(rows), [
		'ada: Waiting 1h · GitHub',
		'admin: GitHub · Admin',
		'ken: GitHub · Last active 3h ago'
	])
	assert.deepStrictEqual(lines(answeredRows(rows, shownAfter('approve', 'github:2'))), [
		'ada: Allowed · GitHub',
		'admin: GitHub · Admin',
		'ken: GitHub · Last active 3h ago'
	])
	assert.deepStrictEqual(lines(answeredRows(rows, shownAfter('deny', 'github:2')))[0], 'ada: Denied · GitHub')
	assert.deepStrictEqual(Array.map(answeredRows(rows, shownAfter('remove', 'github:3')), Struct.get('answered')), [
		Option.none(),
		Option.none(),
		Option.some('remove')
	])
	const refused = Option.map(sentAnswer('approve', 'github:2'), found =>
		Admission.settled(found, Option.some('Refused'))
	)
	assert.deepStrictEqual(answeredRows(rows, shownAnswers([], refused)), rows)
})

it('keeps an accepted answer done while the next request is answered, before the read shows either', () => {
	const rows = peopleRows(
		[
			personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(hoursAgo(1))}),
			personOf('github:4', 'grace', 'Waiting', {requestedAt: Option.some(hoursAgo(2))}),
			personOf('github:1', 'admin', 'Admin')
		],
		NOW
	)
	const accepted = [AdmissionTarget.make({act: 'approve', at: Option.none(), id: UserId.make('github:2')})]
	assert.deepStrictEqual(lines(answeredRows(rows, shownAnswers(accepted, sentAnswer('deny', 'github:4')))), [
		'ada: Allowed · GitHub',
		'grace: Denied · GitHub',
		'admin: GitHub · Admin'
	])
})

it('keeps each answered row in its place once the read has moved it, until the page is left', () => {
	const ada = personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(hoursAgo(1))})
	const grace = personOf('github:4', 'grace', 'Waiting', {requestedAt: Option.some(hoursAgo(2))})
	const ken = personOf('github:3', 'ken', 'Member')
	const frame = peopleRows([ada, grace, ken], NOW)
	// The read now has ada as a member and grace gone; a new request arrived.
	const read = peopleRows([personOf('github:5', 'linus', 'Waiting'), ken, personOf('github:2', 'ada', 'Member')], NOW)
	const answers = [
		AdmissionTarget.make({act: 'approve', at: Option.none(), id: UserId.make('github:2')}),
		AdmissionTarget.make({act: 'deny', at: Option.none(), id: UserId.make('github:4')})
	]
	const groups = peopleGroups(answeredRows(read, answers, frame))
	assert.deepStrictEqual(lines(groups.waiting), [
		'ada: Allowed · GitHub',
		'grace: Denied · GitHub',
		'linus: Waiting · GitHub'
	])
	assert.deepStrictEqual(Array.map(groups.members, Struct.get('name')), ['ken'])
	// Every count reads the answers at once, while each answered row keeps its place.
	const standing = standingOf(groups)
	assert.deepStrictEqual(Array.map(standing.waiting, Struct.get('name')), ['linus'])
	assert.strictEqual(standing.members, 2)
	const removed = standingOf(
		peopleGroups(
			answeredRows(peopleRows([ken], NOW), [
				AdmissionTarget.make({act: 'remove', at: Option.none(), id: UserId.make('github:3')})
			])
		)
	)
	assert.strictEqual(removed.members, 0)
})

it('lists everyone but the admin reading', () => {
	const people = AsyncResult.success([personOf('github:1', 'admin', 'Admin'), personOf('github:3', 'ken', 'Member')])
	assert.deepStrictEqual(Array.map(peopleOf(people, NOW, Option.some(UserId.make('github:1'))), Struct.get('name')), [
		'ken'
	])
})

it('keeps an accepted answer shown until the people read reflects it', () => {
	const accepted = Admission.settled(
		Admission.sent(AdmissionTarget.make({act: 'approve', at: Option.none(), id: UserId.make('github:2')})),
		Option.none()
	)
	assert.isFalse(Admission.shown(accepted, [personOf('github:2', 'ada', 'Waiting')]))
	assert.isTrue(Admission.shown(accepted, [personOf('github:2', 'ada', 'Member')]))
	// Asked again since: the answer was to the earlier request, so the new one waits for its own.
	assert.isTrue(Admission.shown(accepted, [personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(NOW)})]))
	const removed = Admission.make({
		act: 'remove',
		at: Option.none(),
		error: Option.none(),
		id: UserId.make('github:3'),
		pending: false
	})
	assert.isFalse(Admission.shown(removed, [personOf('github:3', 'ken', 'Member')]))
	assert.isTrue(Admission.shown(removed, []))
	// Let in again since: another membership.
	assert.isTrue(Admission.shown(removed, [personOf('github:3', 'ken', 'Member', {since: Option.some(NOW)})]))
})

it('offers nothing more on someone already answered, until they ask again or are let in again', () => {
	const ada = personOf('github:2', 'ada', 'Waiting')
	const again = personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(NOW)})
	for (const act of ['approve', 'deny'] as const) {
		const answers = [AdmissionTarget.make({act, at: Option.none(), id: ada.id})]
		assert.deepStrictEqual([fits(ada, 'approve', []), fits(ada, 'approve', answers)], [true, false])
		assert.isFalse(fits(ada, 'deny', answers))
		assert.isTrue(fits(again, 'deny', answers))
	}
})

it('asks to remove only the very membership the question was about', () => {
	const ken = personOf('github:3', 'ken', 'Member', {since: Option.some(hoursAgo(5))})
	const asking = Option.some(Asking.make({act: 'remove', at: ken.since, id: ken.id}))
	function asked(person: ListedPerson) {
		return Option.map(questionOf(AsyncResult.success([person]), asking, []), Struct.get('label'))
	}
	assert.deepStrictEqual(asked(ken), Option.some('Remove @ken?'))
	assert.isTrue(Option.isNone(asked(personOf('github:3', 'ken', 'Member', {since: Option.some(NOW)}))))
})

function target(person: ListedPerson, act: PersonAct = 'approve') {
	return AdmissionTarget.make({act, at: person.requestedAt, id: person.id})
}

it('answers a request only once it has stood in its place, never the one that moved up under the finger', () => {
	const ada = personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(hoursAgo(3))})
	const grace = personOf('github:4', 'grace', 'Waiting', {requestedAt: Option.some(hoursAgo(2))})
	const before = {
		admission: Option.none<Admission>(),
		answered: [],
		frame: [],
		people: AsyncResult.success([ada, grace])
	}
	const standing = requestsOf(before)
	assert.isTrue(hasStood({...before, standing}, target(grace, 'deny')))

	// The directory has ada's answer before it is acknowledged: her row still stands first on screen.
	const sent = {
		...before,
		admission: Option.some(Admission.sent(target(ada))),
		frame: [ada, grace],
		people: AsyncResult.success([grace, personOf('github:2', 'ada', 'Member')])
	}
	assert.deepStrictEqual(requestsOf(sent), standing)
	const acknowledged = {...sent, admission: Option.none<Admission>(), frame: []}
	assert.isFalse(hasStood({...acknowledged, standing}, target(grace)))
	assert.isTrue(hasStood({...acknowledged, standing: requestsOf(acknowledged)}, target(grace)))

	// Nor does one that just arrived above, or a newer request of the same person.
	const linus = personOf('github:5', 'linus', 'Waiting')
	const arrived = {...before, people: AsyncResult.success([linus, ada, grace])}
	assert.isFalse(hasStood({...arrived, standing}, target(ada)))
	const again = personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(NOW)})
	const replaced = {...before, people: AsyncResult.success([again, grace])}
	assert.isFalse(hasStood({...replaced, standing}, target(again)))
})
