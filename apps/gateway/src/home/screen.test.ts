import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {LOADING, READY} from '@deslop/components/panes'
import {NO_DELETIONS, deleteAnswered, deleteRow, offeredUndo, undoDelete} from '@deslop/components/undo'
import type {DeleteFailure} from '@deslop/components/undo'
import {savedRead} from '@deslop/runtime/client/snapshot'
import {AuthError, AuthReason, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {ListedPerson, ListedSession, SignedAccount} from '@deslop/runtime/shared/identity'
import type {Role} from '@deslop/runtime/shared/identity'

import {GatewayRoute} from '#reads'

import {chosenPerson, homeOf, leaveGone, seatsOf, linkedRequest} from './screen.ts'

import {AiKeyEntry, AiKeyId} from '#ai-proxy/contract.ts'
import type {Model} from '#identity/screen.ts'
import {Writes, answerOf, failureOf} from '#identity/screen.ts'
import {Answer, answerId, peopleRows} from '#people/screen.ts'
import {canRevoke, listed, refusedTitle, replaced, revokedText, settled, shown, withoutFailed} from '#revokes/screen.ts'
import {DirectorySession} from '#sessions/contract.ts'
import {OnlineDevice} from '#tailnet/contract.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import {SpendScope} from '#usage/screen.ts'

const HOUR = 3_600_000
const now = DateTime.makeUnsafe(40 * 24 * HOUR)
const LENA = UserId.make('github:2')

function hoursAgo(hours: number) {
	return DateTime.makeUnsafe(DateTime.toEpochMillis(now) - hours * HOUR)
}

function session(id: string, browser: string, fields: Partial<ListedSession> = {}) {
	return ListedSession.make({
		address: Option.some('10.0.0.1'),
		browser,
		createdAt: hoursAgo(3),
		current: false,
		id: SessionId.make(id),
		lastActivityAt: Option.none(),
		lastSeenAt: hoursAgo(3),
		...fields
	})
}

function personOf(id: UserId, name: string, role: Role) {
	return ListedPerson.make({
		admin: role === 'Admin',
		fullName: Option.none(),
		id,
		name,
		requestedAt: Option.none(),
		role,
		sessions: [],
		since: Option.none()
	})
}

const viewer = SignedAccount.make({
	admin: true,
	fullName: Option.none(),
	id: UserId.make('github:1'),
	name: 'viewer',
	role: 'Admin',
	signOut: true
})
const phone = session('phone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7) Safari/604.1', {current: true})
const mac = session('mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0')
const lena = DirectorySession.make({
	browser: 'Safari',
	createdAt: hoursAgo(50),
	id: SessionId.make('lena'),
	lastActivityAt: Option.none(),
	userId: LENA
})
const keyId = AiKeyId.make('first')
const key = AiKeyEntry.make({
	addedAt: hoursAgo(9),
	id: keyId,
	last4: 'abcd',
	lastStatus: Option.none(),
	provider: 'anthropic'
})
const unavailable = AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})

function modelOf(fields: Partial<Model> = {}) {
	return {
		account: AsyncResult.success(Option.some(viewer)),
		admission: Option.none(),
		answered: [],
		asking: Option.none(),
		deletions: NO_DELETIONS,
		devices: AsyncResult.success([]),
		frame: [],
		highlight: '',
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.success([key]),
		others: AsyncResult.success([lena]),
		people: AsyncResult.success([personOf(LENA, 'lena', 'Member')]),
		refused: [],
		replacing: Option.none(),
		route: GatewayRoute.Home({search: {}}),
		sessions: AsyncResult.success([phone, mac]),
		signInError: Option.none(),
		standing: [],
		usage: AsyncResult.initial(),
		usageScope: SpendScope.make({person: Option.none(), range: SPEND_RANGE}),
		writes: Writes.make({count: 0, feedback: 'success'}),
		...fields
	} satisfies Model
}

function revoked(model: Model, id: string) {
	return {
		...model,
		deletions: Option.getOrThrow(deleteRow(model.deletions, {id, open: Option.none(), rows: shown(model).rows}))
			.deletions
	}
}

function answered(model: Model, failure: Option.Option<DeleteFailure>) {
	return {...model, deletions: deleteAnswered(model.deletions, {attempt: model.deletions.attempts, failure}).deletions}
}

function ids(model: Model) {
	return Array.map(shown(model).rows, Struct.get('id'))
}

function allowed(from: Model) {
	return pipe(
		listed(from),
		Array.filter(row => canRevoke(from, row)),
		Array.map(Struct.get('id'))
	)
}

function nameOf(person: UserId) {
	return person === LENA ? Option.some('lena') : Option.none()
}

it('lists what each person is signed in on, their own by device and someone else’s by browser alone', () => {
	const model = modelOf({
		devices: AsyncResult.success([
			OnlineDevice.make({name: 'studio', os: 'macOS', owner: 'viewer', ownerId: viewer.id}),
			OnlineDevice.make({name: 'pixel', os: 'android', owner: 'Guest Person', ownerId: UserId.make('peer:7')})
		])
	})
	const people = seatsOf(model, peopleRows([personOf(LENA, 'lena', 'Member')], now), Option.some(viewer), now)
	assert.deepStrictEqual(
		Array.map(people, person => [
			person.name,
			person.initial,
			Array.map(person.seats, seat => [seat.title, seat.value, seat.symbol, Option.isSome(seat.session)])
		]),
		[
			[
				'viewer',
				'V',
				[
					['studio', 'Now', 'laptopcomputer', false],
					// The one in use signs out from the account.
					['This iPhone', 'Now', 'iphone', false],
					['Chrome on Mac', '3h', 'globe', true]
				]
			],
			['lena', 'L', [['Safari', '7 Feb', 'safari', true]]],
			['Guest Person', 'GP', [['pixel', 'Now', 'iphone', false]]]
		]
	)
})

it('takes a key or a browser away at the tap, and brings it back in its place at Undo', () => {
	const model = modelOf()
	assert.deepStrictEqual(ids(model), [keyId, 'phone', 'mac', 'lena'])
	const gone = answered(revoked(model, 'mac'), Option.none())
	assert.deepStrictEqual(ids(gone), [keyId, 'phone', 'lena'])
	// The server's list has let go of it before Undo is pressed.
	const read = settled(gone, {...gone, sessions: AsyncResult.success([phone])})
	const back = Option.getOrThrow(undoDelete(read.deletions, read.deletions.attempts))
	assert.deepStrictEqual(ids({...read, deletions: back.deletions}), [keyId, 'phone', 'mac', 'lena'])
	// Until the server has it back, it cannot be revoked again.
	assert.deepStrictEqual(allowed({...read, deletions: back.deletions}), [keyId, 'lena'])
	assert.deepStrictEqual(shown(revoked(model, keyId)).keys, [])
	assert.deepStrictEqual(ids(answered(revoked(model, 'lena'), Option.some('refused'))), ids(model))
})

it('revokes only from the server’s own list, never from a saved copy nor the browser in use', () => {
	const model = modelOf()
	assert.deepStrictEqual(allowed(model), [keyId, 'mac', 'lena'])
	assert.deepStrictEqual(allowed({...model, sessions: savedRead([phone, mac], now, {waiting: true})}), [keyId, 'lena'])
	assert.deepStrictEqual(allowed({...model, account: savedRead(Option.some(viewer), now, {waiting: true})}), [])
})

it('ends a key’s Undo once another is saved in its place, and no other Undo', () => {
	const withoutKey = answered(revoked(modelOf(), keyId), Option.none())
	assert.isTrue(Option.isNone(offeredUndo(replaced(withoutKey, 'anthropic'))))
	assert.isTrue(Option.isSome(offeredUndo(replaced(withoutKey, 'openai'))))
	const withoutMac = answered(revoked(modelOf(), 'mac'), Option.none())
	assert.isTrue(Option.isSome(offeredUndo(replaced(withoutMac, 'anthropic'))))
	const newer = AiKeyEntry.make(Struct.assign(key, {id: AiKeyId.make('second')}))
	assert.deepStrictEqual(shown({...withoutKey, keys: AsyncResult.success([newer])}).keys, [newer])
})

it('says what went, and whose it was when it was someone else’s', () => {
	assert.deepStrictEqual(
		Array.map(listed(modelOf()), row => revokedText(row, nameOf)),
		['Revoked Anthropic key', 'Signed out This iPhone', 'Signed out Chrome on Mac', 'Signed out Safari, lena']
	)
})

it('opens a person only for an admin, and on everyone while they still wait for access', () => {
	const route = GatewayRoute.Home({search: {person: Option.some(LENA)}})
	assert.deepStrictEqual(chosenPerson(modelOf({route})), Option.some(LENA))
	const member = SignedAccount.make(Struct.assign(viewer, {admin: false, role: 'Member' as const}))
	assert.isTrue(Option.isNone(chosenPerson(modelOf({account: AsyncResult.success(Option.some(member)), route}))))
	const waiting = AsyncResult.success([personOf(LENA, 'lena', 'Waiting')])
	assert.isTrue(Option.isNone(chosenPerson(modelOf({people: waiting, route}))))
})

it('leaves a person’s page only when Gateway answers without them, not on a saved copy, or once they are removed', () => {
	const route = GatewayRoute.Home({search: {person: Option.some(LENA)}})
	assert.lengthOf(leaveGone(modelOf({route})), 0)
	assert.lengthOf(leaveGone(modelOf({people: AsyncResult.success([]), route})), 1)
	assert.lengthOf(leaveGone(modelOf({people: savedRead([], now, {waiting: true}), route})), 0)
	assert.lengthOf(leaveGone(modelOf({route}), Option.some(LENA)), 1)
	const device = OnlineDevice.make({name: 'pixel', os: 'android', owner: 'lena', ownerId: LENA})
	assert.lengthOf(
		leaveGone(modelOf({devices: AsyncResult.success([device]), people: AsyncResult.success([]), route})),
		0
	)
})

it('draws once the people and their devices are read, and says which read could not refresh', () => {
	assert.deepStrictEqual(homeOf(modelOf(), Option.some(viewer)), {read: READY, stale: Option.none()})
	assert.deepStrictEqual(homeOf(modelOf({people: AsyncResult.initial()}), Option.some(viewer)).read, LOADING)
	assert.deepStrictEqual(homeOf(modelOf({devices: AsyncResult.initial()}), Option.some(viewer)).read, LOADING)
	const failed = modelOf({people: AsyncResult.failure(Cause.fail(unavailable))})
	assert.deepStrictEqual(homeOf(failed, Option.some(viewer)), {read: READY, stale: Option.some('Reconnecting…')})
	const stale = AsyncResult.failure(Cause.fail(unavailable), {previousSuccess: Option.some(AsyncResult.success([mac]))})
	assert.deepStrictEqual(
		homeOf(modelOf({sessions: stale}), Option.some(viewer)).stale,
		Option.some('Couldn’t refresh sessions')
	)
})

it('opens a link on its own waiting request, and says so once somebody answered it', () => {
	function opened(role: Role, id: UserId, requested: ListedPerson['requestedAt'] = Option.none()) {
		return Option.flatMap(
			linkedRequest(
				modelOf({
					people: AsyncResult.success([personOf(LENA, 'lena', role)]),
					route: GatewayRoute.Home({search: {request: Option.some(id), requested}})
				})
			),
			Struct.get('answered')
		)
	}
	assert.deepStrictEqual(opened('Waiting', LENA), Option.none())
	assert.deepStrictEqual(opened('Member', LENA), Option.some('lena already has access'))
	assert.deepStrictEqual(opened('Waiting', UserId.make('github:9')), Option.some('That request was already answered'))
	// They asked again since: an old link never leads to the newer request.
	assert.deepStrictEqual(opened('Waiting', LENA, Option.some(now)), Option.some('That request was already answered'))
})

it('answers only the request its button was drawn for', () => {
	const asked = Struct.assign(personOf(LENA, 'lena', 'Waiting'), {requestedAt: Option.some(hoursAgo(2))})
	const press = Schema.decodeSync(Answer)(answerId('approve', asked))
	assert.deepStrictEqual(press, {act: 'approve', at: asked.requestedAt, id: LENA})
	function answers(requestedAt: ListedPerson['requestedAt'], answer = press) {
		const people = AsyncResult.success([ListedPerson.make({...asked, requestedAt})])
		return Option.isSome(answerOf(modelOf({people}), answer))
	}
	assert.isTrue(answers(asked.requestedAt))
	// They asked again before the press arrived.
	assert.isFalse(answers(Option.some(now)))
	// A request kept from before times were recorded has none, nor does its button.
	const untimed = Schema.decodeSync(Answer)(
		answerId('deny', {id: LENA, requestedAt: Option.none(), since: Option.none()})
	)
	assert.isTrue(answers(Option.none(), untimed))
	assert.isFalse(answers(asked.requestedAt, untimed))
})

it('puts a failed revoke’s row back and stops offering it, whatever was revoked since', () => {
	const model = modelOf()
	const one = revoked(model, 'mac')
	const both = revoked(one, 'lena')
	const first = withoutFailed(both.deletions, one.deletions.attempts)
	assert.deepStrictEqual(ids({...model, deletions: first}), [keyId, 'phone', 'mac'])
	assert.isTrue(Option.isSome(offeredUndo(first)))
	assert.isTrue(Option.isNone(offeredUndo(withoutFailed(first, both.deletions.attempts))))
})

it('says whose browser may still be signed in, unless it is the viewer’s own', () => {
	const model = modelOf({
		people: AsyncResult.success([personOf(LENA, 'lena', 'Member'), personOf(viewer.id, viewer.name, 'Admin')])
	})
	const titles = pipe(
		listed(model),
		Array.filter(row => row.id === 'lena' || row.id === 'mac'),
		Array.map(row => refusedTitle(model, row))
	)
	assert.deepStrictEqual(
		Array.map(titles, title => [String.includes(title, 'lena'), String.includes(title, viewer.name)]),
		[
			[false, false],
			[true, false]
		]
	)
})

it('tells of every failed revoke at once, each by its own name', () => {
	const [first, second] = [
		{text: 'No answer.', title: 'The Anthropic key may still work'},
		{text: 'No answer.', title: 'Chrome on Mac may still be signed in'}
	] as const
	const model = modelOf()
	assert.deepStrictEqual(failureOf({...model, refused: [first]}), Option.some({...first, count: 1}))
	const both = Option.getOrThrow(failureOf({...model, refused: [first, second]}))
	assert.isTrue(Array.every([first, second], found => String.includes(both.text, found.title)))
	assert.strictEqual(both.count, 2)
	assert.isTrue(Option.isNone(failureOf(model)))
})
