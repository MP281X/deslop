// Keep the origin and last position of each thumb still down when play starts.
import {Array, MutableHashMap} from 'effect'

const EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const

export function waitingThumbs(canvas: HTMLCanvasElement, signal: AbortSignal) {
	const cover = document.getElementById('cover')
	const pending = MutableHashMap.empty<number, {down: PointerEvent; latest: PointerEvent}>()
	function track(event: PointerEvent) {
		if (event.pointerType === 'mouse') return
		if (event.type === 'pointerdown') {
			if (event.target !== canvas && !(event.target instanceof Node && cover?.contains(event.target) === true)) return
			canvas.setPointerCapture(event.pointerId)
			MutableHashMap.set(pending, event.pointerId, {down: event, latest: event})
		} else if (event.type === 'pointermove') {
			MutableHashMap.modify(pending, event.pointerId, finger => ({down: finger.down, latest: event}))
		} else {
			MutableHashMap.remove(pending, event.pointerId)
		}
	}
	for (const kind of EVENTS) addEventListener(kind, track, {signal})
	return () => {
		for (const kind of EVENTS) removeEventListener(kind, track)
		const held = Array.fromIterable(MutableHashMap.values(pending))
		MutableHashMap.clear(pending)
		return held
	}
}
export type Waiting = ReturnType<typeof waitingThumbs>
