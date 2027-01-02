import {
	Array,
	Cause,
	DateTime,
	Effect,
	Equal,
	Function,
	MutableRef,
	Option,
	Predicate,
	Result,
	Schema,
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
import {AuthError} from '#shared/auth.ts'

// Bound the device view, not the independent outbox.
const LIMIT = 1_500_000
const SAVED_VIEW = 'Saved view'

export class SnapshotError extends Schema.TaggedError<SnapshotError, {readonly brand: unique symbol}>()(
	'SnapshotError',
	{cause: Schema.Defect()}
) {}

export type SnapshotEntry = typeof SnapshotEntry.Type
export const SnapshotEntry = Schema.Literals(['copy', 'outbox', 'place', 'session', 'wipe'])

export type SnapshotStorage = {
	readonly read: (entry: SnapshotEntry) => Effect.Effect<Option.Option<string>, SnapshotError>
	readonly remove: (entry: SnapshotEntry) => Effect.Effect<void, SnapshotError>
	readonly write: (entry: SnapshotEntry, text: string) => Effect.Effect<void, SnapshotError>
}

export type SnapshotOptions<A> = {
	// Fast equality for large views so unchanged or newly changed copies skip structural hashing.
	readonly isSame?: (one: A, other: A) => boolean
	// What is left of a view once at least that many characters are taken out of it. Without it one too large is not kept.
	readonly smaller?: (value: A, excess: number) => A
}

export type SnapshotHostOptions = {
	readonly app: string
	// Browser cookie only. Missing or unreadable iPhone credentials never retire the saved view or outbox.
	readonly browserCookie?: Effect.Effect<Option.Option<string>>
	readonly clearFiles?: readonly Effect.Effect<void, SnapshotError>[]
	readonly origin: string
	readonly storage: SnapshotStorage
}

export function deviceSnapshots(host: SnapshotHostOptions) {
	const storage = host.storage
	const remove = Effect.map(
		Effect.all(
			[
				storage.remove('copy'),
				storage.remove('place'),
				storage.remove('outbox'),
				storage.remove('session'),
				...(host.clearFiles ?? [])
			],
			{concurrency: 1, mode: 'result'}
		),
		Array.every(Result.isSuccess)
	)
	// A wipe is an operation, not a property of a copy. Finish it after a crash before opening any saved data.
	const finish = Effect.gen(function* () {
		if (!(yield* remove)) return false
		return yield* Effect.isSuccess(storage.remove('wipe'))
	})
	const clear = storage
		.write('wipe', '1')
		.pipe(Effect.ignore({log: 'Warn', message: 'Could not journal sign-out'}), Effect.andThen(finish))
	const recover = Effect.gen(function* () {
		if (Option.isSome(yield* storage.read('wipe')) && !(yield* finish)) {
			return yield* SnapshotError.make({cause: 'Unfinished sign-out'})
		}
	})
	function read(entry: SnapshotEntry) {
		return Effect.andThen(recover, storage.read(entry))
	}
	return {
		clear,
		recover,
		snapshot: <A>(schema: Schema.Codec<A, unknown>, options: SnapshotOptions<NoInfer<A>> = {}) => {
			const Text = Schema.fromJsonString(
				Schema.Struct({
					key: Schema.Struct({
						app: Schema.String,
						origin: Schema.String,
						savedAt: Schema.DateTimeUtcFromMillis,
						signOut: Schema.Boolean
					}),
					value: schema
				})
			)
			return {
				load: Effect.gen(function* () {
					const copy = Option.getOrUndefined(Option.flatMap(yield* read('copy'), Schema.decodeOption(Text)))
					if (Predicate.isUndefined(copy)) return Option.none()
					if (copy.key.app !== host.app || copy.key.origin !== host.origin) return Option.none()
					if (Predicate.isNotUndefined(host.browserCookie)) {
						const cookie = yield* host.browserCookie
						if (copy.key.signOut && Option.isNone(cookie)) {
							yield* clear
							return Option.none()
						}
						// Another account signed in at Gateway since, so what the one before kept is not shown. It goes once a server names the new one.
						if (Option.isSome(cookie) && !Equal.equals(cookie, yield* read('session'))) return Option.none()
					}
					return Option.some(copy)
				}),
				save: Effect.fnUntraced(function* (session: {signOut: boolean}, value: A) {
					const key = {app: host.app, origin: host.origin, savedAt: yield* DateTime.now, signOut: session.signOut}
					const whole = yield* Schema.encodeEffect(Text)({key, value})
					const excess = String.length(whole) - LIMIT
					const smaller = options.smaller ?? Function.identity
					const text = yield* excess > 0
						? Schema.encodeEffect(Text)({key, value: smaller(value, excess)})
						: Effect.succeed(whole)
					// Never evict the last usable copy or the outbox to make space.
					if (String.length(text) > LIMIT) return yield* SnapshotError.make({cause: 'The offline view is too large'})
					yield* storage.write('copy', text)
					return true
				})
			}
		},
		storage: {...storage, read}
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

// One typed, presentation-only copy per app, shown while refreshing. The live queries are authoritative and only their successful values earn a write.
export const deviceView = Effect.fnUntraced(function* <A, R extends {readonly _tag: string}>(
	shell: Context.Service.Shape<typeof Shell>,
	kept: SnapshotOptions<NoInfer<A>> & {
		readonly routes: {readonly parse: (path: string) => Option.Option<R>}
		readonly schema: Schema.Codec<A, unknown>
	},
	select: (
		read: <B>(atom: Atom.Atom<AsyncResult.AsyncResult<B, unknown>>) => Option.Option<B>,
		route: R,
		previous: Option.Option<NoInfer<A>>
	) => Option.Option<NoInfer<A>>
) {
	const router = yield* Router.Router
	const registry = yield* AtomRegistry.AtomRegistry
	const snapshot = shell.snapshot(kept.schema, kept)
	const loaded = yield* snapshot.load
	const copyAtom = Atom.keepAlive(
		Atom.make(Option.map(loaded, copy => Equal.byReference({generation: 0, savedAt: copy.savedAt, value: copy.value})))
	)
	// The copy written since the launch, which trails the one shown while a write waits or after it failed. The launch's own is written again by its first answer, even an equal one, so its date is when it last held.
	const written = MutableRef.make(Option.none<{readonly generation: number; readonly value: A}>())
	const slowAtom = Atom.make(Effect.delay(Effect.void, '2 seconds'))
	const availableAtom = Atom.readable(get => {
		const generation = get(shell.credentials)
		if (!get(shell.canReopen)) return undefined
		return Option.getOrUndefined(Option.filter(get(copyAtom), copy => copy.generation === generation))
	})

	const locationAtom = Atom.make(router.changes)
	const viewAtom = Atom.readable(get => {
		const route = pipe(
			AsyncResult.value(get(locationAtom)),
			Option.flatMap(location => kept.routes.parse(location.url)),
			Option.getOrUndefined
		)
		if (Predicate.isUndefined(route)) return Option.none()

		const generation = get(shell.credentials)
		if (get(shell.blocked) || !AsyncResult.isSuccess(get(shell.account))) return Option.none()
		return Option.map(
			select(
				atom => {
					const result = get(atom)
					return AsyncResult.isSuccess(result) ? Option.some(result.value) : Option.none()
				},
				route,
				Option.map(Option.fromUndefinedOr(get.once(availableAtom)), Struct.get('value'))
			),
			found => Equal.byReference({generation, value: found})
		)
	})
	const sameView = kept.isSame ?? Equal.equals
	yield* Atom.toStream(viewAtom).pipe(
		Stream.runForEach(
			Effect.fnUntraced(function* (view) {
				if (Option.isNone(view)) return
				const generation = view.value.generation
				const value = view.value.value
				if (generation !== registry.get(shell.credentials) || registry.get(shell.blocked)) return
				if (
					Option.exists(
						MutableRef.get(written),
						saved => saved.generation === generation && (saved.value === value || sameView(saved.value, value))
					)
				) {
					return
				}
				registry.set(copyAtom, Option.some(Equal.byReference({generation, savedAt: yield* DateTime.now, value})))
				MutableRef.set(written, (yield* snapshot.save(generation, value)) ? view : Option.none())
			})
		),
		Effect.forkScoped
	)
	return {
		// The copy as this account has it now.
		kept: Atom.readable(get => Option.map(Option.fromUndefinedOr(get(availableAtom)), Struct.get('value'))),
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
							return savedRead<B, E | AuthError>(value, found.savedAt, {
								live: AsyncResult.isInitial(result) && !get(shell.reachable) ? get(shell.account) : result,
								waiting
							})
						}
					})
				},
				() => registry.refresh(live)
			)
		},
		reopened: Option.map(loaded, Struct.get('value'))
	}
})
