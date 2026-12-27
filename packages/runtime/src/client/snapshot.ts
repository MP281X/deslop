import {
	Array,
	Cause,
	DateTime,
	Effect,
	Equal,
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

import {isDeniedCause} from '#client/live-stream.ts'
import type {Shell} from '#client/shell.ts'
import {AuthError, UserId} from '#shared/auth.ts'
import type {Account} from '#shared/schema.ts'

const LIMIT = 1_500_000
const SAVED_VIEW = 'Saved view'

export class SnapshotError extends Schema.TaggedError<SnapshotError, {readonly brand: unique symbol}>()(
	'SnapshotError',
	{cause: Schema.Defect()}
) {}

export type SnapshotEntry = typeof SnapshotEntry.Type
export const SnapshotEntry = Schema.Literals(['copy', 'epoch', 'place'])

export type SnapshotStorage = {
	readonly read: (entry: SnapshotEntry) => Effect.Effect<Option.Option<string>, SnapshotError>
	readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, SnapshotError>
	readonly write: (entry: SnapshotEntry, text: string) => Effect.Effect<void, SnapshotError>
}

export type SnapshotHostOptions = {
	readonly app: string
	readonly clearFiles?: readonly Effect.Effect<void, SnapshotError>[]
	readonly hasSession: Effect.Effect<boolean, AuthError>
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
	static belongsTo(binding: Binding, host: SnapshotHostOptions, epoch: string) {
		return binding.app === host.app && binding.origin === host.origin && binding.epoch === epoch
	}
}

// Whose a copy is, whatever it holds.
const Kept = Schema.fromJsonString(Schema.Struct({key: Binding}))

// The key on disk is a local revocation marker, not a credential and not evidence of admission.
export function deviceSnapshots(host: SnapshotHostOptions) {
	const storage = host.storage

	const clear = Effect.gen(function* () {
		// Under nobody's name first: what a clear cut short leaves is cleared again before anyone is let in or saves beside it.
		const marked = yield* Effect.result(storage.write('epoch', ''))
		const cleared = yield* Effect.all([storage.remove('copy'), storage.remove('place'), ...(host.clearFiles ?? [])], {
			concurrency: 1,
			mode: 'result'
		})
		if (Result.isSuccess(marked) && !Array.every(cleared, Result.isSuccess)) return false
		return Array.every([...cleared, yield* Effect.result(storage.remove('epoch'))], Result.isSuccess)
	})
	return {
		clear,
		// Whether something is kept here, and under whose key; one that names nobody may be anyone's.
		kept: Effect.gen(function* () {
			const epoch = yield* storage.read('epoch')
			const copy = Option.flatMap(yield* storage.read('copy'), Schema.decodeOption(Kept))
			return Option.map(epoch, stamp =>
				pipe(
					copy,
					Option.map(Struct.get('key')),
					Option.filter(key => Binding.belongsTo(key, host, stamp))
				)
			)
		}),
		snapshot: <A>(schema: Schema.Codec<A, unknown>) => {
			const Text = Schema.fromJsonString(Schema.Struct({key: Binding, value: schema}))

			return {
				load: Effect.gen(function* () {
					const [first, text, signedIn] = yield* Effect.all(
						[storage.read('epoch'), storage.read('copy'), Effect.result(host.hasSession)],
						{concurrency: 'unbounded'}
					)
					if (Option.isNone(first) || Option.isNone(text) || String.length(text.value) > LIMIT) {
						return Option.none()
					}
					const found = Option.getOrUndefined(Schema.decodeOption(Text)(text.value))
					if (Predicate.isUndefined(found)) return Option.none()
					const matches = Binding.belongsTo(found.key, host, first.value)
					const session = !matches || !found.key.signOut || (yield* Effect.fromResult(signedIn))
					if (!Option.contains(yield* storage.read('epoch'), first.value)) return Option.none()
					if (matches && session) return Option.some(found)
					yield* clear
					return Option.none()
				}),
				save: Effect.fnUntraced(function* (account: Account, value: A) {
					const epoch = yield* Effect.map(storage.read('epoch'), Option.getOrUndefined)
					const stamp = epoch ?? `${DateTime.formatIso(yield* DateTime.now)}:${yield* Random.next}`
					const key = Binding.make({
						app: host.app,
						epoch: stamp,
						origin: host.origin,
						owner: account.id,
						savedAt: yield* DateTime.now,
						signOut: account.signOut,
						version: 1
					})
					const text = yield* Schema.encodeEffect(Text)({key, value})
					const fits = String.length(text) <= LIMIT
					if (Predicate.isUndefined(epoch)) yield* storage.write('epoch', stamp)
					if (!Option.contains(yield* storage.read('epoch'), stamp)) return false
					// A newer list may have withdrawn items. Retire only the view, never its independently kept files, which stay under their owner's key.
					yield* storage.write('copy', yield* fits ? Effect.succeed(text) : Schema.encodeEffect(Kept)({key}))
					if (!fits) return yield* SnapshotError.make({cause: 'The offline view is too large'})
					return true
				})
			}
		}
	}
}

export function isSavedRead(read: AsyncResult.AsyncResult<unknown, unknown>) {
	return (
		AsyncResult.isFailure(read) &&
		Option.exists(
			Cause.findErrorOption(read.cause),
			error => Schema.is(AuthError)(error) && Option.contains(error.cause, SAVED_VIEW)
		)
	)
}

export function savedRead<A, E = never>(
	value: A,
	savedAt: DateTime.Utc,
	options: {readonly live?: AsyncResult.AsyncResult<unknown, E>; readonly waiting: boolean}
) {
	// A copy can contain sections refreshed at different times. Only the data itself can date an individual section.
	return AsyncResult.failureWithPrevious(
		// Why the live read is not there follows the mark of a copy.
		Cause.combine(
			Cause.fail(AuthError.make({cause: Option.some(SAVED_VIEW), message: SAVED_VIEW, reason: 'Unavailable'})),
			Predicate.isNotUndefined(options.live) && AsyncResult.isFailure(options.live) ? options.live.cause : Cause.empty
		),
		{
			previous: Option.some(AsyncResult.success(value, {timestamp: DateTime.toEpochMillis(savedAt)})),
			waiting: options.waiting
		}
	)
}

// Why the live read is not there, for a copy shown in its place; none while no answer has come.
export function liveCause(read: AsyncResult.Failure<unknown, unknown>) {
	return pipe(
		Array.drop(read.cause.reasons, 1),
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(reasons => Cause.fromReasons(reasons))
	)
}

type LiveRead = Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>

function canCopy(
	registry: AtomRegistry.AtomRegistry,
	shell: Context.Service.Shape<typeof Shell>,
	generation: number,
	refused: Atom.Atom<number>
) {
	const account = registry.get(shell.account)
	return (
		registry.get(shell.credentials) === generation &&
		AsyncResult.isSuccess(account) &&
		!registry.get(shell.blocked) &&
		registry.get(refused) !== generation
	)
}

// One typed, presentation-only copy per app, shown while refreshing. The RPC atoms are authoritative and only their successful values earn a write.
export const deviceView = Effect.fnUntraced(function* <A, R extends {readonly _tag: string}>(
	shell: Context.Service.Shape<typeof Shell>,
	schema: Schema.Codec<A, unknown>,
	routes: {readonly parse: (path: string) => Option.Option<R>},
	select: (
		read: <B>(atom: Atom.Atom<AsyncResult.AsyncResult<B, unknown>>) => Option.Option<B>,
		route: R,
		previous: Option.Option<NoInfer<A>>
	) => Option.Option<NoInfer<A>>
) {
	const router = yield* Router.Router
	const registry = yield* AtomRegistry.AtomRegistry
	const snapshot = shell.snapshot(schema)
	const loaded = yield* snapshot.load
	const copyAtom = Atom.keepAlive(
		Atom.make(Option.map(loaded, copy => ({generation: 0, savedAt: copy.savedAt, value: copy.value})))
	)
	// The copy written since the launch, which trails the one shown while a write waits or after it failed. The launch's own is written again by its first answer, even an equal one, so its date is when it last held.
	const written = MutableRef.make(Option.none<{readonly generation: number; readonly value: A}>())
	const slowAtom = Atom.make(Effect.delay(Effect.void, '2 seconds'))
	const refusedAtom = Atom.keepAlive(Atom.make(-1))
	const availableAtom = Atom.readable(get => {
		const generation = get(shell.credentials)
		if (!get(shell.canReopen) || get(refusedAtom) === generation) {
			return undefined
		}
		return Option.getOrUndefined(Option.filter(get(copyAtom), copy => copy.generation === generation))
	})

	// Retry asks again for what the address shown reads, not for what an earlier one did.
	const tracker = Effect.gen(function* () {
		const scope = yield* Scope.Scope
		const seen = MutableHashSet.empty<LiveRead>()
		const track = Effect.fnUntraced(function* (atom: LiveRead) {
			if (MutableHashSet.has(seen, atom)) return
			MutableHashSet.add(seen, atom)
			yield* Effect.provideService(shell.trackRead(atom), Scope.Scope, scope)
		})
		return (view: Option.Option<{readonly atoms: MutableHashSet.MutableHashSet<LiveRead>}>) =>
			pipe(
				Option.toArray(view),
				Array.flatMap(found => Array.fromIterable(found.atoms)),
				Effect.forEach(track, {concurrency: 1, discard: true})
			)
	})

	yield* router.changes.pipe(
		Stream.switchMap(
			Function.flow(
				(location: Router.Location) => (get: Atom.AtomContext) => {
					const generation = get(shell.credentials)
					const account = get(shell.account)
					if (get(shell.blocked) || !AsyncResult.isSuccess(account)) return undefined
					const route = Option.getOrUndefined(routes.parse(location.url))
					if (Predicate.isUndefined(route)) return undefined
					const denied = MutableRef.make(false)
					const liveValue = MutableRef.make(false)
					const atoms = MutableHashSet.empty<LiveRead>()
					const value = select(
						atom => {
							MutableHashSet.add(atoms, atom)
							const read = get(atom)
							if (AsyncResult.isFailure(read) && isDeniedCause(read.cause)) MutableRef.set(denied, true)
							if (AsyncResult.isSuccess(read)) {
								MutableRef.set(liveValue, true)
								return Option.some(read.value)
							}
							return Option.none()
						},
						route,
						Option.map(Option.fromUndefinedOr(get.once(availableAtom)), Struct.get('value'))
					)
					if (MutableRef.get(denied)) return {atoms, denied: true, generation, value: Option.none()} as const
					// Never equal to the view before it: the same answer again is still news after a write that failed.
					return Equal.byReference({
						atoms,
						denied: false,
						generation,
						value: Option.filter(value, () => MutableRef.get(liveValue) && generation !== get(refusedAtom))
					} as const)
				},
				Atom.readable,
				Atom.toStream,
				Stream.map(Option.fromUndefinedOr),
				views => Stream.unwrap(Effect.map(tracker, track => Stream.tap(views, track)))
			)
		),
		Stream.runForEach(
			Effect.fnUntraced(function* (view) {
				const current = Option.getOrUndefined(view)
				if (Predicate.isUndefined(current) || current.generation !== registry.get(shell.credentials)) return
				if (current.denied) {
					if (registry.get(refusedAtom) === current.generation) return
					registry.set(refusedAtom, current.generation)
					yield* shell.refuseSnapshot(current.generation)
					return
				}
				const value = Option.getOrUndefined(current.value)
				if (Predicate.isUndefined(value)) return
				if (
					Option.exists(
						MutableRef.get(written),
						saved => saved.generation === current.generation && Equal.equals(saved.value, value)
					)
				) {
					return
				}
				// A remounted read may need the copy before the write to disk finishes. Never roll back to the launch snapshot.
				if (canCopy(registry, shell, current.generation, refusedAtom)) {
					registry.set(copyAtom, Option.some({generation: current.generation, savedAt: yield* DateTime.now, value}))
				}
				// After a write that failed the disk may hold any copy or none, so whatever comes next is written.
				MutableRef.set(
					written,
					(yield* snapshot.save(current.generation, value))
						? Option.some({generation: current.generation, value})
						: Option.none()
				)
			})
		),
		Effect.forkScoped
	)

	return {
		read<B, E>(live: Atom.Atom<AsyncResult.AsyncResult<B, E>>, project: (value: A) => Option.Option<B>) {
			return Atom.readable(
				get => {
					const result = get(live)
					if (
						Option.isSome(AsyncResult.value(result)) ||
						(AsyncResult.isFailure(result) && isDeniedCause(result.cause))
					) {
						return result
					}
					const found = get(availableAtom)
					if (Predicate.isUndefined(found)) {
						return result
					}
					return Option.match(project(found.value), {
						onNone: () => result,
						onSome: value => {
							const waiting =
								get(shell.reachable) && AsyncResult.isInitial(result) && AsyncResult.isInitial(get(slowAtom))
							return savedRead(value, found.savedAt, {live: result, waiting})
						}
					})
				},
				() => registry.refresh(live)
			)
		},
		reopened: Option.map(loaded, Struct.get('value'))
	}
})
