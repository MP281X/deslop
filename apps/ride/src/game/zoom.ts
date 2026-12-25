// The page is never zoomed or scrolled: not by a pinch, a double tap, a trackpad or keys. A phone does not heed the viewport alone.
import {Array, Predicate} from 'effect'

function refuse(ev: Event) {
	if (ev.cancelable) ev.preventDefault()
}

function isInMenu(ev: Event) {
	return ev.target instanceof Element && Predicate.isNotNull(ev.target.closest('.menu'))
}

export function holdZoom(doc: Document) {
	const hold = {capture: true, passive: false}
	for (const name of ['gesturestart', 'gesturechange', 'gestureend', 'dblclick']) {
		doc.addEventListener(name, refuse, hold)
	}
	for (const name of ['touchstart', 'touchmove'] as const) {
		doc.addEventListener(
			name,
			ev => {
				if (ev.touches.length > 1 || (name === 'touchmove' && !isInMenu(ev))) refuse(ev)
			},
			hold
		)
	}
	doc.addEventListener(
		'wheel',
		ev => {
			if (ev.ctrlKey || ev.metaKey || !isInMenu(ev)) refuse(ev)
		},
		hold
	)
	doc.addEventListener(
		'keydown',
		ev => {
			if ((ev.ctrlKey || ev.metaKey) && Array.contains(['+', '-', '=', '0'], ev.key)) refuse(ev)
		},
		hold
	)
}
