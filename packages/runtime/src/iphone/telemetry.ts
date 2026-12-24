import {
	Array,
	BigInt,
	Clock,
	Context,
	Duration,
	Effect,
	Exit,
	Function,
	Layer,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Stream,
	Struct,
	pipe
} from 'effect'
import type {Tracer} from 'effect'

import {Atom} from 'effect/reactivity'
import {Renderer, Router} from 'effect/ui'

import {activation} from '#iphone/notifications.ts'
import {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {RUNTIME_PATH} from '#shared/schema.ts'
import {FirstValueSink, callLinks, makeClientTelemetry, readRuntimeConfig} from '#shared/telemetry.ts'
import type {FirstValue} from '#shared/telemetry.ts'

export type IPhoneDevice = {
	// Whether the app is in the foreground, where a timer that runs late is a stall.
	readonly active: () => boolean
	// Calls back once the next frame is on screen.
	readonly frame: (callback: () => void) => void
	// Calls back when the app leaves the foreground so buffered telemetry flushes before suspension.
	readonly onBackground: (callback: () => void) => () => void
	readonly simulator: boolean
	// The window's size, from which the fold pose follows.
	readonly window: () => {readonly height: number; readonly width: number}
}

type Mark = {
	readonly call: FirstValue['call']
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

function emit(tracer: Tracer.Tracer, app: string, device: {readonly simulator: boolean}, report: Report) {
	const tags = {
		app,
		'device.kind': device.simulator ? 'simulator' : 'device',
		'fold.orientation': report.window.width > report.window.height ? 'landscape' : 'portrait',
		// A folded Duo is the only screen under 600 wide.
		'fold.pose': Number.min(report.window.width, report.window.height) < 600 ? 'folded' : 'open',
		screen: report.screen,
		'window.height': report.window.height,
		'window.width': report.window.width
	}
	function begin(
		start: bigint,
		name: string,
		parent: Option.Option<Tracer.AnySpan>,
		call: FirstValue['call'] = Option.none()
	) {
		const span = tracer.span({
			annotations: Context.empty(),
			kind: 'internal',
			links: callLinks(call),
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
		const span = begin(mark.start, mark.name, Option.map(root, Struct.get('span')), mark.call)
		Option.map(mark.method, method => span.attribute('rpc.method', method))
		span.end(mark.end, Exit.void)
	}
	Option.map(root, kept => kept.span.end(kept.bounds.end, Exit.void))
}

// The state of what the renderer's hooks note: they only record numbers, and spans are made once a visit closes.
const makeRecorder = Effect.fnUntraced(function* (options: {readonly app: string; readonly device: IPhoneDevice}) {
	const clock = yield* Clock.Clock
	const router = yield* Router.Router
	const started = clock.currentTimeNanosUnsafe()
	const visit = MutableRef.make<Visit>({
		marks: [],
		open: true,
		read: Option.none(),
		screen: router.location().route._tag,
		seq: router.location().seq,
		start: started
	})
	const tracer = MutableRef.make(Option.none<Tracer.Tracer>())
	// Reports wait here, bounded, until the config says where they go; none says they go nowhere.
	const waiting = MutableRef.make(Option.some<readonly Report[]>([]))
	const updated = MutableRef.make(Option.none<bigint>())
	const paints = MutableRef.make<readonly bigint[]>([])
	const framed = MutableRef.make(false)
	const firstFrame = MutableRef.make(true)

	function report(next: Report) {
		const active = Option.getOrUndefined(MutableRef.get(tracer))
		if (Predicate.isNotUndefined(active)) {
			emit(active, options.app, options.device, next)
			return
		}
		const kept = Option.getOrUndefined(MutableRef.get(waiting))
		if (Predicate.isNotUndefined(kept) && kept.length < 64) {
			MutableRef.set(waiting, Option.some(Array.append(kept, next)))
		}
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
	function mark(name: string, start: bigint, end: bigint, floor: bigint, read = Option.none<FirstValue>()) {
		const current = MutableRef.get(visit)
		const made = {
			call: Option.flatMap(read, Struct.get('call')),
			end,
			method: Option.flatMap(read, Struct.get('method')),
			name,
			start
		}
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
			const before = clock.currentTimeNanosUnsafe()
			yield* Effect.sleep('25 millis')
			const after = clock.currentTimeNanosUnsafe()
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
				emit(active, options.app, options.device, kept)
			}
		},
		// Each navigation closes the visit to the screen it leaves and opens one to the next.
		follow: Stream.runForEach(router.changes, location =>
			Effect.sync(() => {
				const current = MutableRef.get(visit)
				if (location.seq === current.seq) return
				const at = clock.currentTimeNanosUnsafe()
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
			const end = clock.currentTimeNanosUnsafe()
			const start = end - nanos(slow.duration)
			if (slow.phase === 'update') {
				MutableRef.set(
					updated,
					updated.pipe(MutableRef.get, Option.getOrElse(Function.constant(start)), earliest(start), Option.some)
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
					const at = clock.currentTimeNanosUnsafe()
					if (MutableRef.getAndSet(firstFrame, false)) mark('First frame', started, at, 0n)
					const starts = MutableRef.get(paints)
					MutableRef.set(paints, [])
					MutableRef.set(framed, false)
					for (const begun of starts) mark('Paint', begun, at, SLOW_PAINT)
					const current = MutableRef.get(visit)
					if (
						current.open &&
						Option.exists(current.read, read => Array.some(starts, BigInt.isGreaterThanOrEqualTo(read)))
					) {
						close(at)
					}
				})
			}
		},
		read(value: FirstValue) {
			const current = MutableRef.get(visit)
			// The first read wins even if a second read arrives between the commit and its frame.
			if (
				current.open &&
				Option.isNone(current.read) &&
				value.end >= current.start &&
				!Option.contains(value.method, 'account.read')
			) {
				MutableRef.set(visit, {...current, read: Option.some(value.end)})
			}
			if (Option.contains(value.method, 'snapshot.load')) mark('Saved view', value.start, value.end, 0n)
			else mark('Read', value.start, value.end, 0n, Option.some(value))
		},
		resume: activation.pipe(
			Stream.drop(1),
			Stream.runForEach(
				Effect.fnUntraced(function* () {
					const start = yield* Clock.currentTimeNanos
					options.device.frame(() => mark('Resume', start, clock.currentTimeNanosUnsafe(), 0n))
				})
			)
		),
		// Nothing was said about where reports go.
		settle() {
			MutableRef.set(waiting, Option.none())
		}
	}
})

// What an iPhone app tells Scope about where a screen's time goes: its read, the render until the native commit is issued, the commit until a frame shows it, and each stall of the JS thread over 50 ms. The same OTLP exporter carries app and atom spans and logs, and flushes when the app leaves the foreground.
export function layerIPhoneTelemetry(options: {
	readonly app: string
	readonly appOrigin: string
	readonly device: IPhoneDevice
}) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const scope = yield* Effect.scope
			const started = yield* Clock.currentTimeNanos
			const client = yield* makeClientTelemetry()
			const record = yield* makeRecorder({app: options.app, device: options.device})

			const connect = readRuntimeConfig(new URL(RUNTIME_PATH, options.appOrigin).href).pipe(
				Effect.flatMap(
					Effect.fnUntraced(function* (config) {
						const url = Option.getOrUndefined(config.traces)
						if (Predicate.isUndefined(url)) return
						const exported = yield* Layer.buildWithScope(
							layerOtlp(`${options.app}-ios`, url, 'mobile', config.version, Option.some(started)),
							scope
						)
						Option.map(
							yield* client.connect(exported, otlpDrain(exported), Option.some(options.device.onBackground)),
							active => record.connect(active)
						)
					})
				),
				Effect.ignore({log: 'Warn', message: 'Telemetry is off: the runtime config did not load'}),
				Effect.ensuring(Effect.sync(() => record.settle())),
				Effect.interruptible
			)
			const forwarded = Layer.mergeAll(
				client.layer,
				Layer.succeed(FirstValueSink, value => Effect.sync(() => record.read(value)))
			)
			// The atoms' RPC reads run in a runtime of their own, which takes global layers.
			yield* Effect.sync(() => Atom.runtime.addGlobalLayer(forwarded))
			return Layer.mergeAll(
				Renderer.slowPhases({flush: 0, onSlow: slow => record.phase(slow), update: 0}),
				forwarded,
				Layer.effectDiscard(
					Effect.gen(function* () {
						yield* Effect.forkScoped(connect)
						yield* Effect.forkScoped(record.follow)
						yield* Effect.forkScoped(record.resume)
						yield* record.beat.pipe(Effect.forever, Effect.forkScoped)
					})
				)
			)
		})
	)
}
