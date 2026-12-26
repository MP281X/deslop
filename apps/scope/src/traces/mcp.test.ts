import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Function, Number, Option, Order, String, Struct, pipe} from 'effect'

import {verdictOf} from './mcp.ts'
import {groupedSteps} from './shared.ts'

import {AppName, ServiceName, SpanId, SpanLocator, TraceId, TraceSpan, TraceTree} from '#telemetry/contract.ts'
import type {SpanSaid} from '#telemetry/diagnostics.ts'
import {spanFailureText} from '#telemetry/failure.ts'

function span(
	id: number,
	timing: readonly [start: number, duration: number],
	parent: Option.Option<TraceSpan>,
	options: {
		readonly error?: Option.Option<string>
		readonly name?: string
		readonly service?: string
		readonly status?: typeof TraceSpan.fields.status.Type
		readonly streamed?: boolean
		readonly traceId?: string
	} = {}
) {
	const error = options.error ?? Option.none()
	return TraceSpan.make({
		depth: Option.match(parent, {onNone: Function.constant(0), onSome: current => Number.increment(current.depth)}),
		duration: Duration.millis(timing[1]),
		error,
		exception: Option.none(),
		name: options.name ?? `Span ${id}`,
		offsetMs: Duration.millis(timing[0]),
		parent: Option.map(parent, SpanLocator.of),
		runtime: 'unknown',
		service: ServiceName.make(options.service ?? '@deslop/deploy-server'),
		spanId: SpanId.make(String.padStart(`${id}`, 16, '0')),
		status: options.status ?? (Option.isSome(error) ? 'failed' : 'ok'),
		streamed: options.streamed ?? false,
		traceId: TraceId.make(options.traceId ?? '00000000000000000000000000000150')
	})
}

function told(read: TraceTree) {
	return verdictOf(read, groupedSteps(read), {diagnostics: {}, failureLogs: [], opened: Option.none()})
}

const root = span(1, [0, 900], Option.none())
const slow = span(2, [10, 600], Option.some(root))
const broken = span(3, [20, 2], Option.some(slow), {error: Option.some('Could not verify the port\nat stack')})
const quick = span(4, [700, 5], Option.some(root))
const tree = TraceTree.make({
	failure: Option.some(SpanLocator.of(broken)),
	id: root.traceId,
	spans: [root, slow, broken, quick],
	start: DateTime.makeUnsafe(0)
})

it('gives the model the failing span, its full error and the slow spans below the root, and counts the rest', () => {
	const verdict = told(tree)
	const origin = Array.findFirst(verdict.timeline, row => row.spanId === broken.spanId)
	assert.deepEqual(Option.flatMap(origin, Struct.get('error')), Option.some('Could not verify the port\nat stack'))
	assert.strictEqual(verdict.spans, 4)
	assert.deepEqual(verdict.app, Option.some(AppName.make('deploy')))
	assert.deepEqual(verdict.route, Option.some('Span 1'))
	// The last step is under 1% of the run.
	assert.deepEqual(verdict.omitted, Option.some(1))
	assert.deepEqual(Array.map(verdict.timeline, Struct.get('name')), ['Span 2', 'Span 3'])
})

it('tells a short step by the long work it set off, and equal failures by the one the run is blamed on', () => {
	const screen = span(20, [0, 5000], Option.none())
	const offer = span(21, [0, 1], Option.some(screen), {name: 'Queue.offer'})
	const fetch = span(22, [1, 4900], Option.some(offer), {name: 'Sources.fetch'})
	const later = span(23, [0, 300], Option.some(screen), {name: 'Item.read'})
	const earlier = span(24, [10, 300], Option.some(screen), {name: 'Item.read'})
	const second = span(25, [250, 10], Option.some(later), {error: Option.some('Refused'), name: 'Http.get'})
	const first = span(26, [50, 10], Option.some(earlier), {error: Option.some('Refused'), name: 'Http.get'})
	const verdict = told(
		TraceTree.make({
			failure: Option.some(SpanLocator.of(first)),
			id: screen.traceId,
			spans: [screen, offer, fetch, later, second, earlier, first],
			start: DateTime.makeUnsafe(0)
		})
	)
	assert.isTrue(Array.some(verdict.timeline, row => row.spanId === fetch.spanId))
	const failed = Array.findFirst(verdict.timeline, row => Option.isSome(row.error))
	assert.deepEqual(Option.map(failed, Struct.get('spanId')), Option.some(first.spanId))
})

it('keeps multiple failures with HTTP formatting and timing offsets without marking wrapper spans failed', () => {
	const gateway = '@deslop/gateway-server'
	const discover = span(10, [0, 1200], Option.none(), {name: 'Gateway.discover', service: gateway, status: 'failed'})
	const firstFail = span(11, [41, 243], Option.some(discover), {
		error: Option.some('StatusCode error (404 POST https://upstream.example/mcp)'),
		name: 'POST /mcp',
		service: gateway
	})
	const retry = span(12, [290, 760], Option.some(discover), {name: 'Retry', service: gateway, status: 'failed'})
	const secondFail = span(13, [337, 682], Option.some(retry), {
		error: Option.some('StatusCode error (502 POST https://upstream.example/mcp)'),
		name: 'POST /mcp',
		service: gateway
	})
	const catalogue = span(14, [1067, 131], Option.some(discover), {name: 'Catalogue', service: gateway})
	const verdict = told(
		TraceTree.make({
			failure: Option.some(SpanLocator.of(firstFail)),
			id: discover.traceId,
			spans: [discover, firstFail, retry, secondFail, catalogue],
			start: DateTime.makeUnsafe(0)
		})
	)
	assert.deepEqual(verdict.app, Option.some(AppName.make('gateway')))
	assert.deepEqual(verdict.route, Option.some('Gateway.discover'))
	assert.deepEqual(verdict.omitted, Option.none())
	assert.deepEqual(
		Array.map(verdict.timeline, entry => ({
			detail: entry.detail,
			error: entry.error,
			ms: Duration.toMillis(entry.ms),
			name: entry.name,
			offsetMs: Duration.toMillis(entry.offsetMs)
		})),
		[
			{
				detail: Option.some('upstream.example'),
				error: Option.some('HTTP 404 · Not Found'),
				ms: 243,
				name: 'POST /mcp',
				offsetMs: 41
			},
			{detail: Option.none(), error: Option.none(), ms: 760, name: 'Retry', offsetMs: 290},
			{
				detail: Option.some('upstream.example'),
				error: Option.some('HTTP 502 · Bad Gateway'),
				ms: 682,
				name: 'POST /mcp',
				offsetMs: 337
			},
			{detail: Option.none(), error: Option.none(), ms: 131, name: 'Catalogue', offsetMs: 1067}
		]
	)
})

it('bounds large timelines to twelve spans, retains failures and slowest work, and reports exact omissions', () => {
	const rootSpan = span(1, [0, 1000], Option.none(), {name: 'POST /mcp', service: '@deslop/gateway-server'})
	const children = Array.makeBy(24, index => {
		const regular = index === 18 ? 400 : 10 + index
		const duration = index === 20 ? 500 : regular
		return span(index + 2, [index * 20, duration], Option.some(rootSpan), {
			error:
				index === 3 || index === 15 ? Option.some('StatusCode error (502 POST https://a.example/mcp)') : Option.none(),
			name: `child-${index}`,
			service: '@deslop/gateway-server'
		})
	})
	const verdict = told(
		TraceTree.make({
			failure: pipe(children, Array.get(3), Option.map(SpanLocator.of)),
			id: rootSpan.traceId,
			omitted: 200,
			spans: [rootSpan, ...children],
			start: DateTime.makeUnsafe(0)
		})
	)
	assert.strictEqual(verdict.spans, 225)
	assert.strictEqual(verdict.timeline.length, 12)
	// 225 total minus 1 root in header minus 12 shown in timeline = 212 omitted.
	assert.deepEqual(verdict.omitted, Option.some(212))
	const names = Array.map(verdict.timeline, Struct.get('name'))
	assert.isTrue(Array.contains(names, 'child-3'))
	assert.isTrue(Array.contains(names, 'child-15'))
	assert.isTrue(Array.contains(names, 'child-20'))
	assert.isTrue(Array.contains(names, 'child-18'))
	const offsets = Array.map(verdict.timeline, step => Duration.toMillis(step.offsetMs))
	assert.deepEqual(offsets, Array.sort(offsets, Order.Number))
})

// What is kept of a step that broke.
function said(attributes: SpanSaid['attributes'], error = Option.none<string>()) {
	return Option.some({attributes, error, exception: Option.none(), name: 'POST /mcp'})
}

it('derives HTTP status from span attributes when a failed span records no error message', () => {
	const silentFail = span(2, [50, 248.2], Option.some(root), {
		name: 'POST /mcp',
		service: '@deslop/gateway-server',
		status: 'failed'
	})
	assert.deepEqual(
		spanFailureText(
			silentFail,
			said({'http.request.method': 'POST', 'http.response.status_code': 404, 'url.full': 'https://a.example/mcp'})
		),
		{detail: Option.some('a.example'), error: 'HTTP 404 · Not Found'}
	)
	const repeated = span(3, [100, 4], Option.some(root), {
		error: Option.some('POST /mcp'),
		name: 'POST /mcp',
		status: 'failed'
	})
	assert.deepEqual(
		spanFailureText(repeated, said({'http.response.status_code': 502}, repeated.error)).error,
		'HTTP 502 · Bad Gateway'
	)
	assert.deepEqual(
		spanFailureText(silentFail, said({'http.response.status_code': 0, 'url.full': 'mailto:someone@a.example'})),
		{detail: Option.none(), error: 'Failed'}
	)
})

it('keeps a single-span trace visible and handles a log-only trace with no spans', () => {
	const solo = span(1, [0, 12], Option.none(), {
		error: Option.some('404'),
		name: 'GET /health',
		service: '@deslop/scope-server'
	})
	const soloVerdict = told(
		TraceTree.make({
			failure: Option.some(SpanLocator.of(solo)),
			id: solo.traceId,
			spans: [solo],
			start: DateTime.makeUnsafe(0)
		})
	)
	assert.strictEqual(soloVerdict.timeline.length, 1)
	assert.deepEqual(soloVerdict.timeline[0]?.error, Option.some('HTTP 404 · Not Found'))
	assert.deepEqual(soloVerdict.omitted, Option.none())

	const logOnly = told(
		TraceTree.make({failure: Option.none(), id: solo.traceId, spans: [], start: DateTime.makeUnsafe(0)})
	)
	assert.strictEqual(logOnly.timeline.length, 0)
	assert.deepEqual(logOnly.omitted, Option.none())
	assert.deepEqual(logOnly.route, Option.none())
	assert.deepEqual(logOnly.ended, Option.none())
})

it('keeps queries and credentials out of diagnostics even with punctuation or truncation', () => {
	for (const route of ['/users/(v1)', String.repeat('/', 310), '/foo']) {
		const failure = span(1, [0, 1], Option.none(), {
			error: Option.some(`StatusCode error (404 POST https://user:secret@example.com${route}?token=secret)`)
		})
		const result = spanFailureText(failure, Option.none())
		assert.isFalse(String.includes(result.error, 'secret'))
		assert.isFalse(Option.exists(result.detail, String.includes('secret')))
	}
})

it('tells seven downloads in turn inside three wrappers as one step, and equal calls that overlap as together', () => {
	const run = span(1, [0, 23_000], Option.none(), {name: 'Notes.read'})
	const downloads = Array.flatMap(Array.range(0, 6), index => {
		const image = span(10 + index * 3, [index * 3000, 2900], Option.some(run), {name: 'Sources.image'})
		const follow = span(11 + index * 3, [index * 3000 + 5, 2890], Option.some(image), {name: 'Http.follow'})
		return [image, follow, span(12 + index * 3, [index * 3000 + 9, 2880], Option.some(follow), {name: 'Sources.fetch'})]
	})
	const writes = Array.makeBy(3, index =>
		span(40 + index, [22_000 + index * 10, 500], Option.some(run), {name: 'Files.write'})
	)
	const watch = span(50, [5, 900_000], Option.some(run), {name: 'Tags.watch', streamed: true})
	const verdict = told(
		TraceTree.make({
			failure: Option.none(),
			id: run.traceId,
			spans: [run, ...downloads, ...writes, watch],
			start: DateTime.makeUnsafe(0)
		})
	)
	assert.strictEqual(Duration.toMillis(verdict.ms), 23_000)
	assert.deepEqual(verdict.omitted, Option.none())
	assert.deepEqual(
		Array.map(verdict.timeline, step => [
			step.name,
			step.calls,
			step.order,
			Duration.toMillis(step.ms),
			Option.isSome(step.stream)
		]),
		[
			['Sources.image > Http.follow > Sources.fetch', Option.some(7), Option.some('one after another'), 20_300, false],
			['Tags.watch', Option.none(), Option.none(), 900_000, true],
			['Files.write', Option.some(3), Option.some('together'), 520, false]
		]
	)
})

it('says when the run asked for started and how it ended by its own spans, not those of a run joined to it', () => {
	const parent = span(1, [0, 2400], Option.none(), {error: Option.some('Timeout')})
	const id = TraceId.make('00000000000000000000000000000151')
	function own(found: TraceSpan, status = found.status) {
		return TraceSpan.make({...Struct.pick(found, Struct.keys(TraceSpan.fields)), status, traceId: id})
	}
	const run = own(span(2, [500, 80], Option.some(parent)))
	// A step of its own that outlasts its root.
	const late = own(span(3, [540, 460], Option.some(run)))
	function read(spans: readonly TraceSpan[], failure: Option.Option<TraceSpan>) {
		const verdict = told(
			TraceTree.make({failure: Option.map(failure, SpanLocator.of), id, spans, start: DateTime.makeUnsafe(0)})
		)
		return [DateTime.toEpochMillis(verdict.at), Duration.toMillis(verdict.ms), verdict.ended]
	}
	assert.deepStrictEqual(read([parent, run, late], Option.some(parent)), [500, 500, Option.some('passed')])
	assert.deepStrictEqual(read([run, own(late, 'failed')], Option.some(late)), [500, 500, Option.some('failed')])
	assert.deepStrictEqual(read([own(run, 'denied'), late], Option.none()), [500, 500, Option.some('denied')])
})

it('tells a refusal where it began with why, however short, and gives a run refused by itself a row to open', () => {
	const run = span(1, [0, 1000], Option.none(), {status: 'denied'})
	const wrapper = span(2, [0, 3], Option.some(run), {name: 'Identity.caller', status: 'denied'})
	const refused = span(3, [0, 2], Option.some(wrapper), {
		error: Option.some('Sign in first'),
		name: 'Sessions.find',
		status: 'denied'
	})
	const passed = span(4, [40, 50], Option.some(run), {name: 'Files.read'})
	function rowsOf(spans: readonly TraceSpan[]) {
		return Array.map(
			told(TraceTree.make({failure: Option.none(), id: run.traceId, spans, start: DateTime.makeUnsafe(0)})).timeline,
			step => [step.name, Option.isSome(step.denied), step.error, step.spanId]
		)
	}
	assert.deepStrictEqual(rowsOf([run, wrapper, refused, passed]), [
		['Identity.caller', false, Option.none(), wrapper.spanId],
		['Sessions.find', true, Option.some('Sign in first'), refused.spanId],
		['Files.read', false, Option.none(), passed.spanId]
	])
	assert.deepStrictEqual(rowsOf([run, passed]), [
		['Span 1', true, Option.some('Failed'), run.spanId],
		['Files.read', false, Option.none(), passed.spanId]
	])
	// So has one whose own refusal is not that of a run it started.
	const started = span(5, [100, 50], Option.some(run), {
		error: Option.some('Gateway is down'),
		status: 'denied',
		traceId: '00000000000000000000000000000151'
	})
	assert.deepStrictEqual(rowsOf([run, started]), [
		['Span 1', true, Option.some('Failed'), run.spanId],
		['Span 5', true, Option.some('Gateway is down'), started.spanId]
	])
	// A failure is no refusal, though both say the same.
	const down = {error: Option.some('Gateway is down'), name: 'Identity.caller'}
	const denied = span(6, [200, 50], Option.some(run), {...down, status: 'denied'})
	const failed = span(7, [300, 50], Option.some(run), down)
	assert.deepStrictEqual(rowsOf([run, denied, failed]), [
		['Identity.caller', true, down.error, denied.spanId],
		['Identity.caller', false, down.error, failed.spanId]
	])
})
