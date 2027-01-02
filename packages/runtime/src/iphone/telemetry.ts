import {AppState} from '@effect/ui-native/kit'

import {
	Clock,
	Context,
	Deferred,
	Duration,
	Effect,
	Exit,
	Fiber,
	FiberSet,
	Layer,
	MutableHashSet,
	MutableRef,
	Option,
	Predicate,
	Record,
	Schema,
	Stream,
	Struct
} from 'effect'

import {FetchHttpClient} from 'effect/http'
import {Atom} from 'effect/reactivity'
import {requireNativeModule} from 'expo'
import {isEmbeddedLaunch, isEnabled, manifest} from 'expo-updates'

import {LaunchShown, LaunchSink} from '#client/launch.ts'
import {noteLeaving} from '#iphone/notifications.ts'
import {layerOtlp, otlpDrain} from '#shared/otlp.ts'
import {AppVersion, RUNTIME_PATH} from '#shared/schema.ts'
import {FirstValueSink, clientTelemetry} from '#shared/telemetry.ts'

export class FirstFrame extends Context.Service<FirstFrame, Deferred.Deferred<void>>()(
	'@deslop/runtime/iphone/telemetry/FirstFrame'
) {}

declare type LaunchModule = {nativeVersion: string | null; takeLaunch: () => PromiseLike<number | null>}

// A commit reaches the main thread, one frame starts after it and the next shows it.
const drawn = Effect.callback<void>(resume => {
	const frame = MutableRef.make(
		requestAnimationFrame(() => {
			MutableRef.set(
				frame,
				requestAnimationFrame(() => resume(Effect.void))
			)
		})
	)
	return Effect.sync(() => cancelAnimationFrame(MutableRef.get(frame)))
})

// How long after the person opened the app it shows its first frame, and what it was opened for, each told once. A launch that is left, asks for a sign-in or is refused first is not told.
const layerLaunch = Layer.effect(
	LaunchSink,
	Effect.gen(function* () {
		const frame = yield* FirstFrame
		const sink = yield* FirstValueSink
		const told = MutableHashSet.empty<LaunchShown['_tag']>()
		const over = MutableRef.make(false)
		const began = yield* Effect.promise(() => requireNativeModule<LaunchModule>('DeslopComponents').takeLaunch()).pipe(
			Effect.map(Option.fromNullishOr),
			Effect.forkScoped
		)
		yield* noteLeaving(over)
		return Effect.fnUntraced(function* (shown: LaunchShown) {
			// What comes after a sign-in or a refusal was not waited for by the launch alone.
			if (LaunchShown.isAnyOf(['Problem'])(shown)) {
				MutableHashSet.add(told, 'Content')
				return
			}
			yield* drawn
			// Noted only now, as what goes before it is drawn is cut short here and may come again.
			if (MutableHashSet.has(told, shown._tag)) return
			MutableHashSet.add(told, shown._tag)
			const end = yield* Clock.currentTimeNanos
			if (Predicate.isTagged(shown, 'Frame')) yield* Deferred.succeed(frame, undefined)
			const start = Option.getOrUndefined(yield* Fiber.join(began))
			if (MutableRef.get(over) || Predicate.isUndefined(start)) return
			const content = Option.liftPredicate(shown, LaunchShown.isAnyOf(['Content']))
			yield* sink({
				call: Option.none(),
				end,
				kept: Option.map(content, Struct.get('kept')),
				method: Option.none(),
				name: Option.isSome(content) ? 'Launch.usable' : 'Launch.firstFrame',
				start: Duration.toNanosUnsafe(start)
			})
		})
	})
)

declare type Fold = {
	readonly attributes: Record.ReadonlyRecord<string, boolean | number>
	readonly ended: number
	readonly lasted: number
}

declare type FoldEvents = {addListener: (event: 'folded', listener: (fold: Fold) => void) => {remove: () => void}}

// Each fold as Swift watched it, until the hinge had rested half a second: its frames, how many were late and the longest wait for one, in milliseconds.
const layerFolds = Layer.effectDiscard(
	Effect.gen(function* () {
		const run = yield* FiberSet.makeRuntime()
		const tell = Effect.fnUntraced(function* (fold: Fold) {
			const span = (yield* Effect.tracer).span({
				annotations: Context.empty(),
				kind: 'internal',
				links: [],
				name: 'Motion.fold',
				parent: Option.none(),
				root: true,
				sampled: true,
				startTime: Duration.toNanosUnsafe(fold.ended - fold.lasted)
			})
			Record.map(fold.attributes, (value, name) => {
				span.attribute(name, value)
			})
			span.end(Duration.toNanosUnsafe(fold.ended), Exit.void)
		})
		yield* Effect.acquireRelease(
			Effect.sync(() =>
				requireNativeModule<FoldEvents>('DeslopComponents').addListener('folded', fold => {
					run(tell(fold))
				})
			),
			subscription => Effect.sync(subscription.remove.bind(subscription))
		)
	})
)

// The native build and the JavaScript it runs, which an update replaces alone.
export function runningVersions() {
	const native = Schema.decodeUnknownOption(AppVersion)(
		requireNativeModule<LaunchModule>('DeslopComponents').nativeVersion
	)
	return {
		bundle: isEmbeddedLaunch
			? native
			: Option.map(
					Schema.decodeUnknownOption(Schema.Struct({extra: Schema.Struct({version: AppVersion})}))(manifest),
					update => update.extra.version
				),
		native
	}
}

// The same telemetry as the web's, sent when the app leaves the foreground.
export function layerIPhoneTelemetry(app: string, appOrigin: string) {
	return Effect.gen(function* () {
		const running = runningVersions()
		const telemetry = yield* clientTelemetry({
			config: new URL(RUNTIME_PATH, appOrigin).href,
			exporter: Effect.succeed({layerOtlp, otlpDrain}),
			layerFetch: Layer.empty,
			onLeave: flush =>
				AppState.changes.pipe(
					Stream.filter(state => state !== 'active'),
					Stream.runForEach(() => Effect.sync(flush)),
					Effect.forkScoped
				),
			phone: {bundle: isEnabled ? running.bundle : Option.none(), native: running.native},
			service: `${app}-ios`
		})
		// The atoms' RPC reads run in a runtime of their own, which takes global layers.
		yield* Effect.sync(() => Atom.runtime.addGlobalLayer(telemetry))
		return Layer.provideMerge(
			Layer.mergeAll(layerLaunch, layerFolds),
			Layer.merge(telemetry, Layer.effect(FirstFrame, Deferred.make<void>()))
		)
	}).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer))
}
