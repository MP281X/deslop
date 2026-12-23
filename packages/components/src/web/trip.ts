import './system.css'

import {Array, Effect, Function, MutableRef, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Told} from './answer.ts'
import type {ToldOptions} from './answer.ts'
import {Button, IconButton} from './controls.ts'
import {Icon} from './icon.ts'
import {scrollerOf, watch} from './layout.ts'
import {RowLink} from './menu.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'

// A clock as it stands now, in the ink of what moved it.
export type ClockOptions = {readonly tone: Option.Option<Tone>; readonly value: string}

// Where to board; last seen there at `seenAt` when nobody can say it still holds.
export type StandOptions = ClockOptions & {readonly label: string; readonly seenAt: Option.Option<string>}

export type RailState = typeof RailState.Type
// What a part of the line stands for: the ride whose ticket is wanted now, or any other.
export const RailState = Schema.Literals(['now', 'ride'])

export type RailNode = typeof RailNode.Type
export const RailNode = Schema.Literals(['end', 'start'])

// One ride as the line and its ticket name it.
export type RideOptions = {
	readonly cells: readonly {readonly label: string; readonly value: string}[]
	readonly coach: Option.Option<string>
	readonly departs: ClockOptions
	readonly duration: string
	readonly facts: string
	readonly failed: Option.Option<string>
	readonly number: string
	readonly post: Option.Option<StandOptions>
	readonly seat: Option.Option<string>
	readonly symbol: SymbolName
}

// A trip whose stops just appeared moves the line only as far as its first ride needs, so one in view moves nothing.
function reveal(line: HTMLElement, changes: readonly MutationRecord[]) {
	const trip = line.querySelector('[data-shown]:not([data-leads])')
	const from = trip?.querySelector('[data-node="start"]')?.parentElement
	if (!Array.some(changes, change => Array.contains([...change.addedNodes], from))) return
	trip?.querySelector('[data-node="end"]')?.scrollIntoView({block: 'nearest'})
	from?.scrollIntoView({block: 'nearest'})
}

// Opens the line at the trip on show, with what came before it above, and keeps a trip opened at its edge in view.
const OpensAtShown = Mount.make('OpenTripLine', {}, (line: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				line.querySelector('[data-shown]')?.scrollIntoView({behavior: 'instant', block: 'start'})
				const opens = new MutationObserver(changes => reveal(line, changes))
				opens.observe(line, {childList: true, subtree: true})
				return opens
			}),
			() => Effect.never,
			opens => Effect.sync(() => opens.disconnect())
		),
		Component.noop
	)
)

// How much of today's trip must show to count as in sight: a row's height.
const IN_SIGHT = 40

// Shows its button only while today's trip is out of sight. A press brings the trip back to the top, on show, and focus with it.
const LeadsToToday = Mount.makeStream('TripLineToday', {args: {}}, (node: unknown) =>
	watch<never>(() => {
		if (!(node instanceof HTMLElement) || Predicate.isNull(node.parentElement)) {
			throw new TypeError('The way to today needs its line')
		}
		const button = node
		const line = node.parentElement
		function today() {
			return Option.fromNullishOr(line.querySelector<HTMLElement>('[data-today]'))
		}
		const sight = new IntersectionObserver(
			entries => {
				button.toggleAttribute(
					'data-away',
					!pipe(entries, Array.takeRight(1), Array.some(Struct.get('isIntersecting')))
				)
			},
			{root: scrollerOf(line), rootMargin: `-${IN_SIGHT}px 0px`}
		)
		const followed = MutableRef.make(Option.none<HTMLElement>())
		// Another trip becomes today's as time passes or trips come and go, and one that lost its first ride is drawn anew.
		function follow() {
			const found = today()
			if (Option.getOrUndefined(found) === Option.getOrUndefined(MutableRef.get(followed))) return
			MutableRef.set(followed, found)
			sight.disconnect()
			button.removeAttribute('data-away')
			Option.map(found, trip => sight.observe(trip))
		}
		function press() {
			Option.map(today(), trip => {
				trip.scrollIntoView({
					behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
					block: 'start'
				})
				trip.focus({preventScroll: true})
				// Another trip on show gives way, so the tickets beside the line are today's.
				if (!trip.hasAttribute('data-shown')) trip.querySelector<HTMLElement>('a[data-row-link]')?.click()
			})
		}
		const moved = new MutationObserver(follow)
		moved.observe(line, {attributeFilter: ['data-today'], childList: true, subtree: true})
		button.addEventListener('click', press)
		follow()
		return () => {
			sight.disconnect()
			moved.disconnect()
			button.removeEventListener('click', press)
		}
	})
)

// Every trip on one vertical line, and the tickets of the one on show beside it where both fit. The tickets come first for the keyboard, ahead of every later trip.
export function Line<M>(h: Html.H<M>, options: {readonly tickets: View.Input<M>; readonly trips: View.Input<M>}) {
	return h.div
		.class('ui-line')
		.onMount(OpensAtShown({}))
		.children(
			h.aside.class('ui-tickets').attr('aria-label', 'Tickets').children(options.tickets),
			h.div.children(options.trips),
			Button(h).class('ui-line-today').onMount(LeadsToToday({})).children('Today')
		)
}

// One trip of the line: a row, and its stops and rides while it stands open.
export function LineTrip<M>(
	h: Html.H<M>,
	options: {
		readonly key: string
		readonly leads: boolean
		readonly past: boolean
		readonly shown: boolean
		// Where today falls on the line.
		readonly today: boolean
	}
) {
	return h.section
		.key(options.key)
		.class('ui-line-trip')
		.attrs({
			'data-leads': options.leads ? '' : undefined,
			'data-past': options.past ? '' : undefined,
			'data-shown': options.shown ? '' : undefined,
			'data-today': options.today ? '' : undefined,
			// The way back to today leaves focus on it.
			tabindex: options.today ? '-1' : undefined
		})
}

// The line beside a row: solid along a ride, with a ring where one starts or ends.
function rail<M>(h: Html.H<M>, options: {readonly node?: RailNode; readonly state?: RailState} = {}) {
	return h.i
		.class('ui-line-rail')
		.attrs({'aria-hidden': 'true', 'data-node': options.node, 'data-rail': options.state})
		.children(Predicate.isNotUndefined(options.node) && h.span)
}

// A clock whose colour alone would tell it runs late.
function clock<M>(h: Html.H<M>, time: ClockOptions) {
	return h.time
		.attr('data-tone', Option.getOrUndefined(time.tone))
		.children(time.value, Option.contains(time.tone, 'warning') && h.span.class('ui-hidden').children(' late'))
}

// What leads the line: the time left, large, under what it counts to. While another trip is on show a press brings its tickets back.
export function LineLead<M>(
	h: Html.H<M>,
	lead: ClockOptions & {readonly href: Option.Option<string>; readonly label: string}
) {
	return RowLink(h, lead.href)
		.class('ui-line-lead')
		.attr('data-row-link', Option.isSome(lead.href) ? '' : undefined)
		.children(h.p.children(lead.label), h.h1.attr('data-tone', Option.getOrUndefined(lead.tone)).children(lead.value))
}

// A trip as one row: its date, its ends and when it leaves. A press opens it where it stands, and folds it again.
export function LineRow<M>(
	h: Html.H<M>,
	options: {
		readonly alert: Option.Option<{readonly state: Tone}>
		readonly date: string
		readonly href: string
		readonly label: string
		readonly open: boolean
		readonly shown: boolean
		readonly symbol: SymbolName
		readonly time: string
		readonly title: string
	}
) {
	return RowLink(h, Option.some(options.href))
		.key('row')
		.class('ui-line-row')
		.attrs({
			'aria-current': options.shown ? 'true' : undefined,
			'aria-expanded': options.open ? 'true' : 'false',
			'aria-label': options.label,
			'data-row-link': ''
		})
		.children(
			h.span.children(options.date),
			rail(h),
			h.b.children(Icon(h, options.symbol), h.span.children(options.title)),
			// Its first stop says it while it stands open.
			!options.open &&
				h.time
					.attr('data-tone', Option.getOrUndefined(Option.map(options.alert, Struct.get('state'))))
					.children(options.time)
		)
}

// A station a ride leaves from or ends at, with where to board it.
export function LineStop<M>(
	h: Html.H<M>,
	options: {
		readonly name: string
		readonly past: boolean
		readonly post: Option.Option<StandOptions>
		readonly rail: RailState
		readonly starts: boolean
		readonly time: ClockOptions
	}
) {
	return h.div
		.class('ui-line-stop')
		.attr('data-past', options.past ? '' : undefined)
		.children(
			clock(h, options.time),
			rail(h, {node: options.starts ? 'start' : 'end', state: options.rail}),
			h.b.children(options.name),
			...Option.toArray(
				Option.map(options.post, post =>
					h.span
						.class('ui-line-post')
						.attrs({'data-quiet': Option.isSome(post.seenAt) ? '' : undefined, title: post.label})
						.children(
							h.span.class('ui-hidden').children(`${post.label} `),
							h.b.attr('data-tone', Option.getOrUndefined(post.tone)).children(post.value),
							...Option.toArray(Option.map(post.seenAt, at => h.small.children(`at ${at}`)))
						)
				)
			)
		)
}

// The ride between two stops: how long, what runs, where to sit, and its codes where no ticket stands beside the line.
export function LineRide<M>(
	h: Html.H<M>,
	options: {
		readonly codes?: View.Input<M>
		readonly controls?: View.Input<M>
		readonly past: boolean
		readonly rail: RailState
		readonly ride: RideOptions
	}
) {
	const places = Array.getSomes([
		Option.map(options.ride.coach, value => ({label: 'Coach', value})),
		Option.map(options.ride.seat, value => ({label: 'Seat', value}))
	])
	return h.div
		.class('ui-line-ride')
		.attr('data-past', options.past ? '' : undefined)
		.children(
			h.span.class('ui-line-span').children(options.ride.duration),
			rail(h, {state: options.rail}),
			h.div
				.class('ui-line-about')
				.children(
					h.p.children(
						Icon(h, options.ride.symbol),
						h.span.children(options.ride.number),
						...Option.toArray(
							Option.map(options.ride.failed, text => h.span.attr('data-tone', 'error').children(text))
						),
						options.controls
					),
					Array.isReadonlyArrayNonEmpty(places) &&
						h.dl.children(
							Array.map(places, place =>
								h.div.key(place.label).children(h.dt.children(place.label), h.dd.children(place.value))
							)
						),
					String.isNonEmpty(options.ride.facts) && h.p.children(options.ride.facts)
				),
			Predicate.isNotUndefined(options.codes) && h.div.class('ui-line-codes').children(options.codes)
		)
}

// The time to change between two rides, in the ink of a change that is tight or no longer works.
export function LineChange<M>(h: Html.H<M>, change: ToldOptions) {
	return h.div.class('ui-line-change').children(rail(h), Told(h, change))
}

// A ride's ticket on its own white: where to board and sit, its codes, and what they are for.
export function Ticket<M>(h: Html.H<M>, options: {readonly codes: View.Input<M>; readonly ride: RideOptions}) {
	return h.article
		.class('ui-ticket')
		.attr('aria-label', options.ride.number)
		.children(
			h.dl.children(
				Array.map(options.ride.cells, cell =>
					h.div
						.key(cell.label)
						.children(
							h.dt.children(cell.label),
							h.dd.attr('data-long', cell.value.length > 4 ? '' : undefined).children(cell.value)
						)
				)
			),
			h.div.class('ui-ticket-codes').children(options.codes),
			h.footer.children(
				h.b.children(options.ride.number),
				h.b.children(Option.getOrElse(options.ride.failed, () => options.ride.departs.value))
			)
		)
}

// The codes of one ride.
export function CodeRow<M>(h: Html.H<M>, options: {readonly count: number}) {
	return h.div.class('ui-codes').attr('data-several', options.count > 1 ? '' : undefined)
}

// A code on its own white, opening over the page for the scanner; beside others its seat stands under it. Always white, so it scans in the dark as in the light.
export function CodeTile<M>(
	h: Html.H<M>,
	options: {readonly label: string; readonly mark?: string | undefined; readonly src: Option.Option<string>}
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
			Predicate.isNotUndefined(options.mark) && h.b.children(options.mark)
		)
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
