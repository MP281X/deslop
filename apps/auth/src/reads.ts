import {Array, Cause, Context, Effect, Function, Layer, Option, Schedule, Schema, Stream, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route} from 'effect/ui'

import {blockingFailure, isDropped, keepValueThroughOutages, liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import {workspaceNavigation} from '@deslop/runtime/client/workspace'
import {AuthError, SessionId, UserId} from '@deslop/runtime/shared/auth'
import {RpcStream} from '@deslop/runtime/shared/rpc'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {RpcContracts} from '#contracts'

import {SignedAccount} from '#identity/contract.ts'
import {AdmitParams, PeopleReadError, Person} from '#people/contract.ts'

type AuthReadFailure = typeof AuthReadFailure.Type
export const AuthReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Reader = typeof Reader.Type
const Reader = Schema.Literals(['account', 'people', 'requests', 'sessions'])

export type AuthRoute = typeof AuthRoute.Type
export const AuthRoute = Route.union({
	Home: Route.make('/', {
		search: {
			error: Schema.OptionFromOptional(Schema.String),
			next: Schema.OptionFromOptional(Schema.String),
			person: Schema.OptionFromOptional(UserId),
			range: Schema.OptionFromOptional(TimeFrame),
			session: Schema.OptionFromOptional(SessionId)
		}
	}),
	NotFound: Route.make('/*')
})

export const isHome = AuthRoute.isAnyOf(['Home'])

export function rangeOf(route: AuthRoute): TimeFrame {
	if (!isHome(route)) return '24h'
	return Option.getOrElse(route.search.range, Function.constant('24h'))
}

export function isDetail(route: AuthRoute) {
	return isHome(route) && (Option.isSome(route.search.person) || Option.isSome(route.search.session))
}

// The home with the list is one level, a person's or session's page over it another.
function routeDepth(route: AuthRoute) {
	if (!isHome(route)) return Option.none<number>()
	return Option.some(isDetail(route) ? 1 : 0)
}

// Returning from an item to the list goes back in history when the list is the page before it.
export const navigation = workspaceNavigation(
	AuthRoute,
	routeDepth,
	(previous, target) => Option.contains(routeDepth(previous), 0) && rangeOf(previous) === rangeOf(target)
)

// What a read shows: nothing while it holds a refusal, or an outage with nothing kept.
export function readValue<A, E>(result: AsyncResult.AsyncResult<A, E>) {
	if (Option.isSome(blockingFailure(result))) return Option.none<A>()
	return AsyncResult.value(result)
}

type SavedDirectory = typeof SavedDirectory.Type
const SavedDirectory = Schema.Struct({
	people: Schema.Array(Person),
	viewer: SignedAccount.mapFields(Struct.omit(['signOut']))
})

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Auth/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const account = liveAtom(Client, 'people.account')
	const watchPeople = Stream.unwrap(Effect.map(Client, call => call('people.watch', undefined)))
	// oxlint-disable-next-line @deslop/lint/retry-policy -- the people list reopens for the page's whole life, so its cadence is its bound.
	const retryPeople: (stream: typeof watchPeople) => typeof watchPeople = Stream.retry($ =>
		Schedule.while(
			$(Schedule.spaced('1 second')),
			metadata => Schema.is(PeopleReadError)(metadata.input) || isDropped(metadata.input)
		)
	)
	const peopleAtoms = Atom.family((_viewer: UserId) =>
		Client.runtime.atom(get => keepValueThroughOutages(get, watchPeople, retryPeople))
	)
	const saved = yield* deviceView(
		shell,
		SavedDirectory,
		AuthRoute,
		(read, route) => {
			if (!isHome(route)) return Option.none()
			const viewer = Option.filter(read(account), found => found.role === 'Admin')
			return Option.all({
				people: pipe(
					viewer,
					Option.flatMap(found => read(peopleAtoms(found.id))),
					Option.map(Array.filter(person => person.role !== 'Waiting'))
				),
				viewer: Option.map(viewer, Struct.omit(['signOut']))
			})
		},
		{admin: true}
	)
	return {
		account: saved.read(account, (copy, signOut) => Option.some({...copy.viewer, signOut})),
		admit: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, args: AdmitParams) {
			// A write uses one client snapshot, so rebuilding the RPC runtime cannot send it again.
			yield* Context.get(yield* AtomRegistry.getResult(registry, Client.runtime, {suspendOnWaiting: true}), Client)(
				'people.admit',
				args
			)
		}),
		endSession: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, id: SessionId) {
			yield* Context.get(yield* AtomRegistry.getResult(registry, Client.runtime, {suspendOnWaiting: true}), Client)(
				'sessions.end',
				{id}
			)
		}),
		people: Atom.family((viewer: UserId) =>
			saved.read(
				peopleAtoms(viewer),
				copy => (copy.viewer.id === viewer ? Option.some(copy.people) : Option.none()),
				'afterAdmission'
			)
		),
		requests: Atom.family((range: TimeFrame) => liveAtom(Client, 'sessions.requests', {range})),
		sessions: Atom.family((_viewer: UserId) => liveAtom(Client, 'sessions.watch')),
		// Once sign-out settles, a sealed host cannot read its own account to show the sign-in screen.
		signedOut: Atom.readable(get => get(shell.blocked) && Option.isSome(get(shell.outcome)))
	}
})

export class AuthReads extends Context.Service<AuthReads, Effect.Success<ReturnType<typeof makeReads>>>()(
	'@deslop/auth/reads/AuthReads'
) {
	static readonly layer = Layer.effect(this, makeReads())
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

export class EndSession extends Command.Service<EndSession>()('Auth/EndSession', {
	args: {id: SessionId},
	error: AuthReadFailure
}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* AuthReads
			const registry = yield* AtomRegistry.AtomRegistry
			return args => reads.endSession(registry, args.id)
		})
	)
}

// Auth's own sign-in: the page leaves for GitHub and the app opens the shell's browser sheet.
export class StartSignIn extends Command.Service<StartSignIn>()('Auth/StartSignIn', {
	args: {next: Schema.OptionFromOptional(Schema.String)},
	error: AuthError
}) {}

// Once signed in, the page goes where the app that sent it here asked.
export class ReturnTo extends Command.Service<ReturnTo>()('Auth/ReturnTo', {args: {next: Schema.String}}) {}

// Auth's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerAuth = Admit.layer.pipe(Layer.merge(EndSession.layer), Layer.provideMerge(AuthReads.layer))
