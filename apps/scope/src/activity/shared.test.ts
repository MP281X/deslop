import {assert, it} from '@effect/vitest'

import {Array, DateTime, Number, Option, String, Struct} from 'effect'

import {Count, Hour, Incident, MINUTE, SLOTS} from './contract.ts'
import {
	INCIDENT_PAGE,
	incidentOf,
	incidentPage,
	incidentRows,
	linesOf,
	olderLabel,
	replayFirst,
	stretchesOf
} from './shared.ts'

import {AppName, TraceId} from '#telemetry/contract.ts'

const FIRST = 29_000_000
function at(minute: number) {
	return DateTime.makeUnsafe(minute * MINUTE)
}
const trace = TraceId.make('0123456789abcdef0123456789abcdef')

function failedAt(...minutes: number[]) {
	return Array.makeBy(SLOTS, index => Array.contains(minutes, index))
}

it('draws a calm line as one quiet stretch', () => {
	assert.deepStrictEqual(stretchesOf(failedAt()), [{failed: false, from: 0, to: 59}])
})

it('reddens the line from the minute before a failure to the minute after, sharing ends with its neighbours', () => {
	assert.deepStrictEqual(stretchesOf(failedAt(10)), [
		{failed: false, from: 0, to: 9},
		{failed: true, from: 9, to: 11},
		{failed: false, from: 11, to: 59}
	])
	// Failures a minute apart are one red stretch; at the edges the stretch stops at the hour.
	assert.deepStrictEqual(stretchesOf(failedAt(0, 2, 59)), [
		{failed: true, from: 0, to: 3},
		{failed: false, from: 3, to: 58},
		{failed: true, from: 58, to: 59}
	])
})

it('lists failing apps first, the newest failure first, then the busiest, then quiet marked apps, and drops quiet unmarked ones', () => {
	const hour = Hour.make({
		apps: [
			{name: AppName.make('auth'), slots: []},
			{name: AppName.make('stash'), slots: [Count.make({at: FIRST + 5, failures: 0, runs: 40})]},
			{name: AppName.make('gateway'), slots: [Count.make({at: FIRST + 3, failures: 0, runs: 9})]},
			{name: AppName.make('trips'), slots: [Count.make({at: FIRST + 20, failures: 1, runs: 3})]},
			{name: AppName.make('deploy'), slots: [Count.make({at: FIRST + 50, failures: 2, runs: 2})]},
			{name: AppName.make('worker'), slots: []},
			{name: AppName.make('worker-server'), slots: [Count.make({at: Number.increment(FIRST), failures: 1, runs: 1})]}
		],
		first: FIRST
	})
	const lines = linesOf(hour)
	assert.deepStrictEqual(
		Array.map(lines, line => [line.app, line.state]),
		[
			['deploy', 'failing'],
			['trips', 'failing'],
			['worker-server', 'failing'],
			['stash', 'active'],
			['gateway', 'active'],
			['auth', 'quiet']
		]
	)
	const trips = lines[1]
	assert.strictEqual(trips?.runs[20], 3)
	assert.isTrue(Array.every(lines, line => line.peak === 40))
	assert.strictEqual(trips?.label, 'trips, 3 runs, 1 failed')
	// A quiet app keeps its row with nothing to draw.
	assert.deepStrictEqual(lines[5]?.runs, [])
	assert.strictEqual(lines[5]?.label, 'auth, No runs')
})

it('replays the hour around a short incident and the start of a long one, never past now', () => {
	const now = at(FIRST + 1000)
	assert.strictEqual(replayFirst({end: at(FIRST + 20), start: at(FIRST + 10)}, now), FIRST + 15 - 30)
	assert.strictEqual(replayFirst({end: at(FIRST + 200), start: at(FIRST + 10)}, now), FIRST + 10 - 15)
	assert.strictEqual(replayFirst({end: at(FIRST + 1000), start: at(FIRST + 995)}, now), FIRST + 1000 - 59)
})

it('says how long ago an incident last failed, and why only once', () => {
	const incident = Incident.make({
		app: AppName.make('trips'),
		end: at(FIRST - 180),
		error: Option.some('The airline did not respond'),
		name: 'Flight tracking',
		runtime: 'server',
		span: Option.some('Fetch status'),
		start: at(FIRST - 200),
		trace
	})
	const [row] = incidentRows([incident], at(FIRST))
	assert.strictEqual(row?.ago, '3 h ago')
	assert.deepStrictEqual(row?.cause, {line: 'The airline did not respond', name: 'Fetch status', span: true})
	// A root that broke by itself is named once, by the operation; its row adds only what it said.
	const [root] = incidentRows(
		[Incident.make(Struct.assign(incident, {span: Option.some('Flight tracking')}))],
		at(FIRST)
	)
	assert.deepStrictEqual(root?.cause, {line: undefined, name: 'The airline did not respond', span: false})
	assert.isTrue(Option.isSome(incidentOf([incident], Option.some(trace))))
	assert.isTrue(Option.isNone(incidentOf([incident], Option.none())))
})

it('lists the newest incidents a page at a time, reaching down to a chosen older one, out of two hundred', () => {
	const held = Array.makeBy(200, index => ({trace: TraceId.make(String.padStart(index.toString(16), 32, '0'))}))
	const first = incidentPage(held, INCIDENT_PAGE, Option.none())
	assert.strictEqual(first.rows.length, INCIDENT_PAGE)
	assert.strictEqual(first.older, 195)
	assert.strictEqual(olderLabel(first.more), 'Show 5 older')
	// A chosen incident past the page is listed with every newer one, so its row is never out of reach.
	const chosen = incidentPage(
		held,
		INCIDENT_PAGE,
		Option.some(TraceId.make(String.padStart((41).toString(16), 32, '0')))
	)
	assert.strictEqual(chosen.rows.length, 42)
	const last = incidentPage(held, 198, Option.none())
	assert.deepStrictEqual([last.older, last.more], [2, 2])
	assert.deepStrictEqual(
		[incidentPage(held, 400, Option.none()).older, incidentPage([], INCIDENT_PAGE, Option.none()).rows],
		[0, []]
	)
})
