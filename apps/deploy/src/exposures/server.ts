import {
	Array,
	Context,
	Effect,
	Function,
	Layer,
	Number,
	Option,
	Record,
	Ref,
	Result,
	Schema,
	Semaphore,
	Stream,
	String,
	SubscriptionRef,
	pipe
} from 'effect'

import {Migrator, SqlClient, SqlSchema} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import type {Admin} from '@deslop/runtime/shared/auth'

import {Exposure} from './contract.ts'
import type {ExposeInput, ReachInput} from './contract.ts'
import {migrations} from './migrations.ts'
import {
	Listener,
	exposureUrl,
	ownedConflict,
	ownsMapping,
	publicHost,
	publishable,
	reachExposure,
	refusal,
	reservedPort,
	restoreRefusal,
	servesPort
} from './policy.ts'
import {decision, exposureItems, reconcileCaddy, reconcileTailnet} from './publication.ts'
import {makeReconciler} from './reconciler.ts'

import {PortOwner} from '#inventory/contract.ts'
import type {ExposureName} from '#inventory/contract.ts'
import {portOwner} from '#inventory/ownership.ts'
import type {PortSources} from '#inventory/ownership.ts'
import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'
import {scratchControlRefusal} from '#machine/controls.ts'
import {Proxies} from '#proxies/server.ts'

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
		const recordOwner = SqlSchema.void({
			Request: Schema.Struct({name: Exposure.fields.name, owner: Schema.String}),
			execute: row => sql`UPDATE ${sql(Exposure.table)} SET owner = ${row.owner} WHERE name = ${row.name}`
		})
		const owned = readOwned(sql)
		const lock = yield* Semaphore.make(1)
		// A pass reads the rows and changes the proxies inside one hold, and a removal is saved inside another, so no pass publishes a row from before its removal was saved.
		const passLock = yield* Semaphore.make(1)
		// The public sites Caddy last loaded in this process; none until the first pass loads them, so Caddy restarts onto this release's binary, and none again after a failed load, since what Caddy then holds is unknown.
		const loaded = yield* Ref.make(Option.none<readonly Exposure[]>())
		// Why each exposure is not yet as saved, from the last pass.
		const problems = yield* Ref.make<Record<ExposureName, string>>({})
		const passFailure = yield* Ref.make(Option.none<string>())

		const revision = yield* SubscriptionRef.make(0)
		const changed = SubscriptionRef.update(revision, Number.increment)
		function deleting(name: ExposureName) {
			return pipe(deleteRemoved(name), asStorageDeployError, Effect.andThen(changed))
		}
		const listener = Effect.fnUntraced(function* (owner: PortOwner, port: number) {
			if (!PortOwner.isAnyOf(['Found'])(owner)) return owner
			return yield* Effect.match(proxies.runtime(port), {
				onFailure: cause => Listener.cases.Unavailable.make({reason: cause.message}),
				onSuccess: runtime => Listener.cases.Found.make({...owner, runtime})
			})
		})

		const pass = Effect.gen(function* () {
			const rows = yield* owned
			// Read after the rows, so a row saved just before this pass is judged on what listens once it was saved.
			const sources = yield* Effect.result(
				Array.some(rows, row => row.state === 'active' && Option.isNone(reservedPort(row.port)))
					? inventory.portOwnership
					: Effect.succeed({containers: [], listeners: []} satisfies PortSources)
			)
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- Publication replaces the complete routing table. A failed owner write must abort before any route is published.
			const decided = yield* Effect.forEach(
				rows,
				Effect.fnUntraced(function* (row) {
					if (row.state === 'removing') return decision(row, Option.none(), {unreadable: false})
					// A reserved port is held before any lookup, since the lookup connects to it.
					const reserved = reservedPort(row.port)
					if (Option.isSome(reserved)) return decision(row, reserved, {unreadable: false})
					const owner = portEvidence(sources, row.port)
					// Legacy rows record the first owner they find, even if publication is refused.
					if (PortOwner.isAnyOf(['Found'])(owner) && Option.isNone(row.owner)) {
						yield* asStorageDeployError(recordOwner({name: row.name, owner: owner.owner}))
					}
					const ownershipHold = restoreRefusal(row, owner)
					if (Option.isSome(ownershipHold)) {
						return decision(row, ownershipHold, {unreadable: PortOwner.isAnyOf(['Unavailable'])(owner)})
					}
					return Listener.match(yield* listener(owner, row.port), {
						Absent: found => decision(row, restoreRefusal(row, found), {unreadable: false}),
						Found: found => decision(row, refusal(row, found), {unreadable: false}),
						Unavailable: found => decision(row, Option.some(found.reason), {unreadable: true})
					})
				}),
				{concurrency: 8}
			)
			const [publicProblems, tailnetProblems] = yield* Effect.all(
				[
					reconcileCaddy(
						proxies,
						loaded,
						deleting,
						Array.filter(decided, entry => entry.row.kind === 'public')
					),
					reconcileTailnet(
						proxies,
						deleting,
						Array.filter(decided, entry => entry.row.kind === 'tailnet' && !entry.unreadable)
					)
				],
				{concurrency: 2}
			)
			const refused = {...publicProblems, ...tailnetProblems}
			const found = {
				...Record.fromIterableWith(
					Array.getSomes(
						Array.map(decided, entry => {
							const reason = Option.getOrUndefined(entry.held)
							if (reason === undefined) return Option.none()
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
			const previous = yield* Ref.getAndSet(problems, found)
			if (
				Option.isSome(yield* Ref.getAndSet(passFailure, Option.none())) ||
				!Record.makeEquivalence(String.Equivalence)(previous, found)
			) {
				yield* changed
				if (!Record.isEmptyRecord(found)) {
					yield* Effect.logWarning('Owned exposures are not yet as saved; Deploy tries again', found)
				}
			}
			return found
		}).pipe(
			Effect.withSpan('Exposures.reconcile'),
			Semaphore.withPermit(passLock),
			Effect.timeoutOrElse({
				duration: '45 seconds',
				orElse: () =>
					DeployError.make({cause: Option.none(), message: 'Proxy reconciliation timed out. Deploy will retry.'})
			}),
			Effect.tapError(error => pipe(passFailure, Ref.set(Option.some(error.message)), Effect.andThen(changed)))
		)
		const reconciler = yield* makeReconciler(pass, Record.isEmptyRecord, Record.makeEquivalence(String.Equivalence))
		// Pending removals finish and saved exposures return before Deploy serves.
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
					onSome: problem => DeployError.make({cause: Option.none(), message: `${message}: ${problem}`})
				})
			)
		})

		// Once saved, a change survives the caller timing out or disconnecting.
		function mutate<A, E>(change: Effect.Effect<A, E>) {
			return Effect.timeoutOrElse(Semaphore.withPermit(lock, change), {
				duration: '1 minute',
				orElse: () =>
					DeployError.make({
						cause: Option.none(),
						message: 'The change timed out. Check saved exposures before retrying.'
					})
			})
		}

		const publish = Effect.fnUntraced(
			function* (reach: ReachInput, name: Option.Option<ExposureName>) {
				yield* Effect.annotateCurrentSpan({kind: reach.kind, port: reach.port})
				const reserved = reservedPort(reach.port)
				if (Option.isSome(reserved)) return yield* DeployError.make({cause: Option.none(), message: reserved.value})
				const found = yield* listener(
					portEvidence(yield* Effect.result(inventory.portOwnership), reach.port),
					reach.port
				)
				if (Listener.isAnyOf(['Unavailable'])(found)) {
					return yield* DeployError.make({cause: Option.none(), message: found.reason})
				}
				if (Listener.isAnyOf(['Absent'])(found)) {
					return yield* DeployError.make({
						cause: Option.none(),
						message: `Nothing listens on 127.0.0.1:${reach.port}; start it before publishing it`
					})
				}
				// The tailnet address is this machine's Tailscale name; the public one the app's own name on its Auth domain.
				const tailnet = reach.kind === 'tailnet'
				const hostname = yield* Option.match(
					yield* tailnet ? proxies.tailnetName : Effect.succeed(Option.flatMap(found.runtime, publicHost)),
					{
						onNone: () =>
							DeployError.make({
								cause: Option.none(),
								message: tailnet
									? 'This machine has no Tailscale DNS name'
									: 'Only an app with Auth can be public, at its own name on the Auth domain'
							}),
						onSome: Effect.succeed
					}
				)
				const input = yield* Option.match(name, {
					onNone: () => reachExposure(reach, found),
					onSome: chosen => Effect.succeed({...reach, name: chosen})
				})
				yield* Effect.annotateCurrentSpan({exposure: input.name})
				const exposure = yield* Option.match(
					publishable({...input, hostname, owner: Option.some(found.owner), state: 'active'}),
					{
						onNone: () =>
							DeployError.make({cause: Option.none(), message: `${hostname} is not a name DNS can publish`}),
						onSome: Effect.succeed
					}
				)
				const refused = refusal(exposure, found)
				if (Option.isSome(refused)) return yield* DeployError.make({cause: Option.none(), message: refused.value})
				const current = yield* owned
				const conflict = ownedConflict(current, exposure)
				if (Option.isSome(conflict)) return yield* DeployError.make({cause: Option.none(), message: conflict.value})
				if (exposure.kind === 'tailnet') {
					const status = yield* proxies.serveStatus
					if (
						servesPort(status, exposure.port) ||
						Option.exists(
							status.AllowFunnel,
							permissions => permissions[`${exposure.hostname}:${exposure.port}`] === true
						)
					) {
						return yield* DeployError.make({
							cause: Option.none(),
							message: 'This Tailscale port or Funnel permission already exists and is not owned by Deploy'
						})
					}
				} else {
					yield* proxies.validate([
						...Array.filter(current, row => row.kind === 'public' && row.state === 'active'),
						exposure
					])
				}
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
			// Each change takes the caller's admin capability, so no route reaches it on a declaration alone.
			expose: Effect.fn('Exposures.expose')((input: ExposeInput, _admin: Admin) =>
				publish(input, Option.some(input.name))
			),
			hide: Effect.fn('Exposures.hide')(
				function* (name: ExposureName, _admin: Admin) {
					yield* Effect.annotateCurrentSpan({exposure: name})
					const exposure = yield* pipe(
						yield* owned,
						Array.findFirst(row => row.name === name),
						Effect.fromOption,
						Effect.mapError(cause =>
							DeployError.make({cause: Option.some(cause), message: 'Deploy does not own this exposure'})
						)
					)
					if (exposure.kind === 'tailnet' && exposure.state === 'active') {
						// An unreadable status does not stop the removal: the pass checks ownership again before it changes Serve.
						if (
							Option.exists(
								yield* Effect.option(proxies.serveStatus),
								status => servesPort(status, exposure.port) && !ownsMapping(status, exposure)
							)
						) {
							return yield* DeployError.make({
								cause: Option.none(),
								message: 'This mapping was changed outside Deploy; refusing to remove it'
							})
						}
					}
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
			),
			reach: Effect.fn('Exposures.reach')((input: ReachInput, _admin: Admin) => publish(input, Option.none()))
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
				items: Effect.map(readOwned(sql), rows => exposureItems(rows, {}, Option.none())),
				reach: Function.constant(scratchControlRefusal)
			})
		),
		Layer.effect(this),
		Layer.provide(this.migrations)
	)
}
