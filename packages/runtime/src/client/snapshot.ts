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
	readonly read: (entry: SnapshotEntry) => Effect.Effect<Option.Option<string>, SnapshotError>
	readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, SnapshotError>
	readonly write: (entry: SnapshotEntry, text: string) => Effect.Effect<void, SnapshotError>
}

export type SnapshotHostOptions = {
	readonly app: string
	readonly clearFiles?: Effect.Effect<void, SnapshotError>
	readonly hasSession: Option.Option<Effect.Effect<boolean, AuthError>>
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

// The key on disk is a local revocation marker, not a credential and not evidence of admission.
export function deviceSnapshots(host: SnapshotHostOptions) {
	const storage = host.storage
	const signedOut = storage.read('signOut')

	const clear = Effect.map(
		Effect.all([storage.remove('epoch'), storage.remove('copy'), host.clearFiles ?? Effect.void], {
			concurrency: 1,
			mode: 'result'
		}),
		Array.every(Result.isSuccess)
	)
	return {
		clear,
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
		snapshot: <A>(schema: Schema.Codec<A, unknown>, options: {readonly compact?: (value: A) => A} = {}) => {
			const Text = Schema.fromJsonString(Schema.Struct({key: Binding, value: schema}))

			return {
				load: Effect.gen(function* () {
					const [marker, first, text] = yield* Effect.all([signedOut, storage.read('epoch'), storage.read('copy')], {
						concurrency: 'unbounded'
					})
					if (
						Option.isSome(marker) ||
						Option.isNone(first) ||
						Option.isNone(text) ||
						String.length(text.value) > LIMIT
					) {
						return Option.none()
					}
					const found = Option.getOrUndefined(Schema.decodeOption(Text)(text.value))
					if (Predicate.isUndefined(found)) return Option.none()
					const matches = Binding.belongsTo(found.key, host, first.value)
					const session = yield* matches && found.key.signOut && Option.isSome(host.hasSession)
						? host.hasSession.value
						: Effect.succeed(true)
					const [epoch, last] = yield* Effect.all([storage.read('epoch'), signedOut], {concurrency: 'unbounded'})
					if (!Option.contains(epoch, first.value) || Option.isSome(last)) return Option.none()
					if (matches && session) return Option.some(found)
					yield* clear
					return Option.none()
				}).pipe(Effect.option, Effect.map(Option.flatten)),
				save: Effect.fnUntraced(function* (account: Account, value: A) {
					if (Option.isSome(yield* signedOut)) return false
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
					const full = yield* Schema.encodeEffect(Text)({key, value})
					const text = yield* String.length(full) > LIMIT && Predicate.isNotUndefined(options.compact)
						? Schema.encodeEffect(Text)({key, value: options.compact(value)})
						: Effect.succeed(full)
					if (String.length(text) > LIMIT) {
						// A newer list may have withdrawn items. Retire only the view, never its independently kept files.
						yield* storage.remove('copy')
						return yield* SnapshotError.make({cause: 'The offline view is too large'})
					}
					if (Predicate.isUndefined(epoch)) yield* storage.write('epoch', stamp)
					if (!Option.contains(yield* storage.read('epoch'), stamp)) return false
					yield* storage.write('copy', text)
					return true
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
			Cause.fail(
				AuthError.make({
					cause: Option.some(SAVED_VIEW),
					message: SAVED_VIEW,
					reason: AuthReason.cases.Unavailable.make({})
				})
			),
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

// One typed, presentation-only copy per app, shown while refreshing. The RPC atoms are authoritative and only their successful values earn a write.
export const deviceView = Effect.fn('Snapshot.deviceView')(function* <A, R extends {readonly _tag: string}>(
	shell: Context.Service.Shape<typeof Shell>,
	schema: Schema.Codec<A, unknown>,
	routes: {readonly parse: (path: string) => Option.Option<R>},
	select: (
		read: <B>(atom: Atom.Atom<AsyncResult.AsyncResult<B, unknown>>) => Option.Option<B>,
		route: R,
		previous: Option.Option<NoInfer<A>>
	) => Option.Option<NoInfer<A>>,
	options: {readonly compact?: (value: NoInfer<A>) => NoInfer<A>} = {}
) {
	const router = yield* Router.Router
	const registry = yield* AtomRegistry.AtomRegistry
	const snapshot = shell.snapshot(schema, options)
	const copyAtom = Atom.keepAlive(Atom.make(Option.map(yield* snapshot.load, copy => ({...copy, generation: 0}))))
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
				const account = registry.get(shell.account)
				if (
					registry.get(shell.credentials) === current.generation &&
					AsyncResult.isSuccess(account) &&
					!registry.get(shell.blocked) &&
					registry.get(refusedAtom) !== current.generation
				) {
					registry.set(
						copyAtom,
						Option.some({
							generation: current.generation,
							savedAt: yield* DateTime.now,
							signOut: account.value.signOut,
							value
						})
					)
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
					if (Predicate.isUndefined(found)) {
						return result
					}
					return Option.match(project(found.value, found.signOut), {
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
		signOut: Atom.map(availableAtom, found => found?.signOut === true)
	}
})
