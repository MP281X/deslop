import './layout.css'

import {
	Array,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'

import {DELETE} from '@deslop/components/components'
import {noneYetOf} from '@deslop/components/format'
import {MASONRY_BONES} from '@deslop/components/masonry'
import {GAP, packedPage, standOf} from '@deslop/components/packed'
import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Badge, IconButton, StepButton} from '@deslop/components/web/controls'
import {Empty, Question} from '@deslop/components/web/feedback'
import {hasModifier, keepReading, scrollerOf, watch} from '@deslop/components/web/layout'
import {Markdown} from '@deslop/components/web/markdown'
import {Hidden, IconLink, MediaImage, PictureButton, Viewer} from '@deslop/components/web/media'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import {rowOf} from '@deslop/components/web/split'
import {Mark} from '@deslop/components/web/status'
import {TileBones, Tiles, masonryLayout} from '@deslop/components/web/tiles'
import {Heading, textStyle} from '@deslop/components/web/type'

import type {StashScreen} from '#app.ts'

import {SAVES, kindPath, savePath, wallPicture} from './screen.ts'
import type {Save} from './screen.ts'

// How long after the viewer opens a second click still belongs to the double click that opened it.
const DOUBLE_CLICK_MS = 500
// The shape of most pictures, where its own is not known.
const USUAL_SHAPE = 0.75
const TURNS: Readonly<Record<string, number>> = {ArrowLeft: -1, ArrowRight: 1}

// Where the viewer stands: the slot that fills its strip, counted from 1.
function shown(strip: HTMLElement) {
	return strip.clientWidth <= 0 ? 1 : Number.increment(Number.round(strip.scrollLeft / strip.clientWidth, 0))
}

// Where a picture is drawn inside its own box, which it fills but for the black at two of its sides.
function drawn(image: HTMLImageElement) {
	const box = image.getBoundingClientRect()
	const scale = Number.min(box.width / image.naturalWidth, box.height / image.naturalHeight)
	const width = image.naturalWidth * scale
	const height = image.naturalHeight * scale
	return {height, left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width}
}

// The viewer also owns keys when the focused button has gone, but for those of a wide table with the focus, which scrolls sideways itself.
function belongsTo(dialog: HTMLElement, event: KeyboardEvent) {
	if (document.activeElement?.matches('[role="region"]') === true) return false
	return event.target === document.body || (event.target instanceof Node && dialog.contains(event.target))
}

function scrollsPage(event: KeyboardEvent, page: HTMLElement) {
	if (!Array.contains(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'], event.key)) return false
	if (!page.contains(document.activeElement)) page.focus({preventScroll: true})
	return true
}

function pictureIndex(frame: HTMLElement) {
	return Option.getOrElse(Number.parse(frame.dataset['placed'] ?? ''), Function.constant(0))
}

// Whether a press on a slide missed its picture.
function isBeside(target: Element, event: MouseEvent) {
	if (!(target instanceof HTMLImageElement) || target.naturalWidth === 0) return target.matches('[data-slide]')
	const box = drawn(target)
	return (
		Math.abs(event.clientX - box.left - box.width / 2) > box.width / 2 ||
		Math.abs(event.clientY - box.top - box.height / 2) > box.height / 2
	)
}

// A double tap or click zooms a picture to its own size around that spot, and back. One not there yet stays as it is.
function zoom(event: MouseEvent) {
	if (!(event.target instanceof HTMLImageElement)) return
	const slide = event.target.closest('[data-slide]')
	if (Predicate.isNull(slide) || event.target.naturalWidth === 0) return
	const box = drawn(event.target)
	const across = (event.clientX - box.left) / box.width
	const down = (event.clientY - box.top) / box.height
	slide.toggleAttribute('data-zoomed')
	slide.scrollTo({
		left: event.target.offsetLeft + across * event.target.offsetWidth - slide.clientWidth / 2,
		top: event.target.offsetTop + down * event.target.offsetHeight - slide.clientHeight / 2
	})
}

// A later turn can be the first request for a lazy image. Its own retries must not start another round.
function firstFailure(event: Event) {
	if (!(event.target instanceof HTMLImageElement)) return false
	event.target.toggleAttribute('hidden', true)
	return !event.target.hasAttribute('data-retried')
}

// One that came after all is in sight again; it is no reason to ask for the others.
function arrived(event: Event) {
	if (event.target instanceof HTMLImageElement) event.target.toggleAttribute('hidden', false)
	return false
}

// The stream can hide short restarts. Stop retrying missing files once it is healthy.
const everySecond = Stream.tick('1 second')
const attempts = Stream.take(everySecond, 4)

function retry(dialog: HTMLDialogElement) {
	for (const image of dialog.querySelectorAll('img')) {
		if (image.complete && image.naturalWidth === 0) {
			image.setAttribute('data-retried', '')
			// Out of sight until it is there, and a lazy one out of sight never loads.
			image.loading = 'eager'
			image.setAttribute('src', image.src)
		}
	}
}

// What stands on the page, in the order it is read: the facts, then each cell of what it says.
function cellsIn(sheet: HTMLElement) {
	return Array.fromIterable(sheet.querySelectorAll<HTMLElement>('[data-cell]'))
}

// Packs what the save says around its picture, again whenever the page's width, its words or their height change, before that is painted. What is read stays in sight.
const PackedPage = Mount.makeStream('PackedPage', {args: {}}, (sheet: HTMLElement) =>
	watch<never>(() => {
		const page = scrollerOf(sheet)
		const laid = MutableRef.make({draw: Function.constVoid, from: Array.empty<unknown>()})
		function lay() {
			const cells = cellsIn(sheet)
			const room = {height: page.clientHeight, width: page.clientWidth}
			if (room.width === 0) return
			const large = Option.fromNullOr(sheet.querySelector<HTMLElement>('[data-lead]'))
			const shape = Option.map(large, () =>
				Option.getOrElse(Number.parse(sheet.dataset['shape'] ?? ''), Function.constant(USUAL_SHAPE))
			)
			const stand = standOf(room, {cells: cells.length, shape})
			sheet.style.setProperty('--layout-column', `${stand.width}px`)
			sheet.style.setProperty('--layout-gap', `${GAP}px`)
			sheet.toggleAttribute('data-columns', stand.columns > 1)
			const sizes = Array.map(cells, cell => {
				cell.style.removeProperty('height')
				const row = cell.querySelector<HTMLElement>(':scope > [data-pictures]:last-child')?.offsetHeight ?? 0
				return {
					height: cell.offsetHeight,
					least: cell.offsetHeight - row / 4,
					most: cell.offsetHeight + row / 8,
					wide: cell.hasAttribute('data-wide')
				}
			})
			// While its words are on the way the picture waits as it will stand with many.
			const isWhole = Predicate.isNull(sheet.querySelector('[role="status"]'))
			const from = [room.height, room.width, isWhole, ...Array.map(sizes, Struct.get('height')), ...cells]
			const before = MutableRef.get(laid)
			if (from.length === before.from.length && Array.every(from, (part, at) => part === before.from[at])) {
				before.draw()
				return
			}
			const packed = packedPage(room, {cells: sizes, shape, whole: isWhole}, stand)
			const step = packed.stand.width + GAP
			// Fewer columns than there is room for stand in the middle.
			const start = Number.max(0, (room.width - GAP - packed.stand.columns * step) / 2)
			function draw() {
				Option.map(large, image => {
					image.style.setProperty('translate', `${start}px 0`)
					image.style.setProperty(
						'width',
						`${packed.stand.span * step + (packed.stand.span === packed.stand.columns ? GAP : 0)}px`
					)
					image.style.setProperty('height', `${packed.stand.height}px`)
				})
				Array.forEach(cells, (cell, at) => {
					cell.style.setProperty('height', `${packed.heights[at] ?? 0}px`)
					cell.style.setProperty(
						'translate',
						`${start + GAP + (packed.columns[at] ?? 0) * step}px ${packed.tops[at] ?? 0}px`
					)
				})
				sheet.style.setProperty('height', `${Number.max(packed.stand.height, packed.length)}px`)
			}
			MutableRef.set(laid, {draw, from})
			draw()
		}
		const sized = new ResizeObserver(lay)
		function heed() {
			lay()
			sized.disconnect()
			sized.observe(page)
			// What a cell holds, as its own height is the one it was given.
			for (const cell of cellsIn(sheet)) {
				for (const part of cell.children) sized.observe(part)
			}
		}
		heed()
		const byMiddle = Order.mapInput(Order.Number, (part: Element) => {
			const box = part.getBoundingClientRect()
			return Math.abs(box.top + box.height / 2 - page.getBoundingClientRect().top - page.clientHeight / 2)
		})
		// What is read now is the passage whose middle is nearest that of the screen.
		const reading = keepReading(page, () =>
			pipe(
				sheet.querySelectorAll('[data-cell] :is(h2, h3, p, pre, li, tr, [data-pictures])'),
				Array.fromIterable,
				Array.sort(byMiddle),
				Array.take(1)
			)
		)
		const changed = new MutationObserver(() => {
			heed()
			reading.restore()
		})
		changed.observe(sheet, {characterData: true, childList: true, subtree: true})
		return () => {
			sized.disconnect()
			changed.disconnect()
			reading.stop()
		}
	})
)

// A picture tapped on the page, or ← → there, opens whole over it. Then ← and → or its buttons turn to the next, a double tap or click zooms one to its full size and back, and Escape, ✕ or a click on the black around a picture leads back to the page.
const LightboxPlace = Mount.makeStream(
	'PhotoLightboxPlace',
	{args: {connected: Schema.Boolean, index: Schema.Int}},
	(dialog: HTMLDialogElement, initial, changes) =>
		watch<never>(() => {
			const content = dialog.querySelector<HTMLElement>('[data-page]')
			if (Predicate.isNull(content)) return Function.constVoid
			const page = content
			const openedAt = performance.now()
			// The picture it is headed for: where a tap, key or button sends it, and where a swipe settles, so a resize mid-turn lands on a whole picture.
			const aim = MutableRef.make(initial.index)
			// Its pictures may come while the save is open.
			function stage() {
				const over = dialog.querySelector<HTMLDialogElement>('[data-whole]')
				const strip = over?.querySelector<HTMLElement>('[data-strip]')
				return Predicate.isNullish(over) || Predicate.isNullish(strip) ? Option.none() : Option.some({over, strip})
			}
			// Whether a picture stood zoomed, which it then stops.
			function rest() {
				const zoomed = dialog.querySelector('[data-zoomed]')
				zoomed?.removeAttribute('data-zoomed')
				return Predicate.isNotNull(zoomed)
			}
			function settle(strip: HTMLElement, behavior: ScrollBehavior) {
				strip.scrollTo({behavior, left: MutableRef.get(aim) * strip.clientWidth})
			}
			// Where it stands among the pictures there now; the others stay out of reach of a screen reader.
			function mark() {
				const parts = Option.getOrUndefined(stage())
				if (Predicate.isUndefined(parts)) return
				const slides = Array.fromIterable(parts.strip.children)
				const at = Number.decrement(shown(parts.strip))
				const words = `${Number.increment(at)} of ${slides.length}`
				const place = parts.over.querySelector('[data-place]')
				// Nothing stands before the first picture or after the last.
				for (const button of parts.over.querySelectorAll<HTMLButtonElement>('[data-turn]')) {
					button.disabled = button.dataset['turn'] === '-1' ? at <= 0 : at >= Number.decrement(slides.length)
				}
				// Read out as it changes, so the same words are not written again.
				if (Predicate.isNotNull(place) && slides.length > 1 && place.textContent !== words) place.textContent = words
				Array.forEach(slides, (slide, index) => {
					if (index === at) slide.removeAttribute('aria-hidden')
					else slide.setAttribute('aria-hidden', 'true')
					// The neighbours load with the one shown, so a turn never waits on its picture.
					if (Math.abs(index - at) < 2) slide.querySelector('img')?.setAttribute('loading', 'eager')
				})
			}
			function open(at: number) {
				Option.map(stage(), parts => {
					MutableRef.set(aim, at)
					parts.over.showModal()
					settle(parts.strip, 'instant')
					mark()
				})
			}
			// A turn to the picture beside the one it is headed for: the slot itself, so a swipe, a key and a button move one way.
			function turn(step: number) {
				Option.map(stage(), parts => {
					const to = Number.clamp(MutableRef.get(aim) + step, {
						maximum: Number.decrement(parts.strip.children.length),
						minimum: 0
					})
					if (!parts.over.open) {
						open(to)
						return
					}
					const zoomed = rest()
					MutableRef.set(aim, to)
					settle(parts.strip, zoomed || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
				})
			}
			function settled(event: Event) {
				if (
					event.target instanceof HTMLElement &&
					event.target.matches('[data-strip]') &&
					event.target.clientWidth > 0
				) {
					MutableRef.set(aim, Number.decrement(shown(event.target)))
				}
			}
			// Also with the focus on nothing, as after a button that went.
			function keydown(event: KeyboardEvent) {
				if (!belongsTo(dialog, event)) return
				// Escape takes a zoomed picture back to its place first.
				if (event.key === 'Escape' && rest()) event.preventDefault()
				if (hasModifier(event) || event.shiftKey) return
				// What scrolls does so from the buttons at the foot too: the browser moves what has the focus.
				if (!Option.exists(stage(), parts => parts.over.open) && scrollsPage(event, page)) return
				const direction = Option.getOrUndefined(Record.get(TURNS, event.key))
				if (Predicate.isUndefined(direction)) return
				event.preventDefault()
				turn(direction)
			}
			function click(event: MouseEvent) {
				// The second click of a double one on its tile is none on the page.
				if (!(event.target instanceof Element) || (event.detail > 1 && event.timeStamp - openedAt < DOUBLE_CLICK_MS)) {
					return
				}
				const step = event.target.closest<HTMLElement>('[data-turn]')
				if (Predicate.isNotNull(step)) {
					turn(Option.getOrElse(Number.parse(step.dataset['turn'] ?? ''), Function.constant(0)))
					return
				}
				const placed = event.target.closest<HTMLElement>('[data-placed]')
				if (Predicate.isNotNull(placed)) {
					open(pictureIndex(placed))
					return
				}
				const isBack = Predicate.isNotNull(event.target.closest('[data-back]'))
				const isAround = Predicate.isNotNull(event.target.closest('[data-strip]')) && isBeside(event.target, event)
				if (isBack || isAround) {
					rest()
					Option.map(stage(), parts => {
						parts.over.close()
					})
				}
			}
			// A new size keeps the picture it was headed for, whole.
			const resized = new ResizeObserver(() => {
				Option.map(stage(), parts => {
					settle(parts.strip, 'instant')
				})
			})
			resized.observe(page)
			document.addEventListener('keydown', keydown)
			dialog.addEventListener('click', click)
			dialog.addEventListener('dblclick', zoom)
			dialog.addEventListener('scroll', mark, {capture: true, passive: true})
			dialog.addEventListener('scrollend', settled, {capture: true})
			return () => {
				// Its tile takes the focus once the viewer closes, so a keyboard carries on from it, also after a reload.
				requestAnimationFrame(() => {
					if (dialog.isConnected || document.activeElement !== document.body) return
					document.querySelector<HTMLElement>(rowOf(dialog))?.focus({preventScroll: true})
				})
				document.removeEventListener('keydown', keydown)
				dialog.removeEventListener('click', click)
				dialog.removeEventListener('dblclick', zoom)
				dialog.removeEventListener('scroll', mark, {capture: true})
				dialog.removeEventListener('scrollend', settled, {capture: true})
				resized.disconnect()
			}
		}).pipe(
			Stream.merge(Stream.switchMap(changes, state => (state.connected ? attempts : everySecond))),
			Stream.merge(
				Stream.fromEventListener<Event>(dialog, 'error', true).pipe(
					Stream.filter(firstFailure),
					Stream.switchMap(Function.constant(attempts))
				)
			),
			Stream.merge(Stream.filter(Stream.fromEventListener<Event>(dialog, 'load', true), arrived)),
			Stream.merge(Stream.fromEventListener(window, 'online')),
			Stream.tap(() => Effect.sync(() => retry(dialog))),
			Stream.drain
		)
)

const components = webComponents<never>()

// Its site's own icon, or the symbol of what it is.
function saveMark(h: WebHost, screen: StashScreen, save: Save, options: {readonly large: boolean}) {
	const icon = Option.filter(save.icon, key => !screen.isLost(key))
	return Mark(h, {
		large: options.large,
		...Option.match(icon, {
			onNone: () => ({symbol: save.mark.symbol}),
			onSome: picture => ({lost: (image, event) => screen.pictureFailed(image, event, picture), picture})
		})
	})
}

// Its picture small, as a tile draws it.
function pictureOf(screen: StashScreen, save: Save) {
	return pipe(
		save.picture,
		Option.filter(key => !screen.isLost(key)),
		Option.map(wallPicture)
	)
}

type OpenedSave = Option.Option.Value<StashScreen['opened']>

// Where it is from and since when, at the foot beside what it offers.
function origin(h: WebHost, screen: StashScreen, save: OpenedSave) {
	return h.p
		.class('app-lightbox-origin')
		.attrs(textStyle('secondary'))
		.children(
			saveMark(h, screen, save, {large: false}),
			Predicate.isNotUndefined(save.site) && Hidden(h).children(`${save.site}, `),
			h.span.children(save.origin)
		)
}

function facts(h: WebHost, save: OpenedSave) {
	return RowLink(h, Option.some(savePath(save)))
		.class('app-lightbox-facts')
		.attr('data-link', 'quiet')
		.attrs({'data-cell': '', draggable: 'false', tabindex: '-1'})
		.children(
			Heading(h, 'title').children(save.title),
			Option.getOrUndefined(Option.map(save.reason, reason => h.p.attrs(textStyle('highlight')).children(reason))),
			String.isNonEmpty(save.summary) && h.p.children(save.summary),
			Array.isReadonlyArrayNonEmpty(save.tags) &&
				h.ul
					.class('app-lightbox-tags')
					.attr('data-list', 'plain')
					.children(Array.map(save.tags, tag => Badge(h).key(tag).children(tag)))
		)
}

// Every picture whole, one at a time over the page: a swipe or ← → turns to the next, a double tap or click zooms in, and ✕, Escape or a click beside it leads back.
function whole(h: WebHost, screen: StashScreen, save: OpenedSave) {
	return Viewer(h, 'cinema')
		.attrs({'aria-label': save.title, 'data-whole': ''})
		.children(
			Hidden(h).attrs({'aria-live': 'polite', 'data-place': ''}),
			h.div
				.class('app-lightbox-strip')
				.attr('data-focus', 'silent')
				// ← and → turn it from anywhere, so it is no stop of its own.
				.attrs({'data-strip': '', tabindex: '-1'})
				.children(
					Array.map(save.pictures, src =>
						h.div
							.class('app-lightbox-slide')
							.attr('data-slide', '')
							.key(src)
							.children(
								saveMark(h, screen, save, {large: true}),
								MediaImage(h).attrs({alt: save.title, decoding: 'async', loading: 'lazy', src})
							)
					)
				),
			save.pictures.length > 1 &&
				h.div
					.class('app-lightbox-turns')
					.children(
						StepButton(h, {forward: false, label: 'Previous picture'}).attr('data-turn', '-1'),
						StepButton(h, {forward: true, label: 'Next picture'}).attr('data-turn', '1')
					),
			h.footer
				.class('app-lightbox-foot')
				.attr('data-action-bar', '')
				.children(IconButton(h, {label: 'Close picture', symbol: 'xmark'}).attr('data-back', ''))
		)
}

// A save opened over everything, on black: its picture large with what it is beside it, and what it says packed around and under them. What it offers and ✕ sit at its foot; Escape or ✕ closes it.
function Lightbox(h: WebHost, screen: StashScreen, save: OpenedSave, over: readonly View.Input<never>[]) {
	return screen.selection
		.back(
			Viewer(h, 'cinema')
				.modal(true)
				.attr('closedby', 'any')
				.on('cancel', Function.constUndefined, {preventDefault: 'always'})
				.onMount(LightboxPlace({connected: screen.canWrite, index: save.opens})),
			'cancel'
		)
		.attrs({'aria-label': save.title, 'data-app': 'stash', 'data-opened': savePath(save)})
		.children(
			h.div
				.class('app-lightbox-page')
				.attr('data-focus', 'silent')
				// It takes focus as the viewer opens, so ← and → turn at once and no ring lands on a button.
				.attrs({autofocus: '', 'data-page': '', tabindex: '-1'})
				.children(
					h.div
						.class('app-lightbox-sheet')
						.attr('data-shape', Option.getOrUndefined(Option.map(save.shape, shape => `${shape}`)))
						.onMount(PackedPage({}))
						.children(
							// The large picture a save opens on: its tile's copy at once, and the whole one over it.
							pipe(
								save.pictures,
								Array.get(save.opens),
								Option.map(src =>
									PictureButton(h)
										.class('app-lightbox-lead')
										.attrs({'aria-label': save.title, 'data-lead': '', 'data-placed': `${save.opens}`})
										.children(
											// Stands where a picture did not come.
											saveMark(h, screen, save, {large: true}),
											...Array.map(Option.toArray(pictureOf(screen, save)), small =>
												MediaImage(h).attrs({alt: '', 'data-small': '', src: small})
											),
											MediaImage(h).attrs({alt: '', decoding: 'async', src})
										)
								),
								Option.getOrUndefined
							),
							facts(h, save),
							Markdown(h, {
								lead: Option.liftPredicate(save.opens, () => Array.isReadonlyArrayNonEmpty(save.pictures)),
								picture: (placed, look) =>
									pipe(
										save.pictures,
										Array.get(placed.position),
										Option.map(key =>
											PictureButton(h)
												.attrs({'aria-label': placed.label, 'data-placed': `${placed.position}`})
												.children(
													MediaImage(h).attrs({
														alt: '',
														decoding: 'async',
														fetchpriority: 'low',
														loading: 'lazy',
														src: look.small ? wallPicture(key) : key
													})
												)
										),
										Option.getOrUndefined
									),
								pictures: save.pictures.length,
								read: save.read,
								retry: screen.retry,
								shapes: save.page.shapes,
								text: save.page.note
							})
						)
				),
			h.footer
				.class('app-lightbox-foot')
				.attr('data-action-bar', '')
				.children(
					origin(h, screen, save),
					[
						...Option.toArray(
							Option.map(save.retries, action =>
								screen
									.act(
										IconButton(h, {disabled: !screen.canWrite, label: 'Retry', symbol: 'arrow.clockwise'}).attr(
											'data-variant',
											'primary'
										),
										'click',
										action
									)
									.key('retry')
							)
						),
						...Option.toArray(
							Option.map(save.link, link =>
								IconLink(h, {href: link, label: 'Open post', symbol: 'arrow.up.right'}).key('open')
							)
						),
						...Option.toArray(
							Option.map(save.deletes, action =>
								screen
									.ask(
										IconButton(h, {danger: true, disabled: !screen.canWrite, label: DELETE.label, symbol: 'trash'}),
										'click',
										action
									)
									.key('delete')
							)
						)
					],
					screen.selection.back(IconButton(h, {label: 'Close', symbol: 'xmark'}), 'click')
				),
			Array.isReadonlyArrayNonEmpty(save.pictures) && whole(h, screen, save),
			...over
		)
}

function wall(h: WebHost, screen: StashScreen) {
	if (Array.isReadonlyArrayEmpty(screen.saves)) {
		return Empty(h, {
			cause: 'Drop a link anywhere on this page, or share a link or photo to Stash from your iPhone.',
			symbol: SAVES.symbol,
			title: noneYetOf('saves')
		})
	}
	return Tiles(h, {
		key: screen.kind,
		label: SAVES.label,
		layout: masonryLayout(Array.map(screen.saves, Struct.get('shape'))),
		opened: Option.map(screen.opened, Struct.get('id')),
		rows: screen.saves,
		tile: save => ({
			badge: Option.getOrUndefined(save.badge),
			href: savePath(save),
			label: save.spoken,
			// A picture that would not load stands aside until it is tried again.
			lost: (picture, event) =>
				screen.pictureFailed(picture, event, Option.getOrElse(save.picture, Function.constant(''))),
			mark: saveMark(h, screen, save, {large: true}),
			open: link => screen.selection.select(link, ROW_OPEN, save.id),
			src: pictureOf(screen, save),
			title: save.title
		}),
		words: save => [
			...Option.toArray(Option.map(save.badge, Struct.get('label'))),
			...(Option.isNone(pictureOf(screen, save)) ? [save.title] : [])
		]
	})
}

// The whole of Stash: a wall of what was saved, and the save opened over it.
export function Stash(h: WebHost, screen: StashScreen) {
	const toasts = [
		...Option.toArray(Option.map(screen.failure, failed => failureToast(h, failed))),
		...Option.toArray(accountNotice(h, screen.accountSignOut))
	]
	return Option.getOrElse(shellProblem(h, components, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: 'stash',
				list: {
					content: () => wall(h, screen),
					filters:
						Array.isReadonlyArrayNonEmpty(screen.kinds) &&
						TagRail(h, 'Tags').children(
							Array.map(screen.kinds, kind =>
								screen
									.choose(
										TagLink(h, {
											...Struct.pick(kind, ['label', 'symbol']),
											current: screen.kind === kind.id,
											href: kindPath(kind.id)
										}),
										ROW_OPEN,
										kind.id
									)
									.key(kind.id)
							)
						),
					read: screen.read,
					title: 'Stash',
					waiting: () => TileBones(h, masonryLayout(MASONRY_BONES))
				},
				// Remembers how far down each kind was.
				listKey: screen.kind,
				name: 'Stash',
				notice: Option.getOrUndefined(screen.notice),
				retry: screen.retry
			}),
			// A save opened: its pictures over everything with what it is, and at the foot its post, its delete and, while it is stuck, another try.
			...Option.toArray(Option.map(screen.opened, save => Lightbox(h, screen, save, toasts).key(save.id))),
			Question(h, screen.question),
			...(Option.isNone(screen.opened) ? toasts : [])
		)
	)
}
