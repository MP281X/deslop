import {geteuid} from 'node:process'

import {NodeCrypto, NodeServices} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	Array,
	ConfigProvider,
	Context,
	Effect,
	Layer,
	Number,
	Option,
	Predicate,
	Redacted,
	Ref,
	Result,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Headers} from 'effect/http'
import {ChildProcess, ChildProcessSpawner} from 'effect/process'
import {TestClock} from 'effect/testing'

import {Origins, originsOn} from '@deslop/runtime/server/origins'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {
	AuthError,
	CLIENT_HEADER,
	ENDED,
	GUEST_COOKIE,
	IdentifyRequest,
	Member,
	SESSION_COOKIE,
	UserId,
	asAuthError
} from '@deslop/runtime/shared/auth'

import {Identity} from './server.ts'

import {Guests} from '#guests/server.ts'
import {browserMark} from '#impersonations/contract.ts'
import {Impersonations} from '#impersonations/server.ts'
import {Machine} from '#machine/server.ts'
import {adminOf} from '#people/admin.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'
import {StatusJson, WhoisJson} from '#tailnet/contract.ts'
import type {Status} from '#tailnet/contract.ts'
import {Tailnet} from '#tailnet/server.ts'

// Two Tailscale accounts whose ids differ only past 2^53, as `tailscale` writes them.
const OWN = '9007199254740993'
const ELSE = '9007199254740992'
const GUEST = ['guest']

const OWNER = UserId.make('github:1')
const PROFILES = {
	[ELSE]: `{"DisplayName": "Else", "ID": ${ELSE}, "LoginName": "else@example.com"}`,
	[OWN]: `{"DisplayName": "Owner", "ID": ${OWN}, "LoginName": "owner-login@github"}`
}
// What `tailscale whois` says of each device, by its address.
const DEVICES: Readonly<Record<string, string>> = {
	'100.64.0.1': `{"Node": {"User": ${OWN}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.2': `{"Node": {"User": ${ELSE}}, "UserProfile": ${PROFILES[ELSE]}}`,
	'100.64.0.3': `{"Node": {"User": ${OWN}, "Tags": ["tag:server"]}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.4': `{"Node": {"User": ${OWN}, "Sharer": ${ELSE}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.5': `{"Node": {"User": ${OWN}, "Hostinfo": {"ShareeNode": true}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.6': `{"Node": {"User": ${OWN}}, "UserProfile": ${PROFILES[ELSE]}}`,
	'100.64.0.7': `{"Node": {"User": ${OWN}, "StableID": "phone", "Hostinfo": {"OS": "iOS"}}, "UserProfile": ${PROFILES[OWN]}}`,
	'100.64.0.8': `{"Node": {"User": ${OWN}, "StableID": "mac", "Hostinfo": {"OS": "macOS"}}, "UserProfile": ${PROFILES[OWN]}}`
}

// One database, as the Gateway that lets `admins` in reads it.
function layerSessions(admins: string) {
	return Layer.provideMerge(
		Sessions.layer,
		Layer.merge(
			ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: admins})),
			Layer.succeed(Origins, originsOn('example.test', 'gateway'))
		)
	)
}

const outage = AuthError.make({message: 'tailscaled is not running', reason: 'Unavailable'})

// What `tailscale status` says of this machine, with whatever else it says of it.
function statusOf(more: string) {
	return asAuthError('Cannot read the tailnet owner')(
		Schema.decodeEffect(StatusJson)(
			`{"Self": {"UserID": ${OWN}${more}}, "User": {"${ELSE}": ${PROFILES[ELSE]}, "${OWN}": ${PROFILES[OWN]}}}`
		)
	)
}

const login = `/user.slice/user-${geteuid?.()}.slice`
// What `ss` says of whoever holds each port here: an agent, and an app that fetches a link of ours.
const HOLDERS: Readonly<Record<string, string>> = {
	40_001: `ESTAB 0 0 127.0.0.1:40001 127.0.0.1:443 cgroup:${login}/user@1000.service/app.slice/agent-1.scope`,
	40_002: `ESTAB 0 0 127.0.0.1:40002 127.0.0.1:443 cgroup:${login}/user@1000.service/deslop.slice/deslop-stash.service`
}
const layerMachine = Layer.effect(Machine, Machine.make(Redacted.make('key'))).pipe(
	Layer.provide(
		Layer.effect(
			ChildProcessSpawner.ChildProcessSpawner,
			Effect.map(ChildProcessSpawner.ChildProcessSpawner, real =>
				ChildProcessSpawner.make(command => {
					const port = pipe(
						Array.last(ChildProcess.isStandardCommand(command) ? command.args : []),
						Option.filter(Predicate.isString),
						Option.flatMap(String.match(/\]:(?<port>\d+) and/u)),
						Option.getOrThrow
					).groups?.['port']
					const [name, said] = port === '40009' ? ['false', ''] : ['echo', HOLDERS[port ?? ''] ?? '']
					return real.spawn(ChildProcess.make(name, [said], {forceKillAfter: '1 second'}))
				})
			)
		)
	),
	Layer.provide(NodeServices.layer)
)

function layerIdentity(status: Effect.Effect<Status, AuthError>) {
	return Identity.layer.pipe(
		Layer.provideMerge(People.layer),
		Layer.provideMerge(Impersonations.layer),
		Layer.provideMerge(Layer.mergeAll(Guests.layer, layerMachine)),
		Layer.provideMerge(layerSessions('1')),
		Layer.provide(
			Layer.succeed(Tailnet, {
				status,
				whois: Effect.fn('Tailnet.whois')(function* (address: string) {
					const answer = DEVICES[address]
					if (Predicate.isUndefined(answer)) return yield* outage
					return yield* asAuthError('Cannot identify the tailnet caller')(Schema.decodeEffect(WhoisJson)(answer))
				})
			})
		)
	)
}

const store = Layer.merge(layerMemoryStore, NodeCrypto.layer)
const APP = Headers.fromInput({authorization: 'Bearer key', [CLIENT_HEADER]: '127.0.0.1'})
const proof = Machine.use(machine => machine.app(APP, 'Only this machine'))
const browser = {
	address: Option.none(),
	browser: 'Safari',
	mark: Option.none(),
	name: 'owner-login',
	unclaimed: false,
	userId: OWNER
}
const LENA = UserId.make('github:7')

// The Gateway that let someone else in, on the same database.
const before = layerSessions('2').pipe(Layer.fresh, Layer.build, Effect.map(Context.get(Sessions)))

type AskingOptions = {
	readonly address?: string
	readonly app?: string
	readonly guest?: string
	readonly port?: string
	readonly session?: string
}

function requestOf(caller: AskingOptions) {
	return IdentifyRequest.make({
		address: Option.fromUndefinedOr(caller.address),
		app: caller.app ?? 'stash',
		guest: Option.map(Option.fromUndefinedOr(caller.guest), Redacted.make<string>),
		port: Option.fromUndefinedOr(caller.port),
		purpose: 'use',
		session: Option.map(Option.fromUndefinedOr(caller.session), Redacted.make<string>)
	})
}

// Who an app is told is asking, or why nobody is.
const named = Effect.fnUntraced(function* (caller: AskingOptions) {
	return Result.match(yield* Effect.result((yield* Identity).resolve(yield* proof, requestOf(caller))), {
		onFailure: error => [error.reason, error.message],
		onSuccess: found => {
			// Nobody but the owner is ever said to be.
			assert.strictEqual(
				found.owner,
				Option.exists(found.account, account => account.id === OWNER)
			)
			return [
				found.kind,
				...Option.match(found.account, {
					onNone: () => [],
					onSome: account => [account.id, account.name, account.signOut]
				})
			]
		}
	})
})

it.layer(Layer.provideMerge(layerIdentity(statusOf('')), store))(test => {
	test.effect(
		'names the admin by their session, their own untagged device and this machine, and nobody else at all',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			// Someone let in before is still signed in, in the same database, when this Gateway starts.
			const theirs = yield* (yield* before).create({...browser, name: 'former-login', userId: UserId.make('github:2')})

			assert.deepStrictEqual(yield* named({session: yield* sessions.create(browser)}), [
				'admin',
				OWNER,
				'owner-login',
				true
			])
			assert.deepStrictEqual(yield* named({address: '100.64.0.1'}), ['admin', OWNER, 'owner-login', false])
			assert.deepStrictEqual(yield* named({address: '127.0.0.1', port: '40001'}), [
				'admin',
				OWNER,
				'owner-login',
				false
			])
			// Its address says nothing: an app on it that fetches a link, a call without a port and a connection that is gone.
			assert.deepStrictEqual(yield* named({address: '127.0.0.1', port: '40002'}), GUEST)
			assert.deepStrictEqual(yield* named({address: '127.0.0.1'}), GUEST)
			assert.deepStrictEqual(yield* named({address: '127.0.0.1', port: '40003'}), GUEST)
			assert.strictEqual((yield* named({address: '127.0.0.1', port: '40009'}))[0], 'Unavailable')
			// Nor does a port of another machine.
			assert.deepStrictEqual(yield* named({address: '203.0.113.4', port: '40001'}), GUEST)

			assert.deepStrictEqual(yield* named({session: theirs}), GUEST)
			// Not even from the owner's own device: the browser says who it is.
			assert.deepStrictEqual(yield* named({address: '100.64.0.1', session: theirs}), GUEST)
			// Another account of the tailnet, a tagged device, one shared in, one it is shared with, and a profile that is not the device's.
			for (const address of ['100.64.0.2', '100.64.0.3', '100.64.0.4', '100.64.0.5', '100.64.0.6']) {
				assert.deepStrictEqual(yield* named({address}), GUEST, address)
			}
			assert.deepStrictEqual(yield* named({address: '203.0.113.4'}), GUEST)
			assert.deepStrictEqual(yield* named({session: 'made up'}), GUEST)
			assert.deepStrictEqual(yield* named({}), GUEST)
			// Tailscale that does not answer names nobody, and says so rather than asking for a sign-in.
			assert.strictEqual((yield* named({address: '100.64.0.9'}))[0], 'Unavailable')
		})
	)

	test.effect(
		'believes only the address the runtime derived, never what a caller says of itself',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const forged = Headers.fromInput({
				'tailscale-user-login': 'owner-login@github',
				'x-deslop-on-behalf-of': OWNER,
				'x-forwarded-for': '100.64.0.1',
				'x-real-ip': '127.0.0.1'
			})
			assert.strictEqual((yield* identity.caller(forged, 'use')).kind, 'guest')
			assert.strictEqual((yield* identity.caller(APP, 'use')).kind, 'admin')
			// The key of an app counts on this machine alone, and no other key does.
			for (const said of [{[CLIENT_HEADER]: '203.0.113.4'}, {authorization: 'Bearer kez'}, {authorization: ''}]) {
				assert.strictEqual((yield* identity.caller(Headers.setAll(APP, said), 'use')).kind, 'guest')
			}
			const cookie = Headers.fromInput({cookie: `${SESSION_COOKIE}=${yield* (yield* Sessions).create(browser)}`})
			assert.strictEqual((yield* identity.caller(cookie, 'use')).kind, 'admin')
		})
	)
})

it.layer(Layer.provideMerge(layerIdentity(statusOf('')), store))(test => {
	test.effect(
		'says of someone who signed in what the admin decided, at once, and nothing of the admin’s own device',
		Effect.fnUntraced(function* () {
			const sessions = yield* Sessions
			const people = yield* People
			const admin = yield* adminOf(Member.make({id: OWNER, kind: 'admin', name: 'owner-login'}))
			const lena = {
				address: Option.none(),
				browser: 'Safari',
				mark: Option.none(),
				name: 'lena',
				unclaimed: false,
				userId: LENA
			}
			// A session of somebody who never asked names nobody.
			assert.deepStrictEqual(yield* named({session: yield* sessions.create(lena)}), GUEST)
			yield* people.ask({id: LENA, name: 'lena', networks: ['203.0.113.4']})
			const session = yield* sessions.create(lena)
			// Not even from the admin's own device: the browser says who it is.
			assert.deepStrictEqual(yield* named({address: '100.64.0.1', session}), ['waiting', LENA, 'lena', true])
			yield* people.decide(admin, LENA, 'approve')
			// Approved, she is nothing yet where the owner gives apps, and only approved in the owner's own, whatever she is elsewhere.
			assert.deepStrictEqual(yield* named({session}), ['guest', LENA, 'lena', true])
			yield* people.give(admin, LENA, 'stash', Option.some('use'))
			assert.deepStrictEqual(yield* named({session}), ['user', LENA, 'lena', true])
			yield* people.give(admin, LENA, 'stash', Option.some('admin'))
			assert.deepStrictEqual(yield* named({session}), ['admin', LENA, 'lena', true])
			assert.deepStrictEqual(yield* named({app: 'trips', session}), ['guest', LENA, 'lena', true])
			for (const app of ['deploy', 'gateway', 'scope']) {
				assert.deepStrictEqual(yield* named({app, session}), ['user', LENA, 'lena', true], app)
			}
			const cookie = Headers.fromInput({cookie: `${SESSION_COOKIE}=${session}`})
			assert.strictEqual((yield* (yield* Identity).caller(cookie, 'use')).kind, 'user')
			yield* people.decide(admin, LENA, 'remove')
			assert.deepStrictEqual(yield* named({session}), GUEST)
			yield* people.ask({id: LENA, name: 'lena', networks: ['203.0.113.4']})
			yield* people.decide(admin, LENA, 'refuse')
			assert.deepStrictEqual(yield* named({session: yield* sessions.create(lena)}), GUEST)
		})
	)

	test.effect(
		'a guest is one browser, somebody else in each app, and only by a cookie Gateway made',
		Effect.fnUntraced(function* () {
			const guests = yield* Guests
			const [first, second] = [yield* guests.invite, yield* guests.invite]
			const id = Option.getOrThrow(yield* guests.idOf('signal', first))
			assert.deepStrictEqual(yield* guests.idOf('signal', first), Option.some(id))
			assert.notDeepEqual(yield* guests.idOf('signal', second), Option.some(id))
			assert.notDeepEqual(yield* guests.idOf('portfolio', first), Option.some(id))
			assert.isFalse(String.includes(first, id))
			// The first one's name with the second one's signature, and what an app knows of the first.
			const [name] = String.split(first, '.')
			const tag = String.split(second, '.')[1]
			for (const forged of [`${name}.${tag}`, `${id}.${tag}`, `${name}.`, name, id, '.', '']) {
				assert.isTrue(Option.isNone(yield* guests.idOf('signal', forged)), forged)
			}
		})
	)
})

const ADA = UserId.make('github:8')
const AS_ADA = ['user', ADA, 'ada', true]
const AS_OWNER = ['admin', OWNER, 'owner-login', true]

it.layer(Layer.provideMerge(layerIdentity(statusOf('')), store))(test =>
	test.effect(
		'the owner’s device is somebody else in every app at once, no other device is, and no agent or app of theirs',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const sessions = yield* Sessions
			const impersonations = yield* Impersonations
			const invite = (yield* Guests).invite
			const admin = yield* adminOf(Member.make({id: OWNER, kind: 'admin', name: 'owner-login'}))
			yield* people.ask({id: ADA, name: 'ada', networks: ['203.0.113.4']})
			const [cookie, other] = [yield* invite, yield* invite]
			const markOf = (yield* Guests).nameOf
			function signIn(from: string) {
				return Effect.flatMap(markOf(from), mark => sessions.create({...browser, mark: Option.map(mark, browserMark)}))
			}
			// A browser, two iPhone apps signed in through it, and another device's browser and app.
			const safari = {guest: cookie, session: yield* signIn(cookie)}
			const [stash, trips] = [{session: yield* signIn(cookie)}, {app: 'trips', session: yield* signIn(cookie)}]
			const [elsewhere, far] = [{guest: other, session: yield* signIn(other)}, {session: yield* signIn(other)}]

			// Nobody is seen as before they are approved.
			yield* Effect.flip(impersonations.start(admin, Option.some(ADA), requestOf(safari)))
			assert.deepStrictEqual(yield* named(safari), AS_OWNER)
			yield* people.decide(admin, ADA, 'approve')
			yield* people.give(admin, ADA, 'stash', Option.some('use'))
			yield* impersonations.start(admin, Option.some(ADA), requestOf(safari))
			assert.deepStrictEqual(yield* named(safari), AS_ADA)
			assert.deepStrictEqual(yield* named(stash), AS_ADA)
			// Where she is nothing, so is this device, and the owner's own apps are no exception.
			assert.deepStrictEqual(yield* named(trips), ['guest', ADA, 'ada', true])
			assert.strictEqual((yield* named({...safari, app: 'deploy'}))[0], 'user')
			yield* people.give(admin, ADA, 'stash', Option.some('admin'))
			assert.strictEqual((yield* named(stash))[0], 'admin')
			yield* people.give(admin, ADA, 'stash', Option.some('use'))
			// Gateway itself still has its owner.
			const own = Headers.fromInput({cookie: `${SESSION_COOKIE}=${safari.session}; ${GUEST_COOKIE}=${cookie}`})
			assert.deepStrictEqual((yield* (yield* Identity).caller(own, 'use')).kind, 'admin')

			for (const device of [elsewhere, far]) assert.deepStrictEqual(yield* named(device), AS_OWNER)
			// Agents and commands, here and on a Mac, and an app in its own name.
			for (const caller of [{address: '127.0.0.1', port: '40001'}, {address: '100.64.0.8'}]) {
				assert.deepStrictEqual((yield* named(caller))[0], 'admin')
			}
			assert.strictEqual((yield* (yield* Identity).caller(APP, 'use')).kind, 'admin')

			// Once its browser is seen on the tailnet, the phone's apps that come in by that alone are her too, and say there is no sign-in to end.
			assert.strictEqual((yield* named({address: '100.64.0.7'}))[0], 'admin')
			yield* named({...safari, address: '100.64.0.7'})
			assert.deepStrictEqual(yield* named({address: '100.64.0.7'}), ['user', ADA, 'ada', false])

			// A guest in her place, then nobody: one tap anywhere on the device ends it everywhere.
			yield* impersonations.start(admin, Option.none(), requestOf(stash))
			for (const device of [safari, stash, trips, {address: '100.64.0.7'}]) {
				assert.deepStrictEqual(yield* named(device), GUEST)
			}
			yield* impersonations.end(admin, requestOf({address: '100.64.0.7'}))
			for (const device of [safari, stash, trips]) assert.deepStrictEqual(yield* named(device), AS_OWNER)
			assert.deepStrictEqual(
				Array.map(yield* impersonations.latest(admin), time => [time.person, Option.isSome(time.endedAt)]),
				[
					[Option.some(ADA), true],
					[Option.none(), true]
				]
			)
		})
	)
)

it.layer(Layer.provideMerge(layerIdentity(statusOf('')), store))(test =>
	test.effect(
		'an hour, a removal and a session that is not the owner’s all leave nobody as somebody else, and apps are told',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const sessions = yield* Sessions
			const impersonations = yield* Impersonations
			const admin = yield* adminOf(Member.make({id: OWNER, kind: 'admin', name: 'owner-login'}))
			for (const person of [
				{id: ADA, name: 'ada'},
				{id: LENA, name: 'lena'}
			]) {
				yield* people.ask({...person, networks: ['203.0.113.4']})
				yield* people.decide(admin, person.id, 'approve')
				yield* people.give(admin, person.id, 'stash', Option.some('use'))
			}
			const told = yield* Ref.make(0)
			yield* sessions.changes(yield* proof).pipe(
				Stream.filter(said => said === ENDED),
				Stream.runForEach(() => Ref.update(told, Number.increment)),
				Effect.forkScoped
			)
			yield* TestClock.adjust('1 second')
			const cookie = yield* (yield* Guests).invite
			const phone = {guest: cookie, session: yield* sessions.create(browser)}
			yield* impersonations.start(admin, Option.some(ADA), requestOf(phone))
			yield* TestClock.adjust('1 second')
			const begun = yield* Ref.get(told)
			yield* TestClock.adjust('59 minutes')
			assert.deepStrictEqual(yield* named(phone), AS_ADA)
			yield* TestClock.adjust('1 minute')
			// Nobody asked, and every app is told the moment it is over.
			assert.strictEqual(yield* Ref.get(told), Number.increment(begun))
			assert.deepStrictEqual(yield* named(phone), AS_OWNER)

			yield* impersonations.start(admin, Option.some(ADA), requestOf(phone))
			assert.deepStrictEqual(yield* named(phone), AS_ADA)
			yield* people.decide(admin, ADA, 'remove')
			assert.deepStrictEqual(yield* named(phone), AS_OWNER)
			assert.isTrue(Array.every(yield* impersonations.latest(admin), time => Option.isSome(time.endedAt)))

			// Signed in as somebody else on that very browser, or from the owner's phone, she is only ever herself.
			yield* impersonations.start(admin, Option.none(), requestOf({...phone, address: '100.64.0.7'}))
			const hers = yield* sessions.create({...browser, name: 'lena', userId: LENA})
			for (const from of [{guest: cookie}, {address: '100.64.0.7'}]) {
				assert.deepStrictEqual(yield* named({...from, session: hers}), ['user', LENA, 'lena', true])
			}
			// Nothing tells this device apart, so it stays the owner's.
			yield* Effect.flip(
				impersonations.start(admin, Option.none(), requestOf({session: yield* sessions.create(browser)}))
			)

			// A session that is over says nothing of a device: a command on the Mac stays the owner, and the Mac apart from the phone.
			yield* impersonations.start(admin, Option.none(), requestOf(phone))
			const over = yield* sessions.create({
				...browser,
				mark: Option.flatMap(yield* sessions.markOf(phone.session), Struct.get('mark')),
				unclaimed: true
			})
			yield* TestClock.adjust('2 minutes')
			const mac = {address: '100.64.0.8', guest: yield* (yield* Guests).invite}
			assert.strictEqual((yield* named({address: mac.address, session: over}))[0], 'admin')
			assert.strictEqual((yield* named(mac))[0], 'admin')
			yield* impersonations.start(admin, Option.some(LENA), requestOf(mac))
			assert.strictEqual((yield* named(mac))[1], LENA)
			assert.strictEqual((yield* named({address: mac.address, session: over}))[0], 'admin')
		})
	)
)

it.layer(Layer.provideMerge(layerIdentity(statusOf(', "Tags": ["tag:server"]')), store))(test =>
	test.effect(
		'a tagged machine belongs to nobody, so neither it nor any device is the owner’s',
		Effect.fnUntraced(function* () {
			assert.deepStrictEqual(yield* named({address: '100.64.0.1'}), GUEST)
			assert.deepStrictEqual(yield* named({address: '127.0.0.1', port: '40001'}), GUEST)
			assert.strictEqual((yield* Identity.use(identity => identity.caller(APP, 'use'))).kind, 'guest')
		})
	)
)

it.layer(Layer.provideMerge(layerIdentity(outage), store))(test =>
	test.effect(
		'without Tailscale this machine is still the owner’s, and another device is an outage',
		Effect.fnUntraced(function* () {
			assert.deepStrictEqual(yield* named({address: '127.0.0.1', port: '40001'}), ['admin', OWNER, OWNER, false])
			assert.strictEqual((yield* Identity.use(identity => identity.caller(APP, 'use'))).kind, 'admin')
			assert.strictEqual((yield* named({address: '100.64.0.1'}))[0], 'Unavailable')
			// Nor is it said that a session is the owner's where nothing tells which device it is on.
			const session = yield* (yield* Sessions).create(browser)
			assert.strictEqual((yield* named({address: '100.64.0.7', session}))[0], 'Unavailable')
			assert.strictEqual((yield* named({address: '203.0.113.9', session}))[0], 'admin')
		})
	)
)

it.layer(store)(test =>
	test.effect(
		'does not start without exactly one account to let in',
		Effect.fnUntraced(function* () {
			const starts = yield* Effect.forEach(
				['', '0', '1,2', 'someone', '7'],
				admins => layerSessions(admins).pipe(Layer.build, Effect.isSuccess, Effect.scoped),
				{concurrency: 1}
			)
			assert.deepStrictEqual(starts, [false, false, false, false, true])
		})
	)
)
