import './system.css'

import {Effect, Option, Predicate, Stream, String} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './icon.ts'

import {brandMarks} from '#src/shared/marks.ts'
import type {MarkOptions} from '#src/shared/marks.ts'
import type {SymbolName} from '#src/shared/model.ts'

export type MarkTileOptions = MarkOptions & {
	// As large as a row's picture, to stand in the same column where an item has none.
	readonly large?: boolean | undefined
	// A picture that fills the square, such as a cover.
	readonly picture?: string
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
			'data-picture': Predicate.isNotUndefined(options.picture) ? '' : undefined
		})
		.children(
			Option.match(source, {
				onNone: () => Icon(h, options.symbol ?? 'app', options.large === true ? 20 : 14),
				onSome: src =>
					// A long list loads only the marks in view, as a picture does.
					h.img
						.key(src)
						.attrs({
							alt: '',
							'data-pixel': options.pixel === true ? '' : undefined,
							decoding: 'async',
							loading: 'lazy',
							referrerpolicy: 'no-referrer',
							src
						})
			})
		)
}

// A person's picture marks itself loaded, so their initial behind it steps aside and never shows through a transparent picture; one that could not load steps aside itself, so the initial shows. A picture that settled before it was watched counts too.
const ShowInitial = Mount.makeStream('ShowPersonInitial', {args: {}}, node => {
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

// A picture at the size it is given, such as a saved post's in a row, cropped to it.
export function Picture<M>(h: Html.H<M>, source: string, size: {readonly height: number; readonly width: number}) {
	return h.img
		.key(source)
		.class('ui-picture')
		.attrs({
			alt: '',
			decoding: 'async',
			height: String.String(size.height),
			loading: 'lazy',
			referrerpolicy: 'no-referrer',
			src: source,
			width: String.String(size.width)
		})
}
