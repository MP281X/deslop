// Keep the origin and last position of each thumb still down when play starts.
import {Array, MutableHashMap, Option} from 'effect'

const EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const

// A system shortcut can swallow the release of a key that was already down. Ignore bare Control and auto-repeat from keys already down.
export function shortcut(event: {
	readonly altKey: boolean
	readonly ctrlKey: boolean
	readonly key: string
	readonly metaKey: boolean
	readonly repeat?: boolean
	readonly type?: string
}) {
	return (
		(event.ctrlKey && event.key !== 'Control' && event.repeat !== true && event.type !== 'keyup') ||
		event.metaKey ||
		event.altKey ||
		event.key === 'Meta' ||
		event.key === 'Alt'
	)
}

// A pointer can expire before its first event is replayed after loading.
const captured = Option.liftThrowable((element: Element, id: number) => {
	element.setPointerCapture(id)
	return true
})
export function capture(element: Element, id: number) {
	return Option.isSome(captured(element, id))
}

// The points between two pictures. Older Safari and pages without a secure origin have none to give.
export function coalesced<E>(event: {readonly getCoalescedEvents?: () => E[]}) {
	return event.getCoalescedEvents?.() ?? []
}

export function waitingThumbs(canvas: HTMLCanvasElement, signal: AbortSignal) {
	const cover = document.getElementById('cover')
	const keys = MutableHashMap.empty<string, KeyboardEvent>()
	function keyboard(event: KeyboardEvent) {
		if (shortcut(event)) MutableHashMap.clear(keys)
		else if (event.type === 'keyup') MutableHashMap.remove(keys, event.code)
		else if (!event.repeat) MutableHashMap.set(keys, event.code, event)
	}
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
		if (event.type === 'touchend' || event.type === 'touchcancel') {
			if (event instanceof TouchEvent && Array.isArrayNonEmpty(Array.fromIterable(event.touches))) return
		} else {
			MutableHashMap.clear(keys)
		}
		MutableHashMap.clear(pending)
	}
	const ends = ['touchend', 'touchcancel', 'blur', 'pagehide', 'visibilitychange', 'pointerlockchange'] as const
	for (const kind of ['keydown', 'keyup'] as const) addEventListener(kind, keyboard, options)
	for (const kind of EVENTS) addEventListener(kind, track, options)
	canvas.addEventListener('lostpointercapture', track, options)
	for (const kind of ends) addEventListener(kind, ended, options)

	return () => {
		for (const kind of ['keydown', 'keyup'] as const) removeEventListener(kind, keyboard, true)
		for (const kind of EVENTS) removeEventListener(kind, track, true)
		canvas.removeEventListener('lostpointercapture', track, true)
		for (const kind of ends) removeEventListener(kind, ended, true)

		const held = Array.fromIterable(MutableHashMap.values(pending))
		MutableHashMap.clear(pending)
		// Native pointer capture is also the browser's live check when a lift
		// or cancellation was lost during opening.
		return {
			fingers: Array.filter(held, finger => !finger.down.isTrusted || canvas.hasPointerCapture(finger.down.pointerId)),
			keys: Array.fromIterable(MutableHashMap.values(keys))
		}
	}
}
export type Waiting = ReturnType<typeof waitingThumbs>
