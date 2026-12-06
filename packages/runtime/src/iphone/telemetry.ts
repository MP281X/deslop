import {
	Array,
	Boolean,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	Function,
	Layer,
	MutableRef,
	Option,
	Order,
	Record,
	Stream,
	Tracer,
	pipe
} from 'effect'

import {HttpClient, HttpClientResponse} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {Renderer, Router} from 'effect/ui'

import {RUNTIME_PATH, RuntimeConfig} from '#shared/schema.ts'
import {FirstValueSink, layerOtlp} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

export type IPhoneDevice = {
	// Whether the app is in the foreground, where a timer that runs late is a stall.
	readonly active: () => boolean
	// Calls back once the next frame is on screen.
	readonly frame: (callback: () => void) => void
	readonly simulator: boolean
	// The window's size, from which the fold pose follows.
	readonly window: () => {readonly height: number; readonly width: number}
}

type Mark = {
	readonly end: bigint
	readonly method: Option.Option<string>
	readonly name: string
	readonly start: bigint
}
type Report = {
	readonly marks: readonly Mark[]
	readonly screen: string
	readonly span: Option.Option<{readonly end: bigint; readonly start: bigint}>
	readonly window: {readonly height: number; readonly width: number}
}
type Visit = {
	readonly marks: readonly Mark[]
	readonly open: boolean
	readonly read: Option.Option<bigint>
	readonly screen: string
	readonly seq: number
	readonly start: bigint
}

function nanos(millis: number) {
	return Duration.toNanosUnsafe(Duration.millis(millis))
}
const earliest = Order.min(Order.BigInt)
const BEAT = nanos(25)
const STALL = nanos(50)
const SLOW_RENDER = nanos(16)
const SLOW_PAINT = nanos(32)
const VISIT = nanos(10_000)
const BACKGROUND = nanos(5000)
const BOUND = 64

function emit(tracer: Tracer.Tracer, app: string, simulator: boolean, report: Report) {
	const tags = {
		app,
		'device.kind': Boolean.match(simulator, {
			onFalse: Function.constant('device'),
			onTrue: Function.constant('simulator')
		}),
		'fold.orientation': Boolean.match(report.window.width > report.window.height, {
			onFalse: Function.constant('portrait'),
			onTrue: Function.constant('landscape')
		}),
		// A folded Duo is the only screen under 600 wide.
		'fold.pose': Boolean.match(report.window.width < 600, {
			onFalse: Function.constant('open'),
			onTrue: Function.constant('folded')
		}),
		screen: report.screen,
		'window.height': report.window.height,
		'window.width': report.window.width
	}
	function begin(start: bigint, name: string, parent: Option.Option<Tracer.AnySpan>) {
		const span = tracer.span({
			annotations: Context.empty(),
			kind: 'internal',
			links: [],
			name: `${name} ${app}/${report.screen}`,
			parent,
			root: Option.isNone(parent),
			sampled: true,
			startTime: start
		})
		for (const entry of Record.toEntries(tags)) span.attribute(entry[0], entry[1])
		return span
	}
	const root = Option.map(report.span, bounds => ({bounds, span: begin(bounds.start, 'Screen', Option.none())}))
	for (const mark of report.marks) {
		const span = begin(
			mark.start,
			mark.name,
			Option.map(root, kept => kept.span)
		)
		Option.map(mark.method, method => span.attribute('rpc.method', method))
		span.end(mark.end, Exit.void)
	}
	Option.map(root, kept => kept.span.end(kept.bounds.end, Exit.void))
}

// The state of what the renderer's hooks note: they only record numbers, and spans are made once a visit closes.
// oxlint-disable-next-line @deslop/coding-standards/no-pass-through-name -- Inlined into the layer, its hooks would nest past three callbacks.
function makeRecorder(options: {
	readonly app: string
	readonly clock: Clock.Clock
	readonly device: IPhoneDevice
	readonly router: Router.Router
}) {
	function now() {
		return options.clock.currentTimeNanosUnsafe()
	}
	const visit = MutableRef.make<Visit>({
		marks: [],
		open: true,
		read: Option.none(),
		screen: options.router.location().route._tag,
		seq: options.router.location().seq,
		start: now()
	})
	const tracer = MutableRef.make(Option.none<Tracer.Tracer>())
	// Reports wait here, bounded, until the config says where they go; none says they go nowhere.
	const waiting = MutableRef.make(Option.some<readonly Report[]>([]))
	const updated = MutableRef.make(Option.none<bigint>())
	const paints = MutableRef.make<readonly bigint[]>([])
	const framed = MutableRef.make(false)

	function report(next: Report) {
		const active = Option.getOrUndefined(MutableRef.get(tracer))
		if (active !== undefined) {
			emit(active, options.app, options.device.simulator, next)
			return
		}
		const kept = Option.getOrUndefined(MutableRef.get(waiting))
		if (kept !== undefined && kept.length < BOUND) MutableRef.set(waiting, Option.some(Array.append(kept, next)))
	}

	function close(end: bigint) {
		const current = MutableRef.get(visit)
		if (!current.open) return
		MutableRef.set(visit, {...current, open: false})
		if (!Array.isReadonlyArrayNonEmpty(current.marks)) return
		report({
			marks: current.marks,
			screen: current.screen,
			span: Option.some({end, start: current.start}),
			window: options.device.window()
		})
	}

	// A mark inside an open visit joins its trace; outside one, it reports alone when it is at least `floor` long.
	function mark(name: string, start: bigint, end: bigint, floor: bigint, method = Option.none<string>()) {
		const current = MutableRef.get(visit)
		const made = {end, method, name, start}
		if (current.open) {
			if (current.marks.length < 200) MutableRef.set(visit, {...current, marks: Array.append(current.marks, made)})
			return
		}
		if (end - start >= floor) {
			report({marks: [made], screen: current.screen, span: Option.none(), window: options.device.window()})
		}
	}

	return {
		// A timer that runs late is the JS thread busy: each stall over 50 ms is a mark, and a visit that gets no read ends here.
		beat: Effect.gen(function* () {
			const before = now()
			yield* Effect.sleep('25 millis')
			const after = now()
			const late = after - before - BEAT
			if (options.device.active() && late >= STALL && late < BACKGROUND) {
				mark('Stall', before + BEAT, after, 0n)
			}
			const current = MutableRef.get(visit)
			if (current.open && after - current.start > VISIT) close(after)
		}),
		// The config named Scope: what waited goes there now.
		connect(active: Tracer.Tracer) {
			MutableRef.set(tracer, Option.some(active))
			for (const kept of Option.getOrElse(MutableRef.get(waiting), Array.empty<Report>)) {
				emit(active, options.app, options.device.simulator, kept)
			}
		},
		// Each navigation closes the visit to the screen it leaves and opens one to the next.
		follow: Stream.runForEach(options.router.changes, location =>
			Effect.sync(() => {
				const current = MutableRef.get(visit)
				if (location.seq === current.seq) return
				const at = now()
				close(at)
				MutableRef.set(visit, {
					marks: [],
					open: true,
					read: Option.none(),
					screen: location.route._tag,
					seq: location.seq,
					start: at
				})
			})
		),
		// The renderer reports every update and flush: a flush ends when the native commit is issued, and a frame after it is the commit on screen.
		phase(slow: Renderer.SlowPhase) {
			const end = now()
			const start = end - nanos(slow.duration)
			if (slow.phase === 'update') {
				MutableRef.set(
					updated,
					Option.some(earliest(Option.getOrElse(MutableRef.get(updated), Function.constant(start)), start))
				)
				return
			}
			if (slow.phase !== 'flush') return

			mark(
				'Render',
				pipe(MutableRef.getAndSet(updated, Option.none()), Option.getOrElse(Function.constant(start)), earliest(start)),
				end,
				SLOW_RENDER
			)
			MutableRef.update(paints, Array.append(end))
			if (!MutableRef.getAndSet(framed, true)) {
				options.device.frame(() => {
					const at = now()
					const starts = MutableRef.get(paints)
					MutableRef.set(paints, [])
					MutableRef.set(framed, false)
					for (const begun of starts) mark('Paint', begun, at, SLOW_PAINT)
					const current = MutableRef.get(visit)
					if (current.open && Option.exists(current.read, read => Array.some(starts, begun => begun >= read))) close(at)
				})
			}
		},
		read(value: FirstValue) {
			const current = MutableRef.get(visit)
			if (current.open && value.end >= current.start) MutableRef.set(visit, {...current, read: Option.some(value.end)})
			mark('Read', value.start, value.end, 0n, value.method)
		},
		// Nothing was said about where reports go.
		settle() {
			MutableRef.set(waiting, Option.none())
		}
	}
}

// What an iPhone app tells Scope about where a screen's time goes: its read, the render until the native commit is issued, the commit until a frame shows it, and each stall of the JS thread over 50 ms. A visit to a screen is one trace, from the navigation to the first frame after its first read arrives (10 s at most); later frames report only when slow. The exporter batches the spans.
export function layerIPhoneTelemetry(options: {
	readonly app: string
	readonly appOrigin: string
	readonly device: IPhoneDevice
}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const clock = yield* Clock.Clock
			const router = yield* Router.Router
			const started = yield* Clock.currentTimeNanos
			const record = makeRecorder({app: options.app, clock, device: options.device, router})

			const connect = pipe(
				HttpClient.HttpClient,
				Effect.flatMap(client => client.get(new URL(RUNTIME_PATH, options.appOrigin).href)),
				Effect.flatMap(HttpClientResponse.filterStatusOk),
				Effect.flatMap(HttpClientResponse.schemaBodyJson(RuntimeConfig)),
				Effect.timeout('3 seconds'),
				Effect.flatMap(
					Effect.fnUntraced(function* (config) {
						const url = Option.getOrUndefined(config.traces)
						if (url === undefined) return
						yield* pipe(
							Layer.build(layerOtlp(`${options.app}-ios`, url, 'mobile', config.version, started)),
							Effect.map(exported => Context.getOption(exported, Tracer.Tracer)),
							Effect.map(Option.map(active => record.connect(active)))
						)
					})
				),
				Effect.ignore({log: 'Warn', message: 'Telemetry is off: the runtime config did not load'}),
				Effect.ensuring(Effect.sync(() => record.settle())),
				Effect.interruptible
			)
			const sink = Layer.succeed(FirstValueSink, value => Effect.sync(() => record.read(value)))
			// The atoms' RPC reads run in a runtime of their own, which takes global layers.
			yield* Effect.sync(() => Atom.runtime.addGlobalLayer(sink))
			return Layer.mergeAll(
				Renderer.slowPhases({flush: 0, onSlow: slow => record.phase(slow), update: 0}),
				sink,
				Layer.effectDiscard(
					Effect.gen(function* () {
						yield* Effect.forkScoped(connect)
						yield* Effect.forkScoped(record.follow)
						yield* pipe(record.beat, Effect.forever, Effect.forkScoped)
					})
				)
			)
		})
	)
}
