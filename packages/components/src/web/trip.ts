import './system.css'

import {Array, Effect, Function, MutableRef, Number, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {IconButton} from './controls.ts'
import {Icon} from './icon.ts'
import {scrollerOf} from './layout.ts'
import {ROW_OPEN, RowLink} from './menu.ts'

import type {Press, SymbolName} from '#src/shared/model.ts'
import type {Tone} from '#src/shared/tokens.ts'

// The words of a tile: one figure as large as it fits, and what it counts or when it is.
export type RideFigureOptions = {readonly figure: string; readonly tone: Option.Option<Tone>; readonly words: string}

// How much of a tile above the list's first may still show.
const RIM = 44

// The open ride stands beside the list where the window is wide.
function isBeside(ride: HTMLElement) {
	return getComputedStyle(ride).position === 'absolute'
}

// Brings the open ride to the top, with a rim of what came before it. Beside the list it is always in view, so there the list starts at what comes after it.
function show(open: HTMLElement) {
	const top = isBeside(open) ? (open.nextElementSibling ?? open.previousElementSibling) : open
	top?.scrollIntoView({behavior: 'instant', block: 'start'})
}

// Keeps the open ride in view and the keyboard on it, and opens its menu by a right click.
const HoldOpenRide = Mount.make('DeslopHoldOpenRide', {}, (rides: HTMLElement) => {
	function opened() {
		return Option.fromNullishOr(rides.querySelector<HTMLElement>('[data-open]'))
	}
	const shown = MutableRef.make(opened())
	// How wide the window is, where the list last came to rest at the open ride, and the ride the person scrolled to since.
	const place = {rest: 0, width: innerWidth}
	const looked = MutableRef.make(Option.none<HTMLElement>())
	// How far down the list stood as a ride in it was pressed, for the way back, and whether that press is still to open it.
	const way = {left: Option.none<number>(), pressed: false}
	function press() {
		way.pressed = true
		way.left = Option.some(scrollerOf(rides.firstElementChild ?? rides).scrollTop)
	}
	function rest(open: HTMLElement) {
		show(open)
		place.rest = scrollerOf(rides.firstElementChild ?? rides).scrollTop
		MutableRef.set(looked, Option.none())
	}
	function scrolled(event: Event) {
		const pane = event.target
		if (!(pane instanceof HTMLElement) || place.width !== innerWidth) return
		const top = pane.getBoundingClientRect().top
		MutableRef.set(
			looked,
			pipe(
				Array.fromIterable(rides.children),
				Array.filter(ride => ride instanceof HTMLElement),
				Array.findFirst(ride => ride.getBoundingClientRect().bottom > top + RIM && !isBeside(ride)),
				Option.filter(() => Math.abs(pane.scrollTop - place.rest) > 1)
			)
		)
	}
	const changes = new MutationObserver(() => {
		const found = opened()
		const before = MutableRef.getAndSet(shown, found)
		if (Option.getOrUndefined(before) === Option.getOrUndefined(found)) return
		const tile = Option.flatMapNullishOr(before, closed =>
			rides.querySelector<HTMLElement>(`a[style*="${closed.style.getPropertyValue('--motion')}"]`)
		)
		Option.map(found, open => {
			rest(open)
			const pressed = way.pressed
			// Back, the list stands where it was left.
			if (!pressed) {
				Option.map(way.left, top => {
					scrollerOf(open).scrollTop = top
				})
				way.left = Option.none()
			}
			way.pressed = false
			// What had the focus is gone: it goes to the ride opened, or, back home, to the tile of the one that closed.
			if (Option.isNone(before) || document.activeElement !== document.body) return
			Option.getOrElse(
				pressed || rides.hasAttribute('data-leaves') ? Option.none() : tile,
				Function.constant(open)
			).focus({preventScroll: true})
		})
	})
	// Folded or widened, the window lays the rides out anew: it comes back to the ride looked at, else the open one.
	const folds = new ResizeObserver(() => {
		if (place.width === innerWidth) return
		place.width = innerWidth
		way.left = Option.none()
		pipe(
			MutableRef.get(looked),
			Option.filter(ride => ride.isConnected && !ride.hasAttribute('data-open')),
			Option.match({onNone: () => Option.map(opened(), rest), onSome: show})
		)
	})
	function menu(event: MouseEvent) {
		pipe(
			opened(),
			Option.filter(open => event.target instanceof Node && open.contains(event.target)),
			Option.flatMapNullishOr(open => open.querySelector<HTMLElement>('[popovertarget]')),
			Option.map(button => {
				event.preventDefault()
				button.click()
			})
		)
	}
	return Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				Option.map(MutableRef.get(shown), rest)
				changes.observe(rides, {childList: true, subtree: true})
				folds.observe(rides)
				rides.addEventListener(ROW_OPEN, press, {capture: true})
				rides.addEventListener('contextmenu', menu)
				rides.parentElement?.addEventListener('scroll', scrolled, {capture: true, passive: true})
			}),
			() => Effect.never,
			() =>
				Effect.sync(() => {
					changes.disconnect()
					folds.disconnect()
					rides.removeEventListener(ROW_OPEN, press, {capture: true})
					rides.removeEventListener('contextmenu', menu)
					rides.parentElement?.removeEventListener('scroll', scrolled, {capture: true})
				})
		),
		Component.noop
	)
})

// Every ride in the order it is travelled, the open one as large as the window allows and every other a tile. Where the window is wide the open one stands beside the rest.
export function Rides<M>(h: Html.H<M>) {
	return h.div.class('ui-rides').onMount(HoldOpenRide({}))
}

// The rides before their first answer: the open one over a row of tiles.
export function RidesBones<M>(h: Html.H<M>) {
	return h.div
		.class('ui-rides')
		.attrs({'aria-label': 'Loading', role: 'status'})
		.children(
			h.div.class('ui-ride').attrs({'data-open': '', 'data-waiting': ''}),
			...Array.makeBy(3, at => h.div.key(`${at}`).class('ui-ride').attr('data-waiting', ''))
		)
}

// The figure sizes itself by how many characters it has, and names its tone where the colour alone would tell it.
function figure<M>(h: Html.H<M>, options: RideFigureOptions, note = Option.none<string>()) {
	return h.p
		.class('ui-ride-figure')
		.attr('data-tone', Option.getOrUndefined(options.tone))
		.children(
			h.strong.style({'--figures': `${Number.max(2, String.length(options.figure))}`}).children(options.figure),
			h.span
				.attr('data-noted', Option.isSome(note) ? '' : undefined)
				.children(h.span.children(options.words), ...Option.toArray(Option.map(note, moved => h.span.children(moved))))
		)
}

// A ride as a tile: what runs, its day and where it goes. A press opens it where it stands.
export function RideTile<M>(
	h: Html.H<M>,
	options: RideFigureOptions & {
		readonly href: string
		readonly id: string
		readonly label: string
		// What moved, on a line of its own under where it goes.
		readonly note: Option.Option<string>
		readonly past: boolean
		readonly symbol: SymbolName
		readonly terms: string
	}
) {
	return RowLink(h, Option.some(options.href))
		.key(options.id)
		.class('ui-ride')
		.attrs({
			'aria-label': options.label,
			'data-past': options.past ? '' : undefined,
			'data-row-link': '',
			'data-terms': options.terms
		})
		.style({'--motion': `ride-${options.id}`})
		.children(Icon(h, options.symbol), figure(h, options, options.note))
}

// The open ride: the time left, where to board, its codes and where to sit.
export function OpenRide<M>(
	h: Html.H<M>,
	options: RideFigureOptions & {
		readonly coach: Option.Option<string>
		readonly codes: View.Input<M>
		readonly id: string
		readonly label: string
		// A later arrival, in the colour of what needs a look.
		readonly late: Option.Option<string>
		// Where it goes, when and from where, quiet under the time left.
		readonly line: Option.Option<string>
		// What it offers beyond what it shows.
		readonly menu: View.Input<M>
		readonly past: boolean
		// One only last seen there stands back.
		readonly post: Option.Option<{
			readonly label: string
			readonly seen: boolean
			readonly tone: Option.Option<Tone>
			readonly value: string
		}>
		readonly seat: Option.Option<string>
		readonly terms: string
	}
) {
	return h.article
		.key(`open:${options.id}`)
		.class('ui-ride')
		.attrs({
			'aria-current': 'true',
			'aria-label': options.label,
			'data-open': '',
			'data-past': options.past ? '' : undefined,
			'data-row-link': '',
			'data-terms': options.terms,
			tabindex: '-1'
		})
		.style({'--motion': `ride-${options.id}`})
		.children(
			h.header.children(
				figure(h, options),
				...Option.toArray(
					Option.map(options.post, post =>
						h.p
							.class('ui-ride-post')
							.attrs({'data-quiet': post.seen ? '' : undefined, 'data-tone': Option.getOrUndefined(post.tone)})
							.children(h.strong.children(post.value), h.span.children(post.label))
					)
				),
				...Option.toArray(Option.map(options.line, line => h.p.class('ui-ride-line').children(line))),
				...Option.toArray(
					Option.map(options.late, late => h.p.class('ui-ride-line').attr('data-late', '').children(late))
				)
			),
			options.codes,
			h.footer.children(
				h.span.children(Option.getOrElse(options.coach, Function.constant(''))),
				options.menu,
				h.span.children(Option.getOrElse(options.seat, Function.constant('')))
			)
		)
}

// The codes of the open ride, every one large enough to scan.
export function RideCodes<M>(h: Html.H<M>, options: {readonly count: number}) {
	return h.div.class('ui-codes').attr('data-several', options.count > 1 ? '' : undefined)
}

// A code on its own white, opening over the page for the scanner. Always white, so it scans in the dark as in the light.
export function CodeTile<M>(h: Html.H<M>, options: {readonly label: string; readonly src: Option.Option<string>}) {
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
			Option.match(options.src, {onNone: () => h.i, onSome: src => h.img.attrs({alt: '', draggable: 'false', src})})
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
