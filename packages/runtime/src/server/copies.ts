import {
	Array,
	Cause,
	Deferred,
	Duration,
	Effect,
	Exit,
	FileSystem,
	Function,
	HashSet,
	MutableHashMap,
	Option,
	Path,
	Predicate,
	Queue,
	Result,
	Scope,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Headers, HttpServerResponse} from 'effect/http'

import {Callers, accessChanges} from '#server/callers.ts'
import type {Owner} from '#server/owner.ts'
import {everySoOften} from '#server/rounds.ts'
import {UserId, WIDGET_HEADER} from '#shared/auth.ts'
import type {Caller, AuthError} from '#shared/auth.ts'

// How long a copy that could not be opened is left alone, so a page that keeps trying does not open it each time.
const REST = Duration.seconds(30)

// The folder of a person's copy, which their checked id alone names: `github:7` is `people/7`.
export function folderOf(id: UserId) {
	return pipe(
		id,
		String.match(/^github:(?<user>[1-9]\d{0,19})$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['user']))
	)
}

// The person an answer names, if they have a copy to themselves.
function personOf(answer: Result.Result<Caller, AuthError>) {
	return pipe(
		Result.getSuccess(answer),
		Option.filter(caller => caller.kind === 'user'),
		Option.flatMap(Struct.get('account')),
		Option.map(Struct.get('id'))
	)
}

const closed = HttpServerResponse.text('Your access changed. Open the app again.', {status: 403})
const nameless = HttpServerResponse.text('Gateway did not say who is asking. Try again.', {status: 503})

export type Answer<E, R> = Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>

// Gives each request to the copy of the app that is its caller's: the admin's, `first`, for everyone but an approved person, who gets their own. `first` refuses whoever has no business there, so a caller who cannot be named, or whose copy cannot be opened, reaches nothing of anyone.
// A person's copy is made the first time Gateway says they are approved, opens with the app from then on, and closes the moment they no longer are. Its folder stays, so approving them again brings all of it back.
export const openCopies = Effect.fnUntraced(function* <E, R, E2, R2>(options: {
	readonly directory: string
	readonly first: Answer<E, R>
	readonly open: (owner: Owner['Service']) => Effect.Effect<Answer<E, R>, E2, R2>
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const callers = yield* Callers
	const scope = yield* Scope.Scope
	const people = path.join(options.directory, 'people')
	const copies = MutableHashMap.empty<
		UserId,
		{
			readonly answer: Deferred.Deferred<Option.Option<Answer<E, R>>>
			readonly over: Deferred.Deferred<void>
			readonly scope: Scope.Closeable
		}
	>()
	const wake = yield* Queue.sliding<void>(1)

	const close = Effect.fnUntraced(function* (id: UserId) {
		const copy = Option.getOrUndefined(MutableHashMap.get(copies, id))
		if (Predicate.isUndefined(copy)) return
		MutableHashMap.remove(copies, id)
		yield* Deferred.succeed(copy.over, undefined)
		yield* Scope.close(copy.scope, Exit.void)
	}, Effect.uninterruptible)

	// Entered before anything is awaited, so any number of requests at once share the one that opens. It belongs to the app, never to the request that asked first.
	const open = Effect.fnUntraced(function* (id: UserId, folder: string) {
		const known = MutableHashMap.get(copies, id)
		if (Option.isSome(known)) return known.value
		const copy = {
			answer: Deferred.makeUnsafe<Option.Option<Answer<E, R>>>(),
			over: Deferred.makeUnsafe<void>(),
			scope: Scope.makeUnsafe()
		}
		MutableHashMap.set(copies, id, copy)
		yield* options.open({directory: path.join(people, folder), everyone: false, person: Option.some(id)}).pipe(
			Scope.provide(copy.scope),
			Effect.exit,
			Effect.flatMap(
				Exit.match({
					onFailure: Effect.fnUntraced(function* (cause: Cause.Cause<E2>) {
						if (!Cause.hasInterruptsOnly(cause)) {
							yield* Effect.logError('A person’s copy of the app could not be opened', cause)
						}
						yield* Deferred.succeed(copy.answer, Option.none())
						yield* Effect.sleep(REST)
						if (pipe(copies, MutableHashMap.get(id), Option.contains(copy))) yield* close(id)
					}),
					onSuccess: answer => Deferred.succeed(copy.answer, Option.some(answer))
				})
			),
			Effect.forkIn(scope)
		)
		return copy
	}, Effect.uninterruptible)

	// Those approved and here before are open, also while nobody looks, as their work goes on; nobody else's is.
	yield* everySoOften(
		'Copies.follow',
		{
			every: '5 minutes',
			failed: 'Gateway did not say whose copies may run; those open stay so',
			when: Stream.merge(accessChanges(callers.hearEnded), Stream.fromQueue(wake))
		},
		Effect.gen(function* () {
			yield* fs.makeDirectory(people, {mode: 0o700, recursive: true})
			const known = pipe(
				yield* fs.readDirectory(people),
				Array.map(folder => UserId.make(`github:${folder}`)),
				Array.filter(id => Option.isSome(folderOf(id))),
				Array.appendAll(MutableHashMap.keys(copies)),
				Array.dedupe
			)
			if (Array.isReadonlyArrayEmpty(known)) return false
			const approved = HashSet.fromIterable(yield* callers.approved(known))
			const changed = Array.filter(known, id => HashSet.has(approved, id) !== MutableHashMap.has(copies, id))
			yield* Effect.forEach(
				changed,
				id =>
					HashSet.has(approved, id)
						? Option.match(folderOf(id), {onNone: () => Effect.void, onSome: folder => open(id, folder)})
						: close(id),
				{concurrency: 1, discard: true}
			)
			return Array.isReadonlyArrayNonEmpty(changed)
		})
	)

	return Effect.fnUntraced(function* (headers: Headers.Headers) {
		const purpose = Headers.has(headers, WIDGET_HEADER) ? 'glance' : 'verify'
		const caller = yield* Effect.result(callers.identify(headers, purpose))
		// A socket stays in the copy it opened in, so it waits for Gateway to say whose that is.
		if (Headers.has(headers, 'upgrade') && Result.isFailure(caller) && caller.failure.reason === 'Unavailable') {
			return nameless
		}
		const id = Option.getOrUndefined(personOf(caller))
		const folder = Option.getOrUndefined(Option.flatMap(Option.fromUndefinedOr(id), folderOf))
		if (Predicate.isUndefined(id) || Predicate.isUndefined(folder)) return yield* options.first
		const isNew = !MutableHashMap.has(copies, id)
		if (isNew) {
			// Nobody's copy is made on an answer from before.
			const now = personOf(yield* Effect.result(callers.refresh(headers, purpose)))
			if (!Option.contains(now, id)) return yield* options.first
		}
		const copy = yield* open(id, folder)
		// Gateway may have taken it back meanwhile, which is asked now that the copy is there to be closed.
		if (isNew) yield* Queue.offer(wake, undefined)
		// The admin's says that a copy could not be opened, until it is tried again.
		const answer = Option.getOrElse(yield* Deferred.await(copy.answer), Function.constant(options.first))
		return yield* Effect.raceFirst(pipe(copy.over, Deferred.await, Effect.as(closed)), answer)
	})
})
