import {
	Array,
	Boolean,
	Context,
	Effect,
	Function,
	Layer,
	Option,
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

import type {Admin} from '@deslop/runtime/shared/auth'

import {Exposure} from './contract.ts'
import type {ExposeInput, ReachInput} from './contract.ts'
import {migrations} from './migrations.ts'
import {
	Listener,
	exposureUrl,
	ownedConflict,
	ownsMapping,
	reachExposure,
	refusal,
	reservedPort,
	restoreRefusal,
	servesPort
} from './policy.ts'
import {makeReconciler} from './reconciler.ts'

import {InventoryItem, ItemId, PortOwner} from '#inventory/contract.ts'
import type {ExposureName} from '#inventory/contract.ts'
import {portOwner} from '#inventory/ownership.ts'
import type {PortSources} from '#inventory/ownership.ts'
import {Inventory} from '#inventory/server.ts'
import {DeployError} from '#machine/contract.ts'
import {scratchControlRefusal} from '#machine/controls.ts'
import {Proxies} from '#proxies/server.ts'

const asStorageDeployError = Effect.mapError((cause: SqlError.SqlError | Schema.SchemaError) =>
	DeployError.make({cause, message: 'The owned exposures could not be read or written.'})
)

type Decision = {
	readonly held: Option.Option<string>
	readonly publish: boolean
	readonly row: Exposure
	readonly unreadable: boolean
}

function decision(row: Exposure, held: Option.Option<string>, unreadable = false) {
	return {held, publish: row.state === 'active' && Option.isNone(held), row, unreadable} satisfies Decision
}

function portEvidence(sources: Result.Result<PortSources, DeployError>, port: number) {
	if (Result.isFailure(sources)) return PortOwner.cases.Unavailable.make({reason: sources.failure.message})
	return portOwner(sources.success, port)
}

function asExposureError<A, E, R>(effect: Effect.Effect<A, E, R>) {
	return Effect.mapError(effect, cause => {
		if (Schema.is(DeployError)(cause)) return cause
		return DeployError.make({cause, message: 'Exposure change failed; check permissions, target port and ownership'})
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

function exposureItems(current: readonly Exposure[], failing: Readonly<Record<ExposureName, string>>) {
	return Array.map(current, row => {
		const problem = Record.get(failing, row.name)
		return InventoryItem.make({
			detail: `${row.kind} → 127.0.0.1:${row.port}`,
			failure: Option.map(problem, reason => ({at: Option.none(), reason})),
			health: Boolean.match(Option.isSome(problem), {
				onFalse: Function.constant('quiet' as const),
				onTrue: Function.constant('warning' as const)
			}),
			id: ItemId.make(`exposure:${row.name}`),
			kind: 'exposure',
			name: row.name,
			owned: Option.some(true),
			port: Option.some(row.port),
			publicAccess: Option.some(row.kind === 'public'),
			state: Boolean.match(row.state === 'removing', {
				onFalse: Function.constant('configured; check backend'),
				onTrue: Function.constant('removing')
			}),
			url: Option.some(exposureUrl(row))
		})
	})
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

		const revision = yield* SubscriptionRef.make(0)
		const changed = SubscriptionRef.update(revision, value => value + 1)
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

		// Caddy loads the public rows to publish when they differ from what it last loaded, and again after any failed load; a removal's row goes only after a load that succeeded.
		const reconcileCaddy = Effect.fnUntraced(function* (rows: readonly Decision[]) {
			const previous = yield* Ref.get(loaded)
			// Without a known complete configuration, a partial replacement could take a live site down.
			if (Option.isNone(previous) && Array.some(rows, entry => entry.unreadable)) {
				return Record.fromIterableWith(
					rows,
					entry =>
						[
							entry.row.name,
							Option.getOrElse(entry.held, Function.constant('Caddy is unchanged until listener ownership can be read'))
						] as const
				)
			}
			const sites = pipe(
				rows,
				Array.filter(
					entry =>
						entry.publish ||
						(entry.unreadable && Option.exists(previous, last => Array.some(last, row => row.name === entry.row.name)))
				),
				Array.map(entry => entry.row)
			)
			const failure = yield* pipe(
				previous,
				Option.match({
					onNone: () => Array.isReadonlyArrayNonEmpty(rows),
					onSome: last =>
						!Array.makeEquivalence<Exposure>((a, b) => a.hostname === b.hostname && a.port === b.port)(last, sites)
				}),
				Boolean.match({
					onFalse: () => Effect.succeedNone,
					onTrue: () =>
						pipe(
							proxies.apply(sites),
							Effect.andThen(Ref.set(loaded, Option.some(sites))),
							Effect.tapError(() => Ref.set(loaded, Option.none())),
							Effect.flip,
							Effect.option
						)
				})
			)
			if (Option.isNone(failure)) {
				yield* pipe(
					rows,
					Array.filter(entry => entry.row.state === 'removing'),
					Effect.forEach(entry => deleting(entry.row.name), {concurrency: 1, discard: true})
				)
			}
			// After a failed load Caddy still holds what it last loaded, so a held row's reason also says its withdrawal has not reached Caddy.
			return Option.match(failure, {
				onNone: () => Record.empty<ExposureName, string>(),
				onSome: cause =>
					Record.fromIterableWith(
						rows,
						entry =>
							[
								entry.row.name,
								Option.match(entry.held, {
									onNone: () => cause.message,
									onSome: reason => `${reason}. Caddy has not loaded this yet: ${cause.message}`
								})
							] as const
					)
			})
		})

		// Tailscale Serve maps each tailnet row to publish and drops Deploy's own mapping of the rest; a mapping changed outside Deploy is left alone. The status is read right before each row's command and the CLI has no conditional removal, so a change landing during that one command can still be overwritten.
		const reconcileTailnet = Effect.fnUntraced(function* (rows: readonly Decision[]) {
			if (!Array.isReadonlyArrayNonEmpty(rows)) return Record.empty<ExposureName, string>()
			const outcomes = yield* Effect.forEach(
				rows,
				Effect.fnUntraced(function* (entry) {
					const current = yield* proxies.serveStatus
					const present = servesPort(current, entry.row.port)
					if (entry.publish && present && !ownsMapping(current, entry.row)) {
						return yield* DeployError.make({
							message: 'This Tailscale mapping was changed outside Deploy, so Deploy leaves it alone'
						})
					}
					if (entry.publish && !present) {
						yield* proxies.serve(entry.row.port)
						if (!ownsMapping(yield* proxies.serveStatus, entry.row)) {
							return yield* DeployError.make({message: 'Tailscale configured a different hostname or target'})
						}
					}
					if (!entry.publish && present && ownsMapping(current, entry.row)) yield* proxies.unserve(entry.row.port)
					if (entry.row.state === 'removing') yield* deleting(entry.row.name)
				}, Effect.result),
				{concurrency: 1}
			)
			return Record.fromIterableWith(
				Array.getSomes(
					Array.zipWith(rows, outcomes, (entry, outcome) =>
						Option.map(Result.getFailure(outcome), cause => [entry.row.name, cause.message] as const)
					)
				),
				Function.identity
			)
		})

		// Makes the machine match the rows: active rows whose port still belongs to their owner are published, the rest are not, and a removal's row goes once Deploy's own mapping is gone, not once nothing serves the address: a mapping changed outside Deploy is left alone and its row still goes.
		const reconciler = yield* makeReconciler(
			Semaphore.withPermit(
				passLock,
				Effect.withSpan(
					Effect.gen(function* () {
						const rows = yield* owned
						// Read after the rows, so a row saved just before this pass is judged on what listens once it was saved.
						const sources = yield* pipe(
							rows,
							Array.some(row => row.state === 'active' && Option.isNone(reservedPort(row.port))),
							Boolean.match({
								onFalse: () => Effect.succeed({containers: [], listeners: []} satisfies PortSources),
								onTrue: () => inventory.portOwnership
							}),
							Effect.result
						)
						const decided = yield* Effect.forEach(
							rows,
							Effect.fnUntraced(function* (row) {
								if (row.state === 'removing') return decision(row, Option.none())
								// A reserved port is held before any lookup, since the lookup connects to it.
								const reserved = reservedPort(row.port)
								if (Option.isSome(reserved)) return decision(row, reserved)
								const owner = portEvidence(sources, row.port)
								// Legacy rows record the first owner they find, even if publication is refused.
								if (PortOwner.isAnyOf(['Found'])(owner) && Option.isNone(row.owner)) {
									yield* asStorageDeployError(recordOwner({name: row.name, owner: owner.owner}))
								}
								const ownershipHold = restoreRefusal(row, owner)
								if (Option.isSome(ownershipHold)) {
									return decision(row, ownershipHold, PortOwner.isAnyOf(['Unavailable'])(owner))
								}
								return Listener.match(yield* listener(owner, row.port), {
									Absent: found => decision(row, restoreRefusal(row, found)),
									Found: found => decision(row, refusal(row, found)),
									Unavailable: found => decision(row, Option.some(found.reason), true)
								})
							}),
							{concurrency: 'unbounded'}
						)
						const refused = {
							...(yield* reconcileCaddy(Array.filter(decided, entry => entry.row.kind === 'public'))),
							...(yield* reconcileTailnet(
								Array.filter(decided, entry => entry.row.kind === 'tailnet' && !entry.unreadable)
							))
						}
						const held = Record.fromIterableWith(
							Array.getSomes(
								Array.map(decided, entry => Option.map(entry.held, reason => [entry.row.name, reason] as const))
							),
							Function.identity
						)
						const found = {...held, ...refused}
						yield* Effect.annotateCurrentSpan({
							applied: decided.length - Record.size(found),
							held: Record.size(found) - Record.size(refused),
							refused: Record.size(refused)
						})
						const previous = yield* Ref.getAndSet(problems, found)
						if (!Record.makeEquivalence(String.Equivalence)(previous, found)) yield* changed
						if (!Record.isEmptyRecord(found)) {
							yield* Effect.logWarning('Owned exposures are not yet as saved; Deploy tries again', found)
						}
						return found
					}),
					'Exposures.reconcile'
				)
			),
			Record.isEmptyRecord,
			Record.makeEquivalence(String.Equivalence)
		)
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
					onSome: problem => DeployError.make({message: `${message}: ${problem}`})
				})
			)
		})

		const publish = Effect.fn('Exposures.publish')(
			function* (reach: ReachInput, name: Option.Option<ExposureName>) {
				yield* Effect.annotateCurrentSpan({kind: reach.kind, port: reach.port})
				if (reach.kind === 'public' && !reach.publicAccess) {
					return yield* DeployError.make({message: 'Explicitly confirm public access before publishing a port'})
				}
				yield* Option.match(reservedPort(reach.port), {
					onNone: () => Effect.void,
					onSome: message => DeployError.make({message})
				})
				const found = yield* listener(
					portEvidence(yield* Effect.result(inventory.portOwnership), reach.port),
					reach.port
				)
				if (Listener.isAnyOf(['Unavailable'])(found)) return yield* DeployError.make({message: found.reason})
				if (Listener.isAnyOf(['Absent'])(found)) {
					return yield* DeployError.make({
						message: `Nothing listens on 127.0.0.1:${reach.port}; start it before publishing it`
					})
				}
				const input = yield* Option.match(name, {
					onNone: () => reachExposure(reach, found),
					onSome: chosen => Effect.succeed({...reach, name: chosen})
				})
				yield* Effect.annotateCurrentSpan({exposure: input.name})
				yield* Option.match(refusal(input, found), {
					onNone: () => Effect.void,
					onSome: message => DeployError.make({message})
				})
				const exposure = Exposure.make({
					...Struct.omit(input, ['publicAccess']),
					owner: Option.some(found.owner),
					state: 'active'
				})
				const current = yield* owned
				yield* Option.match(ownedConflict(current, exposure), {
					onNone: () => Effect.void,
					onSome: message => DeployError.make({message})
				})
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
							message: 'This Tailscale port or Funnel permission already exists and is not owned by Deploy'
						})
					}
					if (!Option.contains(yield* proxies.tailnetName, exposure.hostname)) {
						return yield* DeployError.make({
							message: 'Use this machine’s Tailscale DNS name; Deploy never publishes another machine’s hostname'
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
			Semaphore.withPermit(lock),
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
						Effect.mapError(cause => DeployError.make({cause, message: 'Deploy does not own this exposure'}))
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
								message: 'This mapping was changed outside Deploy; refusing to remove it'
							})
						}
					}
					// The intent is saved before anything external changes, and a saved removal is never published again.
					yield* Semaphore.withPermit(passLock, Effect.andThen(asStorageDeployError(markRemoving(name)), changed))
					yield* settle(name, 'The removal is saved and Deploy finishes it on its own')
				},
				Semaphore.withPermit(lock),
				asExposureError
			),
			items: pipe(
				Effect.all({current: owned, failing: Ref.get(problems)}, {concurrency: 'unbounded'}),
				Effect.map(read => exposureItems(read.current, read.failing)),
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
		pipe(Layer.effect(this, this.make), Layer.provide(Proxies.layer(directory)), Layer.provide(this.migrations))

	// Scratch reads saved rows without loading a proxy layer or starting the reconciler.
	static readonly scratch = Layer.provide(
		Layer.effect(
			this,
			Effect.map(SqlClient.SqlClient, sql =>
				Exposures.of({
					changes: Stream.empty,
					expose: Function.constant(scratchControlRefusal),
					hide: Function.constant(scratchControlRefusal),
					items: Effect.map(readOwned(sql), rows => exposureItems(rows, {})),
					reach: Function.constant(scratchControlRefusal)
				})
			)
		),
		this.migrations
	)
}
