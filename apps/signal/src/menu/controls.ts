import {Array, MutableRef, Number, Option, Schema, String, pipe} from 'effect'

import {textWidth} from './glyphs.ts'
import {pairs, sign} from './icons.ts'
import {GREY, INK, RED, WEIGHT, WHITE} from './ink.ts'
import type {Pen} from './pen.ts'

import {capture} from '#hands/waiting.ts'
import {clamp, forRange, smaller} from '#rules/math.ts'
import {SkyKind} from '#rules/weather.ts'

export type Rect = readonly [number, number, number, number]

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
	node.addEventListener('click', act)
	// Browsers make no click of a second finger. Its touchend is refused, or one that does would press twice.
	const second = MutableRef.make(false)
	node.addEventListener('pointerup', event => {
		if (event.isPrimary || event.pointerType !== 'touch') return
		if (!node.contains(document.elementFromPoint(event.clientX, event.clientY))) return
		second.current = true
		act()
	})
	node.addEventListener(
		'touchend',
		event => {
			if (MutableRef.getAndSet(second, false)) event.preventDefault()
		},
		{passive: false}
	)
	return node
}

export function makeTabButton(label: string, state: {readonly active: boolean}, act: () => void) {
	const node = makeButton(label, act)
	node.ariaCurrent = state.active ? 'true' : 'false'
	return node
}

// Every slider lives at its painted size. Read the current bounds on each
// pointer event: the same track keeps capture while the paper reflows.
function sliderTrack(width: number) {
	const from = clamp(width * 0.24, 26, 40)
	const to = width - 9
	return {from, span: to - from, to}
}

const SliderMark = Schema.Literals(['sound', 'camera', ...SkyKind.literals])

function hourSign(value: number) {
	if (value < 0.33) return 'world' as const
	return value < 0.75 ? ('dusk' as const) : ('moon' as const)
}

export type SliderOptions = {
	readonly label: string
	readonly mark: typeof SliderMark.Type
	readonly onChange: (value: number) => void
	readonly snaps: readonly number[]
	readonly value: () => number
}

function paintSlider(
	pen: Pen,
	rect: Rect,
	options: SliderOptions,
	now: {readonly unit: number; readonly value: number}
) {
	const [x, y, w, h] = rect
	const track = sliderTrack(w)
	const a = x + track.from
	const b = x + track.to
	const mid = y + h / 2 + 10
	const end = a + track.span * now.value
	const scale = (track.from - 7) / 34
	pen.reset(40 + Number.round(x + y * 7, 0))
	sign(pen, options.mark === 'hour' ? hourSign(now.value) : options.mark, {x: x + 2, y: y + h / 2 - 17 * scale}, scale)
	const word = String.toUpperCase(options.label)
	pen.write(word, a, mid - 24, {
		colour: INK,
		unit: smaller(now.unit, track.span / textWidth(word, 1)),
		width: WEIGHT.letter
	})
	pen.line([a, mid, (a + b) / 2, mid + 1.2, b, Number.decrement(mid)], WEIGHT.rule, GREY, 0.12)
	if (options.mark === 'hour') {
		for (const stop of [a, (a + b) / 2, b]) pen.line([stop, mid - 4, stop, mid + 5], WEIGHT.rule)
		for (const tint of [
			[8, INK],
			[5, RED]
		] as const) {
			const [r, colour] = tint
			pen.band(
				pairs([end, mid - r - 2, end + r, mid, Number.increment(end), mid + r + 2, end - r, Number.increment(mid)]),
				[],
				colour
			)
		}
		return
	}
	if (now.value > 0) {
		pen.g.save()
		pen.g.beginPath()
		pen.g.rect(a - 6, mid - 10, end - a + 6, 20)
		pen.g.clip()
		pen.line([a - 3, Number.increment(mid), a + track.span * 0.4, Number.decrement(mid), b + 4, mid], WEIGHT.wash, RED)
		pen.line([a, mid - 3, b, mid - 4], WEIGHT.hair, `${WHITE}66`, 0.1)
		pen.line([a, mid + 3, b, mid + 4], WEIGHT.hair, `${INK}66`, 0.08)
		pen.g.restore()
		forRange(0, 4, i => {
			pen.line([end - 3, mid - 4 + i * 2.8, end + 4 + pen.jitter(3), mid - 4.5 + i * 3], WEIGHT.rule, RED)
		})
	}
	pen.line([end, mid - 9, Number.increment(end), mid + 9], WEIGHT.edge)
}

export function makeSlider(options: SliderOptions) {
	const node = document.createElement('input')
	node.type = 'range'
	node.ariaLabel = options.label
	node.min = '0'
	node.max = '100'
	node.step = '1'
	node.valueAsNumber = Number.round(options.value() * 100, 0)
	// The painted track owns the pointer. A native range can steal capture
	// for its shadow thumb; keep it for keyboard and assistive input only.
	const track = document.createElement('div')
	track.className = 'slider'
	track.append(node)
	const finger = {id: -1}
	function put(event: PointerEvent) {
		const box = track.getBoundingClientRect()
		if (box.width === 0) return
		const ruler = sliderTrack(box.width)
		const share = clamp((event.clientX - box.left - ruler.from) / ruler.span)
		const level = pipe(
			options.snaps,
			Array.findFirst(snap => Math.abs(snap - share) < 0.04),
			Option.getOrElse(() => share),
			n => Number.round(n * 100, 0)
		)
		if (node.valueAsNumber === level) return
		node.valueAsNumber = level
		options.onChange(level / 100)
	}
	node.addEventListener('input', () => {
		options.onChange(node.valueAsNumber / 100)
	})
	track.addEventListener('pointerdown', event => {
		event.preventDefault()
		if (event.button !== 0 || finger.id >= 0 || !capture(track, event.pointerId)) return
		finger.id = event.pointerId
		node.focus({preventScroll: true})
		put(event)
	})
	node.addEventListener('blur', () => {
		if (finger.id >= 0 && track.hasPointerCapture(finger.id)) track.releasePointerCapture(finger.id)
		finger.id = -1
	})
	track.addEventListener('pointermove', event => {
		if (finger.id === event.pointerId) put(event)
	})
	for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
		track.addEventListener(type, event => {
			if (finger.id !== event.pointerId) return
			if (type === 'pointerup') put(event)
			finger.id = -1
		})
	}
	return {
		draw(pen: Pen, rect: Rect, unit: number) {
			position(track, rect)
			const value = finger.id < 0 ? options.value() : node.valueAsNumber / 100
			if (finger.id < 0) node.valueAsNumber = Number.round(value * 100, 0)
			paintSlider(pen, rect, options, {unit, value})
		},
		track
	}
}
