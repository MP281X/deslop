import {
	Array,
	Cause,
	DateTime,
	Effect,
	Function,
	MutableHashSet,
	MutableRef,
	Option,
	Predicate,
	Random,
	Result,
	Schema,
	Scope,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'
import type {Context} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'
import {Router} from 'effect/ui'

import {ageOf} from '@deslop/components/format'

import {clockAtom} from '#client/clock.ts'
import {isDeniedCause} from '#client/live-stream.ts'
import type {Shell} from '#client/shell.ts'
import {AuthError, AuthReason, UserId} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

const LIMIT = 1_500_000

export class SnapshotError extends Schema.TaggedError<SnapshotError, {readonly brand: unique symbol}>()(
	'SnapshotError',
	{cause: Schema.Defect()}
) {}

// When a saved read may show the live one: at once, or only after the account is admitted.
export type ReadStart = typeof ReadStart.Type
export const ReadStart = Schema.Literals(['immediately', 'afterAdmission'])

export type SnapshotEntry = typeof SnapshotEntry.Type
export const SnapshotEntry = Schema.Literals(['copy', 'epoch', 'signOut'])

export type SnapshotStorage = {
	readonly read: (entry: SnapshotEntry) => Effect.Effect<Option.Option<string>>
	readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, SnapshotError>
	readonly write: (entry: SnapshotEntry, text: string) => Effect.Effect<void, SnapshotError>
}

export type SnapshotHost = {
	readonly app: string
	readonly hasSession: Option.Option<Effect.Effect<boolean>>
	readonly origin: string
	readonly storage: SnapshotStorage
}

// Which app, origin and epoch a saved copy belongs to, and whose account it was saved under.
class Binding extends Schema.Class<Binding, {readonly brand: unique symbol}>('runtime/Binding')({
	app: Schema.String,
	epoch: Schema.String,
	origin: Schema.String,
	owner: UserId,
	savedAt: Schema.DateTimeUtcFromMillis,
	signOut: Schema.Boolean,
	version: Schema.Literal(1)
}) {
	static belongsTo(binding: Binding, host: SnapshotHost, epoch: string) {
		return binding.app === host.app && binding.origin === host.origin && binding.epoch === epoch
	}
}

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
						Option.map(Struct.get('value'))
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
					if (Predicate.isUndefined(epoch)) return Option.none()
					const found = pipe(
						yield* storage.read('copy'),
						Option.filter(text => String.length(text) <= LIMIT),
						Option.flatMap(Schema.decodeOption(Text)),
						Option.filter(copy => Binding.belongsTo(copy.key, host, epoch))
					)
					const session = yield* pipe(
						found,
						Option.filter(copy => copy.key.signOut),
						Option.match({
							onNone: () => Effect.succeed(true),
							onSome: () => Option.getOrElse(host.hasSession, () => Effect.succeed(true))
						})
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
					const stamp = epoch ?? `${DateTime.formatIso(yield* DateTime.now)}:${yield* Random.next}`
					const text = yield* Schema.encodeEffect(Text)({
						key: Binding.make({
							app: host.app,
							epoch: stamp,
							origin: host.origin,
							owner: account.id,
							savedAt: yield* DateTime.now,
							signOut: account.signOut,
							version: 1
						}),
						value
					})
					if (String.length(text) > LIMIT) {
						yield* storage.remove('copy')
						return
					}
					if (Predicate.isUndefined(epoch)) yield* storage.write('epoch', stamp)
					if (Option.contains(yield* storage.read('epoch'), stamp)) yield* storage.write('copy', text)
				})
			}
		}
	}
}

export const SAVED_VIEW = 'Saved view'

export function isSavedRead(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return (
		AsyncResult.isFailure(read) &&
		Option.exists(
			Cause.findErrorOption(read.cause),
			error => Schema.is(AuthError)(error) && String.startsWith(error.message, SAVED_VIEW)
		)
	)
}

export function savedNotice(read: AsyncResult.AsyncResult<unknown, unknown>) {
	if (!AsyncResult.isFailure(read) || read.waiting || !isSavedRead(read)) return Option.none<string>()
	return pipe(Cause.findErrorOption(read.cause), Option.filter(Schema.is(AuthError)), Option.map(Struct.get('message')))
}

// One typed, presentation-only copy per app, shown during refresh after admission or when offline. The RPC atoms are authoritative and only their successful values earn a write.
export const deviceView = Effect.fn('Snapshot.deviceView')(function* <A, R extends {readonly _tag: string}>(
	shell: Context.Service.Shape<typeof Shell>,
	schema: Schema.Codec<A, unknown>,
	routes: {readonly parse: (path: string) => Option.Option<R>},
	select: (
		read: <B>(atom: Atom.Atom<AsyncResult.AsyncResult<B, unknown>>) => Option.Option<B>,
		route: R
	) => Option.Option<NoInfer<A>>,
	options: {readonly admin?: true} = {}
) {
	const router = yield* Router.Router
	const registry = yield* AtomRegistry.AtomRegistry
	const scope = yield* Scope.Scope
	const tracked = MutableHashSet.empty<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>()
	const snapshot = shell.snapshot(schema)
	const copyAtom = Atom.keepAlive(Atom.make(yield* snapshot.load))
	const slowAtom = Atom.make(Effect.delay(Effect.void, '2 seconds'))
	const refusedAtom = Atom.keepAlive(Atom.make(-1))
	const availableAtom = Atom.readable(get => {
		const generation = get(shell.credentials)
		const account = get(shell.account)
		if (generation !== 0 || get(shell.blocked) || get(refusedAtom) === generation) {
			return undefined
		}
		if (AsyncResult.isFailure(account) && isDeniedCause(account.cause)) return undefined
		if (options.admin && AsyncResult.isSuccess(account) && !account.value.admin) return undefined
		return Option.getOrUndefined(get(copyAtom))
	})

	yield* router.changes.pipe(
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
							generation,
							value: Option.none()
						} as const
					}
					const route = Option.getOrUndefined(routes.parse(location.url))
					if (Predicate.isUndefined(route)) return undefined
					const denied = MutableRef.make(false)
					const atoms = MutableHashSet.empty<Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>()
					const value = select(atom => {
						MutableHashSet.add(atoms, atom)
						const read = get(atom)
						if (AsyncResult.isFailure(read) && isDeniedCause(read.cause)) MutableRef.set(denied, true)
						if (AsyncResult.isSuccess(read)) return Option.some(read.value)
						return Option.none()
					}, route)
					if (MutableRef.get(denied)) return {atoms, denied: true, generation, value: Option.none()} as const
					return {
						atoms,
						denied: false,
						generation,
						value: Option.filter(value, () => generation !== get(refusedAtom))
					} as const
				},
				Atom.readable,
				Atom.toStream
			)
		),
		Stream.changes,
		Stream.runForEach(
			Effect.fnUntraced(function* (current) {
				if (Predicate.isUndefined(current) || current.generation !== registry.get(shell.credentials)) return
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
				if (Option.isNone(current.value)) return
				// A remounted read may need the copy before the write to disk finishes. Never roll back to the launch snapshot.
				const account = registry.get(shell.account)
				if (
					current.generation === 0 &&
					registry.get(shell.credentials) === 0 &&
					AsyncResult.isSuccess(account) &&
					!registry.get(shell.blocked) &&
					registry.get(refusedAtom) !== 0
				) {
					registry.set(
						copyAtom,
						Option.some({savedAt: yield* DateTime.now, signOut: account.value.signOut, value: current.value.value})
					)
				}
				yield* snapshot.save(current.generation, current.value.value)
			})
		),
		Effect.forkScoped
	)

	return {
		read<B, E>(
			live: Atom.Atom<AsyncResult.AsyncResult<B, E>>,
			project: (value: A, signOut: boolean) => Option.Option<B>,
			start: ReadStart = 'immediately'
		) {
			return Atom.readable(
				get => {
					const answer = get(shell.account)
					const result =
						start === 'afterAdmission' && !AsyncResult.isSuccess(answer) ? AsyncResult.initial<B, E>() : get(live)
					if (
						Option.isSome(AsyncResult.value(result)) ||
						(AsyncResult.isFailure(result) && isDeniedCause(result.cause))
					) {
						return result
					}
					const found = get(availableAtom)
					if (Predicate.isUndefined(found) || (get(shell.reachable) && !AsyncResult.isSuccess(answer))) return result
					return Option.match(project(found.value, found.signOut), {
						onNone: () => result,
						onSome: value => {
							const waiting =
								get(shell.reachable) && AsyncResult.isInitial(result) && AsyncResult.isInitial(get(slowAtom))
							const age = ageOf(found.savedAt, get(clockAtom('1 minute')))
							const message = age === 'now' ? SAVED_VIEW : `${SAVED_VIEW} · ${age} ago`
							return AsyncResult.failureWithPrevious(
								Cause.fail(AuthError.make({message, reason: AuthReason.cases.Unavailable.make({})})),
								{
									previous: Option.some(AsyncResult.success(value, {timestamp: DateTime.toEpochMillis(found.savedAt)})),
									waiting
								}
							)
						}
					})
				},
				() => registry.refresh(live)
			)
		},
		signOut: Atom.map(availableAtom, found => found?.signOut === true)
	}
})
