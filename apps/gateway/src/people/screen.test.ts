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
	actsOn,
	answeredRows,
	fits,
	questionOf,
	shownAnswers,
	peopleGroups,
	peopleOf,
	peopleRows,
	problem
} from './screen.ts'
import type {AuthRow} from './screen.ts'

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
	assert.lengthOf(actsOn(stale, person.id, Option.none()), 2)
	assert.deepStrictEqual(problem(stale, 'people'), [{text: 'Couldn’t refresh people'}])
	const refused = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Refused', reason: AuthReason.cases.Refused.make({})})),
		{previousSuccess}
	)
	assert.deepStrictEqual(peopleOf(refused, DateTime.makeUnsafe(0)), [])
	assert.deepStrictEqual(actsOn(refused, person.id, Option.none()), [])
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
			['@alex', '2\u00a0h', 'AT'],
			['@sam', '1\u00a0h', 'S']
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
	const message = 'Start Gateway with --auth-port for the local Auth service.'
	const error = AuthError.make({message, reason: AuthReason.cases.Failed.make({})})
	assert.deepStrictEqual(problem(AsyncResult.failure(Cause.fail(error)), 'people'), [{text: message}])
})

function sentAnswer(act: PersonAct, id: string) {
	return Option.some(Admission.sent(AdmissionTarget.make({act, id: UserId.make(id)})))
}

function shownAfter(act: PersonAct, id: string) {
	return shownAnswers([], sentAnswer(act, id))
}

function roles(shown: readonly AuthRow[]) {
	return Array.map(shown, row => `${row.name}:${row.role}`)
}

it('shows an answer as done from the moment it is sent, and as it was again once refused', () => {
	const rows = peopleRows(
		[
			personOf('github:2', 'ada', 'Waiting', {requestedAt: Option.some(hoursAgo(1))}),
			personOf('github:1', 'admin', 'Admin'),
			personOf('github:3', 'ken', 'Member')
		],
		NOW
	)
	assert.deepStrictEqual(roles(answeredRows(rows, shownAfter('approve', 'github:2'), NOW)), [
		'admin:Admin',
		'ada:Member',
		'ken:Member'
	])
	assert.deepStrictEqual(roles(answeredRows(rows, shownAfter('deny', 'github:2'), NOW)), ['admin:Admin', 'ken:Member'])
	assert.deepStrictEqual(roles(answeredRows(rows, shownAfter('remove', 'github:3'), NOW)), [
		'ada:Waiting',
		'admin:Admin'
	])
	const refused = Option.map(sentAnswer('approve', 'github:2'), found =>
		Admission.settled(found, Option.some('Refused'))
	)
	assert.deepStrictEqual(answeredRows(rows, shownAnswers([], refused), NOW), rows)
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
	const accepted = [AdmissionTarget.make({act: 'approve', id: UserId.make('github:2')})]
	assert.deepStrictEqual(roles(answeredRows(rows, shownAnswers(accepted, sentAnswer('deny', 'github:4')), NOW)), [
		'admin:Admin',
		'ada:Member'
	])
})

it('keeps an accepted answer shown until the people read reflects it', () => {
	const accepted = Admission.settled(
		Admission.sent(AdmissionTarget.make({act: 'approve', id: UserId.make('github:2')})),
		Option.none()
	)
	assert.isFalse(Admission.shown(accepted, [personOf('github:2', 'ada', 'Waiting')]))
	assert.isTrue(Admission.shown(accepted, [personOf('github:2', 'ada', 'Member')]))
	const removed = Admission.make({act: 'remove', error: Option.none(), id: UserId.make('github:3'), pending: false})
	assert.isFalse(Admission.shown(removed, [personOf('github:3', 'ken', 'Member')]))
	assert.isTrue(Admission.shown(removed, []))
})

it('lets an admin remove a request they approved before the read shows it as a member', () => {
	const person = personOf('github:2', 'ada', 'Waiting')
	const approved = [AdmissionTarget.make({act: 'approve', id: person.id})]
	assert.deepStrictEqual(
		[fits(person, 'remove', []), fits(person, 'remove', approved), fits(person, 'approve', approved)],
		[false, true, false]
	)
	const asking = Option.some(Asking.make({act: 'remove', id: person.id}))
	const people = AsyncResult.success([person])
	assert.isTrue(Option.isNone(questionOf(people, asking, [])))
	assert.deepStrictEqual(
		Option.map(questionOf(people, asking, approved), Struct.get('label')),
		Option.some('Remove @ada?')
	)
})
