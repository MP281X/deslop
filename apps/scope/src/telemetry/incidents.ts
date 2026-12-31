import {Array, DateTime, Duration, Effect, HashSet, Number, Order, Record, Schema, Struct, pipe} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {FailedStep, ReleaseVersion, RowIds, StoredFailure, StoredPass, TraceId} from './contract.ts'
import type {Runtime, ServiceName} from './contract.ts'
import {buildOf} from './senders.ts'

// A route fails with three failures half a minute apart or more within ten, goes on failing while failures follow each other within ten minutes, and is quiet after ten minutes without one.
export const RULES = {apart: Duration.seconds(30), failures: 3, quiet: Duration.minutes(10)} as const

// How sure a newer release has to make it that a step no longer fails. Without a failure in three times the runs one used to take, the odds that it still fails as often are under one in twenty.
const PROOF = 3

// How a failure stands: nothing says it is over, a newer release or a clean run says it may be, or enough clean runs of a newer release show it.
const FailureState = Schema.Literals(['failing', 'unproven', 'solved'])

// A route as one text, to key records and sets.
export function routeId(route: {readonly name: string; readonly runtime: Runtime; readonly service: ServiceName}) {
	return `${route.service}:${route.runtime}:${route.name}`
}

// One step that failed in one incident, and what ran of it since.
export class StepFailures extends Schema.Class<StepFailures, {readonly brand: unique symbol}>('scope/StepFailures')({
	...Struct.pick(FailedStep.fields, ['name', 'runtime', 'service']),
	// Its runs that passed after it last failed.
	again: Schema.Int,
	chain: Schema.Int,
	chainEnd: Schema.DateTimeUtcFromMillis,
	chainStart: Schema.DateTimeUtcFromMillis,
	// Of those, the ones of a release newer than any it failed in.
	clean: Schema.Int,
	// Those that passed between its first failure and its last.
	during: Schema.Int,
	// Of the newest failure, as its release and its trace are.
	error: Schema.OptionFromNullOr(Schema.String),
	failedAt: Schema.DateTimeUtcFromMillis,
	failingSpan: Schema.String,
	failures: Schema.Int,
	newest: Schema.BooleanFromBit,
	// The row of the first failure Scope heard of, a number no other trace gets.
	opened: Schema.Int,
	step: Schema.Int,
	trace: Schema.OptionFromNullOr(TraceId),
	// Whether a newer release has run since it last failed.
	updated: Schema.BooleanFromBit,
	version: Schema.OptionFromNullOr(ReleaseVersion)
}) {}

// How many clean runs of a newer release show it solved: three times as many as it took to fail once, so what fails one time in fifty is not called solved by the first that passes.
function neededOf(step: StepFailures) {
	return Math.ceil((PROOF * (step.failures + step.during)) / step.failures)
}

// How much of its proof it has.
function provenOf(step: StepFailures) {
	return step.clean / neededOf(step)
}

function stateOf(step: StepFailures, quiet: DateTime.Utc) {
	if (provenOf(step) >= 1) return FailureState.make('solved')
	return FailureState.make(
		step.updated || (step.again > 0 && !DateTime.isGreaterThan(step.chainEnd, quiet)) ? 'unproven' : 'failing'
	)
}

export const ChainId = Schema.String.pipe(Schema.brand('ChainId'))

// One time a route kept failing: what its alert opens and closes on, and the hours a tile shows red. It stands as the worst of its steps, and tells of those alone.
export class Incident extends Schema.Class<Incident, {readonly brand: unique symbol}>('scope/Incident')({
	...Struct.pick(StepFailures.fields, [
		'chainEnd',
		'chainStart',
		'clean',
		'error',
		'failedAt',
		'failingSpan',
		'failures',
		'name',
		'runtime',
		'service',
		'trace',
		'updated',
		'version'
	]),
	// What its notice is known by: the first failure Scope heard of, whichever route it is told under once a late root names that, or its route past a week, as that failure is not kept for ever.
	chainId: ChainId,
	needed: Schema.Int,
	// The route's latest, the one its notice tells of.
	newest: Schema.Boolean,
	// Whether it failed within the last ten minutes.
	open: Schema.Boolean,
	state: FailureState
}) {}

// The incidents these steps failed in, as they stand now.
export function incidentsOf(steps: readonly StepFailures[], now: DateTime.Utc) {
	const quiet = DateTime.subtractDuration(now, RULES.quiet)
	return pipe(
		steps,
		Array.groupBy(step => `${routeId(step)}:${step.chain}`),
		Record.values,
		Array.map(chain => {
			const stands = Array.groupBy(chain, step => stateOf(step, quiet))
			const worst = stands.failing ?? stands.unproven ?? chain
			const newest = Array.max(worst, Order.mapInput(DateTime.Order, Struct.get('failedAt')))
			// The one furthest from its proof.
			const least = Array.min(worst, Order.mapInput(Order.Number, provenOf))
			return Incident.make({
				...Struct.pick(newest, [
					'chainEnd',
					'chainStart',
					'error',
					'failedAt',
					'failingSpan',
					'name',
					'newest',
					'runtime',
					'service',
					'trace',
					'version'
				]),
				...Struct.pick(least, ['clean', 'updated']),
				chainId: DateTime.isGreaterThan(newest.chainEnd, DateTime.add(newest.chainStart, {weeks: 1}))
					? ChainId.make(routeId(newest))
					: ChainId.make(`${newest.opened}`),
				failures: pipe(worst, Array.map(Struct.get('failures')), Number.sumAll),
				needed: neededOf(least),
				open: DateTime.isGreaterThan(newest.chainEnd, quiet),
				state: stateOf(newest, quiet)
			})
		})
	)
}

const Failed = Schema.Array(Schema.Struct(Struct.pick(StoredFailure.fields, ['start', 'step', 'trace'])))

// What failed, kept beside the traces: which step of which route, in which release, and what passed there since. An export says what its traces came to, so a look at how the apps stand reads this alone, never the traces.
export function incidentReads(sql: SqlClient.SqlClient) {
	const steps = sql(FailedStep.table)
	const failures = sql(StoredFailure.table)
	const passes = sql(StoredPass.table)
	const route = sql`service, runtime, name`
	const listSteps = SqlSchema.findAll({
		Request: Schema.Int,
		Result: StepFailures,
		// Chains are read as far back as any failure is kept, so a long one keeps its first failure and the id it opened with.
		execute: now => {
			const quiet = Duration.toMillis(RULES.quiet)
			const week = now - Duration.toMillis(Duration.weeks(1))
			return sql`
				WITH recent AS (
					SELECT DISTINCT ${route} FROM ${steps} WHERE id IN (SELECT step FROM ${failures} WHERE start >= ${week})
				), spaced AS (
					SELECT failed.*, ${route},
						failed.start - lag(failed.start) OVER (PARTITION BY ${route} ORDER BY failed.start) < ${quiet} AS follows
					FROM recent JOIN ${steps} AS steps USING (${route}) JOIN ${failures} AS failed ON failed.step = steps.id
				), chained AS (
					SELECT *, sum(NOT ifnull(follows, 0)) OVER (
						PARTITION BY ${route} ORDER BY start ROWS UNBOUNDED PRECEDING
					) AS chain FROM spaced
				), met AS MATERIALIZED (
					SELECT *, count(*) OVER within >= ${RULES.failures}
						AND start - min(start) OVER within >= ${Duration.toMillis(RULES.apart)} AS meets,
						min(trace) OVER (PARTITION BY ${route}, chain) AS opened
					FROM chained WINDOW within AS (
						PARTITION BY ${route}, chain ORDER BY start RANGE BETWEEN ${quiet} PRECEDING AND CURRENT ROW
					)
				), chains AS MATERIALIZED (
					SELECT ${route}, chain, opened, min(start) AS chainStart, max(start) AS chainEnd,
						row_number() OVER (PARTITION BY ${route} ORDER BY chain DESC) = 1 AS newest
					FROM met GROUP BY ${route}, chain HAVING max(meets) AND max(start) >= ${week}
				), failed AS MATERIALIZED (
					SELECT ${route}, chain, chains.opened, chainStart, chainEnd, newest, step, count(*) AS failures,
						min(start) AS since, max(start) AS failedAt, max(build) AS build
					FROM chains JOIN met USING (${route}, chain) GROUP BY ${route}, chain, step
				), counted AS MATERIALIZED (
					-- One walk over the passes of each.
					SELECT failed.*, (
						SELECT json_array(
							count(*) FILTER (WHERE start > failed.failedAt),
							count(*) FILTER (WHERE start <= failed.failedAt AND build <= failed.build),
							count(*) FILTER (WHERE start > failed.failedAt AND build > failed.build)
						) FROM ${passes} WHERE step = failed.step AND start >= failed.since
					) AS passed FROM failed
				)
				SELECT counted.service, counted.runtime, counted.name, counted.chain, counted.newest, counted.step, counted.failures,
					counted.opened, CAST(counted.chainStart AS INTEGER) AS chainStart, CAST(counted.chainEnd AS INTEGER) AS chainEnd,
					CAST(counted.failedAt AS INTEGER) AS failedAt, steps.step AS failingSpan, last.error, last.version,
					(SELECT lower(hex(traceId)) FROM traces WHERE id = last.trace) AS trace,
					passed ->> 0 AS again, passed ->> 1 AS during, passed ->> 2 AS clean,
					EXISTS (
						SELECT 1 FROM resources CROSS JOIN spans ON spans.resource = resources.id
						WHERE resources.service = steps.sender AND resources.runtime = steps.side
						AND ${buildOf(sql, sql`resources.version`)} > counted.build
						AND spans.start > counted.failedAt AND spans.identified
					) AS updated
				FROM counted JOIN ${steps} AS steps ON steps.id = counted.step
				JOIN ${failures} AS last ON last.trace = (
					SELECT trace FROM ${failures} WHERE step = counted.step AND start = counted.failedAt LIMIT 1
				)
				ORDER BY counted.service, counted.runtime, counted.name, counted.chain DESC, counted.failedAt DESC
			`
		}
	})
	const listRunsSince = SqlSchema.findAll({
		Request: Schema.Struct(Struct.pick(StoredFailure.fields, ['start', 'step'])),
		Result: Schema.Struct({id: Schema.Int}),
		// The newest alone, or one old failure of a busy route would hold the server up for seconds.
		execute: asked => sql`SELECT DISTINCT spans.trace AS id FROM ${steps} AS steps
			CROSS JOIN spans INDEXED BY spans_by_name ON spans.name = steps.name AND spans.start >= ${asked.start}
			WHERE steps.id = ${asked.step} ORDER BY spans.start DESC LIMIT 5000`
	})
	const listWatched = SqlSchema.findAll({
		Request: Schema.Struct({from: Schema.Int, unsolved: RowIds}),
		Result: Schema.Struct({...Struct.pick(FailedStep.fields, ['name', 'runtime', 'service']), id: Schema.Int}),
		execute: asked => sql`SELECT id, ${route} FROM ${steps} WHERE id IN (SELECT value FROM json_each(${asked.unsolved}))
			OR id IN (SELECT step FROM ${failures} WHERE start >= ${asked.from})`
	})
	// Only what Gateway knows the sender of tells how a run went. Its root names it, or its first known step where that is a stranger's or never came: a guest's page, an agent that names a trace it exports nothing of.
	const judged = sql`
		JOIN traces ON traces.id = changed.value
		JOIN spans AS root ON root.id = coalesce(
			(SELECT id FROM spans WHERE trace = traces.id AND span = traces.root AND parent IS NULL AND identified),
			(SELECT top.id FROM spans AS top WHERE top.trace = traces.id AND top.identified AND NOT EXISTS (
				SELECT 1 FROM spans AS above WHERE above.trace = traces.id AND above.span = top.parent AND above.identified
			) ORDER BY top.parent IS NOT NULL, top.start, top.id LIMIT 1)
		) AND root.duration IS NOT NULL AND root.name NOT LIKE '% (no route)'
		JOIN resources ON resources.id = root.resource
	`
	function broken(ids: string) {
		return sql`
		FROM json_each(${ids}) AS changed ${judged}
		JOIN spans AS span ON span.id = (
			SELECT leaf.id FROM spans AS leaf WHERE leaf.trace = traces.id AND leaf.status = 1 AND leaf.identified AND NOT EXISTS (
				SELECT 1 FROM spans AS child WHERE child.trace = traces.id AND child.parent = leaf.span AND child.status = 1 AND child.identified
			) ORDER BY leaf.start, leaf.id LIMIT 1
		)
		JOIN resources AS actor ON actor.id = span.resource
	`
	}
	const build = sql`ifnull(${buildOf(sql, sql`actor.version`)}, 0)`
	// Notes which of these runs went through these steps again, and whether any did.
	const notePasses = Effect.fnUntraced(function* (ids: string, picked: readonly number[]) {
		if (Array.isReadonlyArrayEmpty(picked)) return false
		return Array.isReadonlyArrayNonEmpty(
			yield* sql`
			INSERT INTO ${passes} (step, trace, start, build)
			SELECT steps.id, traces.id, root.start, max(${build}) FROM json_each(${ids}) AS changed ${judged}
			JOIN ${steps} AS steps ON steps.service = resources.service AND steps.runtime = resources.runtime
				AND steps.name = root.name AND steps.id IN (SELECT value FROM json_each(${yield* Schema.encodeEffect(RowIds)(picked)}))
			JOIN spans AS span ON span.trace = traces.id AND span.name = steps.step AND span.identified AND span.duration IS NOT NULL
			JOIN resources AS actor ON actor.id = span.resource AND actor.service = steps.sender AND actor.runtime = steps.side
			GROUP BY steps.id, traces.id HAVING max(span.status = 0) AND NOT max(span.status = 1)
			ON CONFLICT DO NOTHING RETURNING step
		`
		)
	})
	return {
		// Forgets what no incident goes back to any more. It outlives its traces, which a full disk can take earlier.
		forget: Effect.fnUntraced(function* (before: DateTime.Utc) {
			yield* sql`DELETE FROM ${failures} WHERE start < ${DateTime.toEpochMillis(before)}`
			yield* sql`DELETE FROM ${passes} WHERE start < ${DateTime.toEpochMillis(before)}`
		}),
		// The last week's incidents, up to now.
		incidents: Effect.gen(function* () {
			const now = yield* DateTime.now
			return incidentsOf(yield* listSteps(DateTime.toEpochMillis(now)), now)
		}),
		// Notes how these traces came out: whether any failed, and whether any passed where that counts.
		judge: Effect.fnUntraced(function* (ids: string, watched: readonly number[]) {
			const known = yield* Schema.decodeUnknownEffect(Failed)(
				yield* sql`DELETE FROM ${failures} WHERE trace IN (SELECT value FROM json_each(${ids})) RETURNING trace, step, start`
			)
			yield* sql`
				INSERT INTO ${steps} (service, runtime, name, step, sender, side)
				SELECT DISTINCT resources.service, resources.runtime, root.name, span.name, actor.service, actor.runtime ${broken(ids)}
				WHERE true ON CONFLICT DO NOTHING
			`
			const failed = yield* Schema.decodeUnknownEffect(Failed)(
				yield* sql`
				INSERT INTO ${failures} (trace, step, start, build, version, error)
				SELECT traces.id, steps.id, root.start, ${build}, actor.version, coalesce(span.error, span.exception) ${broken(ids)}
				JOIN ${steps} AS steps ON steps.service = resources.service AND steps.runtime = resources.runtime
					AND steps.name = root.name AND steps.step = span.name AND steps.sender = actor.service AND steps.side = actor.runtime
				RETURNING trace, step, start
			`
			)
			// One that counted before counts again, though its step may be solved by now.
			const before = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({step: Schema.Int})))(
				yield* sql`DELETE FROM ${passes} WHERE trace IN (SELECT value FROM json_each(${ids})) RETURNING step`
			)
			const passed = yield* notePasses(ids, Array.dedupe([...watched, ...Array.map(before, Struct.get('step'))]))
			// Nobody noted the runs of a step before its first failure was heard of, and some began after it.
			yield* pipe(
				failed,
				Array.filter(one => !Array.some(known, had => had.trace === one.trace && had.step === one.step)),
				Array.sortWith(Struct.get('start'), DateTime.Order),
				Array.dedupeWith((a, b) => a.step === b.step),
				Effect.forEach(
					first =>
						pipe(
							listRunsSince(first),
							Effect.flatMap(runs => Schema.encodeEffect(RowIds)(Array.map(runs, Struct.get('id')))),
							Effect.flatMap(runs => notePasses(runs, [first.step]))
						),
					{concurrency: 1, discard: true}
				)
			)
			return {failed: Array.isReadonlyArrayNonEmpty(failed), passed}
		}),
		// The steps whose clean runs count: those of a failure not shown solved, and any that failed a moment ago. Their routes are kept even where a quiet success otherwise is not, or nothing could ever show them solved.
		watched: Effect.gen(function* () {
			const now = yield* DateTime.now
			const rows = yield* listWatched({
				from: DateTime.toEpochMillis(DateTime.subtractDuration(now, RULES.quiet)),
				unsolved: pipe(
					yield* listSteps(DateTime.toEpochMillis(now)),
					Array.filter(step => provenOf(step) < 1),
					Array.map(Struct.get('step'))
				)
			})
			return {routes: HashSet.fromIterable(Array.map(rows, routeId)), steps: Array.map(rows, Struct.get('id'))}
		})
	}
}

// The steps whose clean runs count, and their routes.
export type Watched = {readonly routes: HashSet.HashSet<string>; readonly steps: readonly number[]}
