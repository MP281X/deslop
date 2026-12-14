import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, HashSet, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {AuthError, AuthReason, SessionId, UserId} from '@deslop/runtime/shared/auth'

import {AuthRoute} from '#reads'

import {homeOf} from './screen.ts'

import {SignedAccount} from '#identity/contract.ts'
import {Writes} from '#identity/screen.ts'
import type {Role} from '#people/contract.ts'
import {ListedSession} from '#sessions/contract.ts'

const now = DateTime.makeUnsafe(40 * 24 * 3_600_000 + 30 * 60_000)

function session(id: string, browser: string, options: {readonly current?: boolean; readonly requests?: number} = {}) {
	return ListedSession.make({
		address: Option.some('10.0.0.1'),
		browser,
		current: options.current ?? false,
		denied: options.requests ?? 0,
		id: SessionId.make(id),
		lastActivityAt: (options.requests ?? 0) > 0 ? Option.some(DateTime.subtract(now, {hours: 3})) : Option.none(),
		requests: options.requests ?? 0
	})
}

function accountOf(role: Role) {
	return SignedAccount.make({
		admin: role === 'Admin',
		fullName: Option.none(),
		id: UserId.make('github:1'),
		name: 'viewer',
		role,
		signOut: false
	})
}

const viewer = accountOf('Member')

function modelOf(sessions: readonly ListedSession[]) {
	return {
		account: AsyncResult.success(Option.some(viewer)),
		admission: Option.none(),
		denying: Option.none(),
		endFailed: Option.none(),
		endPending: HashSet.empty(),
		ending: Option.none(),
		idleFailed: false,
		idleQuestion: Option.none(),
		people: AsyncResult.initial(),
		route: AuthRoute.Home({search: {}}),
		sessions: AsyncResult.success(sessions),
		signInError: Option.none(),
		writes: Writes.make({count: 0, feedback: 'success'})
	}
}

const phone = session('phone', 'iPhone Safari/604.1')

it('names only idle sessions and keeps the selected window and exact ids with the question', () => {
	const idle = Array.makeBy(10, index => session(`phone-${index}`, 'iPhone Safari/604.1'))
	const mac = session('mac', 'Macintosh Safari/604.1')
	const active = session('active', 'iPhone Safari/604.1', {requests: 1})
	const question = Option.getOrThrow(homeOf(modelOf([active, ...idle, mac]), now, Option.some(viewer)).idle)
	assert.strictEqual(
		question.description,
		'10 iPhone sessions and 1 Mac session with no requests in 24 h. The session active 3 h ago stays signed in.'
	)
	assert.strictEqual(question.action, 'End 11 sessions')
	assert.deepStrictEqual([...question.input.ids], Array.map([...idle, mac], Struct.get('id')))
	const current = session('current', 'Safari', {current: true})
	const single = homeOf(
		{...modelOf([current, mac]), route: AuthRoute.Home({search: {range: Option.some('10m')}})},
		now,
		Option.some(viewer)
	)
	assert.strictEqual(
		Option.getOrThrow(single.idle).description,
		'1 Mac session with no requests in 10 min. This browser stays signed in.'
	)
	assert.isTrue(Option.isNone(homeOf(modelOf([current]), now, Option.some(viewer)).idle))
})

it('draws each section once its own reads arrive, and says where one could not be read', () => {
	const waiting = homeOf({...modelOf([]), sessions: AsyncResult.initial()}, now, Option.some(viewer))
	assert.deepStrictEqual([waiting.read, waiting.paneReads.Session], [LOADING, LOADING])
	assert.deepStrictEqual(homeOf(modelOf([phone]), now, Option.some(viewer)).read, READY)
	const admin = accountOf('Admin')
	const home = homeOf(
		{
			...modelOf([phone]),
			account: AsyncResult.success(Option.some(admin)),
			people: AsyncResult.failure(
				Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})}))
			)
		},
		now,
		Option.some(admin)
	)
	const failed = PaneRead.Failed({message: 'Couldn’t load people', retry: true})
	assert.deepStrictEqual([home.read, home.paneReads.Person, home.paneReads.Session], [READY, failed, READY])
	assert.deepStrictEqual(home.stale, Option.some('Couldn’t load people'))
	// An admin can answer people before the first session snapshot arrives.
	const people = homeOf(
		{
			...modelOf([]),
			account: AsyncResult.success(Option.some(admin)),
			people: AsyncResult.success([]),
			sessions: AsyncResult.initial()
		},
		now,
		Option.some(admin)
	)
	assert.deepStrictEqual([people.read, people.paneReads.Person, people.paneReads.Session], [READY, READY, LOADING])
	assert.isTrue(Option.isNone(people.sessions))
	assert.isTrue(Option.isNone(people.stale))
})

it('keeps the rows of a read that failed to refresh and says the figures may be out of date', () => {
	const stale = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})),
		{previousSuccess: Option.some(AsyncResult.success([phone]))}
	)
	const home = homeOf({...modelOf([phone]), sessions: stale}, now, Option.some(viewer))
	assert.deepStrictEqual(home.read, READY)
	assert.deepStrictEqual(home.stale, Option.some('Couldn’t refresh sessions'))
	assert.isTrue(Option.isNone(home.idle))
	assert.isTrue(Option.isNone(homeOf(modelOf([phone]), now, Option.some(viewer)).stale))
})
