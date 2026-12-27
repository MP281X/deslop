// Main game loop connecting WebGPU renderer, stretch loader, one-lobby sync, and frozen sound.
// Camera and body controls stay behind a clean seam so frozen hands/camera and moves/many drop straight in.
import {
	Array,
	Clock,
	Deferred,
	Duration,
	Effect,
	FiberSet,
	Function,
	MutableRef,
	Number,
	Option,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import type {OpeningScreen} from './opening.ts'

import type {LobbyLink} from '#lobby/client.ts'
import {Feeling} from '#lobby/contract.ts'
import {createEngine} from '#render/engine.ts'
import type {CameraTuple, Engine} from '#render/engine.ts'
import {clamp} from '#rules/math.ts'
import {Word, emptyInput} from '#rules/wire.ts'
import type {FightSound} from '#sound/fight.ts'
import {StretchLoader, createWorkerBackend} from '#stretch/loader.ts'
import type {StretchSpec} from '#stretch/spec.ts'

const DEFAULT_STRETCHES: readonly StretchSpec[] = [
	{builder: 'test-land', from: -20, id: 'test-0', recipe: {fromZ: -20, toZ: 30}, to: 30},
	{builder: 'test-land', from: 30, id: 'test-1', recipe: {fromZ: 30, toZ: 80}, to: 80}
]

const nowMs = Effect.map(Clock.monotonicTimeNanos, nanos => Duration.toMillis(Duration.nanos(nanos)))

export type PlayOptions = {
	readonly link: LobbyLink
	readonly opening: OpeningScreen
	readonly screen: HTMLElement
	readonly sound: FightSound
}

// Temporary plain camera seam until the rewritten hands/camera module freezes.
export type CameraRig = {
	readonly pitch: number
	readonly step: (target: {readonly x: number; readonly y: number; readonly z: number}, aspect: number) => CameraTuple
	readonly turn: (dx: number, dy: number) => void
	readonly yaw: number
}

export function createPlainCamera(): CameraRig {
	const state = {pitch: -0.22, yaw: 0}
	return {
		get pitch() {
			return state.pitch
		},
		step(target, aspect) {
			const dist = aspect >= 1 ? 5.2 : 5.8
			const fov = (aspect >= 1 ? 42 : 50) * (Math.PI / 180)
			return Tuple.make(
				target.x - Math.sin(state.yaw) * Math.cos(state.pitch) * dist,
				target.y + 1.55 - Math.sin(state.pitch) * dist,
				target.z - Math.cos(state.yaw) * Math.cos(state.pitch) * dist,
				state.yaw,
				state.pitch,
				fov
			)
		},
		turn(dx, dy) {
			state.yaw -= dx * 0.006
			state.pitch = clamp(state.pitch - dy * 0.004, -0.58, 0.2)
		},
		get yaw() {
			return state.yaw
		}
	}
}

export const playGame = Effect.fn('Stage.playGame')(function* (options: PlayOptions) {
	const openedAt = yield* nowMs
	const canvas = document.createElement('canvas')
	canvas.tabIndex = 0
	options.screen.replaceChildren(canvas)

	const camera = createPlainCamera()
	const keys = {a: false, d: false, s: false, w: false}
	const pendingWord = MutableRef.make<number>(Word.None)
	const drag = {active: false, id: -1, x: 0, y: 0}

	function syncSize() {
		const dpr = Number.min(devicePixelRatio > 0 ? devicePixelRatio : 1, 3)
		const width = Number.max(1, Math.floor(options.screen.clientWidth * dpr))
		const height = Number.max(1, Math.floor(options.screen.clientHeight * dpr))
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width
			canvas.height = height
		}
	}

	function onKeyDown(event: KeyboardEvent) {
		const lower = String.toLowerCase(event.key)
		if (lower === 'w' || event.key === 'ArrowUp') keys.w = true
		if (lower === 's' || event.key === 'ArrowDown') keys.s = true
		if (lower === 'a' || event.key === 'ArrowLeft') keys.a = true
		if (lower === 'd' || event.key === 'ArrowRight') keys.d = true
		if (lower === 'j') pendingWord.current = Word.Cut
		if (lower === 'k') pendingWord.current = Word.Dodge
		if (event.key === ' ') pendingWord.current = Word.Jump
		if (event.key === 'Shift') pendingWord.current = Word.Parry
	}
	function onKeyUp(event: KeyboardEvent) {
		const lower = String.toLowerCase(event.key)
		if (lower === 'w' || event.key === 'ArrowUp') keys.w = false
		if (lower === 's' || event.key === 'ArrowDown') keys.s = false
		if (lower === 'a' || event.key === 'ArrowLeft') keys.a = false
		if (lower === 'd' || event.key === 'ArrowRight') keys.d = false
	}
	function onPointerDown(event: PointerEvent) {
		if (drag.active) return
		drag.active = true
		drag.id = event.pointerId
		drag.x = event.clientX
		drag.y = event.clientY
	}
	function onPointerMove(event: PointerEvent) {
		if (!drag.active || event.pointerId !== drag.id) return
		camera.turn(event.clientX - drag.x, event.clientY - drag.y)
		drag.x = event.clientX
		drag.y = event.clientY
	}
	function onPointerUp(event: PointerEvent) {
		if (event.pointerId === drag.id) drag.active = false
	}

	addEventListener('resize', syncSize)
	addEventListener('keydown', onKeyDown)
	addEventListener('keyup', onKeyUp)
	canvas.addEventListener('pointerdown', onPointerDown)
	canvas.addEventListener('pointermove', onPointerMove)
	canvas.addEventListener('pointerup', onPointerUp)
	canvas.addEventListener('pointercancel', onPointerUp)

	const inputScratch = emptyInput()
	syncSize()

	// Recover automatically if the GPU device is lost; never drop the animation loop.
	return yield* Effect.gen(function* () {
		const runStretch = yield* FiberSet.makeRuntime()
		const lost = yield* Deferred.make<string>()
		const engine: Engine = yield* createEngine(canvas, {
			onDeviceLost: reason => {
				Deferred.doneUnsafe(lost, Effect.succeed(reason))
			}
		})
		options.opening.progress(0.45)
		const backend = createWorkerBackend()
		const loader = new StretchLoader({backend, list: DEFAULT_STRETCHES, target: engine})
		yield* loader.first(0)
		options.opening.progress(0.88)

		document.body.classList.add('on')
		document.body.classList.remove('failed')

		const alive = MutableRef.make(true)
		const rafId = MutableRef.make(0)
		const lastMs = MutableRef.make(yield* nowMs)
		const firstShown = MutableRef.make(false)
		const openingDone = MutableRef.make(false)
		const feelSent = MutableRef.make(false)
		const frameGaps = Array.empty<number>()
		const scriptTimes = Array.empty<number>()

		function stepFrame() {
			if (!alive.current) return
			syncSize()
			const frameStart = options.link.nowMs()
			const dt = frameStart - lastMs.current
			lastMs.current = frameStart
			if (firstShown.current && dt > 0 && dt < 500) frameGaps[frameGaps.length] = dt
			firstShown.current = true

			options.link.tick(frameStart, () => {
				const ix = (keys.d ? 1 : 0) - (keys.a ? 1 : 0)
				const iz = (keys.w ? 1 : 0) - (keys.s ? 1 : 0)
				const len = Math.hypot(ix, iz)
				const sinY = Math.sin(camera.yaw)
				const cosY = Math.cos(camera.yaw)
				inputScratch.x = len > 0 ? (-cosY * ix + sinY * iz) / len : 0
				inputScratch.z = len > 0 ? (sinY * ix + cosY * iz) / len : 0
				inputScratch.word = pendingWord.current
				inputScratch.way = camera.yaw
				inputScratch.held = 0
				inputScratch.lock = -1
				pendingWord.current = Word.None
				return inputScratch
			})

			const focus = pipe(
				options.link.phone,
				Option.flatMapNullishOr(phone => phone.display[phone.slot]),
				Option.match({onNone: () => ({x: 0, y: 0, z: 0}), onSome: actor => ({x: actor.x, y: actor.y, z: actor.z})})
			)
			const aspect = canvas.width / Number.max(1, canvas.height)
			const cam = camera.step(focus, aspect)
			options.sound.frame({x: cam[0], y: cam[1], yaw: cam[3], z: cam[2]})

			const planned = loader.plan(focus.z)
			for (const task of planned) {
				runStretch(Effect.ignore(task, {log: 'Warn', message: 'Stretch load failed'}))
			}
			loader.stepUpload()

			engine.draw({cam, time: frameStart / 1000})
			if (!openingDone.current) {
				openingDone.current = true
				runStretch(options.opening.finish)
			}
			scriptTimes[scriptTimes.length] = options.link.nowMs() - frameStart

			if (!feelSent.current && frameStart - openedAt >= 10_000 && frameGaps.length > 10) {
				feelSent.current = true
				const sortedGaps = Array.sort(frameGaps, Number.Order)
				const sortedScript = Array.sort(scriptTimes, Number.Order)
				const middle = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? 16.6
				const slowest = Option.getOrElse(Array.last(sortedGaps), () => middle)
				const scriptMiddle = sortedScript[Math.floor(sortedScript.length / 2)] ?? 0
				const late = Array.countBy(sortedGaps, gap => gap > 18)
				const people = Option.match(options.link.phone, {
					onNone: Function.constant(1),
					onSome: phone => Array.countBy(phone.display, Struct.get('on'))
				})
				options.link.feel(
					Feeling.make({
						fps: middle > 0 ? 1000 / middle : 60,
						height: canvas.height,
						late,
						middle,
						opened: frameStart - openedAt,
						people,
						ratio: devicePixelRatio > 0 ? devicePixelRatio : 1,
						script: scriptMiddle,
						slowest,
						width: canvas.width
					})
				)
			}

			rafId.current = requestAnimationFrame(stepFrame)
		}

		rafId.current = requestAnimationFrame(stepFrame)

		yield* Effect.ensuring(
			Deferred.await(lost),
			Effect.sync(() => {
				alive.current = false
				cancelAnimationFrame(rafId.current)
				loader.destroy()
				engine.destroy()
			})
		)
	}).pipe(
		Effect.scoped,
		Effect.tapError(error => Effect.logWarning('Signal renderer restarting', error)),
		Effect.andThen(Effect.sleep('200 millis')),
		Effect.forever,
		Effect.ensuring(
			Effect.sync(() => {
				removeEventListener('resize', syncSize)
				removeEventListener('keydown', onKeyDown)
				removeEventListener('keyup', onKeyUp)
				canvas.removeEventListener('pointerdown', onPointerDown)
				canvas.removeEventListener('pointermove', onPointerMove)
				canvas.removeEventListener('pointerup', onPointerUp)
				canvas.removeEventListener('pointercancel', onPointerUp)
			})
		)
	)
})
