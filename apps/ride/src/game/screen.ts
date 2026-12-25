// Fullscreen toggle (button or Enter) and Esc handling while pointer-locked.
import {Function, Option, Predicate, String} from 'effect'

import {isInMenu} from './input.ts'
import type {Input} from './input.ts'

declare global {
	interface Navigator {
		readonly keyboard?: {
			readonly lock?: (keys: readonly string[]) => {readonly catch: (fn: () => void) => void}
			readonly unlock?: () => void
		}
		readonly standalone?: boolean
	}
}

function isFullscreen(doc: Document) {
	if (Predicate.isNotNull(doc.fullscreenElement)) return true
	return Predicate.hasProperty(doc, 'webkitFullscreenElement') && doc.webkitFullscreenElement instanceof Element
}

export function attachFullscreen(doc: Document, button: Option.Option<HTMLButtonElement>, input: Input) {
	const standalone =
		navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches
	const iphone = Option.isSome(String.match(navigator.userAgent, /iPhone|iPod/u))
	// Already the whole screen, or a phone that never gives it.
	if ((standalone && iphone) || !Predicate.hasProperty(doc.documentElement, 'requestFullscreen')) {
		Option.map(button, el => {
			el.remove()
		})
		return Function.constVoid
	}

	function toggle() {
		if (isFullscreen(doc)) {
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- DOM exitFullscreen returns a Promise ignored on failure.
			doc.exitFullscreen().catch(Function.constUndefined)
			return
		}
		const held = Predicate.isNotNull(doc.pointerLockElement)
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- DOM requestFullscreen returns a Promise.
		doc.documentElement
			.requestFullscreen({navigationUI: 'hide'})
			.then(() => {
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Keyboard Lock API returns a DOM Promise ignored when unsupported.
				navigator.keyboard
					?.lock?.(['Escape', 'KeyW', 'KeyQ', 'KeyS', 'KeyD', 'KeyA', 'KeyF', 'KeyE', 'Space', 'Tab'])
					.catch(Function.constUndefined)
				if (held && Predicate.isNull(doc.pointerLockElement)) input.grab()
				if (!Predicate.hasProperty(screen.orientation, 'lock')) return
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Screen Orientation lock() returns a DOM Promise ignored when refused.
				screen.orientation.lock('landscape').catch(Function.constUndefined)
			})
			.catch(Function.constUndefined)
	}

	function mark() {
		const active = isFullscreen(doc)
		Option.map(button, el => {
			el.classList.toggle('on', active)
		})
		if (!active) navigator.keyboard?.unlock?.()
	}

	function onClick(ev: MouseEvent) {
		ev.stopPropagation()
		Option.map(button, el => {
			el.blur()
		})
		toggle()
	}

	function onKey(ev: KeyboardEvent) {
		if (isInMenu(ev)) return
		if (ev.code === 'Enter' && !ev.repeat && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
			ev.preventDefault()
			toggle()
		}
		if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyW') ev.preventDefault()
		if (ev.code === 'Escape' && isFullscreen(doc) && !ev.repeat) {
			ev.preventDefault()
			if (Predicate.isNull(doc.pointerLockElement)) toggle()
			else doc.exitPointerLock()
		}
	}

	function onUnload(ev: BeforeUnloadEvent) {
		if (Predicate.isNotNull(doc.pointerLockElement)) ev.preventDefault()
	}

	Option.map(button, el => {
		el.addEventListener('click', onClick)
	})
	doc.addEventListener('fullscreenchange', mark)
	doc.addEventListener('webkitfullscreenchange', mark)
	addEventListener('keydown', onKey)
	addEventListener('beforeunload', onUnload)
	return () => {
		Option.map(button, el => {
			el.removeEventListener('click', onClick)
		})
		doc.removeEventListener('fullscreenchange', mark)
		doc.removeEventListener('webkitfullscreenchange', mark)
		removeEventListener('keydown', onKey)
		removeEventListener('beforeunload', onUnload)
	}
}
