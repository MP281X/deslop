import './system.css'

import {Array, Equal, MutableRef, Number, Option, Predicate, Queue, Schema, Stream} from 'effect'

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

// The slot under the pointer or the finger, or the one the keys moved a chart's slider to, and none once either leaves.
const HoverSlot = Mount.makeStream('DeslopHoverSlot', {args: {slots: Schema.Int}}, (node: HTMLElement, args) =>
	// The plot hears the pointer, so a chart whose slider lies over its readout still reads.
	Stream.changesWith(
		watch<Option.Option<number>>(out => {
			const plot = node.parentElement ?? node
			const pointer = MutableRef.make(Option.none<number>())
			// The slider's own slot, while the keyboard is on it.
			function slide(event: Event) {
				if (!(event.target instanceof HTMLInputElement) || !event.target.matches(':focus-visible')) return
				Queue.offerUnsafe(out, Number.parse(event.target.value))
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
				MutableRef.set(pointer, Option.some(event.clientX))
				read()
			}
			function leave() {
				MutableRef.set(pointer, Option.none())
				read()
			}
			// A fold or a resize moves the slots under a pointer that stands still.
			const resized = new ResizeObserver(read)
			resized.observe(node)
			plot.addEventListener('pointerdown', move)
			plot.addEventListener('pointermove', move)
			plot.addEventListener('pointerleave', leave)
			plot.addEventListener('pointercancel', leave)
			plot.addEventListener('input', slide)
			plot.addEventListener('focusout', leave)
			return () => {
				resized.disconnect()
				plot.removeEventListener('pointerdown', move)
				plot.removeEventListener('pointermove', move)
				plot.removeEventListener('pointerleave', leave)
				plot.removeEventListener('pointercancel', leave)
				plot.removeEventListener('input', slide)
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

// What a chart reads where the pointer or its slider stands, over its plot: a line through the slot, or a band behind a bar's, and a card that says it. `read` is asked only for that slot. It is for the eye alone: a screen reader has the chart's label, and slot by slot the slider of a chart that takes a `moment`.
export function Hover<M>(
	h: Html.H<M>,
	options: HoverOptions & {readonly band?: boolean | undefined; readonly slots: number}
) {
	return HoveredSlot(h, {
		// Other slots, such as another range's, start over: the one last read is not the same moment among them.
		key: `${options.key}:${options.slots}`,
		props: {slots: options.slots},
		view: hover => {
			const root = hover.root(h.div).class('ui-hover').attr('aria-hidden', 'true')
			return Option.match(hover.at, {
				onNone: () => root,
				onSome: slot => {
					const lines = options.read(slot)
					if (Array.isReadonlyArrayEmpty(lines)) return root
					return root.children(
						h.i
							.key('at')
							.attr('data-band', options.band === true ? '' : undefined)
							.style({'--at': `${slot / options.slots}`, '--width': `${1 / options.slots}`}),
						h.div
							.key('card')
							.class('ui-hover-card')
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
