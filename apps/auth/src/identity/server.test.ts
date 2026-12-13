import {NodeCrypto} from '@effect/platform-node'
import {assert, it} from '@effect/vitest'

import {
	ConfigProvider,
	DateTime,
	Effect,
	Layer,
	MutableHashMap,
	MutableRef,
	Option,
	Redacted,
	Result,
	Schema,
	pipe
} from 'effect'

import {Headers} from 'effect/http'

import {requireAdmin} from '@deslop/runtime/server/auth'
import {Origins} from '@deslop/runtime/server/origins'
import {layerMemoryStore} from '@deslop/runtime/server/store'
import {CLIENT_HEADER, GitHubId, IdentifyRequest, SessionId, UserId, asAuthError} from '@deslop/runtime/shared/auth'

import {Identity, recipientRoles} from './server.ts'

import {GitHub} from '#github/server.ts'
import {Member} from '#people/contract.ts'
import {People} from '#people/server.ts'
import {CookieSession} from '#sessions/contract.ts'
import {Sessions} from '#sessions/server.ts'
import {StatusJson, WhoisJson} from '#tailnet/contract.ts'
import {Tailnet, machineCaller} from '#tailnet/server.ts'

// Two tailnet users whose ids differ only past 2^53, as `tailscale` writes them; the other user comes first.
const OWNER = '{"DisplayName": "Person", "ID": 9007199254740993, "LoginName": "person@github"}'
const OTHER = '{"DisplayName": "Other", "ID": 9007199254740992, "LoginName": "other@example.com"}'
const ID = UserId.make('github:2')
const member = {
	fullName: Option.none(),
	id: ID,
	name: 'person',
	requestedAt: Option.none(),
	since: Option.none(),
	status: Option.some('Allowed' as const),
	tailnet: false
}
const configuration = Layer.merge(
	ConfigProvider.layer(ConfigProvider.fromUnknown({GITHUB_ADMINS: '1'})),
	Layer.succeed(
		Origins,
		Origins.of({
			app: new URL('https://auth.example.test'),
			domain: Option.some({
				auth: new URL('https://auth.example.test'),
				gateway: new URL('https://gateway.example.test'),
				traces: new URL('https://scope.example.test')
			})
		})
	)
)

// Every request here is one an app on this machine forwards.
const machine = machineCaller(
	Headers.fromInput({[CLIENT_HEADER]: '127.0.0.1'}),
	'Only this machine may identify callers'
)

// The account GitHub names for the person's login now, and how many times it was asked.
function lookupsOf() {
	return {
		account: MutableRef.make(GitHubId.make(3)),
		asked: MutableRef.make(0),
		counted: MutableRef.make<readonly boolean[]>([])
	}
}

function layer(
	tags: string[],
	options: {lookups?: ReturnType<typeof lookupsOf>; status?: Member['status']; tailnet?: boolean} = {}
) {
	const lookups = options.lookups ?? lookupsOf()
	const status = options.status ?? member.status
	const tailnet = options.tailnet ?? false
	const bindings = MutableHashMap.empty<string, UserId>()
	return Identity.layer.pipe(
		Layer.provide(
			Layer.mock(People, {
				bind: (tailnetId, id) => Effect.sync(() => MutableHashMap.set(bindings, tailnetId, id)),
				bound: tailnetId =>
					Effect.succeed(
						pipe(
							bindings,
							MutableHashMap.get(tailnetId),
							Option.map(id => Member.make({...member, id, status, tailnet}))
						)
					),
				find: id => Effect.succeedSome(Member.make({...member, id, status, tailnet})),
				register: user => Effect.succeed(Member.make({...member, ...user}))
			})
		),
		Layer.provide(
			Layer.mock(Sessions, {
				count: (_id, allowed) =>
					Effect.sync(() => MutableRef.update(lookups.counted, counted => [...counted, allowed])),
				current: secret => {
					if (secret !== 'valid') return Effect.succeedNone
					return Effect.succeedSome(
						CookieSession.make({
							address: Option.none(),
							browser: 'Safari',
							createdAt: DateTime.makeUnsafe(1),
							id: SessionId.make('hash'),
							lastActivityAt: Option.none(),
							lastSeenAt: DateTime.makeUnsafe(1),
							userId: ID
						})
					)
				}
			})
		),
		Layer.provide(
			Layer.mock(GitHub, {
				login: () =>
					Effect.sync(() => {
						MutableRef.increment(lookups.asked)
						return {id: MutableRef.get(lookups.account), login: 'person', name: Option.none()}
					})
			})
		),
		Layer.provide(
			Layer.succeed(Tailnet, {
				status: Schema.decodeEffect(StatusJson)(
					`{"Self": {"UserID": 9007199254740993}, "User": {"9007199254740992": ${OTHER}, "9007199254740993": ${OWNER}}}`
				).pipe(
					Effect.map(found => ({...found, Self: {...found.Self, Tags: Option.some(tags)}})),
					asAuthError('Cannot read the tailnet owner')
				),
				whois: Effect.fnUntraced(function* (address) {
					return {
						...(yield* pipe(
							Schema.decodeEffect(WhoisJson)(
								`{"Node": {}, "UserProfile": ${address === '100.64.0.2' ? OTHER : OWNER}}`
							),
							asAuthError('Cannot identify the tailnet caller')
						)),
						Node: {Tags: Option.some(tags)}
					}
				})
			})
		),
		Layer.provide(configuration)
	)
}

it.layer(layer([]))(test =>
	test.effect(
		'sessions win; only this machine may act on behalf; a GitHub login resolves to its account',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const request = IdentifyRequest.make({
				address: Option.some('100.64.0.1'),
				onBehalfOf: Option.some(UserId.make('github:4')),
				purpose: 'use',
				session: Option.some(Redacted.make('valid'))
			})
			assert.deepStrictEqual(
				[
					(yield* identity.resolve(yield* machine, request, 'members')).id,
					(yield* identity.resolve(yield* machine, request, 'members')).signOut
				],
				[ID, true]
			)
			assert.equal(
				(yield* identity.resolve(yield* machine, {...request, session: Option.none()}, 'members')).id,
				'github:3'
			)
			assert.equal(
				(yield* identity.resolve(
					yield* machine,
					{...request, address: Option.some('127.0.0.1'), session: Option.none()},
					'members'
				)).id,
				'github:4'
			)
			assert.equal(
				(yield* identity.resolve(
					yield* machine,
					{...request, address: Option.some('127.0.0.1'), onBehalfOf: Option.none(), session: Option.none()},
					'members'
				)).id,
				'github:3'
			)
			assert.isTrue(
				Result.isFailure(
					yield* Effect.result(
						identity.resolve(
							yield* machine,
							{...request, address: Option.some('8.8.8.8'), session: Option.none()},
							'members'
						)
					)
				)
			)
		})
	)
)

it.layer(layer([]))(test =>
	test.effect(
		'tailnet users whose ids differ only past 2^53 stay two people',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const request = IdentifyRequest.make({
				address: Option.some('127.0.0.1'),
				onBehalfOf: Option.none(),
				purpose: 'use',
				session: Option.none()
			})
			assert.deepStrictEqual(
				[
					(yield* identity.resolve(yield* machine, request, 'members')).id,
					(yield* identity.resolve(yield* machine, {...request, address: Option.some('100.64.0.1')}, 'members')).id,
					(yield* identity.resolve(yield* machine, {...request, address: Option.some('100.64.0.2')}, 'members')).id
				],
				['github:3', 'github:3', 'tailnet:other@example.com']
			)
		})
	)
)

it.layer(layer(['tag:server']))(test =>
	test.effect(
		'tagged nodes cannot name an owner',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			for (const address of ['100.64.0.1', '127.0.0.1']) {
				assert.isTrue(
					Result.isFailure(
						yield* Effect.result(
							identity.resolve(
								yield* machine,
								IdentifyRequest.make({
									address: Option.some(address),
									onBehalfOf: Option.none(),
									purpose: 'use',
									session: Option.none()
								}),
								'members'
							)
						)
					)
				)
			}
		})
	)
)

const waitingLookups = lookupsOf()

it.layer(layer([], {lookups: waitingLookups, status: Option.some('Waiting')}))(test =>
	test.effect(
		'waiting sessions can see Auth but cannot enter apps, and what they send is counted by its answer',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const request = IdentifyRequest.make({
				address: Option.none(),
				onBehalfOf: Option.none(),
				purpose: 'use',
				session: Option.some(Redacted.make('valid'))
			})
			assert.isTrue(Result.isFailure(yield* Effect.result(identity.resolve(yield* machine, request, 'members'))))
			assert.equal((yield* identity.resolve(yield* machine, request, 'waiting')).role, 'Waiting')
			assert.deepStrictEqual(MutableRef.get(waitingLookups.counted), [false, true])
			yield* Effect.result(identity.resolve(yield* machine, {...request, purpose: 'verify'}, 'members'))
			assert.deepStrictEqual(MutableRef.get(waitingLookups.counted), [false, true])
		})
	)
)

it.layer(layer([], {status: Option.some('Waiting'), tailnet: true}))(test =>
	test.effect(
		'someone the tailnet has seen enters from it and through apps acting for them while their browser waits',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const request = IdentifyRequest.make({
				address: Option.some('100.64.0.1'),
				onBehalfOf: Option.none(),
				purpose: 'use',
				session: Option.none()
			})
			assert.equal((yield* identity.resolve(yield* machine, request, 'members')).role, 'Member')
			assert.equal(
				(yield* identity.resolve(
					yield* machine,
					{...request, address: Option.some('127.0.0.1'), onBehalfOf: Option.some(UserId.make('github:4'))},
					'members'
				)).role,
				'Member'
			)
			const browser = {...request, address: Option.none(), session: Option.some(Redacted.make('valid'))}
			assert.isTrue(Result.isFailure(yield* Effect.result(identity.resolve(yield* machine, browser, 'members'))))
			assert.equal((yield* identity.resolve(yield* machine, browser, 'waiting')).role, 'Waiting')
		})
	)
)

const lookups = lookupsOf()

it.layer(layer([], {lookups}))(test =>
	test.effect(
		'a tailnet user stays the GitHub account it was first resolved to, without asking GitHub again',
		Effect.fnUntraced(function* () {
			const identity = yield* Identity
			const request = IdentifyRequest.make({
				address: Option.some('100.64.0.1'),
				onBehalfOf: Option.none(),
				purpose: 'use',
				session: Option.none()
			})
			assert.equal((yield* identity.resolve(yield* machine, request, 'members')).id, 'github:3')
			assert.equal((yield* identity.resolve(yield* machine, request, 'members')).id, 'github:3')
			assert.equal(MutableRef.get(lookups.asked), 1)
			// The login changed hands: the tailnet user is still the account it was bound to.
			MutableRef.set(lookups.account, GitHubId.make(5))
			assert.equal(
				(yield* identity.resolve(yield* machine, {...request, address: Option.some('127.0.0.1')}, 'members')).id,
				'github:3'
			)
			assert.equal(MutableRef.get(lookups.asked), 1)
		})
	)
)

it.layer(
	People.layer.pipe(
		Layer.provideMerge(Sessions.layer),
		Layer.provideMerge(layerMemoryStore),
		Layer.provideMerge(configuration),
		Layer.provide(NodeCrypto.layer)
	)
)(test =>
	test.effect(
		'checks notification recipients in order without extending sessions or confusing browser and tailnet grants',
		Effect.fnUntraced(function* () {
			const people = yield* People
			const sessions = yield* Sessions
			const admin = yield* requireAdmin({admin: true, id: UserId.make('github:1'), name: 'admin'}, 'Admin required')
			const user = {id: ID, name: 'person'}
			yield* people.register(user, Option.none(), true)
			yield* people.register(user, Option.none(), false)
			yield* sessions.create(ID, Option.none(), 'Phone')
			const [phone] = yield* sessions.list(ID)
			if (phone === undefined) return assert.fail('Expected a phone session')
			const browser = {owner: ID, session: Option.some(phone.id)}
			const check = recipientRoles(yield* machine, [
				browser,
				{owner: ID, session: Option.none()},
				{...browser, owner: admin.id}
			])
			assert.deepStrictEqual(yield* check, ['denied', 'member', 'denied'])
			yield* people.admit({allow: true, id: ID}, admin)
			assert.deepStrictEqual(yield* check, ['member', 'member', 'denied'])
			yield* sessions.remove(phone.id, ID)
			assert.deepStrictEqual(yield* check, ['denied', 'member', 'denied'])
			yield* people.remove(ID, admin)
			assert.deepStrictEqual(yield* check, ['denied', 'denied', 'denied'])
			// An admin's own session is an admin's without any stored answer, as Identity sees it.
			const signedIn = yield* people.register(admin, Option.none(), false)
			assert.isTrue(Option.isNone(signedIn.status))
			yield* sessions.create(admin.id, Option.none(), 'Phone')
			const [own] = yield* sessions.list(admin.id)
			if (own === undefined) return assert.fail('Expected an admin session')
			assert.deepStrictEqual(
				yield* recipientRoles(yield* machine, [
					{owner: admin.id, session: Option.some(own.id)},
					{owner: admin.id, session: Option.none()}
				]),
				['admin', 'denied']
			)
		})
	)
)
