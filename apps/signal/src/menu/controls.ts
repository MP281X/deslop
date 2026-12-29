// Shared layout breakpoints, tab buttons, pointer-captured sliders and DOM helpers
// used by both the normal Signal menu and the admin dev strip (zero duplicated sheet math).
import {Array, Number, Option, Predicate, Schema, pipe} from 'effect'

import {capture} from '#hands/waiting.ts'
import {clamp} from '#rules/math.ts'

export type Rect = readonly [number, number, number, number]

export type ScreenKind = typeof ScreenKind.Type
export const ScreenKind = Schema.Literals(['folded', 'open', 'sideways'])

export function screenKind(wide: number, high: number): ScreenKind {
	if (high < 600) return 'sideways'
	return wide < 500 ? 'folded' : 'open'
}

export function position<T extends HTMLElement>(node: T, rect: Rect) {
	node.style.setProperty('height', `${rect[3]}px`)
	node.style.setProperty('left', `${rect[0]}px`)
	node.style.setProperty('top', `${rect[1]}px`)
	node.style.setProperty('width', `${rect[2]}px`)
	return node
}

export function makeButton(label: string, act: () => void) {
	const node = document.createElement('button')
	node.type = 'button'
	node.ariaLabel = label
	const touch = {at: -Infinity}
	node.addEventListener('pointerdown', event => {
		if (event.button !== 0) return
		event.preventDefault()
		touch.at = performance.now()
		act()
	})
	node.addEventListener('click', () => {
		if (performance.now() - touch.at > 700) act()
	})
	return node
}

export function makeTabButton(label: string, state: {readonly active: boolean}, act: () => void) {
	const node = makeButton(label, act)
	node.ariaCurrent = state.active ? 'true' : 'false'
	return node
}

// Single source of truth for slider track geometry and pointer-to-fraction mapping.
export function sliderTrack(width: number, inset = 40, endInset = 8) {
	return {from: inset, span: Number.max(1, width - inset - endInset), to: width - endInset}
}

export function sliderValueAt(options: {
	readonly clientX: number
	readonly endInset?: number
	readonly inset?: number
	readonly left: number
	readonly logicalWidth: number
	readonly renderedWidth: number
	readonly snaps: readonly number[]
}) {
	const width = Number.max(1, options.renderedWidth)
	const x = ((options.clientX - options.left) * options.logicalWidth) / width
	const track = sliderTrack(options.logicalWidth, options.inset ?? 40, options.endInset ?? 8)
	const share = clamp((x - track.from) / track.span)
	return pipe(
		options.snaps,
		Array.findFirst(snap => Math.abs(snap - share) < 0.04),
		Option.getOrElse(() => share)
	)
}

export function makeSlider(options: {
	readonly endInset?: number
	readonly inset?: number
	readonly label: string
	readonly onChange: (value: number) => void
	readonly rect?: Rect
	readonly snaps: readonly number[]
	readonly value: number
}) {
	const node = document.createElement('input')
	node.type = 'range'
	node.ariaLabel = options.label
	node.min = '0'
	node.max = '100'
	node.step = '1'
	node.valueAsNumber = Number.round(options.value * 100, 0)
	const finger = {id: -1, level: node.valueAsNumber}
	function put(event: PointerEvent) {
		const box = node.getBoundingClientRect()
		const next = sliderValueAt({
			clientX: event.clientX,
			endInset: options.endInset ?? (Predicate.isNotUndefined(options.rect) ? 8 : 0),
			inset: options.inset ?? (Predicate.isNotUndefined(options.rect) ? 40 : 0),
			left: box.left,
			logicalWidth: options.rect?.[2] ?? box.width,
			renderedWidth: box.width,
			snaps: options.snaps
		})
		finger.level = Number.round(next * 100, 0)
		node.valueAsNumber = finger.level
		options.onChange(next)
	}
	// WebKit also sends native range input during a captured touch. Its
	// thumb uses a different track than the one drawn on the sheet.
	node.addEventListener('input', () => {
		if (finger.id >= 0) {
			node.valueAsNumber = finger.level
			return
		}
		options.onChange(node.valueAsNumber / 100)
	})
	node.addEventListener('pointerdown', event => {
		event.preventDefault()
		if (finger.id < 0 && capture(node, event.pointerId)) {
			finger.id = event.pointerId
			put(event)
		}
	})
	node.addEventListener('pointermove', event => {
		if (finger.id === event.pointerId) put(event)
	})
	node.addEventListener('lostpointercapture', event => {
		if (finger.id === event.pointerId) finger.id = -1
	})
	return Predicate.isNotUndefined(options.rect) ? position(node, options.rect) : node
}
