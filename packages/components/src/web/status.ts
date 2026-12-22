import './system.css'

import {Effect, Number, Option, Predicate, Schema, Stream, String} from 'effect'

import {Mount} from 'effect/ui'
import {Html, HtmlSubscription} from 'effect/ui/html'

import {Icon} from './icon.ts'

import type {Figure} from '#src/shared/format.ts'
import {brandMarks, type MarkOptions} from '#src/shared/marks.ts'
import type {Press, SymbolName} from '#src/shared/model.ts'
import {brandInk, type InkedBrand, type Tone, type WebMeterTone} from '#src/shared/tokens.ts'

// A state in words on a tint of its hue, after a small square mark, such as Healthy or Failed; with no tone it is a plain label, such as a tag.
export function Chip<M>(h: Html.H<M>, options: {readonly label: string; readonly tone?: Tone | undefined}) {
	return h.span
		.class('ui-chip')
		.attr('data-tone', options.tone)
		.children(h.span.attr('title', options.label).children(options.label))
}

// Offline, which no Retry answers; a stale read says so in its column's notice, with Retry. The live region stays in the tree so going offline is announced.
export const ReadStatus = Html.component({message: Schema.Boolean, model: Schema.Boolean, name: 'ReadStatus'}).make({
	init: () => navigator.onLine,
	subscriptions: () => [HtmlSubscription.onConnectivity((online: boolean) => online)],
	update: ($, online) => $.set(online),
	view: (h, online) =>
		h.span
			.attrs({'aria-label': 'Connection', role: 'status'})
			.children(
				online ? undefined : h.span.class('ui-chip').attr('data-tone', 'warning').children(h.span.children('Offline'))
			)
})

export type MeterOptions = {
	// A provider's share in its own colour, in place of a tone.
	readonly brand?: InkedBrand
	readonly label?: string
	// A ring in place of the bar, for a share of a capacity.
	readonly ring?: boolean
	// A bar across its whole line, such as how far along a train is.
	readonly span?: boolean
	readonly tone?: WebMeterTone | undefined
}

// A share of a whole: a 4 px bar, or a 16 px ring.
export function meter<M>(h: Html.H<M>, fraction: number, options: MeterOptions = {}) {
	const ratio = Number.clamp(fraction, {maximum: 1, minimum: 0})
	return h.span
		.class('ui-meter')
		.attrs({
			'aria-hidden': Predicate.isUndefined(options.label) ? 'true' : undefined,
			'aria-label': options.label,
			'data-ring': options.ring === true ? '' : undefined,
			'data-span': options.span === true ? '' : undefined,
			'data-tone': options.tone,
			role: Predicate.isUndefined(options.label) ? undefined : 'img'
		})
		.style({
			'--amount': `${ratio * 100}%`,
			color: Predicate.isUndefined(options.brand) ? undefined : brandInk(options.brand)
		})
}

// A number with its unit, so a column's digits end on one edge.
function figure<M>(h: Html.H<M>, value: Figure) {
	return h.span.children(value.prefix, value.value, !String.isEmpty(value.unit) && ` ${value.unit}`)
}

// A quantity drawn and said: its bar or ring, then its number.
export function quantity<M>(h: Html.H<M>, fraction: number, value: Figure, options: MeterOptions = {}) {
	return h.span.class('ui-quantity').children(meter(h, fraction, options), figure(h, value))
}

export type MarkTileOptions = MarkOptions & {
	// A picture that could not load answers here, so the caller can fall back to the item's logo or symbol.
	readonly failed?: Press | undefined
	// As large as a row's picture, to stand in the same column where an item has none.
	readonly large?: boolean | undefined
	// A white logo, such as X's, which needs a dark square in light mode.
	readonly pale?: boolean | undefined
	// A picture that fills the square, such as a cover.
	readonly picture?: string
	// A mark drawn without its square, such as a logo that is its own shape.
	readonly plain?: boolean
	// A shared symbol, when there is no logo.
	readonly symbol?: SymbolName
}

// An item's mark: its logo, its picture or its symbol in a 20 px square.
export function Mark<M>(h: Html.H<M>, options: MarkTileOptions) {
	const source = Option.fromUndefinedOr(
		Predicate.isUndefined(options.brand) ? (options.picture ?? options.source) : brandMarks[options.brand]
	)
	return h.span
		.class('ui-mark')
		.attrs({
			'aria-hidden': 'true',
			'data-large': options.large === true ? '' : undefined,
			'data-pale': options.pale === true ? '' : undefined,
			'data-picture': Predicate.isNotUndefined(options.picture) ? '' : undefined,
			'data-plain': options.plain === true ? '' : undefined
		})
		.children(
			Option.match(source, {
				onNone: () => Icon(h, options.symbol ?? 'app', options.large === true ? 20 : 14),
				onSome: src => {
					// A long list loads only the marks in view, as a picture does.
					const img = h.img
						.key(src)
						.attrs({
							alt: '',
							'data-pixel': options.pixel === true ? '' : undefined,
							decoding: 'async',
							loading: 'lazy',
							referrerpolicy: 'no-referrer',
							src
						})
					return Predicate.isUndefined(options.failed) ? img : options.failed(img, 'error')
				}
			})
		)
}

// A person's picture marks itself loaded, so their initial behind it steps aside and never shows through a transparent picture; one that could not load steps aside itself, so the initial shows. A picture that settled before it was watched counts too.
const ShowInitial = Mount.makeStream('ShowPersonInitial', {args: {}}, (node: unknown) => {
	if (!(node instanceof HTMLImageElement)) throw new TypeError('A person’s picture needs an image element')
	const image = node
	if (image.complete) image.setAttribute(image.naturalWidth > 0 ? 'data-loaded' : 'hidden', '')
	return Stream.fromEventListener(image, 'load').pipe(
		Stream.tap(() => Effect.sync(() => image.setAttribute('data-loaded', ''))),
		Stream.merge(
			Stream.tap(Stream.fromEventListener(image, 'error'), () => Effect.sync(() => image.setAttribute('hidden', '')))
		),
		Stream.drain
	)
})

// A person's mark: their picture in a circle over their initial, which shows where they have none, while it loads or when it fails.
export function Avatar<M>(h: Html.H<M>, options: {readonly initial: string; readonly url: Option.Option<string>}) {
	return h.span
		.class('ui-mark')
		.attrs({'aria-hidden': 'true', 'data-person': '', 'data-picture': Option.isSome(options.url) ? '' : undefined})
		.children(
			h.span.class('ui-initial').children(options.initial),
			Option.getOrUndefined(
				Option.map(options.url, url =>
					h.img.key(url).onMount(ShowInitial({})).attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
				)
			)
		)
}

// A picture at the size it is given, such as a chapter's cover; without one, at its own shape no wider than its column and no taller than 320 px, such as a saved post's picture.
export function Picture<M>(
	h: Html.H<M>,
	source: string,
	options: {
		readonly alt?: string | undefined
		readonly size?: {readonly height: number; readonly width: number} | undefined
	} = {}
) {
	return h.img
		.key(source)
		.class('ui-picture')
		.attrs({
			alt: options.alt ?? '',
			decoding: 'async',
			height: Predicate.isUndefined(options.size) ? undefined : String.String(options.size.height),
			loading: 'lazy',
			referrerpolicy: 'no-referrer',
			src: source,
			width: Predicate.isUndefined(options.size) ? undefined : String.String(options.size.width)
		})
}
