import {
	Array,
	Cause,
	Context,
	Effect,
	Layer,
	Option,
	type Redacted,
	Schedule,
	Schema,
	Stream,
	Struct,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry, AtomRpc} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Command, Route, Router} from 'effect/ui'

import {blockingFailure, isDropped, keepValueThroughOutages, liveAtom} from '@deslop/runtime/client/live-stream'
import {Shell, workspaceNavigation} from '@deslop/runtime/client/shell'
import {deviceView} from '@deslop/runtime/client/snapshot'
import type {ApnsToken} from '@deslop/runtime/shared/apns'
import {AuthError, UserId} from '@deslop/runtime/shared/auth'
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
export const Reader = Schema.Literals(['account', 'people', 'requests', 'sessions'])

export type AuthRoute = typeof AuthRoute.Type
export const AuthRoute = Route.union({
	Home: Route.make('/', {
		search: {
			error: Schema.optional(Schema.String),
			next: Schema.optional(Schema.String),
			pane: Schema.optional(Schema.Literals(['list', 'detail'])),
			person: Schema.optional(UserId),
			range: Schema.optional(TimeFrame)
		}
	}),
	NotFound: Route.make('/*')
})

export const isHome = AuthRoute.isAnyOf(['Home'])

export function rangeOf(route: AuthRoute): TimeFrame {
	if (!isHome(route)) return '24h'
	return route.search.range ?? '24h'
}

// The home draws requests over time; the people and sessions list is `pane=list`, and a person opens as a detail.
export function isBoard(route: AuthRoute) {
	return isHome(route) && route.search.pane === undefined && route.search.person === undefined
}

// The home is one level, the people and sessions list and a person's page another.
function routeDepth(route: AuthRoute) {
	if (!isHome(route)) return undefined
	if (isBoard(route)) return 0
	return 1
}

// Returning from the list to the home goes back in history when the home is the page before it.
export const navigation = workspaceNavigation(
	AuthRoute,
	routeDepth,
	(previous, target) => routeDepth(previous) === 0 && rangeOf(previous) === rangeOf(target)
)

// What choosing a home control does to the route: a range changes in place, `list` opens the people and sessions list over the home, and `requests` goes back to the home.
export function homeStep(route: AuthRoute, id: string) {
	if (Schema.is(TimeFrame)(id)) {
		return Command.asNoop(Router.PatchSearch.make({history: 'replace', patch: {range: id}, route, scroll: false}))
	}
	if (id === 'list') {
		return Command.asNoop(
			Router.PatchSearch.make({history: 'push', patch: {pane: 'list', person: undefined}, route, scroll: false})
		)
	}
	if (id === 'requests') {
		// The home over the range on screen.
		return navigation.issue('back', route, AuthRoute.Home({search: {range: rangeOf(route)}}))
	}
	return undefined
}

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
			if (!isHome(route)) return undefined
			const viewer = read(account)
			if (viewer?.role !== 'Admin') return undefined
			const rows = read(peopleAtoms(viewer.id))
			if (rows === undefined) return undefined
			return {people: Array.filter(rows, person => person.role !== 'Waiting'), viewer: Struct.omit(viewer, ['signOut'])}
		},
		{
			admin: true,
			route: (route, copy) => {
				const person = selectedOf(route)
				if (!isHome(route) || !Array.some(copy.people, row => row.id === person)) return AuthRoute.Home({search: {}})
				return AuthRoute.Home({search: {pane: route.search.pane, person}})
			}
		}
	)
	return {
		account: saved.read(account, (copy, signOut) => ({...copy.viewer, signOut})),
		admit: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, args: AdmitParams) {
			// A write uses one client snapshot, so rebuilding the RPC runtime cannot send it again.
			yield* Context.get(yield* AtomRegistry.getResult(registry, Client.runtime, {suspendOnWaiting: true}), Client)(
				'people.admit',
				args
			)
		}),
		endSession: Effect.fnUntraced(function* (registry: AtomRegistry.AtomRegistry, id: string) {
			yield* Context.get(yield* AtomRegistry.getResult(registry, Client.runtime, {suspendOnWaiting: true}), Client)(
				'sessions.end',
				{id}
			)
		}),
		people: Atom.family((viewer: UserId) =>
			saved.read(
				peopleAtoms(viewer),
				copy => {
					if (copy.viewer.id !== viewer) return undefined
					return copy.people
				},
				true
			)
		),
		registerAlerts: Effect.fnUntraced(function* (
			registry: AtomRegistry.AtomRegistry,
			token: Redacted.Redacted<ApnsToken>
		) {
			yield* Context.get(yield* AtomRegistry.getResult(registry, Client.runtime, {suspendOnWaiting: true}), Client)(
				'alerts.register',
				{token}
			)
		}),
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
	args: {id: Schema.String},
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
	args: {next: Schema.optional(Schema.String)},
	error: AuthError
}) {}

// Once signed in, the page goes where the app that sent it here asked.
export class ReturnTo extends Command.Service<ReturnTo>()('Auth/ReturnTo', {args: {next: Schema.String}}) {}

// Auth's own part of what a host mounts on: its reads, and the commands that run on them.
export const layerAuth = pipe(Admit.layer, Layer.merge(EndSession.layer), Layer.provideMerge(AuthReads.layer))
