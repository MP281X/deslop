import {
	Array,
	DateTime,
	Duration,
	Effect,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Schema,
	Struct,
	Tuple,
	flow,
	pipe
} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {FailedStep, HeardBuild, ReleaseVersion, RowIds, Span, StoredFailure, StoredPass, TraceId} from './contract.ts'
import type {Runtime, ServiceName} from './contract.ts'
import {buildOf} from './senders.ts'
import {causeOf, publicText} from './shared.ts'

// Sign-in and guest-check steps that call Gateway from every app.
export const GATEWAY_STEPS = HashSet.fromIterable([
	'POST /api/identify',
	'GET /api/identify/changes',
	'POST /api/guests',
	'Auth.user'
])

// A route fails with three failures half a minute apart or more within ten, goes on failing while failures follow each other within ten minutes, and is quiet after ten minutes without one.
export const RULES = {apart: Duration.seconds(30), failures: 3, quiet: Duration.minutes(10)} as const

// How sure a newer release has to make it that a step no longer fails. Without a failure in three times the runs one used to take, the odds that it still fails as often are under one in twenty.
const PROOF = 3

// A step that took a day or longer shows nothing of how it does now, so none is looked for further back than that.
const LONGEST = Duration.toMillis(Duration.days(1))

// How a failure stands: nothing says it is over, a newer release or a clean run says it may be, or enough clean runs of a newer release show it.
const FailureState = Schema.Literals(['failing', 'unproven', 'solved'])

// A route as one text, to key records and sets.
export function routeId(route: {readonly name: string; readonly runtime: Runtime; readonly service: ServiceName}) {
	return `${route.service}:${route.runtime}:${route.name}`
}

// One step that failed in one incident, and what ran of it since.
export class StepFailures extends Schema.Class<StepFailures, {readonly brand: unique symbol}>('scope/StepFailures')({
	...Struct.pick(FailedStep.fields, ['name', 'runtime', 'sender', 'service', 'side']),
	// Its runs that passed after it last failed.
	again: Schema.Int,
	// The newest it failed in.
	build: Schema.Int,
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
	noted: FailedStep.fields.noted,
	// When it first failed in this incident.
	since: DateTimeUtcFromFiniteMillis,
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
		'sender',
		'service',
		'side',
		'trace',
		'updated',
		'version'
	]),
	// The earliest failing span of this chain, stable even if another step fails later in the same outage.
	firstSpan: Schema.String,
	needed: Schema.Int,
	// Whether it failed within the last ten minutes.
	open: Schema.Boolean,
	state: FailureState
}) {}

function stepCauseKey(step: StepFailures) {
	const span = publicText(step.failingSpan)
	return HashSet.has(GATEWAY_STEPS, span) ? 'shared:sign-in' : causeOf({error: step.error, span})
}

// Splits a route chain when two or more distinct causes each independently reached the failure threshold, so unrelated faults on one route never collapse into one alert or flip its id.
function splitIndependentCauses(
	chain: Array.NonEmptyReadonlyArray<StepFailures>,
	earliestOrder: Order.Order<StepFailures>
) {
	const qualifying = Array.filter(chain, step => step.failures >= RULES.failures)
	if (!Array.isReadonlyArrayNonEmpty(qualifying)) return [chain]
	const byCause = Array.groupBy(qualifying, stepCauseKey)
	if (Record.keys(byCause).length <= 1) return [chain]
	const fallback = stepCauseKey(Array.min(qualifying, earliestOrder))
	return Record.values(
		Array.groupBy(chain, step => {
			const key = stepCauseKey(step)
			return Record.has(byCause, key) ? key : fallback
		})
	)
}

// The incidents these steps failed in, as they stand now.
export function incidentsOf(steps: readonly StepFailures[], now: DateTime.Utc) {
	const quiet = DateTime.subtractDuration(now, RULES.quiet)
	const earliestOrder = Order.mapInput(Order.Tuple([DateTime.Order, Order.Number]), (step: StepFailures) =>
		Tuple.make(step.since, step.step)
	)
	return pipe(
		steps,
		Array.groupBy(step => `${routeId(step)}:${step.chain}`),
		Record.values,
		Array.flatMap(chain => splitIndependentCauses(chain, earliestOrder)),
		Array.map(chain => {
			const stands = Array.groupBy(chain, step => stateOf(step, quiet))
			const worst = stands.failing ?? stands.unproven ?? chain
			const newest = Array.max(worst, Order.mapInput(DateTime.Order, Struct.get('failedAt')))
			const first = Array.min(chain, earliestOrder)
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
					'runtime',
					'sender',
					'service',
					'side',
					'trace',
					'version'
				]),
				...Struct.pick(least, ['updated']),
				// Past its proof nobody counts, and quiet runs are not even kept.
				clean: Number.min(least.clean, neededOf(least)),
				failures: pipe(worst, Array.map(Struct.get('failures')), Number.sumAll),
				firstSpan: first.failingSpan,
				needed: neededOf(least),
				open: DateTime.isGreaterThan(newest.chainEnd, quiet),
				state: stateOf(newest, quiet)
			})
		})
	)
}

// A step that fails now: since when, last when and in which build, and until when, in epoch milliseconds, one more failure goes on with them.
export class Failing extends Schema.Class<Failing, {readonly brand: unique symbol}>('scope/Failing')({
	at: DateTimeUtcFromFiniteMillis,
	build: Schema.Int,
	since: DateTimeUtcFromFiniteMillis,
	step: Schema.Int,
	until: DateTimeUtcFromFiniteMillis
}) {
	// Whether this failure, with none but such after it, joins no others to those known.
	static readonly goesOn = (known: Failing, failure: {readonly at: DateTime.Utc}, last: DateTime.Utc) =>
		DateTime.isLessThanOrEqualTo(known.since, failure.at) && DateTime.isLessThan(last, known.until)
}

// Those, the steps a pass is news of, and until when, in epoch milliseconds, the runs of a route count.
export type Watched = {
	readonly failing: readonly Failing[]
	readonly routes: Readonly<Record<string, number>>
	readonly steps: readonly number[]
}

// What failed, kept beside the traces: which step of which route, in which release, and what passed there since. An export says what its traces came to, so a look at how the apps stand reads this alone, never the traces.
//
// How an incident stands follows from three sets alone: its failures, the passes since its first, and when each build was last at work. Each is dated by the one time a step has here, its own end, and holds whatever its traces and exports say, so neither the order they arrive in nor a second copy changes the answer. The migration that began these sets fills them the same way.
export function incidentReads(sql: SqlClient.SqlClient) {
	const steps = sql(FailedStep.table)
	const failures = sql(StoredFailure.table)
	const passes = sql(StoredPass.table)
	const builds = sql(HeardBuild.table)
	// When a step came out, whichever way.
	const cameOut = sql`(span.start + span.duration)`
	const route = sql`service, runtime, name`
	const listSteps = SqlSchema.findAll({
		Request: Schema.Int,
		Result: StepFailures,
		// Chains are read as far back as any failure is kept, so a long one keeps its first failure.
		execute: now => {
			const quiet = Duration.toMillis(RULES.quiet)
			const week = now - Duration.toMillis(Duration.weeks(1))
			return sql`
				WITH recent AS (
					SELECT DISTINCT ${route} FROM ${steps} WHERE EXISTS (SELECT 1 FROM ${failures} WHERE step = steps.id AND at >= ${week})
				), own AS MATERIALIZED (
					SELECT id, min(id) OVER (PARTITION BY ${route}) AS route FROM recent JOIN ${steps} USING (${route})
				), spaced AS (
					SELECT route, step, at, build, row_number() OVER along AS place, at - lag(at) OVER along < ${quiet} AS follows
					FROM own CROSS JOIN ${failures} ON step = own.id WINDOW along AS (PARTITION BY route ORDER BY at)
				), chained AS (
					SELECT *, sum(NOT ifnull(follows, 0)) OVER (
						PARTITION BY route ORDER BY at ROWS UNBOUNDED PRECEDING
					) AS chain FROM spaced
				), met AS MATERIALIZED (
					-- A step can fail every second for days: the first of a window is found in one walk, a count or a minimum is not.
					SELECT *, place - first_value(place) OVER within >= ${Number.decrement(RULES.failures)}
						AND at - first_value(at) OVER within >= ${Duration.toMillis(RULES.apart)} AS meets
					FROM chained WINDOW within AS (
						PARTITION BY route, chain ORDER BY at RANGE BETWEEN ${quiet} PRECEDING AND CURRENT ROW
					)
				), chains AS MATERIALIZED (
					SELECT route, chain, min(at) AS chainStart, max(at) AS chainEnd
					FROM met GROUP BY route, chain HAVING max(meets) AND max(at) >= ${week}
				), failed AS MATERIALIZED (
					SELECT chain, chainStart, chainEnd, step, count(*) AS failures, min(at) AS since, max(at) AS failedAt, max(build) AS build
					FROM chains JOIN met USING (route, chain) GROUP BY route, chain, step
				), counted AS MATERIALIZED (
					-- One walk over the passes of each.
					SELECT failed.*, (
						SELECT json_array(
							count(*) FILTER (WHERE at > failed.failedAt),
							count(*) FILTER (WHERE at <= failed.failedAt AND build <= failed.build),
							count(*) FILTER (WHERE at > failed.failedAt AND build > failed.build)
						) FROM ${passes} WHERE step = failed.step AND at >= failed.since
					) AS passed FROM failed
				)
				SELECT ${route}, steps.sender, steps.side, counted.build, counted.chain, counted.step, counted.failures,
					steps.noted, counted.since, CAST(counted.chainStart AS INTEGER) AS chainStart, CAST(counted.chainEnd AS INTEGER) AS chainEnd,
					CAST(counted.failedAt AS INTEGER) AS failedAt, steps.step AS failingSpan, last.error, last.version,
					(SELECT lower(hex(traceId)) FROM traces WHERE traceId = last.trace) AS trace,
					passed ->> 0 AS again, passed ->> 1 AS during, passed ->> 2 AS clean,
					EXISTS (
						SELECT 1 FROM ${builds} WHERE service = steps.sender AND runtime = steps.side
						AND build > counted.build AND at > counted.failedAt
					) AS updated
				FROM counted JOIN ${steps} AS steps ON steps.id = counted.step
				JOIN ${failures} AS last ON last.trace = (
					SELECT trace FROM ${failures} WHERE step = counted.step AND at = counted.failedAt ORDER BY trace LIMIT 1
				)
				ORDER BY ${route}, counted.chain DESC, counted.failedAt DESC, counted.step
			`
		}
	})
	// Those a step may have come through since.
	const listRunsSince = SqlSchema.findAll({
		Request: Schema.Struct({since: StoredFailure.fields.at, step: Schema.Int}),
		Result: Schema.Struct({id: Schema.Int}),
		execute: asked => sql`SELECT DISTINCT span.trace AS id FROM ${steps} AS steps
			CROSS JOIN spans AS span INDEXED BY spans_by_name ON span.name = steps.step
				AND span.start >= ${asked.since} - ${LONGEST}
			JOIN resources ON resources.id = span.resource AND resources.service = steps.sender AND resources.runtime = steps.side
			WHERE steps.id = ${asked.step} AND span.identified AND ${cameOut} >= ${asked.since}`
	})
	const lastFailed = SqlSchema.findOne({
		Request: Schema.Void,
		Result: Schema.Struct({at: Schema.OptionFromNullOr(DateTimeUtcFromFiniteMillis)}),
		execute: () => sql`SELECT max(at) AS at FROM ${failures}`
	})
	const listFailed = SqlSchema.findAll({
		Request: Schema.Int,
		Result: Schema.Struct({
			...Struct.pick(FailedStep.fields, ['name', 'runtime', 'service']),
			last: DateTimeUtcFromFiniteMillis,
			step: Schema.Int
		}),
		execute: from => sql`SELECT id AS step, ${route}, last FROM (
			SELECT *, (SELECT max(at) FROM ${failures} WHERE step = steps.id) AS last FROM ${steps}
		) WHERE last >= ${from}`
	})
	// Only what Gateway knows the sender of tells how a run went. Its root names it, or its first known step where that is a stranger's or never came: a guest's page, an agent that names a trace it exports nothing of.
	const judged = sql`
		JOIN traces ON traces.id = changed.value
		JOIN spans AS root ON root.id = coalesce(
			(SELECT id FROM spans WHERE trace = traces.id AND span = traces.root AND parent IS NULL AND identified),
			(SELECT top.id FROM spans AS top WHERE top.trace = traces.id AND top.identified AND NOT EXISTS (
				SELECT 1 FROM spans AS above WHERE above.trace = traces.id AND above.span = top.parent AND above.identified
			) ORDER BY top.parent IS NOT NULL, top.start, top.span LIMIT 1)
		) AND root.duration IS NOT NULL AND root.name NOT LIKE '% (no route)'
		JOIN resources ON resources.id = root.resource
	`
	function broken(ids: string) {
		return sql`
		FROM json_each(${ids}) AS changed ${judged}
		JOIN spans AS span ON span.id = (
			SELECT leaf.id FROM spans AS leaf WHERE leaf.trace = traces.id AND leaf.status = 1 AND leaf.identified AND NOT EXISTS (
				SELECT 1 FROM spans AS child WHERE child.trace = traces.id AND child.parent = leaf.span AND child.status = 1 AND child.identified
			) ORDER BY leaf.start, leaf.span LIMIT 1
		)
		JOIN resources AS actor ON actor.id = span.resource
	`
	}
	// Which run came to it at which step, as one text.
	const outcome = sql`step || ':' || hex(trace) AS outcome`
	const build = sql`ifnull(${buildOf(sql, sql`actor.version`)}, 0)`
	// Notes the passes among these runs, of every step or of one, and answers those of which, and whether one came before a failure: the step then takes more clean runs to show solved.
	const notePasses = Effect.fnUntraced(function* (ids: string, only: Option.Option<number>) {
		return yield* Schema.decodeUnknownEffect(
			Schema.Array(Schema.Struct({before: Schema.BooleanFromBit, outcome: Schema.String, step: Schema.Int}))
		)(
			yield* sql`
				INSERT INTO ${passes} (step, trace, at, build)
				SELECT steps.id, traces.traceId, max(${cameOut}) FILTER (WHERE span.status = 0) AS at,
					min(${build}) FILTER (WHERE span.status = 0) FROM json_each(${ids}) AS changed ${judged}
				JOIN ${steps} AS steps ON steps.service = resources.service AND steps.runtime = resources.runtime
					AND steps.name = root.name AND steps.noted IS NOT NULL
					${Option.match(only, {onNone: () => sql``, onSome: step => sql`AND steps.id = ${step}`})}
				JOIN spans AS span ON span.trace = traces.id AND span.name = steps.step AND span.identified AND span.duration < ${LONGEST}
				JOIN resources AS actor ON actor.id = span.resource AND actor.service = steps.sender AND actor.runtime = steps.side
				GROUP BY steps.id, traces.id HAVING NOT max(span.status = 1) AND at >= steps.noted
				ON CONFLICT DO NOTHING
				RETURNING step, ${outcome}, EXISTS (SELECT 1 FROM ${failures} AS failed WHERE failed.step = passes.step AND failed.at >= passes.at) AS before
			`
		)
	})
	// Notes a step's passes since its incident began, where they were not yet. A busy one has many, and the rest of the server its turn between them.
	const noteSince = Effect.fnUntraced(function* (incident: StepFailures) {
		yield* sql`UPDATE ${steps} SET noted = ${DateTime.toEpochMillis(incident.since)} WHERE id = ${incident.step}`
		for (const runs of Array.chunksOf(yield* listRunsSince(incident), 1000)) {
			yield* notePasses(
				yield* Schema.encodeEffect(RowIds)(Array.map(runs, Struct.get('id'))),
				Option.some(incident.step)
			)
		}
	})
	const now = Effect.map(DateTime.now, DateTime.toEpochMillis)
	return {
		// Forgets what no incident goes back to any more. It outlives its traces, which a full disk can take earlier.
		forget: Effect.fnUntraced(function* (before: DateTime.Utc) {
			const millis = DateTime.toEpochMillis(before)
			yield* sql`DELETE FROM ${failures} WHERE at < ${millis}`
			yield* sql`DELETE FROM ${passes} WHERE at < ${millis}`
			yield* sql`DELETE FROM ${builds} WHERE at < ${millis}`
			yield* sql`UPDATE ${steps} SET noted = NULL WHERE noted IS NOT NULL AND id NOT IN (SELECT step FROM ${failures})`
		}),
		// Notes that these builds were at work, and answers whether that is news of a step that fails: a newer one says its failures may be over.
		hear: Effect.fnUntraced(function* (work: readonly Span[], failing: Watched['failing']) {
			const arriving = sql`(
				SELECT value ->> 'service' AS service, value ->> 'runtime' AS runtime, ${buildOf(sql, sql`(value ->> 'version')`)} AS build,
					max((value ->> 'start') + (value ->> 'duration')) AS at
				FROM json_each(${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.Struct(Struct.pick(Span.fields, ['duration', 'runtime', 'service', 'start', 'version'])))))(work)})
				WHERE value ->> 'version' IS NOT NULL GROUP BY 1, 2, 3
			) AS arriving`
			const news = yield* Array.isReadonlyArrayEmpty(failing)
				? Effect.succeed([])
				: sql`
					SELECT 1 FROM json_each(${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Failing)))(failing)}) AS failed
					JOIN ${steps} AS steps ON steps.id = failed.value ->> 'step'
					JOIN ${arriving} ON arriving.service = steps.sender AND arriving.runtime = steps.side
						AND arriving.build > failed.value ->> 'build' AND arriving.at > failed.value ->> 'at'
					WHERE NOT EXISTS (SELECT 1 FROM ${builds} AS heard WHERE heard.service = steps.sender AND heard.runtime = steps.side
						AND heard.build > failed.value ->> 'build' AND heard.at > failed.value ->> 'at')
					LIMIT 1
				`
			yield* sql`
				INSERT INTO ${builds} (service, runtime, build, at) SELECT service, runtime, build, at FROM ${arriving}
				WHERE true ON CONFLICT DO UPDATE SET at = max(at, excluded.at)
			`
			return Array.isReadonlyArrayNonEmpty(news)
		}),
		// The last week's incidents, up to now.
		incidents: Effect.gen(function* () {
			const found = yield* listSteps(yield* now)
			return incidentsOf(found, yield* DateTime.now)
		}),
		// Notes how these traces came out, in place of what was noted of them: at which steps any passed, and whether that moved an incident: a failure, a pass before one, or one of either that is so no longer. One more of a step known to fail moves nothing, so a step that fails every second costs no look at all it did before.
		judge: Effect.fnUntraced(function* (ids: string, failing: Watched['failing']) {
			const those = sql`trace IN (SELECT traceId FROM traces WHERE id IN (SELECT value FROM json_each(${ids})))`
			const gone = [
				...(yield* sql`DELETE FROM ${passes} WHERE ${those} RETURNING ${outcome}`),
				...(yield* sql`DELETE FROM ${failures} WHERE ${those} RETURNING ${outcome}`)
			]
			yield* sql`
				INSERT INTO ${steps} (service, runtime, name, step, sender, side)
				SELECT DISTINCT resources.service, resources.runtime, root.name, span.name, actor.service, actor.runtime ${broken(ids)}
				WHERE true ON CONFLICT DO NOTHING
			`
			const failed = yield* Schema.decodeUnknownEffect(
				Schema.Array(Schema.Struct({...Struct.pick(StoredFailure.fields, ['at', 'step']), outcome: Schema.String}))
			)(
				yield* sql`
				INSERT INTO ${failures} (trace, step, at, build, version, error)
				SELECT traces.traceId, steps.id, ${cameOut}, ${build}, actor.version, coalesce(span.error, span.exception) ${broken(ids)}
				JOIN ${steps} AS steps ON steps.service = resources.service AND steps.runtime = resources.runtime
					AND steps.name = root.name AND steps.step = span.name AND steps.sender = actor.service AND steps.side = actor.runtime
				RETURNING at, step, ${outcome}
			`
			)
			const passed = yield* notePasses(ids, Option.none())
			// Of a step in two incidents, the last: the newest comes first.
			const known = Record.fromIterableBy(Array.reverse(failing), step => `${step.step}`)
			const seen = {
				moved:
					Array.some(passed, pass => pass.before && !Record.has(known, `${pass.step}`)) ||
					!HashSet.isSubset(
						HashSet.fromIterable(Array.map(gone, Struct.get('outcome'))),
						HashSet.fromIterable<unknown>(Array.map([...passed, ...failed], Struct.get('outcome')))
					),
				passed: Array.map(passed, Struct.get('step'))
			}
			const last = yield* lastFailed()
			if (
				Array.every(failed, failure =>
					Option.exists(Option.all({at: last.at, step: Record.get(known, `${failure.step}`)}), found =>
						Failing.goesOn(found.step, failure, found.at)
					)
				)
			) {
				return seen
			}
			yield* pipe(
				yield* listSteps(yield* now),
				Array.filter(step => !Option.exists(step.noted, DateTime.isLessThanOrEqualTo(step.since))),
				// A step in two incidents is noted since the first.
				Array.sortWith(Struct.get('since'), DateTime.Order),
				Array.dedupeWith((a, b) => a.step === b.step),
				Effect.forEach(noteSince, {concurrency: 1, discard: true})
			)
			return {...seen, moved: true}
		}),
		// What failed lately, and until when its runs count: without end while it is not shown solved, and else for as long as a failure would still belong to the incident, however late either is heard of. Those runs are kept even where a quiet success otherwise is not, or nothing could ever show it solved.
		watched: Effect.gen(function* () {
			const millis = yield* now
			const unsolved = Array.filter(yield* listSteps(millis), step => provenOf(step) < 1)
			const quiet = DateTime.subtractDuration(DateTime.makeUnsafe(millis), RULES.quiet)
			const rows = pipe(
				yield* listFailed(millis - Duration.toMillis(Duration.weeks(1))),
				Array.map(step => ({...step, until: DateTime.toEpochMillis(DateTime.addDuration(step.last, RULES.quiet))})),
				Array.appendAll(
					Array.map(unsolved, step => ({...Struct.pick(step, ['name', 'runtime', 'service', 'step']), until: Infinity}))
				)
			)
			return {
				failing: pipe(
					unsolved,
					Array.filter(step => stateOf(step, quiet) === 'failing'),
					Array.map(step =>
						Failing.make({
							at: step.failedAt,
							until: DateTime.addDuration(step.chainEnd, RULES.quiet),
							...Struct.pick(step, ['build', 'since', 'step'])
						})
					)
				),
				routes: pipe(
					rows,
					Array.groupBy(row => routeId(row)),
					Record.map(flow(Array.map(Struct.get('until')), Array.max(Order.Number)))
				),
				steps: pipe(
					rows,
					Array.filter(row => row.until > millis),
					Array.map(Struct.get('step')),
					Array.dedupe
				)
			}
		})
	}
}
