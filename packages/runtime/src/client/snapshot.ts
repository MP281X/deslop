import {Router} from '@effect/ui'

import {
	Array,
	Boolean,
	Cause,
	Clock,
	Context,
	Effect,
	Equal,
	Function,
	MutableHashSet,
	MutableRef,
	Option,
	Random,
	Result,
	Schema,
	Scope,
	Stream,
	String,
	pipe
} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import type {Absent} from '@deslop/components/model'

import {isDeniedCause} from '#client/live-stream.ts'
import type {Shell} from '#client/shell.ts'
import {AuthError, UserId} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

const LIMIT = 1_500_000

export class SnapshotError extends Schema.TaggedError<SnapshotError>()('SnapshotError', {cause: Schema.Defect()}) {}

export type SnapshotEntry = typeof SnapshotEntry.Type
const SnapshotEntry = Schema.Literals(['copy', 'epoch', 'signOut'])

export type SnapshotStorage = {
	readonly read: (entry: SnapshotEntry) => Effect.Effect<Option.Option<string>>
	readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, SnapshotError>
	readonly write: (entry: SnapshotEntry, text: string) => Effect.Effect<void, SnapshotError>
}

export type SnapshotHost = {
	readonly app: string
	readonly hasSession?: Effect.Effect<boolean>
	readonly origin: string
	readonly storage: SnapshotStorage
}

type Binding = typeof Binding.Type
const Binding = Schema.Struct({
	app: Schema.String,
	epoch: Schema.String,
	origin: Schema.String,
	owner: UserId,
	signOut: Schema.Boolean,
	version: Schema.Literal(1)
})

// The key on disk is a local revocation marker, not a credential and not evidence of admission.
export function deviceSnapshots(host: SnapshotHost) {
	const storage = host.storage
	const signedOut = storage.read('signOut')

	return {
		clear: Effect.map(
			Effect.all([storage.remove('epoch'), storage.remove('copy')], {concurrency: 1, mode: 'result'}),
			Array.every(Result.isSuccess)
		),
		signOut: <A>(schema: Schema.Codec<A, unknown>) => {
			const Text = Schema.fromJsonString(
				Schema.Struct({app: Schema.String, origin: Schema.String, value: schema, version: Schema.Literal(1)})
			)
			return {
				read: Effect.map(signedOut, found =>
					pipe(
						found,
						Option.flatMap(Schema.decodeOption(Text)),
						Option.filter(entry => entry.app === host.app && entry.origin === host.origin),
						Option.map(entry => entry.value)
					)
				),
				remove: storage.remove('signOut'),
				write: (value: A) =>
					Effect.flatMap(Schema.encodeEffect(Text)({app: host.app, origin: host.origin, value, version: 1}), text =>
						storage.write('signOut', text)
					)
			}
		},
		snapshot: <A>(schema: Schema.Codec<A, unknown>) => {
			const Text = Schema.fromJsonString(Schema.Struct({key: Binding, value: schema}))

			return {
				load: Effect.gen(function* () {
					if (Option.isSome(yield* signedOut)) return Option.none()
					const epoch = yield* Effect.map(storage.read('epoch'), Option.getOrUndefined)
					if (epoch === undefined) return Option.none()
					const found = pipe(
						yield* storage.read('copy'),
						Option.filter(text => String.length(text) <= LIMIT),
						Option.flatMap(Schema.decodeOption(Text)),
						Option.filter(
							copy => copy.key.app === host.app && copy.key.origin === host.origin && copy.key.epoch === epoch
						)
					)
					const session = yield* pipe(
						found,
						Option.filter(copy => copy.key.signOut),
						Option.match({onNone: () => Effect.succeed(true), onSome: () => host.hasSession ?? Effect.succeed(true)})
					)
					if (!Option.contains(yield* storage.read('epoch'), epoch)) return Option.none()
					if (Option.isSome(yield* signedOut)) return Option.none()
					if (Option.isSome(found) && session) return found
					yield* Effect.ignore(storage.remove('copy'), {log: 'Warn'})
					return Option.none()
				}),
				save: Effect.fnUntraced(function* (account: Account, value: A) {
					if (Option.isSome(yield* signedOut)) return
					const epoch = yield* Effect.map(storage.read('epoch'), Option.getOrUndefined)
					const stamp = epoch ?? `${yield* Clock.currentTimeMillis}:${yield* Random.next}`
					const text = yield* Schema.encodeEffect(Text)({
						key: {
							app: host.app,
							epoch: stamp,
							origin: host.origin,
							owner: account.id,
							signOut: account.signOut,
							version: 1
						},
						value
					})
					if (String.length(text) > LIMIT) {
						yield* storage.remove('copy')
						return
					}
					if (epoch === undefined) yield* storage.write('epoch', stamp)
					if (Option.contains(yield* storage.read('epoch'), stamp)) yield* storage.write('copy', text)
				})
			}
		}
	}
}

// A cold link to the default route is still a link, not permission to replace it with a saved route.
export class SnapshotLaunch extends Context.Service<SnapshotLaunch, Effect.Effect<boolean>>()(
	'@deslop/runtime/client/snapshot/SnapshotLaunch'
) {}

export const SAVED_VIEW = 'Saved view · not current'
const savedRead = Cause.fail(AuthError.make({error: 'temporarily_unavailable', message: SAVED_VIEW}))

export function isSavedRead(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return (
		AsyncResult.isFailure(read) &&
		Option.exists(
			Cause.findErrorOption(read.cause),
			error => Schema.is(AuthError)(error) && error.message === SAVED_VIEW
		)
	)
}

// One typed, presentation-only copy per app. The RPC atoms are authoritative and only their successful values earn a write.
export const deviceView = Effect.fnUntraced(function* <A, R extends {readonly _tag: string}>(
	shell: Context.Service.Shape<typeof Shell>,
	schema: Schema.Codec<A, unknown>,
	routes: {readonly parse: (path: string) => Option.Option<R>; readonly print: (route: R) => string},
	select: (read: <B>(atom: Atom.Atom<AsyncResult.AsyncResult<B, unknown>>) => B | Absent, route: R) => A | Absent,
	options: {readonly admin?: true; readonly route?: (route: R, value: A) => R} = {}
) {
	const router = yield* Router.Router
	const registry = yield* AtomRegistry.AtomRegistry
	const scope = yield* Scope.Scope
	const tracked = MutableHashSet.empty<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>()
	const launch = yield* Effect.serviceOption(SnapshotLaunch)
	const start = router.location()
	const snapshot = shell.snapshot(Schema.Struct({path: Schema.String, value: schema}))
	const copy = Option.getOrUndefined(yield* snapshot.load)
	const refusedAtom = Atom.keepAlive(Atom.make(-1))
	const availableAtom = Atom.readable(get => {
		const generation = get(shell.credentials)
		const account = get(shell.account)
		if (copy === undefined || generation !== 0 || get(shell.blocked) || get(refusedAtom) === generation) {
			return undefined
		}
		if (AsyncResult.isFailure(account) && isDeniedCause(account.cause)) return undefined
		if (options.admin && AsyncResult.isSuccess(account) && !account.value.admin) return undefined
		return copy
	})

	if (
		start.url === '/' &&
		copy !== undefined &&
		(yield* Option.getOrElse(launch, () => Effect.succeed(true))) &&
		router.location() === start &&
		registry.get(availableAtom) !== undefined
	) {
		const route = Option.getOrUndefined(routes.parse(copy.value.path))
		if (route !== undefined) yield* router.replace(route)
	}

	yield* pipe(
		router.changes,
		Stream.switchMap(
			Function.flow(
				(location: Router.Location) => (get: Atom.AtomContext) => {
					const generation = get(shell.credentials)
					const account = get(shell.account)
					if (get(shell.blocked) || !AsyncResult.isSuccess(account)) return undefined
					if (options.admin && !account.value.admin) {
						return {
							atoms: MutableHashSet.empty<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>(),
							denied: true,
							generation
						} as const
					}
					const route = Option.getOrUndefined(routes.parse(location.url))
					if (route === undefined) return undefined
					const denied = MutableRef.make(false)
					const atoms = MutableHashSet.empty<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>()
					const value = select(atom => {
						MutableHashSet.add(atoms, atom)
						const read = get(atom)
						if (AsyncResult.isFailure(read) && isDeniedCause(read.cause)) MutableRef.set(denied, true)
						if (AsyncResult.isSuccess(read)) return read.value
						return undefined
					}, route)
					if (MutableRef.get(denied)) return {atoms, denied: true, generation} as const
					if (value === undefined || generation === get(refusedAtom)) return {atoms, denied: false, generation} as const
					return {
						atoms,
						denied: false,
						generation,
						value: {path: routes.print(options.route?.(route, value) ?? route), value}
					} as const
				},
				Atom.readable,
				Atom.toStream
			)
		),
		Stream.changesWith((before, after) => Equal.equals(before, after)),
		Stream.runForEach(
			Effect.fnUntraced(function* (current) {
				if (current === undefined || current.generation !== registry.get(shell.credentials)) return
				yield* Effect.forEach(
					current.atoms,
					atom => {
						if (MutableHashSet.has(tracked, atom)) return Effect.void
						MutableHashSet.add(tracked, atom)
						return Effect.provideService(shell.trackRead(atom), Scope.Scope, scope)
					},
					{concurrency: 1, discard: true}
				)
				if (current.denied) {
					if (registry.get(refusedAtom) === current.generation) return
					registry.set(refusedAtom, current.generation)
					yield* shell.refuseSnapshot(current.generation)
					return
				}
				if (current.value !== undefined) yield* snapshot.save(current.generation, current.value)
			})
		),
		Effect.forkScoped
	)

	return {
		read<B, E>(
			live: Atom.Atom<AsyncResult.AsyncResult<B, E>>,
			project: (value: A, signOut: boolean) => B | Absent,
			afterAdmission = false
		) {
			return Atom.readable(
				get => {
					const answer = get(shell.account)
					const result = Boolean.match(afterAdmission && !AsyncResult.isSuccess(answer), {
						onFalse: () => get(live),
						onTrue: () => AsyncResult.initial<B, E>()
					})
					if (
						Option.isSome(AsyncResult.value(result)) ||
						(AsyncResult.isFailure(result) && isDeniedCause(result.cause))
					) {
						return result
					}
					const found = get(availableAtom)
					if (found === undefined) return result
					const value = project(found.value.value, found.signOut)
					if (value === undefined) return result
					return AsyncResult.failureWithPrevious(savedRead, {previous: Option.some(AsyncResult.success(value))})
				},
				() => registry.refresh(live)
			)
		},
		signOut: Atom.map(availableAtom, found => found?.signOut === true)
	}
})
