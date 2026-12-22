import {
	Array,
	Context,
	Duration,
	Effect,
	Function,
	MutableHashMap,
	MutableRef,
	Option,
	Predicate,
	Queue,
	Redacted,
	Result,
	Schedule,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Digest} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {Cookies, Headers, HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {
	AccessChange,
	AuthError,
	AuthReason,
	CHANGES_PATH,
	CHANGES_TYPE,
	PersonPrint,
	SESSION_COOKIE,
	SessionId,
	accountChanged,
	recheckUser
} from '#shared/auth.ts'
import type {User, UserId} from '#shared/auth.ts'

// Two of Gateway's empty lines missed: the connection is dead even when nothing closed it.
const SILENCE = Duration.seconds(50)

// Asks Gateway about a caller.
export type Ask = <A extends {readonly id: UserId}>(ask: Effect.Effect<A, AuthError>) => Effect.Effect<A, AuthError>

// One thing an app keeps open for a caller, from before Gateway is asked about them until it closes.
export type Follower = {
	// As `asOf`, and the person the answer names is followed from the very step that accepts it.
	readonly admit: Ask
	// Resolves once for each new connection to Gateway: changes may have been missed before it.
	readonly connected: Effect.Effect<void>
	readonly leave: Effect.Effect<void>
	// Resolves once for each change that names this session or person.
	readonly named: Effect.Effect<void>
}

export type Changes = {
	// Accepts Gateway's answer only while nobody's access changed since it was asked, else asks again: an answer from before a change neither lets anyone in nor keeps them. An outage says nothing of anyone, so it stands.
	readonly asOf: Ask
	readonly follow: (headers: Headers.Headers) => Effect.Effect<Follower>
}

// Gateway itself, a local install and a test hear nothing: their periodic checks remain.
export const unheard: Changes = {
	asOf: Function.identity,
	follow: () =>
		Effect.succeed({admit: Function.identity, connected: Effect.never, leave: Effect.void, named: Effect.never})
}

// The browser session a request carries, still its secret.
export function sessionSecret(headers: Headers.Headers) {
	return Option.map(
		Option.fromNullishOr(Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE]),
		Redacted.make<string>
	)
}

type Entry = {
	readonly connected: Queue.Queue<void>
	readonly named: Queue.Queue<void>
	readonly person: MutableRef.MutableRef<Option.Option<PersonPrint>>
	readonly session: Option.Option<SessionId>
}

function isNamed(entry: Entry, change: AccessChange) {
	return (
		Option.exists(entry.session, session => Array.contains(change.sessions, session)) ||
		Option.exists(change.person, person => Option.contains(MutableRef.get(entry.person), person))
	)
}

// What this app has open, and what it heard of everyone's access. Each step is one turn, so no answer is accepted halfway through a change.
export function makeChanges(digest: Digest.Digest['Service']) {
	const counted = MutableRef.make(0)
	const ids = MutableRef.make(0)
	const entries = MutableHashMap.empty<number, Entry>()

	function fingerprint(text: string) {
		return Effect.map(digest.digest(Digest.sha256, new TextEncoder().encode(text)), Base64Url.encode)
	}

	// A session as Gateway names it: the hash of its secret, never the secret itself.
	const sessionOf = Effect.fnUntraced(function* (headers: Headers.Headers) {
		const secret = Option.getOrUndefined(sessionSecret(headers))
		if (Predicate.isUndefined(secret)) return Option.none<SessionId>()
		return Option.some(SessionId.make(yield* fingerprint(Redacted.value(secret))))
	})

	function settled<A>(
		ask: Effect.Effect<A, AuthError>,
		accept: (answer: Option.Option<A>) => void
	): Effect.Effect<A, AuthError> {
		return Effect.gen(function* () {
			const asked = MutableRef.get(counted)
			const answer = yield* Effect.result(ask)
			if (Result.isFailure(answer) && Predicate.isTagged(answer.failure.reason, 'Unavailable')) {
				return yield* answer.failure
			}
			if (asked !== MutableRef.get(counted)) return yield* settled(ask, accept)
			accept(Result.getSuccess(answer))
			return yield* Effect.fromResult(answer)
		})
	}

	return {
		asOf: ask => settled(ask, Function.constVoid),
		connected: Effect.sync(() => {
			MutableRef.increment(counted)
			Array.forEach(MutableHashMap.values(entries), entry => {
				Queue.offerUnsafe(entry.connected, undefined)
			})
		}),
		// How many changes were heard, so an answer reused by this number is never one from before a change.
		count: Effect.sync(() => MutableRef.get(counted)),
		follow: Effect.fnUntraced(function* (headers: Headers.Headers) {
			const connected = yield* Queue.sliding<void>(1)
			const named = yield* Queue.sliding<void>(1)
			const person = MutableRef.make(Option.none<PersonPrint>())
			const session = yield* sessionOf(headers)
			const id = MutableRef.incrementAndGet(ids)
			MutableHashMap.set(entries, id, {connected, named, person, session})
			return {
				admit: ask =>
					Effect.map(
						settled(
							Effect.flatMap(ask, found =>
								Effect.map(fingerprint(found.id), print => ({found, print: PersonPrint.make(print)}))
							),
							answer => {
								MutableRef.set(person, Option.map(answer, Struct.get('print')))
							}
						),
						Struct.get('found')
					),
				connected: Queue.take(connected),
				leave: Effect.sync(() => MutableHashMap.remove(entries, id)),
				named: Queue.take(named)
			} satisfies Follower
		}),
		heard: (change: AccessChange) => {
			MutableRef.increment(counted)
			Array.forEach(MutableHashMap.values(entries), entry => {
				if (isNamed(entry, change)) Queue.offerUnsafe(entry.named, undefined)
			})
		},
		sessionOf
	} satisfies Changes & Record<string, unknown>
}

// Runs what a caller opened for only as long as their access stands: from before Gateway is first asked until a change names them, a check refuses them or its answers run out.
export function whileAdmitted<A, E, R>(
	changes: Changes,
	headers: Headers.Headers,
	checks: {readonly again: Effect.Effect<User, AuthError>; readonly first: Effect.Effect<User, AuthError>},
	opened: (user: User) => Effect.Effect<A, E, R>
) {
	return Effect.acquireUseRelease(
		changes.follow(headers),
		follower =>
			pipe(
				follower.admit(checks.first),
				Effect.flatMap(found =>
					Effect.raceFirst(opened(found), recheckUser(follower.admit(checks.again), found, follower.connected))
				),
				// Ends first and asks nothing: the page comes back for whoever its device still lets in.
				Effect.raceFirst(Effect.andThen(follower.named, accountChanged))
			),
		Struct.get('leave')
	)
}

const unusable = AuthError.make({
	message: 'Gateway does not say whose access changes',
	reason: AuthReason.cases.Unavailable.make({})
})

// Hears every line of a connection to Gateway and opens it again whenever it ends, sooner or later, for as long as this app runs. The wait doubles from a second to a minute, and starts over once a connection has lasted past its first line: one that only ever opens never makes an app check everyone each second.
export function hearChanges<E, R>(changes: ReturnType<typeof makeChanges>, connection: Stream.Stream<string, E, R>) {
	// Whether Gateway is heard, unknown until the first answer: each turn is said once.
	const hearing = MutableRef.make(Option.none<boolean>())
	function turned(options: {readonly now: boolean}) {
		const before = MutableRef.get(hearing)
		MutableRef.set(hearing, Option.some(options.now))
		return !Option.contains(before, options.now)
	}

	return connection.pipe(
		Stream.timeoutOrElse({duration: SILENCE, orElse: () => Stream.fail(unusable)}),
		// Gateway never ends it: one that ends without a word was cut on the way.
		Stream.concat(Stream.fail(unusable)),
		Stream.zipWithIndex,
		Stream.mapEffect(
			Effect.fnUntraced(function* (entry) {
				const [line, index] = entry
				if (index > 0) {
					// A line this app cannot read may name someone: the next connection checks everyone.
					if (!String.isEmpty(line)) {
						changes.heard(yield* Schema.decodeEffect(Schema.fromJsonString(AccessChange))(line))
					}
					return true
				}
				if (!String.isEmpty(line)) return yield* unusable
				yield* changes.connected
				if (turned({now: true})) yield* Effect.logInfo('Gateway says at once whose access changes')
				return false
			})
		),
		Stream.filter(Function.identity),
		Stream.tapError(cause => {
			if (!turned({now: false})) return Effect.void
			return Effect.logWarning('Gateway does not say whose access changes; only the periodic checks remain', cause)
		}),
		// oxlint-disable-next-line @deslop/lint/retry-policy -- the app listens for as long as it runs; the backoff caps at a minute.
		Stream.retry(Schedule.min([Schedule.exponential('1 second'), Schedule.spaced('1 minute')])),
		Stream.runDrain
	)
}

// Keeps one connection to Gateway. Without it, or with a Gateway too old to have it, only the periodic checks remain.
export const listenToGateway = Effect.fn('Changes.listenToGateway')(function* (gateway: URL) {
	const client = Context.get(yield* Effect.context<HttpClient.HttpClient>(), HttpClient.HttpClient)
	const changes = makeChanges(yield* Digest.Digest)

	yield* hearChanges(
		changes,
		HttpClient.withScope(client)
			.execute(HttpClientRequest.get(new URL(CHANGES_PATH, gateway).href))
			.pipe(
				// An older Gateway answers this path with its web page.
				Effect.filterOrFail(
					response =>
						response.status === 200 &&
						pipe(response.headers, Headers.get('content-type'), Option.exists(String.startsWith(CHANGES_TYPE))),
					() => unusable
				),
				HttpClientResponse.stream,
				Stream.decodeText,
				Stream.splitLines
			)
	).pipe(Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue), Effect.forkScoped)

	return changes
})
