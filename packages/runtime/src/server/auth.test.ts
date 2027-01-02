import {assert, it} from '@effect/vitest'

import type {Schema} from 'effect'
import {Context, Deferred, Effect, Fiber, Layer, MutableRef, Option, Record, Struct, Tracer} from 'effect'

import {Headers, HttpServerResponse} from 'effect/http'
import type {HttpRouter} from 'effect/http'
import type {Rpc, RpcGroup, RpcMiddleware} from 'effect/rpc'

import {Auth, gate, refusedText, shareOwnerRefusal} from './auth.ts'
import type {AccessRoute} from './auth.ts'
import {Callers, NOBODY} from './callers.ts'
import {unheard} from './changes.ts'
import type {HearEnded} from './changes.ts'
import type {Routes} from './cli.ts'
import type {layerHttp} from './http.ts'
import {Owner} from './owner.ts'
import type {layerRpc} from './rpc.ts'

import {Account, AuthError, Caller, CurrentUser, Member, SHARE_OWNER_HEADER, UserId} from '#shared/auth.ts'
import type {Kind, MemberAccess, RpcUser} from '#shared/auth.ts'

const LENA = UserId.make('github:7')

function account(id: UserId, kind: Kind) {
	return Caller.make({
		account: Option.some(Account.make({id, name: 'someone', signOut: true})),
		guest: Option.none(),
		kind,
		owner: kind === 'admin'
	})
}

// Everyone Gateway may name, by the header a test sends.
const PEOPLE: Readonly<Record<string, Caller>> = {
	admin: account(UserId.make('github:1'), 'admin'),
	guest: NOBODY,
	lena: account(LENA, 'user'),
	omar: account(UserId.make('github:8'), 'user'),
	waiting: account(UserId.make('github:9'), 'waiting')
}

const identify = Effect.fnUntraced(function* (headers: Headers.Headers) {
	return (
		PEOPLE[headers['x-caller'] ?? ''] ?? (yield* AuthError.make({message: 'Gateway is down', reason: 'Unavailable'}))
	)
})

// The checks of one copy of an app: the admin's, one somebody approved has to themselves, or one everybody shares.
function authOf(
	owner: {
		readonly everyone?: true
		readonly hearEnded?: HearEnded
		readonly identify?: Callers['Service']['identify']
		readonly person?: UserId
	} = {}
) {
	return Auth.layer.pipe(
		Layer.provide([
			Layer.mock(Callers, {
				hearEnded: owner.hearEnded ?? unheard,
				identify: owner.identify ?? identify,
				refresh: identify
			}),
			Layer.succeed(Owner, {
				directory: '/data',
				everyone: owner.everyone === true,
				person: Option.fromUndefinedOr(owner.person)
			})
		]),
		Layer.build,
		Effect.map(context => Context.get(context, Auth))
	)
}

const admitted = Effect.as(CurrentUser, HttpServerResponse.empty({status: 200}))

function status(
	auth: Auth['Service'],
	access: MemberAccess,
	caller: string,
	handler: (user: Member) => Effect.Effect<HttpServerResponse.HttpServerResponse> = user =>
		Effect.provideService(admitted, CurrentUser, user)
) {
	return Effect.map(
		gate(auth, Headers.fromInput({'x-caller': caller}), {access, refused: refusedText}, handler),
		Struct.get('status')
	)
}

// What each caller is answered where `access` is asked, in one copy.
const answers = Effect.fnUntraced(function* (auth: Auth['Service'], access: MemberAccess) {
	return yield* Effect.all(
		Record.fromIterableWith([...Struct.keys(PEOPLE), 'outage'], caller => [caller, status(auth, access, caller)]),
		{concurrency: 1}
	)
})

it.effect(
	'lets the admin into everything, an approved person into what users may use, and nobody else anywhere',
	Effect.fnUntraced(function* () {
		const auth = yield* authOf({everyone: true})
		assert.deepStrictEqual(yield* answers(auth, 'user'), {
			admin: 200,
			guest: 401,
			lena: 200,
			omar: 200,
			outage: 503,
			waiting: 403
		})
		assert.deepStrictEqual(yield* answers(auth, 'admin'), {
			admin: 200,
			guest: 401,
			lena: 403,
			omar: 403,
			outage: 503,
			waiting: 403
		})
	}, Effect.scoped)
)

it.effect(
	'a copy answers only the person it is of',
	Effect.fnUntraced(function* () {
		// Somebody else reaches it only when their own could not be opened.
		assert.deepStrictEqual(yield* answers(yield* authOf(), 'user'), {
			admin: 200,
			guest: 401,
			lena: 503,
			omar: 503,
			outage: 503,
			waiting: 403
		})
		const hers = yield* authOf({person: LENA})
		assert.deepStrictEqual(yield* answers(hers, 'user'), {
			admin: 403,
			guest: 401,
			lena: 200,
			omar: 403,
			outage: 503,
			waiting: 403
		})
		assert.strictEqual(yield* status(hers, 'admin', 'lena'), 403)
	}, Effect.scoped)
)

it.effect(
	'what the owner has open ends at once as their device becomes somebody else, and does not wait as for an outage',
	Effect.fnUntraced(function* () {
		const caller = MutableRef.make('admin')
		const heard = yield* Deferred.make<void>()
		const open = yield* authOf({
			hearEnded: Effect.succeed(Deferred.await(heard)),
			identify: () => identify(Headers.fromInput({'x-caller': MutableRef.get(caller)}))
		}).pipe(
			Effect.flatMap(auth => auth.ended(Headers.empty, 'user')),
			Effect.forkChild({startImmediately: true})
		)
		MutableRef.set(caller, 'lena')
		yield* Deferred.succeed(heard, undefined)
		yield* Fiber.join(open)
	}, Effect.scoped)
)

it.effect(
	'what a handler says of its request lands on the request, not on a span of the gate',
	Effect.fnUntraced(function* () {
		const auth = yield* authOf()
		const marked = yield* Effect.provideService(
			Effect.useSpan('POST /mcp', span =>
				status(auth, 'user', 'admin', () =>
					Effect.as(Effect.annotateCurrentSpan('rpc.stream', true), HttpServerResponse.empty())
				).pipe(
					Effect.withParentSpan(span),
					Effect.map(() => span.attributes.get('rpc.stream'))
				)
			),
			Tracer.Tracer,
			Tracer.make({span: options => new Tracer.NativeSpan(options)})
		)
		assert.isTrue(marked)
	}, Effect.scoped)
)

// Each canary is `true` only while the compiler refuses that surface; one it accepts, or one turned `any` by an upgrade, stops this file compiling.
type RefusedRoutes<L> = [L] extends [Routes<never, never>] ? false : true
type RefusedGroup<Rpcs extends Rpc.Any> = [RpcGroup.RpcGroup<Rpcs>] extends [
	Parameters<typeof layerRpc<Rpcs, never, never>>[0]['group']
]
	? false
	: true
type Canary<Middleware extends RpcMiddleware.AnyService> = Rpc.Rpc<
	'canary.read',
	Schema.Void,
	Schema.Void,
	Schema.Never,
	Middleware
>

it('the compiler refuses a surface that does not name who may call it', () => {
	const refused: [
		RefusedGroup<Canary<never>>,
		RefusedGroup<Canary<typeof RpcUser>>,
		RefusedRoutes<ReturnType<typeof HttpRouter.add<never, never>>>,
		RefusedRoutes<ReturnType<typeof layerHttp<readonly [AccessRoute<never, CurrentUser>], never, never>>>
	] = [true, false, true, true]
	assert.deepStrictEqual(refused, [true, false, true, true])
})

type Sends<Payload extends Schema.Top> = Rpc.Rpc<'canary.write', Payload, Schema.Void, Schema.Never, typeof RpcUser>

it('the compiler refuses a payload that names its caller or an id without a brand', () => {
	const refused: [
		RefusedGroup<Sends<Schema.Struct<{readonly owner: Schema.String; readonly title: Schema.String}>>>,
		RefusedGroup<Sends<Schema.Struct<{readonly noteId: Schema.String}>>>,
		RefusedGroup<Sends<Schema.Struct<{readonly id: Schema.brand<Schema.String, 'NoteId'>}>>>
	] = [true, true, false]
	assert.deepStrictEqual(refused, [true, true, false])
})

it('a phone share header that is missing or names another account is refused with 401 so a tailnet fallback never adopts it', () => {
	const admin = Member.make({id: UserId.make('github:1'), kind: 'admin', name: 'owner'})
	assert.strictEqual(
		Option.getOrUndefined(Option.map(shareOwnerRefusal(Headers.empty, admin), Struct.get('status'))),
		401
	)
	assert.deepStrictEqual(shareOwnerRefusal(Headers.fromInput({[SHARE_OWNER_HEADER]: 'github:1'}), admin), Option.none())
	assert.strictEqual(
		Option.getOrUndefined(
			Option.map(shareOwnerRefusal(Headers.fromInput({[SHARE_OWNER_HEADER]: 'github:7'}), admin), Struct.get('status'))
		),
		401
	)
})
