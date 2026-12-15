import {Array, Cause, Context, Effect, Function, Layer, Option, Schedule, Schema, Stream, Struct, pipe} from 'effect'

import {AsyncResult, Atom, AtomRpc} from 'effect/reactivity'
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
import {Account, AdmitParams, ListedPerson, PeopleReadError} from '#people/contract.ts'

export type AuthReadFailure = typeof AuthReadFailure.Type
export const AuthReadFailure = Schema.Union([
	AuthError,
	RpcClientError.RpcClientError,
	Schema.declare(Cause.isNoSuchElementError)
])

export type Reader = typeof Reader.Type
export const Reader = Schema.Literals(['account', 'people', 'requests', 'sessions'])

export type AuthRoute = typeof AuthRoute.Type
export const AuthRoute = Route.union({
	Home: Route.make('/', {
		search: {
			error: Schema.OptionFromOptional(Schema.String),
			next: Schema.OptionFromOptional(Schema.String),
			// The web's People page; without it the home lists sessions.
			page: Schema.OptionFromOptional(Schema.Literal('people')),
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

// The web lists people on their own page, and sessions on the home.
export function isPeoplePage(route: AuthRoute) {
	return isHome(route) && Option.isSome(route.search.page)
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

class SavedDirectory extends Schema.Class<SavedDirectory, {readonly brand: unique symbol}>('auth/SavedDirectory')({
	people: Schema.Array(ListedPerson),
	viewer: Account
}) {}

const makeReads = Effect.fnUntraced(function* () {
	const shell = yield* Shell
	class Client extends AtomRpc.Service<Client>()('Auth/Rpc', {
		group: RpcContracts.middleware(RpcStream),
		protocol: shell.protocol
	}) {}

	const account = liveAtom(shell, Client, 'people.account')
	const watchPeople = Stream.unwrap(Effect.map(Client, call => call('people.watch', undefined)))
	// oxlint-disable-next-line @deslop/lint/retry-policy -- the people list reopens for the page's whole life, so its cadence is its bound.
	const retryPeople: (stream: typeof watchPeople) => typeof watchPeople = Stream.retry($ =>
		Schedule.while(
			$(Schedule.spaced('1 second')),
			metadata => Schema.is(PeopleReadError)(metadata.input) || isDropped(metadata.input)
		)
	)
	const peopleAtoms = Atom.family((_viewer: UserId) =>
		shell.stream(Client.runtime, get => keepValueThroughOutages(get, watchPeople, retryPeople))
	)
	const saved = yield* deviceView(
		shell,
		SavedDirectory,
		AuthRoute,
		(read, route, previous) => {
			if (!isHome(route)) return Option.none()
			const viewer = Option.filter(read(account), found => found.role === 'Admin')
			const id = Option.map(viewer, Struct.get('id'))
			// Until the people answer, the same admin keeps the people the copy held.
			const kept = Option.filter(previous, copy => Option.contains(id, copy.viewer.id))
			return Option.map(
				Option.all({
					people: pipe(
						Option.flatMap(id, found => read(peopleAtoms(found))),
						Option.map(Array.filter(person => person.role !== 'Waiting')),
						Option.orElse(() => Option.map(kept, Struct.get('people')))
					),
					viewer: Option.map(viewer, signed => SignedAccount.account(signed))
				}),
				found => SavedDirectory.make(found)
			)
		},
		{admin: true}
	)
	return {
		account: saved.read(account, (copy, signOut) => Option.some(SignedAccount.of(copy.viewer, {signOut}))),
		admit: Effect.fnUntraced(function* (args: AdmitParams) {
			// A write uses one client snapshot, so rebuilding the RPC runtime cannot send it again.
			yield* Context.get(yield* shell.writeContext(Client.runtime), Client)('people.admit', args)
		}),
		endSession: Effect.fnUntraced(function* (id: SessionId) {
			yield* Context.get(yield* shell.writeContext(Client.runtime), Client)('sessions.end', {id})
		}),
		// The saved directory draws before Auth answers; answering a request still waits for a live admin and list.
		people: Atom.family((viewer: UserId) =>
			saved.read(
				peopleAtoms(viewer),
				copy => (copy.viewer.id === viewer ? Option.some(copy.people) : Option.none()),
				'afterAdmission'
			)
		),
		remove: Effect.fnUntraced(function* (id: UserId) {
			yield* Context.get(yield* shell.writeContext(Client.runtime), Client)('people.remove', {id})
		}),
		requests: Atom.family((range: TimeFrame) => liveAtom(shell, Client, 'sessions.requests', {range})),
		sessions: Atom.family((_viewer: UserId) => liveAtom(shell, Client, 'sessions.watch')),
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
			return args => reads.admit(AdmitParams.make(args))
		})
	)
}

export class Remove extends Command.Service<Remove>()('Auth/Remove', {args: {id: UserId}, error: AuthReadFailure}) {
	static readonly layer = this.toLayer(
		Effect.gen(function* () {
			const reads = yield* AuthReads
			return args => reads.remove(args.id)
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
			return args => reads.endSession(args.id)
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
export const layerAuth = Admit.layer.pipe(
	Layer.merge(Remove.layer),
	Layer.merge(EndSession.layer),
	Layer.provideMerge(AuthReads.layer)
)
