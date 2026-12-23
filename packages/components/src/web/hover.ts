import './system.css'

import {Array, Equal, MutableRef, Number, Option, Predicate, Queue, Record, Schema, Stream, String, pipe} from 'effect'

import {Mount} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {watch} from './layout.ts'

import type {Tone} from '#src/shared/tokens.ts'

export type HoverNoteOptions = {readonly text: string; readonly tone?: Tone | undefined}

// A line of what a chart reads at one moment: when or what it is, its value, and what to compare it with or what went wrong, as `21:44 37% of 88%` or `21:51 1.9 s timed out`.
export type HoverLineOptions = {
	readonly label: string
	readonly note?: HoverNoteOptions | undefined
	readonly value: string
}

// What a chart says under the pointer, by slot; none, such as where nothing was read, shows nothing. The key is the chart's own among those one component draws, such as `session:3`.
export type HoverOptions = {readonly key: string; readonly read: (slot: number) => readonly HoverLineOptions[]}

function before(bars: readonly number[], from: number) {
	return Array.findLast(bars, bar => bar < from)
}

function after(bars: readonly number[], from: number) {
	return Array.findFirst(bars, bar => bar > from)
}

// Where each key goes from a slot among those with a bar; none stays.
const KEY_STEPS: Readonly<Record<string, (bars: readonly number[], from: number) => Option.Option<number>>> = {
	ArrowDown: before,
	ArrowLeft: before,
	ArrowRight: after,
	ArrowUp: after,
	End: bars => Array.last(bars),
	Home: bars => Array.head(bars)
}

// A held chart keeps its slider, so focus stays on it, but no key or tap moves it.
export function isHeld(chart: Element) {
	return Predicate.isNotNull(chart.closest('[data-held]'))
}

// The slots with something in them, as a chart carries them for its keys.
export function stopsText(stops: readonly number[]) {
	return pipe(stops, Array.map(String.String), Array.join(' '))
}

// The keys on a chart's slider go from bar to bar, past slots with nothing in them: `press` says which one a key leads to. `holder` carries the slots as `stopsText`.
export function barKeys(holder: HTMLElement) {
	// Where the keys last went, ahead of the page, which may still be reading it.
	const aim = MutableRef.make(Option.none<number>())
	return {
		leave: () => {
			MutableRef.set(aim, Option.none())
		},
		press: (event: KeyboardEvent, range: HTMLInputElement) => {
			// With a modifier it is the browser's, such as its Back.
			if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return Option.none()
			return pipe(
				KEY_STEPS,
				Record.get(event.key),
				Option.flatMap(step => {
					event.preventDefault()
					const from = Option.getOrElse(MutableRef.get(aim), () => range.valueAsNumber)
					const next = step(
						pipe(holder.dataset['bars'] ?? '', String.split(' '), Array.map(Number.parse), Array.getSomes),
						from
					)
					if (Option.isSome(next)) MutableRef.set(aim, next)
					return next
				})
			)
		}
	}
}

// The range over a chart's bars or line, which the arrow keys move.
export function chartSlider<M>(
	h: Html.H<M>,
	options: {readonly held?: boolean; readonly label: string; readonly slots: number},
	moment: {readonly index: number; readonly text: string}
) {
	const held = options.held === true
	return (
		h.input
			.key('scrub')
			.class('ui-bars-scrub')
			.attrs({
				'aria-disabled': held ? 'true' : undefined,
				'aria-label': options.label,
				'aria-valuetext': held ? `${moment.text}, updating` : moment.text,
				max: String.String(Number.decrement(options.slots)),
				min: '0',
				step: '1',
				type: 'range'
			})
			// Its thumb is a slot wide, so a press lands on the slot under it.
			.style({'--slots': String.String(options.slots)})
			.value(String.String(moment.index))
	)
}

// The slot under the pointer or the finger, or the one the keys moved a chart's slider to, and none once either leaves.
const HoverSlot = Mount.makeStream('DeslopHoverSlot', {args: {slots: Schema.Int}}, (node: HTMLElement, args) =>
	// The plot hears the pointer, so a chart whose slider lies over its readout still reads.
	Stream.changesWith(
		watch<Option.Option<number>>(out => {
			const plot = node.parentElement ?? node
			const pointer = MutableRef.make(Option.none<number>())
			const keys = barKeys(node)
			// The slider's own slot, while the keyboard is on it. The pointer already says its own.
			function slide(event: Event) {
				if (!(event.target instanceof HTMLInputElement) || !event.target.matches(':focus-visible')) return
				Queue.offerUnsafe(out, Number.parse(event.target.value))
			}
			// The readout's own slider: the page hears nothing of where it goes.
			function press(event: KeyboardEvent) {
				if (!(event.target instanceof HTMLInputElement) || !node.contains(event.target)) return
				if (isHeld(node)) {
					if (event.key !== 'Tab') event.preventDefault()
					return
				}
				Option.map(keys.press(event, event.target), index => {
					// The keys took over from a pointer that stands still over the chart.
					MutableRef.set(pointer, Option.none())
					Queue.offerUnsafe(out, Option.some(index))
				})
			}
			function read() {
				const box = node.getBoundingClientRect()
				Queue.offerUnsafe(
					out,
					Option.map(MutableRef.get(pointer), x =>
						Number.clamp(Math.floor(((x - box.left) / Number.max(1, box.width)) * args.slots), {
							maximum: Number.decrement(args.slots),
							minimum: 0
						})
					)
				)
			}
			function move(event: PointerEvent) {
				keys.leave()
				MutableRef.set(pointer, Option.some(event.clientX))
				read()
			}
			function leave() {
				keys.leave()
				MutableRef.set(pointer, Option.none())
				read()
			}
			// The keys keep their point when the chart moves out from under a pointer they took over from.
			function exit() {
				if (Option.isSome(MutableRef.get(pointer))) leave()
			}
			// A fold or a resize moves the slots under a pointer that stands still; the keys keep theirs.
			const resized = new ResizeObserver(() => {
				if (Option.isSome(MutableRef.get(pointer))) read()
			})
			resized.observe(node)
			plot.addEventListener('pointerdown', move)
			plot.addEventListener('pointermove', move)
			plot.addEventListener('pointerleave', exit)
			plot.addEventListener('pointercancel', exit)
			plot.addEventListener('input', slide)
			plot.addEventListener('focusin', slide)
			plot.addEventListener('keydown', press)
			plot.addEventListener('focusout', leave)
			return () => {
				resized.disconnect()
				plot.removeEventListener('pointerdown', move)
				plot.removeEventListener('pointermove', move)
				plot.removeEventListener('pointerleave', exit)
				plot.removeEventListener('pointercancel', exit)
				plot.removeEventListener('input', slide)
				plot.removeEventListener('focusin', slide)
				plot.removeEventListener('keydown', press)
				plot.removeEventListener('focusout', leave)
			}
		}),
		Equal.equals
	)
)

const HoveredSlot = Html.component({
	message: Schema.Option(Schema.Int),
	model: Schema.Option(Schema.Int),
	name: 'DeslopHover',
	props: Schema.Struct({slots: Schema.Int})
}).make({
	init: Option.none,
	parts: (p, at) => ({at, root: p.part(['div'], el => el.onMount(HoverSlot({slots: p.props.slots})))}),
	update: ($, at) => $.set(at)
})

// What a chart reads where the pointer or its slider stands, over its plot: a line through the slot, or a band behind a bar's, and a card that says it. `read` is asked only for that slot. It is for the eye alone: slot by slot a screen reader has the chart's slider, which is `walk`'s where the page keeps no `moment` of its own.
export function Hover<M>(
	h: Html.H<M>,
	options: HoverOptions & {
		readonly band?: boolean | undefined
		readonly slots: number
		// The slots the arrow keys go through, and what the slider they move is called.
		readonly walk?: {readonly held: boolean; readonly label: string; readonly stops: readonly number[]} | undefined
	}
) {
	return HoveredSlot(h, {
		// Other slots, such as another range's, start over: the one last read is not the same moment among them.
		key: `${options.key}:${options.slots}`,
		props: {slots: options.slots},
		view: hover => {
			const slider = pipe(
				Option.fromUndefinedOr(options.walk),
				Option.flatMap(walk =>
					pipe(
						hover.at,
						Option.orElse(() => Array.last(walk.stops)),
						Option.map(index =>
							chartSlider(
								h,
								{...walk, slots: options.slots},
								{
									index,
									text: pipe(
										options.read(index),
										Array.map(line => String.trim(Array.join([line.label, line.value, line.note?.text ?? ''], ' '))),
										Array.join(', ')
									)
								}
							)
						)
					)
				),
				Option.getOrUndefined
			)
			const root = hover
				.root(h.div)
				.class('ui-hover')
				.attr(
					'data-bars',
					Option.getOrUndefined(Option.map(Option.fromUndefinedOr(options.walk), walk => stopsText(walk.stops)))
				)
			return Option.match(hover.at, {
				onNone: () => root.children(slider),
				onSome: slot => {
					const lines = options.read(slot)
					if (Array.isReadonlyArrayEmpty(lines)) return root.children(slider)
					return root.children(
						slider,
						h.i
							.key('at')
							.attrs({'aria-hidden': 'true', 'data-band': options.band === true ? '' : undefined})
							.style({'--at': `${slot / options.slots}`, '--width': `${1 / options.slots}`}),
						h.div
							.key('card')
							.class('ui-hover-card')
							.attr('aria-hidden', 'true')
							.style({'--at': `${(slot + 0.5) / options.slots}`})
							.children(
								Array.map(lines, (line, index) =>
									h.span
										.key(`${index}`)
										.children(
											h.span.children(line.label),
											h.b.children(line.value),
											Predicate.isNotUndefined(line.note) &&
												h.span.attr('data-tone', line.note.tone).children(line.note.text)
										)
								)
							)
					)
				}
			})
		}
	})
}
