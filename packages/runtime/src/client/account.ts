import {
	Clock,
	Function,
	Predicate,
	Effect,
	Number,
	Struct,
	MutableRef,
	Option,
	Result,
	Schedule,
	Semaphore,
	Stream,
	String,
	pipe
} from 'effect'
import type {Schema} from 'effect'

import {HttpClientRequest} from 'effect/http'
import type {Headers, HttpClientResponse} from 'effect/http'
import {AsyncResult, Atom} from 'effect/reactivity'
import type {AtomRegistry} from 'effect/reactivity'

import {isOutOfReach, isRefusal} from '#client/live-stream.ts'
import {trackOutage} from '#client/outage.ts'
import {outsideTailnet} from '#client/sign-out.ts'
import {deviceSnapshots} from '#client/snapshot.ts'
import type {SnapshotHostOptions, SnapshotOptions} from '#client/snapshot.ts'
import {Account, AuthError, isDenied, outageUnlessRefused} from '#shared/auth.ts'
import {fetchDecoded, okJson} from '#shared/fetch.ts'
import {ACCOUNT_PATH} from '#shared/schema.ts'
import {FirstValueSink} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

// Both clients distinguish a refusal from an outage, which must keep retrying.
export function readAccount(origin: string, headers: Headers.Input) {
	return pipe(
		fetchDecoded(
			HttpClientRequest.get(`${origin}${ACCOUNT_PATH}`, {headers}),
			Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
				if (response.status === 401) {
					return yield* AuthError.make({message: 'Sign in first', reason: 'SignIn'})
				}
				if (response.status === 403) {
					return yield* AuthError.make({message: yield* response.text, reason: 'Refused'})
				}
				return yield* okJson(Account)(response)
			}),
			'10 seconds'
		),
		outageUnlessRefused('The server could not be reached')
	)
}

export type AccountHost<R = never> = {
	readonly acceptSignIn: Effect.Effect<Option.Option<Effect.Effect<void, AuthError>>, AuthError>
	readonly endSession: Effect.Effect<void, AuthError, R>
	readonly leavesForSignIn: boolean
	readonly read: Effect.Effect<Account, AuthError, R>
	readonly recordFirstValue: (value: FirstValue) => Effect.Effect<void>
	readonly snapshot: SnapshotHostOptions
}

const changed = AuthError.make({message: 'The account changed. Try again.', reason: 'Refused'})
const failedClear = AuthError.make({message: 'Could not clear offline data on this device.', reason: 'Unavailable'})
export const expired = AuthError.make({message: 'Your session expired. Sign in again.', reason: 'Unavailable'})
export const noAccess = AuthError.make({message: 'This account no longer has access.', reason: 'Unavailable'})
export function accountLifecycle(host: AccountHost, registry: AtomRegistry.AtomRegistry) {
	const browser = host.leavesForSignIn
	const snapshots = deviceSnapshots(host.snapshot)
	const departures = MutableRef.make(0)
	const recover = Effect.mapError(snapshots.recover, () => failedClear)
	const commits = Semaphore.makeUnsafe(1)
	const credentialsAtom = Atom.keepAlive(Atom.make(0))
	const changingAtom = Atom.keepAlive(Atom.make(false))
	const verifyingAtom = Atom.keepAlive(Atom.make(false))
	const reachableAtom = Atom.keepAlive(Atom.make(true))
	const warningAtom = Atom.keepAlive(Atom.make(Option.none<AuthError>()))
	const outsideAtom = Atom.readable(get => Option.isSome(get(warningAtom)))
	const currentAtom = Atom.keepAlive(Atom.make<AsyncResult.AsyncResult<Account, AuthError>>(AsyncResult.initial(true)))
	const blockedAtom = Atom.readable(
		get => get(changingAtom) || get(verifyingAtom) || Option.exists(AsyncResult.error(get(currentAtom)), isDenied)
	)
	const connectionAtom = Atom.keepAlive(Atom.make(0))
	const checking = MutableRef.make(Option.none<number>())
	const measured = MutableRef.make(-1)
	const misses = trackOutage()
	const reopened = MutableRef.make(Option.none<boolean>())
	// Whose data this page holds: the account its device named as it opened, then each one let in.
	const holder = MutableRef.make(Option.none<string>())

	function active(expected: number) {
		return registry.get(credentialsAtom) === expected && !registry.get(changingAtom)
	}
	function advance() {
		MutableRef.set(reopened, Option.none())
		registry.set(currentAtom, AsyncResult.initial(true))
		registry.set(warningAtom, Option.none())
		registry.update(credentialsAtom, Number.increment)
	}
	const writable = Effect.gen(function* () {
		if (!browser) return yield* recover
		const account = AsyncResult.value(registry.get(currentAtom))
		if (Option.isNone(account)) return
		const owner = yield* Effect.mapError(snapshots.storage.read('session'), () => failedClear)
		if (!Option.contains(owner, account.value.id)) return yield* changed
	})
	// The same permit orders local writes and wipes. Never wait for the network under it.
	function commit<A, E, R>(expected: number, write: Effect.Effect<A, E, R>) {
		return commits.withPermit(
			Effect.uninterruptible(
				Effect.gen(function* () {
					if (!active(expected) || registry.get(blockedAtom)) return yield* changed
					yield* writable
					return yield* write
				})
			)
		)
	}
	const kept = Effect.gen(function* () {
		if (browser) return false
		if (AsyncResult.isSuccess(registry.get(currentAtom)) || Option.isSome(MutableRef.get(reopened))) return true
		if (registry.get(credentialsAtom) !== 0) return false
		// The account may answer before the launch copy. A locked phone is not an empty one.
		for (const entry of ['copy', 'outbox'] as const) {
			if (
				yield* Effect.match(snapshots.storage.read(entry), {onFailure: Function.constTrue, onSuccess: Option.isSome})
			) {
				return true
			}
		}
		return false
	})
	function why(error: AuthError) {
		if (error.reason === 'Refused') return noAccess
		return pipe(
			AsyncResult.value(registry.get(currentAtom)),
			Option.map(Struct.get('signOut')),
			Option.orElse(() => MutableRef.get(reopened)),
			Option.contains(true)
		)
			? expired
			: outsideTailnet
	}

	const retire = Effect.suspend(() => {
		Atom.batch(() => {
			registry.set(verifyingAtom, true)
			advance()
		})
		return commits.withPermit(snapshots.clear)
	})
	const denied = Effect.fnUntraced(function* (error: AuthError, expected: number) {
		const keep = yield* kept
		if (!active(expected)) return false
		if (keep) {
			const reason = why(error)
			Atom.batch(() => {
				registry.set(warningAtom, Option.some(reason))
				registry.set(reachableAtom, false)
				if (!AsyncResult.isSuccess(registry.get(currentAtom))) registry.set(currentAtom, AsyncResult.fail(reason))
			})
			return true
		}
		const refused = Option.exists(AsyncResult.error(registry.get(currentAtom)), isDenied)
		if (browser && !refused && !registry.get(verifyingAtom)) yield* retire
		if (registry.get(changingAtom)) return false
		Atom.batch(() => {
			registry.set(currentAtom, AsyncResult.fail(error))
			registry.set(verifyingAtom, false)
		})
		// The phone keeps asking whatever it was refused for, a page only where the owner may still let its caller in or it was somebody's before.
		return !browser || error.reason === 'Refused' || Option.isSome(MutableRef.get(holder))
	})
	// What a device keeps is one account's. Browser profiles can change accounts while a tab is closed, so what names none there is dropped too; the phone's stays with the sign-in it always had, and a new one leaves an empty name to drop it by.
	const bind = Effect.fnUntraced(function* (account: Account) {
		const session: string = account.id
		const held = MutableRef.getAndSet(holder, Option.some(session))
		const found = yield* snapshots.storage.read('session')
		if (Option.contains(found, session)) {
			// Another tab let it in first: nothing this page read or asked as the one before goes on.
			if (browser && !Option.contains(held, session)) advance()
			return
		}
		const unnamed =
			(browser || Option.isSome(found)) &&
			(Option.isSome(yield* snapshots.storage.read('copy')) || Option.isSome(yield* snapshots.storage.read('outbox')))
		if (Option.exists(found, String.isNonEmpty) || unnamed) yield* retire
		yield* snapshots.storage.write('session', session)
	})
	const admit = Effect.fnUntraced(function* (account: Account, start: bigint, end: bigint) {
		const before = registry.get(currentAtom)
		const previous = AsyncResult.value(before)
		const refused = Option.exists(AsyncResult.error(before), isDenied)
		if (!Option.contains(previous, account)) {
			// A locked phone cannot read whose copy it holds, and keeps it.
			yield* Effect.catchTag(bind(account), 'SnapshotError', () => (browser ? retire : Effect.void))
		}
		if (registry.get(changingAtom)) return
		misses.answered()
		Atom.batch(() => {
			if (refused) advance()
			if (registry.get(outsideAtom)) registry.update(connectionAtom, Number.increment)
			registry.set(reachableAtom, true)
			registry.set(warningAtom, Option.none())
			registry.set(verifyingAtom, false)
			if (!Option.contains(previous, account)) registry.set(currentAtom, AsyncResult.success(account))
		})
		const generation = registry.get(credentialsAtom)
		if (MutableRef.getAndSet(measured, generation) !== generation) {
			yield* host.recordFirstValue({
				call: Option.none(),
				end,
				kept: Option.none(),
				method: Option.some('account.read'),
				name: 'Read.firstValue',
				start
			})
		}
	})
	const recall = Effect.gen(function* () {
		if (!browser || Option.isSome(MutableRef.get(holder))) return
		MutableRef.set(holder, Option.flatten(yield* Effect.option(snapshots.storage.read('session'))))
	})
	const checkAccount = Effect.fnUntraced(function* () {
		if (registry.get(changingAtom)) return false
		const expected = registry.get(credentialsAtom)
		MutableRef.set(checking, Option.some(expected))
		const start = yield* Clock.currentTimeNanos
		const answer = yield* Effect.result(Effect.interruptible(host.read))
		const end = yield* Clock.currentTimeNanos
		if (!active(expected)) return false
		if (Result.isSuccess(answer)) {
			yield* admit(answer.success, start, end)
			return false
		}
		const before = registry.get(currentAtom)
		const previous = AsyncResult.value(before)
		if (isDenied(answer.failure)) return yield* denied(answer.failure, expected)
		if (isOutOfReach(answer.failure) && (Option.isNone(previous) || misses.missed(start, end))) {
			registry.set(reachableAtom, false)
		}
		if (AsyncResult.isInitial(before)) {
			registry.set(currentAtom, AsyncResult.fail(answer.failure))
		}
		return true
	}, Effect.uninterruptible)

	const turns = Semaphore.makeUnsafe(1)
	const checkAtom = Atom.keepAlive(
		Atom.make(
			turns.withPermit(
				recall.pipe(
					Effect.andThen(checkAccount()),
					Effect.repeat($ => Schedule.while($(Schedule.spaced('2 seconds')), step => step.input)),
					Effect.ensuring(Effect.sync(() => MutableRef.set(checking, Option.none())))
				)
			)
		)
	)
	function check() {
		if (!registry.get(changingAtom)) registry.refresh(checkAtom)
	}
	function recheck() {
		if (!Option.contains(MutableRef.get(checking), registry.get(credentialsAtom))) check()
	}
	const accountAtom = Atom.readable(get => {
		get(checkAtom)
		return get(currentAtom)
	}, check)
	const readmit = Effect.fnUntraced(function* (expected: number) {
		if (!active(expected) || registry.get(blockedAtom)) return
		yield* retire
		check()
	}, Effect.uninterruptible)

	const taken = Effect.fnUntraced(function* (error: AuthError) {
		if (browser) {
			yield* readmit(registry.get(credentialsAtom))
			return yield* error
		}
		if (Option.isSome(error.readmit)) registry.update(connectionAtom, Number.increment)

		recheck()
		return yield* why(error)
	})

	function leave<A>(end: Effect.Effect<A, AuthError>, options: {signIn: boolean}) {
		return Effect.suspend(() => {
			Atom.batch(() => {
				MutableRef.increment(departures)
				registry.set(changingAtom, true)
				registry.set(verifyingAtom, false)
				advance()
			})
			return Effect.ensuring(
				Effect.gen(function* () {
					const cleared = yield* commits.withPermit(Effect.uninterruptible(snapshots.clear))
					if (!cleared && options.signIn) return yield* failedClear
					const result = yield* end
					if (!cleared) return yield* failedClear
					return result
				}),
				Effect.sync(() => {
					registry.set(changingAtom, false)
					check()
				})
			)
		})
	}
	return {
		account: accountAtom,
		authenticate: Effect.gen(function* () {
			if (registry.get(changingAtom)) return false
			if (browser) return yield* leave(Effect.as(host.acceptSignIn, false), {signIn: true})
			const departure = MutableRef.get(departures)
			const accepted = Option.getOrUndefined(yield* host.acceptSignIn)
			const expected = registry.get(credentialsAtom)
			if (Predicate.isUndefined(accepted) || departure !== MutableRef.get(departures) || !active(expected)) return false
			yield* commits.withPermit(
				Effect.uninterruptible(
					Effect.catchTag(
						Effect.gen(function* () {
							if (!active(expected)) return yield* changed
							yield* recover
							yield* accepted
							// Kept on the device, as the app may close before a server says who signed in.
							if (Option.isNone(yield* snapshots.storage.read('session'))) yield* snapshots.storage.write('session', '')
						}),
						'SnapshotError',
						() => Effect.fail(failedClear)
					)
				)
			)
			if (!active(expected)) return false
			// A new handshake, not a new person: keep the screen and pending work.
			registry.update(connectionAtom, Number.increment)
			check()
			return true
		}),
		blocked: blockedAtom,
		canReopen: Atom.readable(get => {
			const result = get(accountAtom)
			return (
				!get(blockedAtom) &&
				(!browser ||
					AsyncResult.isSuccess(result) ||
					(!get(reachableAtom) && !Option.exists(AsyncResult.error(result), isDenied)))
			)
		}),
		check,
		commit,
		connection: connectionAtom,
		credentials: credentialsAtom,
		outbox: snapshots.storage,
		outside: outsideAtom,
		reachable: reachableAtom,
		readmit,
		recheck,
		signOut: Effect.uninterruptible(
			Effect.suspend(() => (registry.get(changingAtom) ? Effect.void : leave(host.endSession, {signIn: false})))
		),
		snapshot: <A>(schema: Schema.Codec<A, unknown>, options: SnapshotOptions<NoInfer<A>> = {}) => {
			const cache = snapshots.snapshot(schema, options)
			return {
				load: Effect.gen(function* () {
					const start = yield* Clock.currentTimeNanos
					const found = Option.getOrUndefined(Option.flatten(yield* Effect.option(cache.load)))
					if (Predicate.isUndefined(found) || registry.get(credentialsAtom) !== 0) return Option.none()
					MutableRef.set(reopened, Option.some(found.key.signOut))
					if (
						registry.get(outsideAtom) &&
						found.key.signOut &&
						Option.contains(registry.get(warningAtom), outsideTailnet)
					) {
						registry.set(warningAtom, Option.some(expired))
					}
					yield* (yield* FirstValueSink)({
						call: Option.none(),
						end: yield* Clock.currentTimeNanos,
						kept: Option.none(),
						method: Option.some('snapshot.load'),
						name: 'Read.firstValue',
						start
					})
					return Option.some({savedAt: found.key.savedAt, value: found.value})
				}),
				save(expected: number, value: A) {
					return Effect.catch(
						commit(
							expected,
							Effect.suspend(() =>
								pipe(
									AsyncResult.value(registry.get(accountAtom)),
									Option.map(Struct.get('signOut')),
									Option.orElse(() => (browser ? Option.none() : MutableRef.get(reopened))),
									Option.match({onNone: () => Effect.succeed(false), onSome: signOut => cache.save({signOut}, value)})
								)
							)
						),
						cause => Effect.as(Effect.logWarning('The offline copy could not be saved', cause), false)
					)
				}
			}
		},

		taken,
		waited: <A, E, R>(expected: number, source: Stream.Stream<A, E, R>) =>
			Stream.catchIf(source, isRefusal, error =>
				active(expected) ? Stream.fromEffect(taken(error)) : Stream.fail(error)
			),
		warning: warningAtom
	}
}
