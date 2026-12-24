import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Predicate,
	Record,
	Ref,
	Result,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	pipe
} from 'effect'

import {Migrator, SqlClient, SqlSchema} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {round} from '@deslop/runtime/server/rounds'

import {Exposure} from './contract.ts'
import type {ExposeInput} from './contract.ts'
import {migrations} from './migrations.ts'
import {
	Listener,
	exposureUrl,
	ownedConflict,
	publicHost,
	publishable,
	refusal,
	reservedPort,
	restoreRefusal
} from './policy.ts'
import {decision, exposureItems, reconcileCaddy} from './publication.ts'
import {makeReconciler} from './reconciler.ts'

import {PortOwner} from '#inventory/contract.ts'
import type {ExposureName} from '#inventory/contract.ts'
import {portOwner} from '#inventory/ownership.ts'
import type {PortSources} from '#inventory/ownership.ts'
import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'
import {Proxies} from '#proxies/server.ts'

// How long what passes by itself, such as an app that restarts or is busy, may hold an exposure before it is trouble. Of 282 such silences in three busy days the longest took 42 seconds.
const LASTING = Duration.toNanosUnsafe('1 minute')

const asStorageDeployError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	DeployError.make({cause: Option.some(cause), message: 'The owned exposures could not be read or written.'})
)

function portEvidence(sources: Result.Result<PortSources, DeployError>, port: number) {
	if (Result.isFailure(sources)) return PortOwner.cases.Unavailable.make({reason: sources.failure.message})
	return portOwner(sources.success, port)
}

function asExposureError<A, E, R>(effect: Effect.Effect<A, E, R>) {
	return Effect.mapError(effect, cause => {
		if (Schema.is(DeployError)(cause)) return cause
		return DeployError.make({
			cause: Option.some(cause),
			message: 'Exposure change failed; check permissions, target port and ownership'
		})
	})
}

export const scratchControlRefusal = Effect.fail(
	DeployError.make({message: 'Scratch Deploy cannot change host controls'})
)

function readOwned(sql: SqlClient.SqlClient) {
	return asStorageDeployError(
		SqlSchema.findAll({
			Request: Schema.Void,
			Result: Exposure,
			execute: () => sql`SELECT * FROM ${sql(Exposure.table)} ORDER BY name`
		})()
	)
}

export class Exposures extends Context.Service<Exposures>()('@deslop/deploy/exposures/server/Exposures', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const proxies = yield* Proxies
		const inventory = yield* Inventory

		const insertExposure = SqlSchema.void({
			Request: Exposure.insert,
			execute: row => sql`INSERT INTO ${sql(Exposure.table)} ${sql.insert(row)}`
		})
		const markRemoving = SqlSchema.void({
			Request: Exposure.fields.name,
			execute: name => sql`UPDATE ${sql(Exposure.table)} SET state = 'removing' WHERE name = ${name}`
		})
		const deleteRemoved = SqlSchema.void({
			Request: Exposure.fields.name,
			execute: name => sql`DELETE FROM ${sql(Exposure.table)} WHERE name = ${name} AND state = 'removing'`
		})
		const owned = readOwned(sql)
		const lock = yield* Semaphore.make(1)
		// A pass reads the rows and changes Caddy inside one hold, and a removal is saved inside another, so no pass publishes a row from before its removal was saved.
		const passLock = yield* Semaphore.make(1)
		// The sites Caddy last loaded in this process; none until the first pass loads them, so Caddy restarts onto this release's binary, and none again after a failed load, since what Caddy then holds is unknown.
		const loaded = yield* Ref.make(Option.none<readonly Exposure[]>())
		// Since when each exposure is not as saved.
		const since = yield* Ref.make<Record<ExposureName, bigint>>({})
		// Why each exposure is not as saved, from the last pass; what may pass by itself is told once it lasted.
		const problems = yield* Ref.make<Record<ExposureName, string>>({})
		const passFailure = yield* Ref.make(Option.none<string>())

		const revision = yield* SubscriptionRef.make(0)
		const changed = SubscriptionRef.update(revision, Number.increment)
		const listener = Effect.fnUntraced(function* (owner: PortOwner, port: number) {
			if (!PortOwner.isAnyOf(['Found'])(owner)) return owner
			return yield* Effect.match(proxies.runtime(port), {
				onFailure: cause => Listener.cases.Unavailable.make({reason: cause.message}),
				onSuccess: runtime => Listener.cases.Found.make({...owner, runtime})
			})
		})

		const pass = Effect.gen(function* () {
			const rows = yield* owned
			const before = yield* Ref.get(loaded)
			// Read after the rows, so a row saved just before this pass is judged on what listens once it was saved.
			const sources = yield* Effect.result(
				pipe(
					rows,
					Array.filter(row => row.state === 'active' && Option.isNone(reservedPort(row.port))),
					Array.match({
						onEmpty: () => Effect.succeed({containers: [], listeners: []} satisfies PortSources),
						onNonEmpty: active => inventory.portOwnership(Array.map(active, Struct.get('port')))
					})
				)
			)
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- A row that cannot be judged is a held decision, so no item fails, and publication needs every one of them.
			const decided = yield* Effect.forEach(
				rows,
				Effect.fnUntraced(function* (row) {
					if (row.state === 'removing') return decision(row, Option.none())
					// A reserved port is held before any lookup, since the lookup connects to it.
					const reserved = reservedPort(row.port)
					if (Option.isSome(reserved)) return decision(row, reserved)
					const owner = portEvidence(sources, row.port)
					const ownershipHold = restoreRefusal(row, owner)
					if (Option.isSome(ownershipHold)) {
						return decision(row, ownershipHold, owner._tag)
					}
					return Listener.match(yield* listener(owner, row.port), {
						Absent: found => decision(row, restoreRefusal(row, found), 'Absent'),
						Found: found => decision(row, refusal(row, found)),
						Unavailable: found => decision(row, Option.some(found.reason), 'Unavailable')
					})
				}),
				{concurrency: 8}
			)
			const refused = yield* reconcileCaddy(
				proxies,
				loaded,
				name => pipe(deleteRemoved(name), asStorageDeployError, Effect.andThen(changed)),
				decided
			)
			const found = {
				...Record.fromIterableWith(
					Array.getSomes(
						Array.map(decided, entry => {
							const reason = Option.getOrUndefined(entry.held)
							if (Predicate.isUndefined(reason)) return Option.none()
							return Option.some([entry.row.name, reason] as const)
						})
					),
					Function.identity
				),
				...refused
			}
			yield* Effect.annotateCurrentSpan({
				applied: decided.length - Record.size(found),
				held: Record.size(found) - Record.size(refused),
				refused: Record.size(refused)
			})
			const now = yield* Clock.monotonicTimeNanos
			const earlier = yield* Ref.get(since)
			const held = Record.map(found, (_, name) =>
				pipe(earlier, Record.get(name), Option.getOrElse(Function.constant(now)))
			)
			yield* Ref.set(since, held)
			const lasting = Record.filter(held, start => now - start >= LASTING)
			if (!Record.isEmptyRecord(lasting)) {
				// Fails on every pass for as long as it lasts, so Scope shows it red and alerts.
				yield* pipe(
					Record.intersection(found, lasting, Function.identity),
					Record.collect((name, reason) => `${name}: ${reason}`),
					Array.join('. '),
					message => DeployError.make({message}),
					Effect.withSpan('Exposures.lasting'),
					Effect.ignore({log: 'Debug', message: 'An exposure is still not as saved'})
				)
			}
			const passing = pipe(
				decided,
				Array.filter(entry => entry.seen !== 'Found' && !Record.has(refused, entry.row.name)),
				Array.map(entry => entry.row.name)
			)
			const told = Record.filter(found, (_, name) => Record.has(lasting, name) || !Array.contains(passing, name))
			const previous = yield* Ref.getAndSet(problems, told)
			const news =
				Option.isSome(yield* Ref.getAndSet(passFailure, Option.none())) ||
				!Record.makeEquivalence(String.Equivalence)(previous, told)
			if (news) {
				yield* changed
				if (!Record.isEmptyRecord(told)) {
					yield* Effect.logWarning('Owned exposures are not yet as saved; Deploy tries again', told)
				}
			}
			return {
				changed: news || before !== (yield* Ref.get(loaded)) || Array.some(rows, row => row.state === 'removing'),
				found
			}
		}).pipe(
			work => round('Exposures.reconcile', {changed: Struct.get('changed')}, work),
			Effect.map(Struct.get('found')),
			Semaphore.withPermit(passLock),
			Effect.timeoutOrElse({
				duration: '45 seconds',
				orElse: () => DeployError.make({message: 'Proxy reconciliation timed out. Deploy will retry.'})
			}),
			Effect.tapError(error => pipe(passFailure, Ref.set(Option.some(error.message)), Effect.andThen(changed)))
		)
		const reconciler = yield* makeReconciler(pass, Record.isEmptyRecord, Record.makeEquivalence(String.Equivalence))
		// Pending removals finish and saved exposures return before Deploy serves. Its own site stays as Caddy has it until the next pass finds it serving.
		yield* Effect.ignore(reconciler.request, {
			log: 'Warn',
			message: 'Could not reconcile owned exposures; inspect the Caddy service and the owned exposure records'
		})

		// Answers once the pass after a change finishes, failing with what kept `name` from its saved state.
		const settle = Effect.fnUntraced(function* (name: ExposureName, message: string) {
			yield* pipe(
				yield* reconciler.request,
				Record.get(name),
				Option.match({
					onNone: () => Effect.void,
					onSome: problem => DeployError.make({message: `${message}: ${problem}`})
				})
			)
		})

		// Once saved, a change survives the caller timing out or disconnecting.
		function mutate<A, E>(change: Effect.Effect<A, E>) {
			return Effect.timeoutOrElse(Semaphore.withPermit(lock, change), {
				duration: '1 minute',
				orElse: () => DeployError.make({message: 'The change timed out. Check saved exposures before retrying.'})
			})
		}

		const publish = Effect.fnUntraced(
			function* (input: ExposeInput) {
				yield* Effect.annotateCurrentSpan({exposure: input.name, port: input.port})
				const reserved = reservedPort(input.port)
				if (Option.isSome(reserved)) return yield* DeployError.make({message: reserved.value})
				const found = yield* listener(
					portEvidence(yield* Effect.result(inventory.portOwnership([input.port])), input.port),
					input.port
				)
				if (Listener.isAnyOf(['Unavailable'])(found)) {
					return yield* DeployError.make({message: found.reason})
				}
				if (Listener.isAnyOf(['Absent'])(found)) {
					return yield* DeployError.make({
						message: `Nothing listens on 127.0.0.1:${input.port}; start it before publishing it`
					})
				}
				const hostname = yield* pipe(
					found.runtime,
					Option.flatMap(publicHost),
					Option.match({
						onNone: () =>
							DeployError.make({
								message: 'Only an app that runs with a domain can be public, at its own name on that domain'
							}),
						onSome: Effect.succeed
					})
				)
				const exposure = yield* Option.match(
					publishable(Struct.assign(input, {hostname, owner: found.owner, state: 'active' as const})),
					{
						onNone: () => DeployError.make({message: `${hostname} is not a name DNS can publish`}),
						onSome: Effect.succeed
					}
				)
				const refused = refusal(exposure, found)
				if (Option.isSome(refused)) return yield* DeployError.make({message: refused.value})
				const current = yield* owned
				const conflict = ownedConflict(current, exposure)
				if (Option.isSome(conflict)) return yield* DeployError.make({message: conflict.value})
				yield* proxies.validate([...Array.filter(current, row => row.state === 'active'), exposure])
				// Wake the view after the saved write, and again only if settlement changes what it shows.
				yield* asStorageDeployError(insertExposure(exposure))
				yield* changed
				yield* settle(exposure.name, 'The exposure is saved and Deploy keeps applying it')
				return exposureUrl(exposure)
			},
			mutate,
			asExposureError
		)

		return {
			changes: SubscriptionRef.changes(revision),
			expose: Effect.fn('Exposures.expose')((input: ExposeInput) => publish(input)),
			hide: Effect.fn('Exposures.hide')(
				function* (name: ExposureName) {
					yield* Effect.annotateCurrentSpan({exposure: name})
					yield* pipe(
						yield* owned,
						Array.findFirst(row => row.name === name),
						Effect.fromOption,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Deploy does not own this exposure'})
						)
					)
					// The intent is saved before anything external changes, and a saved removal is never published again.
					yield* markRemoving(name).pipe(asStorageDeployError, Effect.andThen(changed), Semaphore.withPermit(passLock))
					yield* settle(name, 'The removal is saved and Deploy finishes it on its own')
				},
				mutate,
				asExposureError
			),
			items: Effect.all(
				{current: owned, failing: Ref.get(problems), failure: Ref.get(passFailure)},
				{concurrency: 'unbounded'}
			).pipe(
				Effect.map(read => exposureItems(read.current, read.failing, read.failure)),
				Effect.withSpan('Exposures.items')
			)
		}
	})
}) {
	// The table this service owns, made and changed at start in one transaction; one statement per `sql` call, since SQLite runs only the first statement of a string.
	static readonly migrations = Layer.effectDiscard(
		Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'exposures_migrations'})
	)

	static readonly layer = (directory: string) =>
		Layer.effect(this, this.make).pipe(Layer.provide(Proxies.layer(directory)), Layer.provide(this.migrations))

	// Scratch reads saved rows without loading a proxy layer or starting the reconciler.
	static readonly scratch = SqlClient.SqlClient.pipe(
		Effect.map(sql =>
			Exposures.of({
				changes: Stream.empty,
				expose: Function.constant(scratchControlRefusal),
				hide: Function.constant(scratchControlRefusal),
				items: Effect.map(readOwned(sql), rows => exposureItems(rows, {}, Option.none()))
			})
		),
		Layer.effect(this),
		Layer.provide(this.migrations)
	)
}
