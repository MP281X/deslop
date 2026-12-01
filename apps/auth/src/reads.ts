import {Command, Route} from '@effect/ui'

import {Cause, Context, Effect, Layer, Option, Schedule, Schema, Stream} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'

import {blockingFailure, isDropped, keepValueThroughOutages, liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'

import {RpcContracts} from '#contracts'

import {AdmitParams, PeopleReadError} from '#people/contract.ts'

type AuthReadFailure = typeof AuthReadFailure.Type
export const AuthReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Reader = typeof Reader.Type
export const Reader = Schema.Literals(['account', 'people', 'sessions'])

export type AuthRoute = typeof AuthRoute.Type
export const AuthRoute = Route.union({
	Home: Route.make('/', {
		search: {
			error: Schema.optional(Schema.String),
			next: Schema.optional(Schema.String),
			pane: Schema.optional(Schema.Literals(['list', 'detail'])),
			person: Schema.optional(UserId)
		}
	}),
	NotFound: Route.make('/*')
})

export const isHome = AuthRoute.isAnyOf(['Home'])

export function selectedOf(route: AuthRoute) {
	if (!isHome(route) || route.search.pane === 'list') return undefined
	return route.search.person
}

export function isDetail(route: AuthRoute) {
	return isHome(route) && (route.search.pane === 'detail' || selectedOf(route) !== undefined)
}

// What a read shows: nothing while it holds a refusal, or an outage with nothing kept.
export function readValue<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (Option.isSome(blockingFailure(result))) return Option.none<A>()
	return AsyncResult.value(result)
}

function makeReads(shell: Context.Service.Shape<typeof Shell>) {
	class Client extends AtomRpc.Service<Client>()('Auth/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	return {
		account: liveAtom(Client, 'people.account'),
		admit: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, args: AdmitParams) {
			// A write uses one client snapshot, so rebuilding the RPC runtime cannot send it again.
			yield* Context.get(yield* AtomRegistry.getResult(registry, Client.runtime, {suspendOnWaiting: true}), Client)(
				'people.admit',
				args
			)
		}),
		people: Atom.family((_viewer: UserId) =>
			Client.runtime.atom(get =>
				keepValueThroughOutages(
					get,
					Stream.unwrap(Effect.map(Client, call => call('people.watch', undefined))),
					Stream.retry($ =>
						Schedule.while(
							$(Schedule.spaced('1 second')),
							metadata => Schema.is(PeopleReadError)(metadata.input) || isDropped(metadata.input)
						)
					)
				)
			)
		),
		sessions: Atom.family((_viewer: UserId) => liveAtom(Client, 'sessions.watch')),
		// Once sign-out settles, a sealed host cannot read its own account to show the sign-in screen.
		signedOut: Atom.readable(get => get(shell.blocked) && Option.isSome(get(shell.outcome)))
	}
}

export class AuthReads extends Context.Service<AuthReads, ReturnType<typeof makeReads>>()(
	'@deslop/auth/reads/AuthReads'
) {
	static readonly layer = Layer.effect(this, Effect.map(Shell, makeReads))
}

export class Admit extends Command.Service<Admit>()('Auth/Admit', {
	args: {...AdmitParams.fields},
	error: AuthReadFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* AuthReads
			const registry = yield* AtomRegistry.AtomRegistry
			return args => reads.admit(registry, args)
		})
	)
}

// Auth's own sign-in: the page leaves for GitHub and the app opens the shell's browser sheet.
export class StartSignIn extends Command.Service<StartSignIn>()('Auth/StartSignIn', {
	args: {next: Schema.optional(Schema.String)},
	error: AuthError
}) {}

// Once signed in, the page goes where the app that sent it here asked.
export class ReturnTo extends Command.Service<ReturnTo>()('Auth/ReturnTo', {args: {next: Schema.String}}) {}

// Auth's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerAuth = Layer.provideMerge(Admit.layer, AuthReads.layer)
