// Keep the origin and last position of each thumb still down when play starts.
import {Array, MutableHashMap, Option} from 'effect'

const EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const

// A pointer can expire before its first event is replayed after loading.
const captured = Option.liftThrowable((element: Element, id: number) => {
	element.setPointerCapture(id)
	return true
})
export function capture(element: Element, id: number) {
	return Option.isSome(captured(element, id))
}

export function waitingThumbs(canvas: HTMLCanvasElement, signal: AbortSignal) {
	const cover = document.getElementById('cover')
	const pending = MutableHashMap.empty<number, {down: PointerEvent; latest: PointerEvent}>()
	function track(event: PointerEvent) {
		if (event.pointerType === 'mouse') return
		if (event.type === 'pointerdown') {
			if (event.target !== canvas && !(event.target instanceof Node && cover?.contains(event.target) === true)) return
			if (!capture(canvas, event.pointerId)) return
			MutableHashMap.set(pending, event.pointerId, {down: event, latest: event})
		} else if (event.type === 'pointermove') {
			MutableHashMap.modify(pending, event.pointerId, finger => ({down: finger.down, latest: event}))
		} else {
			MutableHashMap.remove(pending, event.pointerId)
		}
	}
	// Capture redirects real pointers, but a release may still go to the
	// loading cover. Follow it on the window through the handoff.
	const options = {capture: true, signal}
	function ended(event: Event) {
		if (
			event.type === 'blur' ||
			event.type === 'pagehide' ||
			!(event instanceof TouchEvent) ||
			Array.isArrayEmpty(Array.fromIterable(event.touches))
		) {
			MutableHashMap.clear(pending)
		}
	}
	for (const kind of EVENTS) addEventListener(kind, track, options)
	canvas.addEventListener('lostpointercapture', track, options)
	for (const kind of ['touchend', 'touchcancel', 'blur', 'pagehide'] as const) addEventListener(kind, ended, options)

	return () => {
		for (const kind of EVENTS) removeEventListener(kind, track, true)
		canvas.removeEventListener('lostpointercapture', track, true)
		for (const kind of ['touchend', 'touchcancel', 'blur', 'pagehide'] as const) removeEventListener(kind, ended, true)

		const held = Array.fromIterable(MutableHashMap.values(pending))
		MutableHashMap.clear(pending)
		// Native pointer capture is also the browser's live check when a lift
		// or cancellation was lost during opening.
		return Array.filter(held, finger => !finger.down.isTrusted || canvas.hasPointerCapture(finger.down.pointerId))
	}
}
export type Waiting = ReturnType<typeof waitingThumbs>
