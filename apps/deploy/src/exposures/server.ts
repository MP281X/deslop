import {
	Array,
	Clock,
	Context,
	Duration,
	Effect,
	Fiber,
	FileSystem,
	Function,
	HashSet,
	Layer,
	Number,
	Option,
	Path,
	Record,
	Ref,
	Result,
	Schedule,
	Schema,
	Semaphore,
	Stream,
	String,
	Struct,
	SubscriptionRef,
	Tuple,
	pipe
} from 'effect'

import {FetchHttpClient, HttpClient, HttpClientRequest} from 'effect/http'
import {ChildProcessSpawner} from 'effect/process'
import {Migrator, SqlClient, SqlSchema} from 'effect/sql'
import type {SqlError} from 'effect/sql'

import {AppError, ToolPath, executeProcess} from '@deslop/runtime/server/process'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {installService} from '@deslop/runtime/server/services'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'
import {RUNTIME_PATH, RuntimeConfig} from '@deslop/runtime/shared/schema'

import {Exposure} from './contract.ts'
import type {ExposeInput} from './contract.ts'
import {migrations} from './migrations.ts'
import {admit, seenOf, siteOf, trouble, unitOf, unread} from './policy.ts'

import {InventoryItem, ItemId} from '#inventory/contract.ts'
import type {ExposureName} from '#inventory/contract.ts'
import {readSockets} from '#inventory/listeners.ts'
import {unitProperties, wholeRead} from '#inventory/parse.ts'
import {CADDY_UNIT} from '#inventory/shared.ts'
import {commandRunner} from '#inventory/sources.ts'
import {DeployError} from '#machine/contract.ts'

// The Caddyfile binds Caddy's management listener here, on loopback.
const CADDY_ADMIN = '127.0.0.1:20219'

const REFUSED = 'Caddy did not load the owned public exposures'

// How long what passes by itself, such as an app that restarts or is busy, may last before it is trouble. Of 282 such silences in three busy days the longest took 42 seconds.
const LASTING = Duration.toNanosUnsafe('1 minute')

const asDeployError = Effect.mapError((cause: DeployError | Schema.SchemaError | SqlError.SqlError) =>
	Schema.is(DeployError)(cause)
		? cause
		: DeployError.make({cause: Option.some(cause), message: 'The owned exposures could not be read or written.'})
)

const SCRATCH_REFUSAL = Effect.fail(DeployError.make({message: 'Scratch Deploy cannot change host controls'}))

function readSaved(sql: SqlClient.SqlClient) {
	return asDeployError(
		SqlSchema.findAll({
			Request: Schema.Void,
			Result: Exposure,
			execute: () => sql`SELECT * FROM ${sql(Exposure.table)} ORDER BY name`
		})()
	)
}

function urlOf(row: Exposure) {
	return `https://${row.hostname}`
}

function itemOf(row: Exposure, state: string, failure: Option.Option<string>) {
	return InventoryItem.make({
		detail: `127.0.0.1:${row.port}`,
		failure: Option.map(failure, reason => ({at: Option.none(), reason})),
		health: Option.isSome(failure) ? 'warning' : 'quiet',
		id: ItemId.make(`exposure:${row.name}`),
		kind: 'exposure',
		name: row.name,
		port: Option.some(row.port),
		state,
		url: Option.some(urlOf(row))
	})
}

// The saved apps, then those removed that Caddy still serves.
function itemsOf(
	rows: readonly Exposure[],
	live: {
		readonly refused: Option.Option<string>
		readonly served: readonly Exposure[]
		readonly why: Readonly<Record<ExposureName, string>>
	}
) {
	const names = HashSet.fromIterable(Array.map(rows, Struct.get('name')))
	return [
		...Array.map(rows, row =>
			itemOf(
				row,
				'configured; check backend',
				Option.orElse(live.refused, () => Record.get(live.why, row.name))
			)
		),
		...pipe(
			live.served,
			Array.filter(row => !HashSet.has(names, row.name)),
			Array.map(row => itemOf(row, 'removing', live.refused))
		)
	]
}

// This machine's HTTPS front, Caddy, and the apps it opens to the internet.
export class Exposures extends Context.Service<Exposures>()('@deslop/deploy/exposures/server/Exposures', {
	// The Caddyfile and Caddy's certificates live in `directory`.
	make: Effect.fnUntraced(function* (directory: string) {
		const fs = yield* FileSystem.FileSystem
		const path = yield* Path.Path
		const services = yield* Effect.context<
			ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | HttpClient.HttpClient | Path.Path
		>()
		const command = commandRunner(Context.get(services, ChildProcessSpawner.ChildProcessSpawner))
		const tool = yield* ToolPath
		const sql = yield* SqlClient.SqlClient
		const saved = readSaved(sql)
		const configFile = path.join(directory, 'Caddyfile')
		const storage = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.String))(path.join(directory, 'caddy'))
		const revision = yield* SubscriptionRef.make(0)
		const changed = SubscriptionRef.update(revision, Number.increment)

		// The file Caddy last loaded; none while that is unknown, as at the start or after a load that failed.
		const loaded = yield* Ref.make(Option.none<string>())
		// The apps in it, which a removal leaves here until Caddy has let go of them.
		const served = yield* Ref.make<readonly Exposure[]>([])
		// The sites whose port something else holds, which no load publishes. Until the first look those are the saved apps Caddy's file leaves out, so a start of Deploy that cannot read the ports opens nothing.
		const file = Option.getOrElse(yield* Effect.option(fs.readFileString(configFile)), Function.constant(''))
		const closed = yield* Ref.make(
			pipe(
				Option.getOrElse(yield* Effect.option(saved), () => Array.empty<Exposure>()),
				Array.filter(row => !String.includes(file, `\n${row.hostname} {`)),
				Array.map(siteOf),
				HashSet.fromIterable
			)
		)
		const refused = yield* Ref.make(Option.none<string>())
		const lock = yield* Semaphore.make(1)

		const load = Effect.fnUntraced(function* (text: string) {
			const binary = yield* tool('caddy')
			const config = ['--adapter', 'caddyfile', '--config']
			// Caddy starts from its file, so that only ever holds what Caddy accepts and changes before Caddy does: a removed app stays gone even when the reload fails.
			yield* fs.writeFileString(`${configFile}.next`, text, {mode: 0o600})
			yield* executeProcess(binary, ['validate', ...config, `${configFile}.next`])
			yield* fs.rename(`${configFile}.next`, configFile)
			// A reload keeps Caddy's process, and every release of Deploy unpacks Caddy again. Only a build known to differ restarts it: `cmp` exits 1 for that and 2 when it could not compare, as with no process, which the start below covers.
			const pid = yield* executeProcess('systemctl', ['--user', 'show', '--property=MainPID', '--value', CADDY_UNIT])
			const outdated = yield* Effect.match(
				executeProcess('cmp', ['--silent', `/proc/${String.trim(pid)}/exe`, binary]),
				{
					onFailure: cause => Schema.is(AppError)(cause) && Option.contains(cause.exitCode, 1),
					onSuccess: Function.constFalse
				}
			)
			yield* installService(
				'deploy-caddy',
				[binary, 'run', '--config', configFile, '--adapter', 'caddyfile'],
				outdated ? {} : {restart: false}
			)
			// Caddy passes over a file that says what it already serves, so a start of Deploy closes nobody's connection.
			yield* Effect.retry(executeProcess(binary, ['reload', '--address', CADDY_ADMIN, ...config, configFile]), {
				schedule: Schedule.spaced('200 millis'),
				times: 10,
				while: Schema.is(AppError)
			})
		})

		// Caddy serves exactly the saved apps whose port is their own; answers whether it had to load. Every round makes it so, so a load that failed, a removal's too, is tried again.
		const apply = Effect.gen(function* () {
			const others = yield* Ref.get(closed)
			const rows = Array.filter(yield* saved, row => !HashSet.has(others, siteOf(row)))
			// A stop waits at most ten seconds for open connections such as WebSockets, never forever.
			const text = `{\n\tadmin ${CADDY_ADMIN}\n\tgrace_period 10s\n\tpersist_config off\n\tstorage file_system {\n\t\troot ${storage}\n\t}\n}\n\n${pipe(
				rows,
				Array.map(siteOf),
				Array.join('\n')
			)}`
			const moved =
				!Option.contains(yield* Ref.get(loaded), text) &&
				// Where nothing was ever public, Caddy is not even unpacked.
				(Array.isReadonlyArrayNonEmpty(rows) || (yield* fs.exists(configFile)))
			if (moved) {
				yield* Ref.set(loaded, Option.none())
				yield* load(text)
				yield* Ref.set(loaded, Option.some(text))
				yield* Ref.set(served, rows)
			}
			if (Option.isSome(yield* Ref.getAndSet(refused, Option.none())) || moved) yield* changed
			return moved
		}).pipe(
			Effect.provideContext(services),
			Semaphore.withPermit(lock),
			Effect.timeout('45 seconds'),
			Effect.mapError(cause => DeployError.make({cause: Option.some(cause), message: REFUSED})),
			Effect.tapError(() => pipe(refused, Ref.set(Option.some(REFUSED)), Effect.andThen(changed)))
		)

		// A saved change reaches Caddy even when whoever asked for it has gone.
		const settled = pipe(apply, Effect.forkIn(yield* Effect.scope), Effect.flatMap(Fiber.join))

		// Only a redirect-free answer attests to the local port.
		const runtimeAt = Effect.fnUntraced(
			function* (port: number) {
				return yield* fetchDecoded(
					HttpClientRequest.get(`http://127.0.0.1:${port}${RUNTIME_PATH}`),
					okJson(RuntimeConfig),
					'2 seconds'
				)
			},
			Effect.provideContext(services),
			Effect.provideService(FetchHttpClient.RequestInit, {redirect: 'manual'}),
			Effect.provideService(HttpClient.TracerDisabledWhen, Function.constTrue)
		)

		// What the ports of these apps show, in their order. The holders are read after the answers, so what answered is what is judged.
		const look = Effect.fnUntraced(function* <A extends ExposeInput | Exposure>(apps: Array.NonEmptyReadonlyArray<A>) {
			const runtimes = yield* Effect.forEach(apps, app => Effect.option(runtimeAt(app.port)), {concurrency: 8})
			const read = yield* Effect.all(
				{
					// A line that cannot be read may be any port's.
					sockets: Effect.flatMap(readSockets(command), found => Effect.fromResult(wholeRead(found))),
					units: Effect.map(
						command('systemctl', ['--user', 'show', '--property=Id,MainPID', ...Array.map(apps, unitOf)]),
						unitProperties
					)
				},
				{concurrency: 'unbounded'}
			)
			return Array.zipWith(apps, runtimes, (app, runtime) => seenOf(app, runtime, read))
		})

		const troubles = Effect.fnUntraced(function* (rows: readonly Exposure[]) {
			if (!Array.isReadonlyArrayNonEmpty(rows)) return {}
			return pipe(
				Array.zipWith(rows, yield* look(rows), (row, seen) => Tuple.make(row.name, trouble(row, seen))),
				Record.fromEntries,
				Record.getSomes
			)
		})

		// Why each app is not served as saved. An app that restarts between two of these reads looks like another on its port, so only a second look closes a site.
		const judge = Effect.fnUntraced(function* (rows: readonly Exposure[]) {
			const first = yield* troubles(rows)
			const passing = Record.filter(first, Struct.get('passes'))
			const doubtful = Array.filter(rows, row => Record.has(first, row.name) && !Record.has(passing, row.name))
			return {...passing, ...(yield* troubles(doubtful))}
		})

		// Since when each app is not served as saved, and why, once that is worth telling.
		const since = yield* Ref.make<Record<ExposureName, bigint>>({})
		const problems = yield* Ref.make<Record<ExposureName, string>>({})

		const reconcile = Effect.gen(function* () {
			const rows = yield* saved
			const judged = yield* Effect.result(judge(rows))
			if (Result.isSuccess(judged)) {
				const open = Record.filter(judged.success, Struct.get('passes'))
				yield* pipe(
					rows,
					Array.filter(row => Record.has(judged.success, row.name) && !Record.has(open, row.name)),
					Array.map(siteOf),
					HashSet.fromIterable,
					sites => Ref.set(closed, sites)
				)
			}
			// Unread, a port says nothing new: what was open stays open and what was closed stays closed.
			const found = Result.getOrElse(judged, cause => unread(rows, cause.message))
			const applied = yield* Effect.exit(apply)
			const now = yield* Clock.monotonicTimeNanos
			const earlier = yield* Ref.get(since)
			const held = Record.map(found, (_, name) =>
				pipe(earlier, Record.get(name), Option.getOrElse(Function.constant(now)))
			)
			yield* Ref.set(since, held)
			const lasting = Record.filter(held, start => now - start >= LASTING)
			const told = pipe(
				found,
				Record.filter((entry, name) => !entry.passes || Record.has(lasting, name)),
				Record.map(Struct.get('reason'))
			)
			const news = !Record.makeEquivalence(String.Equivalence)(yield* Ref.getAndSet(problems, told), told)
			if (news) {
				yield* changed
				if (!Record.isEmptyRecord(told)) yield* Effect.logWarning('Owned exposures are not as saved', told)
			}
			if (!Record.isEmptyRecord(lasting)) {
				// Fails on every round for as long as it lasts, so Scope shows it red and alerts.
				yield* pipe(
					Record.intersection(told, lasting, Function.identity),
					Record.collect((name, reason) => `${name}: ${reason}`),
					Array.join('. '),
					message => DeployError.make({message}),
					Effect.withSpan('Exposures.lasting'),
					Effect.ignore({log: 'Debug', message: 'An exposure is still not as saved'})
				)
			}
			return (yield* applied) || news
		})
		yield* everySoOften(
			'Exposures.reconcile',
			{every: '30 seconds', failed: 'Caddy is not in line with the owned exposures; Deploy tries again'},
			reconcile
		)

		return {
			changes: SubscriptionRef.changes(revision),
			expose: Effect.fn('Exposures.expose')(function* (input: ExposeInput) {
				yield* Effect.annotateCurrentSpan({exposure: input.name, port: input.port})
				const row = yield* Effect.fromResult(admit(input, Array.headNonEmpty(yield* look([input]))))
				if (Array.some(yield* saved, current => current.name === row.name)) {
					return yield* DeployError.make({message: 'Remove the existing owned exposure before changing it'})
				}
				yield* sql`INSERT INTO ${sql(Exposure.table)} ${sql.insert(yield* Schema.encodeEffect(Exposure.insert)(row))}`
				yield* Ref.update(closed, HashSet.remove(siteOf(row)))
				yield* changed
				yield* Effect.mapError(settled, cause =>
					DeployError.make({
						cause: Option.some(cause),
						message: `The exposure is saved and Deploy keeps applying it: ${REFUSED}`
					})
				)
				return urlOf(row)
			}, asDeployError),
			hide: Effect.fn('Exposures.hide')(function* (name: ExposureName) {
				yield* Effect.annotateCurrentSpan({exposure: name})
				const removed = yield* sql`DELETE FROM ${sql(Exposure.table)} WHERE name = ${name} RETURNING name`
				// One that Caddy has not let go of yet is asked for again.
				if (Array.isReadonlyArrayEmpty(removed) && !Array.some(yield* Ref.get(served), row => row.name === name)) {
					return yield* DeployError.make({message: 'Deploy does not own this exposure'})
				}
				yield* changed
				yield* Effect.mapError(settled, cause =>
					DeployError.make({
						cause: Option.some(cause),
						message: `The removal is saved and Deploy finishes it on its own: ${REFUSED}`
					})
				)
			}, asDeployError),
			items: pipe(
				Effect.all(
					{refused: Ref.get(refused), rows: saved, served: Ref.get(served), why: Ref.get(problems)},
					{concurrency: 1}
				),
				Effect.map(read => itemsOf(read.rows, read)),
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
		Layer.provide(Layer.effect(this, this.make(directory)), this.migrations)

	// Scratch reads saved rows without starting Caddy or the rounds.
	static readonly scratch = SqlClient.SqlClient.pipe(
		Effect.map(sql =>
			Exposures.of({
				changes: Stream.empty,
				expose: Function.constant(SCRATCH_REFUSAL),
				hide: Function.constant(SCRATCH_REFUSAL),
				items: Effect.map(readSaved(sql), rows => itemsOf(rows, {refused: Option.none(), served: [], why: {}}))
			})
		),
		Layer.effect(this),
		Layer.provide(this.migrations)
	)
}
