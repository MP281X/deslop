import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, HashSet, Option, Predicate, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {LOADING, PaneRead, READY} from '@deslop/components/panes'
import {AuthError, AuthReason, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {SignedAccount, ListedSession, SlotRequests} from '@deslop/runtime/shared/identity'
import type {Role} from '@deslop/runtime/shared/identity'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayRoute} from '#reads'

import {
	Pane,
	activitySession,
	closeOpened,
	closeRoute,
	homeOf,
	openPane,
	openRoute,
	paneOfRoute,
	requestBoard,
	sectionOfRoute,
	shownSections,
	sessionBars,
	totalOf
} from './screen.ts'

import {Writes} from '#identity/screen.ts'
import {Admission, AdmissionTarget} from '#people/screen.ts'
import {endable} from '#sessions/screen.ts'

const HOUR = 3_600_000
const MINUTE = 60_000
const now = DateTime.makeUnsafe(40 * 24 * HOUR + 30 * 60_000)

function session(id: string, browser: string, seenHoursAgo = 0) {
	return ListedSession.make({
		address: Option.some('10.0.0.1'),
		browser,
		createdAt: DateTime.makeUnsafe(DateTime.toEpochMillis(now) - seenHoursAgo * HOUR),
		current: false,
		id: SessionId.make(id),
		lastActivityAt: Option.none(),
		lastSeenAt: DateTime.makeUnsafe(DateTime.toEpochMillis(now) - seenHoursAgo * HOUR)
	})
}

function sent(id: string, hoursAgo: number, allowed: number, denied: number) {
	return SlotRequests.make({
		allowed,
		at: DateTime.makeUnsafe(DateTime.toEpochMillis(now) - (DateTime.toEpochMillis(now) % HOUR) - hoursAgo * HOUR),
		denied,
		session: SessionId.make(id)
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

function modelOf(sessions: readonly ListedSession[], requests: AsyncResult.AsyncResult<readonly SlotRequests[]>) {
	return {
		account: AsyncResult.success(Option.some(viewer)),
		admission: Option.none(),
		answered: [],
		asking: Option.none(),
		endFailed: Option.none(),
		endPending: HashSet.empty(),
		ending: Option.none(),
		expanded: Option.none(),
		keyBusy: false,
		keyDraft: Option.none(),
		keyError: Option.none(),
		keyVersion: 0,
		keys: AsyncResult.initial(),
		people: AsyncResult.initial(),
		replacing: Option.none(),
		requests,
		route: GatewayRoute.Home({search: {}}),
		sessions: AsyncResult.success(sessions),
		signInError: Option.none(),
		usage: AsyncResult.initial(),
		writes: Writes.make({count: 0, feedback: 'success'})
	}
}

// What the home draws from these sessions and requests, as a signed-in person's screen.
function boardOf(
	sessions: readonly ListedSession[],
	requests: readonly SlotRequests[],
	range: TimeFrame,
	at: DateTime.Utc
) {
	return Option.getOrThrow(
		requestBoard(modelOf(sessions, AsyncResult.success(requests)), at, Option.some(viewer), range)
	)
}

const phone = session('phone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7) Safari/604.1')
const mac = session('mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0')

it('puts each hour in its slot, the current hour last, and leaves hours without requests at zero', () => {
	const board = boardOf([phone], [sent('phone', 0, 4, 0), sent('phone', 2, 1, 1)], '24h', now)
	assert.strictEqual(board.slots, 24)
	assert.deepStrictEqual(board.moments[23], {allowed: 4, denied: 0})
	assert.deepStrictEqual(board.moments[21], {allowed: 1, denied: 1})
	assert.deepStrictEqual(board.moments[22], {allowed: 0, denied: 0})
})

it('groups the hours of a longer range into slots of a few hours, and drops requests older than the range', () => {
	const board = boardOf(
		[phone],
		[sent('phone', 0, 2, 0), sent('phone', 1, 3, 0), sent('phone', 24 * 8, 9, 0)],
		'7d',
		now
	)
	assert.strictEqual(board.slots, 56)
	assert.strictEqual(
		totalOf(
			Array.reduce(board.moments, {allowed: 0, denied: 0}, (sum, moment) => ({
				allowed: sum.allowed + moment.allowed,
				denied: sum.denied + moment.denied
			}))
		),
		5
	)
})

function minuteSent(id: string, minutesAgo: number, allowed: number) {
	return SlotRequests.make({
		allowed,
		at: DateTime.makeUnsafe(DateTime.toEpochMillis(now) - (DateTime.toEpochMillis(now) % MINUTE) - minutesAgo * MINUTE),
		denied: 0,
		session: SessionId.make(id)
	})
}

it('draws one slot per minute over the last hour and ten over the last ten minutes', () => {
	const hour = boardOf(
		[phone],
		[minuteSent('phone', 0, 4), minuteSent('phone', 59, 2), minuteSent('phone', 60, 9)],
		'1h',
		now
	)
	assert.strictEqual(hour.slots, 60)
	assert.deepStrictEqual(hour.moments[59], {allowed: 4, denied: 0})
	assert.deepStrictEqual(hour.moments[0], {allowed: 2, denied: 0})
	const ten = boardOf([phone], [minuteSent('phone', 3, 7), minuteSent('phone', 10, 9)], '10m', now)
	assert.strictEqual(ten.slots, 10)
	assert.deepStrictEqual(ten.moments[6], {allowed: 7, denied: 0})
})

it('splits the requests by session and device, and ignores sessions that are gone', () => {
	const board = boardOf(
		[phone, mac],
		[sent('phone', 3, 5, 0), sent('mac', 3, 2, 3), sent('mac', 1, 1, 0), sent('gone', 1, 99, 0)],
		'24h',
		now
	)
	assert.deepStrictEqual(
		Array.map(board.rows, row => [row.device, row.counts[20]?.allowed]),
		[
			['iPhone', 5],
			['Mac', 2]
		]
	)
	assert.deepStrictEqual(board.moments[20], {allowed: 7, denied: 3})
})

it('preserves the server’s most-recent-activity order across ranges and keeps lease days', () => {
	const phoneAgent = 'Mozilla/5.0 (iPhone) Safari/604.1'
	const board = boardOf(
		[session('fresh', phoneAgent, 1), session('busy', phoneAgent, 72), session('old', phoneAgent, 649)],
		[sent('busy', 2, 1, 0)],
		'24h',
		now
	)
	assert.deepStrictEqual(
		Array.map(board.rows, row => [row.id, row.hasRequests, row.daysLeft]),
		[
			['fresh', false, 30],
			['busy', true, 27],
			['old', false, 3]
		]
	)
	assert.strictEqual(
		DateTime.toEpochMillis(board.rows[0]?.endsAt ?? now),
		DateTime.toEpochMillis(now) - HOUR + 30 * 24 * HOUR
	)
})

it('distinguishes a known sign-in from recorded requests, and a quiet browser from a busy one', () => {
	const [legacy, quiet] = Option.getOrThrow(
		homeOf(
			modelOf(
				[session('legacy', 'Safari', 480), phone, mac],
				AsyncResult.success([minuteSent('phone', 17, 1), sent('mac', 0, 4000, 0)])
			),
			now,
			Option.some(viewer)
		).board
	).rows
	if (Predicate.isUndefined(legacy) || Predicate.isUndefined(quiet)) return assert.fail('Expected sessions')
	assert.strictEqual(legacy.time.label, 'Signed in')
	assert.strictEqual(legacy.time.short, '20 d ago')
	assert.strictEqual(legacy.time.spoken, 'Signed in 20 d ago')
	assert.isFalse(legacy.hasRequests)
	assert.isTrue(quiet.hasRequests)
	assert.isAbove(sessionBars(quiet, 'green', 'red').up[0]?.y ?? 0, 0.9)
})

it('draws each section once its own reads arrive, and says where one could not be read', () => {
	const waiting = homeOf(modelOf([phone], AsyncResult.initial()), now, Option.some(viewer))
	assert.deepStrictEqual(waiting.sectionReads.sessions, READY)
	assert.deepStrictEqual(
		homeOf(modelOf([phone], AsyncResult.success([])), now, Option.some(viewer)).sectionReads.sessions,
		READY
	)
	const admin = accountOf('Admin')
	const home = homeOf(
		{
			...modelOf([phone], AsyncResult.success([])),
			account: AsyncResult.success(Option.some(admin)),
			people: AsyncResult.failure(
				Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})}))
			)
		},
		now,
		Option.some(admin)
	)
	const failed = PaneRead.Failed({message: 'Reconnecting…'})
	assert.deepStrictEqual([home.sectionReads.people, home.sectionReads.sessions], [failed, READY])
	assert.deepStrictEqual(home.stale, Option.none())
	// An admin's people draw while the sessions and their requests are still on their way, with no board of zeroes.
	const people = homeOf(
		{
			...modelOf([phone], AsyncResult.initial()),
			account: AsyncResult.success(Option.some(admin)),
			people: AsyncResult.success([]),
			sessions: AsyncResult.initial()
		},
		now,
		Option.some(admin)
	)
	assert.deepStrictEqual([people.sectionReads.people, people.sectionReads.sessions], [READY, LOADING])
	assert.isTrue(Option.isNone(people.board))
	assert.isTrue(Option.isNone(people.stale))
})

it('keeps the rows of a read that failed to refresh and says the figures may be out of date', () => {
	const stale = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})),
		{previousSuccess: Option.some(AsyncResult.success([sent('phone', 1, 25, 0)]))}
	)
	const home = homeOf(
		{...modelOf([phone], AsyncResult.success([])), expanded: Option.some(phone.id), requests: stale},
		now,
		Option.some(viewer)
	)
	assert.deepStrictEqual(home.sectionReads.sessions, READY)
	assert.deepStrictEqual(home.stale, Option.some('Couldn’t refresh requests'))
	assert.isFalse(Option.getOrThrow(home.activity).chart)
	assert.isTrue(Option.isNone(homeOf(modelOf([phone], AsyncResult.success([])), now, Option.some(viewer)).stale))
})

it('keeps People for admins, including notifications, and opens keys for members', () => {
	assert.deepStrictEqual(Array.map(shownSections({admin: true}), Struct.get('id')), [
		'sessions',
		'people',
		'keys',
		'usage'
	])
	assert.deepStrictEqual(Array.map(shownSections({admin: false}), Struct.get('id')), ['sessions', 'keys', 'usage'])
	const notification = Option.getOrThrow(GatewayRoute.parse('/?section=people'))
	assert.strictEqual(sectionOfRoute(notification, {admin: true}), 'people')
	assert.strictEqual(sectionOfRoute(notification, {admin: false}), 'sessions')
	assert.strictEqual(
		sectionOfRoute(GatewayRoute.Home({search: {section: Option.some('keys')}}), {admin: false}),
		'keys'
	)
})

it('keeps host and IP rows without inventing counts when activity is unavailable', () => {
	const named = ListedSession.make(Struct.assign(phone, {host: Option.some('phone')}))
	const unavailable = AsyncResult.failure<readonly SlotRequests[], AuthError>(
		Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})}))
	)
	const home = homeOf(
		{...modelOf([named, mac], AsyncResult.initial()), requests: unavailable},
		now,
		Option.some(viewer)
	)
	const board = Option.getOrThrow(home.board)
	assert.deepStrictEqual(home.sectionReads.sessions, READY)
	assert.isFalse(board.hasActivity)
	assert.deepStrictEqual(
		Array.map(board.rows, row => [row.endpoint, row.counts]),
		[
			['phone', []],
			['10.0.0.1', []]
		]
	)
})

it('allows ending only a live session that is neither current nor pending', () => {
	const current = ListedSession.make(Struct.assign(phone, {current: true}))
	const sessions = AsyncResult.success([current, mac])
	const board = boardOf([current, mac], [], '24h', now)
	assert.strictEqual(board.rows[0]?.title, 'This iPhone')
	assert.strictEqual(board.rows[0]?.subtitle, 'Safari · Here')
	assert.strictEqual(board.rows[1]?.title, 'Mac')
	assert.isTrue(Option.isNone(endable(sessions, HashSet.empty(), current.id)))
	assert.isTrue(Option.isNone(endable(sessions, HashSet.make(mac.id), mac.id)))
	assert.deepStrictEqual(endable(sessions, HashSet.empty(), mac.id), Option.some(mac))
})

it('only reports a chart for the expanded session with recorded activity', () => {
	const model = modelOf([phone, mac], AsyncResult.success([sent('phone', 12, 4, 1)]))
	function home(expanded: Option.Option<SessionId>) {
		return homeOf({...model, expanded}, now, Option.some(viewer))
	}
	assert.isTrue(Option.isNone(home(Option.none()).activity))
	assert.isFalse(Option.getOrThrow(home(Option.some(mac.id)).activity).chart)
	assert.isTrue(Option.getOrThrow(home(Option.some(phone.id)).activity).chart)
})

it('draws the activity of the session open beside the list, and an expanded one first', () => {
	const model = modelOf([phone, mac], AsyncResult.success([sent('phone', 12, 4, 1)]))
	const open = GatewayRoute.Home({search: {session: Option.some(phone.id)}})
	assert.deepStrictEqual(activitySession({...model, route: open}), Option.some(phone.id))
	assert.isTrue(Option.getOrThrow(homeOf({...model, route: open}, now, Option.some(viewer)).activity).chart)
	assert.deepStrictEqual(activitySession({...model, expanded: Option.some(mac.id), route: open}), Option.some(mac.id))
	const person = GatewayRoute.Home({search: {person: Option.some(UserId.make('github:2'))}})
	assert.isTrue(Option.isNone(activitySession({...model, route: person})))
})

it('opens an item beside the list it was chosen from, and closes back to that list', () => {
	const landing = GatewayRoute.Home({search: {}})
	const waiting = Pane.cases.Person.make({id: UserId.make('github:2')})
	const fromLanding = openRoute(landing, waiting, {admin: true})
	assert.strictEqual(GatewayRoute.print(fromLanding), '/?person=github%3A2&section=sessions')
	assert.strictEqual(sectionOfRoute(fromLanding, {admin: true}), 'sessions')
	assert.strictEqual(GatewayRoute.print(closeRoute(fromLanding, {admin: true})), '/')
	const people = GatewayRoute.Home({search: {section: Option.some('people')}})
	const fromPeople = openRoute(people, waiting, {admin: true})
	assert.strictEqual(GatewayRoute.print(fromPeople), '/?person=github%3A2&section=people')
	assert.strictEqual(GatewayRoute.print(closeRoute(fromPeople, {admin: true})), '/?section=people')
	const linked = GatewayRoute.Home({search: {key: Option.some('openai')}})
	assert.strictEqual(GatewayRoute.print(closeRoute(linked, {admin: false})), '/?section=keys')
	const personLink = GatewayRoute.Home({search: {person: Option.some(UserId.make('github:2'))}})
	assert.strictEqual(GatewayRoute.print(closeRoute(personLink, {admin: true})), '/?section=people')
	assert.strictEqual(GatewayRoute.print(closeRoute(personLink, {admin: false})), '/')
	const key = openRoute(fromPeople, Pane.cases.Key.make({provider: 'openai'}), {admin: true})
	assert.deepStrictEqual(paneOfRoute(key), Option.some(Pane.cases.Key.make({provider: 'openai'})))
	assert.strictEqual(
		GatewayRoute.print(openRoute(landing, Pane.cases.Session.make({id: mac.id}), {admin: true})),
		'/?session=mac'
	)
	assert.strictEqual(sectionOfRoute(Option.getOrThrow(GatewayRoute.parse('/?key=openai')), {admin: false}), 'keys')
})

it('takes a session whose end is on its way off the board at once', () => {
	const model = {...modelOf([phone, mac], AsyncResult.success([])), endPending: HashSet.make(mac.id)}
	const board = Option.getOrThrow(requestBoard(model, now, Option.some(viewer), '24h'))
	assert.deepStrictEqual(Array.map(board.rows, Struct.get('id')), [phone.id])
})

it('closes the open detail when a write takes its item off the list, and leaves another open item alone', () => {
	const open = GatewayRoute.Home({search: {session: Option.some(mac.id)}})
	assert.strictEqual(closeOpened(open, Pane.cases.Session.make({id: mac.id}), {admin: false}).length, 1)
	assert.strictEqual(closeOpened(open, Pane.cases.Session.make({id: phone.id}), {admin: false}).length, 0)
	assert.strictEqual(
		closeOpened(GatewayRoute.Home({search: {}}), Pane.cases.Session.make({id: mac.id}), {admin: false}).length,
		0
	)
})

it('closes the open item with its row as a write takes it off the list, before the route follows', () => {
	const person = UserId.make('github:2')
	const base = modelOf([phone, mac], AsyncResult.success([]))
	const onSession = {...base, route: GatewayRoute.Home({search: {session: Option.some(mac.id)}})}
	const onPerson = {...base, route: GatewayRoute.Home({search: {person: Option.some(person)}})}
	const deny = AdmissionTarget.make({act: 'deny', id: person})
	assert.deepStrictEqual(
		[
			openPane(onSession),
			openPane({...onSession, endPending: HashSet.make(mac.id)}),
			openPane({...onSession, endPending: HashSet.make(phone.id)}),
			openPane({...onPerson, admission: Option.some(Admission.sent(deny))}),
			openPane({...onPerson, answered: [AdmissionTarget.make({act: 'remove', id: person})]}),
			openPane({
				...onPerson,
				admission: Option.some(Admission.sent(AdmissionTarget.make({act: 'approve', id: person})))
			}),
			openPane({...onPerson, admission: Option.some(Admission.settled(Admission.sent(deny), Option.some('Refused')))})
		],
		[
			Option.some(Pane.cases.Session.make({id: mac.id})),
			Option.none(),
			Option.some(Pane.cases.Session.make({id: mac.id})),
			Option.none(),
			Option.none(),
			Option.some(Pane.cases.Person.make({id: person})),
			Option.some(Pane.cases.Person.make({id: person}))
		]
	)
})

it('says the requests could not refresh for a session open beside the list as for one expanded in place', () => {
	const stale = AsyncResult.failure(
		Cause.fail(AuthError.make({message: 'Unavailable', reason: AuthReason.cases.Unavailable.make({})})),
		{previousSuccess: Option.some(AsyncResult.success([sent('phone', 1, 25, 0)]))}
	)
	const open = GatewayRoute.Home({search: {session: Option.some(phone.id)}})
	const home = homeOf(
		{...modelOf([phone], AsyncResult.success([])), requests: stale, route: open},
		now,
		Option.some(viewer)
	)
	assert.deepStrictEqual(home.stale, Option.some('Couldn’t refresh requests'))
})
