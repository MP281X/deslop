import './system.css'

import {Array, Function, Number, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Moved, Told} from './answer.ts'
import type {MovedOptions, ToldOptions} from './answer.ts'
import {IconButton} from './controls.ts'
import {Icon} from './icon.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'

// Where to stand for a leg; `quiet` for one only last seen there, which nobody can say still holds.
export type PostOptions = MovedOptions & {readonly quiet: boolean}

// One ride of a journey: how long it is beside the others, when it leaves and arrives, and what stands at its start.
export type RideOptions = {
	readonly arrives: MovedOptions
	readonly departs: MovedOptions
	readonly from: ToldOptions
	readonly key: string
	readonly weight: number
}

// A journey to scale: a bar per ride as long as the ride, its times over it and its start under it, the end of the last at the right edge.
export function Journey<M>(
	h: Html.H<M>,
	options: {readonly end: string; readonly label: string; readonly rides: readonly RideOptions[]}
) {
	const last = Number.decrement(options.rides.length)
	return h.div
		.class('ui-journey')
		.attrs({'aria-label': options.label, role: 'img'})
		.style({
			'--rides': pipe(
				options.rides,
				Array.map(ride => `minmax(128px, ${Number.max(1, ride.weight)}fr)`),
				Array.join(' ')
			)
		})
		.children(
			Array.map(options.rides, (ride, index) =>
				h.div
					.key(ride.key)
					.children(
						h.p.children(h.span.children(Moved(h, ride.departs)), h.span.children(Moved(h, ride.arrives))),
						h.i.attr('data-tone', Option.getOrUndefined(ride.departs.tone)),
						h.p.children(Told(h, ride.from), index === last && h.span.children(options.end))
					)
			)
		)
}

// A trip's legs, side by side where they fit.
export function TripLegs<M>(h: Html.H<M>) {
	return h.div.class('ui-trip-legs')
}

// One leg of a trip: its service and places, where to stand at its end, and what it is boarded with under them.
export function TripLeg<M>(
	h: Html.H<M>,
	options: {
		// What follows its first line, such as its codes.
		readonly body?: View.Input<M>
		readonly controls?: View.Input<M>
		readonly dimmed?: boolean | undefined
		readonly key: string
		readonly label: string
		readonly places: string
		readonly post: Option.Option<PostOptions>
		readonly symbol: SymbolName
		readonly title: string
	}
) {
	return h.section
		.key(options.key)
		.class('ui-trip-leg')
		.attrs({'aria-label': options.label, 'data-dimmed': options.dimmed === true ? '' : undefined})
		.children(
			h.header.children(
				Icon(h, options.symbol),
				h.h2.children(options.title),
				h.span.class('ui-trip-places').children(options.places),
				...Option.toArray(
					Option.map(options.post, post =>
						h.span
							.class('ui-trip-post')
							.attr('data-quiet', post.quiet ? '' : undefined)
							// Struck first, as a board moves it: `7 Platform 9`.
							.children(Array.reverse(Moved(h, post)))
					)
				),
				options.controls
			),
			options.body
		)
}

// Every traveller's code side by side.
export function CodeRow<M>(h: Html.H<M>) {
	return h.div.class('ui-codes')
}

// A code on its own white, its seat and name under it, opening over the page for the scanner. Always white, so it scans in the dark as in the light.
export function CodeTile<M>(
	h: Html.H<M>,
	options: {readonly label: string; readonly name: string; readonly seat: string; readonly src: Option.Option<string>}
) {
	return h.button
		.class('ui-code')
		.attrs({
			'aria-busy': Option.isNone(options.src) ? 'true' : undefined,
			'aria-haspopup': 'dialog',
			'aria-label': options.label,
			disabled: Option.isNone(options.src) ? '' : undefined,
			type: 'button'
		})
		.children(
			Option.match(options.src, {onNone: () => h.i, onSome: src => h.img.attrs({alt: '', draggable: 'false', src})}),
			h.span.children(h.b.children(options.seat), h.span.children(options.name))
		)
}

// A traveller's place where the ticket has no code to show.
export function SeatTile<M>(h: Html.H<M>, options: {readonly name: string; readonly seat: string}) {
	return h.p.class('ui-seat').children(h.b.children(options.seat), h.span.children(options.name))
}

// A ticket or a code over the whole page, closed by its button or Escape.
export function TicketViewer<M>(
	h: Html.H<M>,
	label: string,
	dismiss: Press,
	options: {readonly caption?: View.Input<M>; readonly code?: boolean} = {}
) {
	return dismiss(
		h.dialog.modal(true).attr('aria-label', label).on('cancel', Function.constUndefined, {preventDefault: 'always'}),
		'cancel'
	)
		.class('ui-ticket-viewer')
		.attr('data-code', options.code === true ? '' : undefined)
		.children(
			dismiss(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click'),
			Predicate.isNotUndefined(options.caption) && h.p.children(options.caption)
		)
}
