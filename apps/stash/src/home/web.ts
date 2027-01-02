import './layout.css'

import {
	Array,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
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
import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Badge, IconButton, StepButton} from '@deslop/components/web/controls'
import {Empty, Question} from '@deslop/components/web/feedback'
import {hasModifier, watch} from '@deslop/components/web/layout'
import {Markdown} from '@deslop/components/web/markdown'
import {Hidden, IconLink, MediaImage, PictureButton, Thumbnail, Viewer} from '@deslop/components/web/media'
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

// The viewer also owns keys when the focused button has gone.
function belongsTo(dialog: HTMLElement, event: KeyboardEvent) {
	return event.target === document.body || (event.target instanceof Node && dialog.contains(event.target))
}

function scrollsPage(event: KeyboardEvent, page: HTMLElement) {
	if (!Array.contains(['ArrowDown', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp'], event.key)) return false
	if (!page.contains(document.activeElement)) page.focus({preventScroll: true})
	return true
}

function pictureIndex(frame: HTMLElement) {
	return Option.getOrElse(Number.parse(frame.dataset['frame'] ?? frame.dataset['placed'] ?? ''), Function.constant(0))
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
	const whole = slide?.querySelector<HTMLImageElement>('img:not([data-small])')
	if (Predicate.isNullish(slide) || Predicate.isNullish(whole) || whole.naturalWidth === 0) return
	const box = drawn(event.target)
	const across = (event.clientX - box.left) / box.width
	const down = (event.clientY - box.top) / box.height
	slide.toggleAttribute('data-zoomed')
	slide.scrollTo({
		left: whole.offsetLeft + across * whole.offsetWidth - slide.clientWidth / 2,
		top: whole.offsetTop + down * whole.offsetHeight - slide.clientHeight / 2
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

// The viewer opens on the picture tapped; ← and →, its buttons or a tap on a small picture turn the pictures, a double tap or click zooms one to its full size over the page and back, and a click on the black around a picture closes it as Escape does.
const LightboxPlace = Mount.makeStream(
	'PhotoLightboxPlace',
	{args: {connected: Schema.Boolean, index: Schema.Int}},
	(dialog: HTMLDialogElement, initial, changes) =>
		watch<never>(() => {
			const found = dialog.querySelector<HTMLElement>('[data-strip]')
			const place = dialog.querySelector<HTMLElement>('[data-place]')
			const content = dialog.querySelector<HTMLElement>('[data-page]')
			if (Predicate.isNull(found) || Predicate.isNull(content)) return Function.constVoid
			const page = content
			// Every handler below turns this strip, found once as the viewer opens.
			const strip = found
			const openedAt = performance.now()
			// The page takes the shape of the picture it opens on, which its tile has mostly drawn already, and keeps it, so that no other picture moves the page.
			function fit() {
				const small = strip.querySelector<HTMLImageElement>('img[data-small]')
				if (Predicate.isNull(small) || String.isNonEmpty(dialog.style.getPropertyValue('--layout-shape'))) return
				for (const image of document.images) {
					if (image.src === small.src && image.naturalHeight > 0) {
						const shape = image.naturalWidth / image.naturalHeight
						dialog.style.setProperty('--layout-shape', `${Number.clamp(shape, {maximum: 2.2, minimum: 0.46})}`)
						dialog.toggleAttribute('data-wide', shape > 1.2)
						return
					}
				}
				small.addEventListener('load', fit, {once: true})
			}
			fit()
			// The picture it is headed for: where a key or button sends it, and where a swipe settles, so a resize mid-turn lands on a whole picture.
			const aim = MutableRef.make(initial.index)
			// Whether a picture stood zoomed over the page, which it then stops.
			function rest() {
				const zoomed = strip.querySelector('[data-zoomed]')
				zoomed?.removeAttribute('data-zoomed')
				return Predicate.isNotNull(zoomed)
			}
			function settle(behavior: ScrollBehavior) {
				strip.scrollTo({behavior, left: MutableRef.get(aim) * strip.clientWidth})
			}
			// A turn to the picture beside the one it is headed for: the slot itself, so a swipe, a key and a button move one way.
			function turn(step: number) {
				if (strip.clientWidth <= 0) return
				const zoomed = rest()
				MutableRef.set(
					aim,
					Number.clamp(MutableRef.get(aim) + step, {maximum: Number.decrement(strip.children.length), minimum: 0})
				)
				settle(zoomed || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
			}
			function settled() {
				MutableRef.set(aim, Number.decrement(shown(strip)))
			}
			const marked = MutableRef.make('')
			// Where it stands among the pictures there now; the others stay out of reach of a screen reader.
			function mark() {
				const slides = Array.fromIterable(strip.children)
				const at = Number.decrement(shown(strip))
				const words = `${Number.increment(at)} of ${slides.length}`
				if (words === MutableRef.get(marked)) return
				MutableRef.set(marked, words)
				// Nothing stands before the first picture or after the last. A button that goes quiet under the keyboard hands its focus to the page, where the arrows still turn.
				for (const button of dialog.querySelectorAll<HTMLButtonElement>('[data-turn]')) {
					const ends = button.dataset['turn'] === '-1' ? at <= 0 : at >= Number.decrement(slides.length)
					if (ends && button === document.activeElement) page.focus({preventScroll: true})
					button.disabled = ends
				}
				// Read out as it changes, so the same words are not written again.
				if (Predicate.isNotNull(place) && slides.length > 1 && place.textContent !== words) place.textContent = words
				Array.forEach(slides, (slide, index) => {
					if (index === at) slide.removeAttribute('aria-hidden')
					else slide.setAttribute('aria-hidden', 'true')
				})
				// The small pictures are one stop for Tab, at the one shown, which the keyboard's focus follows.
				const small = Array.fromIterable(dialog.querySelectorAll<HTMLElement>('[data-frame]'))
				const within = Array.some(small, frame => frame === document.activeElement)
				Array.forEach(small, (frame, index) => {
					frame.setAttribute('tabindex', index === at ? '0' : '-1')
					if (index === at) frame.setAttribute('aria-current', 'true')
					else frame.removeAttribute('aria-current')
					if (index === at && within) frame.focus({preventScroll: true})
				})
			}
			// Also with the focus on nothing, as after a button that went.
			function keydown(event: KeyboardEvent) {
				if (!belongsTo(dialog, event)) return
				// Escape takes a zoomed picture back to its place first.
				if (event.key === 'Escape' && rest()) event.preventDefault()
				if (hasModifier(event) || event.shiftKey) return
				// What scrolls does so from the buttons at the foot too: the browser moves what has the focus.
				if (scrollsPage(event, page)) return
				const direction = Option.getOrUndefined(Record.get(TURNS, event.key))
				if (Predicate.isUndefined(direction)) return
				// A wide table with the focus scrolls sideways itself.
				if (document.activeElement?.matches('[role="region"]') === true) return
				event.preventDefault()
				turn(direction)
			}
			function click(event: MouseEvent) {
				if (!(event.target instanceof Element)) return
				const step = event.target.closest<HTMLElement>('[data-turn]')
				if (Predicate.isNotNull(step)) {
					turn(Option.getOrElse(Number.parse(step.dataset['turn'] ?? ''), Function.constant(0)))
					return
				}
				const frame = event.target.closest<HTMLElement>('[data-frame], [data-placed]')
				if (Predicate.isNotNull(frame)) {
					// It shows large at once, in sight also where the page had scrolled past it.
					MutableRef.set(aim, pictureIndex(frame))
					settle('instant')
					strip.scrollIntoView({behavior: 'instant', block: 'nearest'})
					return
				}
				// The black around a picture closes the viewer, as Escape does; the page's controls do their own work.
				if (event.timeStamp - openedAt < DOUBLE_CLICK_MS) return
				if (event.target === strip || (strip.contains(event.target) && isBeside(event.target, event))) {
					dialog.dispatchEvent(new Event('cancel', {cancelable: true}))
				}
			}
			function doubleClick(event: MouseEvent) {
				if (event.timeStamp - openedAt >= DOUBLE_CLICK_MS) zoom(event)
			}
			document.addEventListener('keydown', keydown)
			dialog.addEventListener('click', click)
			dialog.addEventListener('dblclick', doubleClick)
			strip.addEventListener('scroll', mark, {passive: true})
			strip.addEventListener('scrollend', settled)
			// A window resized mid-turn keeps the picture it was headed for, whole.
			const resized = new ResizeObserver(() => settle('instant'))
			resized.observe(strip)
			// Pictures that land after it opens, or anew at other addresses, take their place in the count and out of a screen reader's reach.
			const arrivals = new MutationObserver(() => {
				fit()
				MutableRef.set(marked, '')
				mark()
			})
			arrivals.observe(strip, {childList: true})
			// It opens on the picture tapped, already in place, never sliding there.
			const frame = requestAnimationFrame(() => {
				settle('instant')
				mark()
			})
			return () => {
				cancelAnimationFrame(frame)
				// Its tile takes the focus once the viewer closes, so a keyboard carries on from it, also after a reload.
				requestAnimationFrame(() => {
					if (dialog.isConnected || document.activeElement !== document.body) return
					document.querySelector<HTMLElement>(rowOf(dialog))?.focus({preventScroll: true})
				})
				document.removeEventListener('keydown', keydown)
				dialog.removeEventListener('click', click)
				dialog.removeEventListener('dblclick', doubleClick)
				strip.removeEventListener('scroll', mark)
				strip.removeEventListener('scrollend', settled)
				resized.disconnect()
				arrivals.disconnect()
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
function saveMark(
	h: WebHost,
	screen: {readonly isLost: StashScreen['isLost']; readonly pictureFailed: StashScreen['pictureFailed']},
	save: Save,
	options: {readonly large: boolean}
) {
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
function pictureOf(screen: Pick<StashScreen, 'isLost'>, save: Save) {
	return pipe(
		save.picture,
		Option.filter(key => !screen.isLost(key)),
		Option.map(wallPicture)
	)
}

type OpenedSave = Option.Option.Value<StashScreen['opened']>

function facts(h: WebHost, screen: StashScreen, save: OpenedSave) {
	return RowLink(h, Option.some(savePath(save)))
		.class('app-lightbox-facts')
		.attr('data-link', 'quiet')
		.attrs({draggable: 'false', tabindex: '-1'})
		.children(
			h.p
				.class('app-lightbox-origin')
				.children(
					saveMark(h, screen, save, {large: false}),
					Predicate.isNotUndefined(save.site) && Hidden(h).children(`${save.site}, `),
					h.span.children(save.origin)
				),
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

// Every picture small, the shown one marked.
function frames(h: WebHost, save: Save) {
	return h.div
		.class('app-lightbox-frames')
		.attr('data-many', save.pictures.length > 12 ? '' : undefined)
		.children(
			Array.map(save.pictures, (picture, at) =>
				Thumbnail(h, {label: `Picture ${Number.increment(at)} of ${save.pictures.length}`, src: wallPicture(picture)})
					.attr('data-frame', `${at}`)
					.key(picture)
			)
		)
}

// A save opened over everything: black, its pictures one at a time at their whole shape, a swipe or ← → turning to the next and a pinch zooming in, and beside or under them what it is, what it says, and every picture small with the shown one marked. What it offers and ✕ sit at its foot; Escape, ✕ or a click on the black around a picture closes it.
function Lightbox(h: WebHost, screen: StashScreen, save: OpenedSave, over: readonly View.Input<never>[]) {
	const small = pictureOf(screen, save)
	const href = savePath(save)
	const several = save.pictures.length > 1
	return screen.selection
		.back(
			Viewer(h, 'cinema')
				.modal(true)
				.attr('closedby', 'any')
				.on('cancel', Function.constUndefined, {preventDefault: 'always'})
				.onMount(LightboxPlace({connected: screen.canWrite, index: save.opens})),
			'cancel'
		)
		.attrs({'aria-label': save.title, 'data-app': 'stash', 'data-opened': href})
		.children(
			h.div
				.class('app-lightbox-page')
				.attr('data-divided', Array.isReadonlyArrayNonEmpty(save.pictures) ? 'landscape' : undefined)
				.attr('data-focus', 'silent')
				// It takes focus as the viewer opens, so ← and → turn at once and no ring lands on a button.
				.attrs({autofocus: '', 'data-page': '', tabindex: '-1'})
				.children(
					h.div.class('app-lightbox-picture').children(
						Hidden(h).attrs({'aria-live': 'polite', 'data-place': ''}),
						h.div
							.class('app-lightbox-strip')
							.attrs({'data-focus': 'silent', 'data-surface': 'canvas'})
							// ← and → turn it from anywhere, so it is no stop of its own.
							.attrs({'data-strip': '', tabindex: '-1'})
							.children(
								Array.map(save.pictures, (src, at) =>
									RowLink(h, Option.some(href))
										.class('app-lightbox-slide')
										.attr('data-link', 'picture')
										.attrs({'data-slide': '', draggable: 'false', tabindex: '-1'})
										.key(src)

										.children(
											// Stands where a picture did not come.
											saveMark(h, screen, save, {large: true}),
											at === save.opens &&
												Array.map(Option.toArray(small), picture =>
													MediaImage(h).attrs({alt: save.title, 'data-small': '', draggable: 'false', src: picture})
												),
											MediaImage(h).attrs({
												// Without a word of its own, one that never comes leaves the small one alone.
												alt: at === save.opens && Option.isSome(small) ? '' : save.title,
												decoding: 'async',
												draggable: 'false',
												// The neighbours load with the one shown, so a turn never waits on its picture.
												loading: Math.abs(at - save.opens) <= 1 ? 'eager' : 'lazy',
												src
											})
										)
								)
							),
						several &&
							h.div
								.class('app-lightbox-turns')
								.children(
									StepButton(h, {forward: false, label: 'Previous picture'}).attr('data-turn', '-1'),
									StepButton(h, {forward: true, label: 'Next picture'}).attr('data-turn', '1')
								)
					),
					facts(h, screen, save),
					h.div.class('app-lightbox-words').children(
						Markdown(h, {
							picture: (picture, placed) =>
								pipe(
									save.pictures,
									Array.get(picture.position),
									Option.map(key =>
										PictureButton(h)
											.attrs({
												'aria-label': picture.label,
												'data-placed': `${picture.position}`,
												'data-small': placed.small ? '' : undefined
											})
											.style({
												'--layout-shape': `${pipe(save.page.shapes, Record.get(`${picture.position}`), Option.getOrElse(Function.constant(1)))}`
											})
											.children(
												MediaImage(h).attrs({
													alt: '',
													fetchpriority: 'low',
													loading: 'lazy',
													src: placed.small ? wallPicture(key) : key
												})
											)
									),
									Option.getOrUndefined
								),
							read: save.read,
							retry: screen.retry,
							text: save.page.note
						}),
						several && frames(h, save)
					)
				),
			h.footer
				.class('app-lightbox-foot')
				.attr('data-action-bar', '')
				.children(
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
			...over
		)
}

const wallLayoutOf = Function.memoize((saves: readonly Save[]) => masonryLayout(Array.map(saves, Struct.get('shape'))))

function wallTiles(h: WebHost, saves: readonly Save[], surface: StashScreen['wall'], opened: string) {
	const look = {isLost: (key: string) => Array.contains(surface.lost, key), pictureFailed: surface.pictureFailed}
	return Tiles(h, {
		key: surface.kind,
		label: SAVES.label,
		layout: wallLayoutOf(saves),
		opened: Option.liftPredicate(opened, String.isNonEmpty),
		rows: saves,
		tile: save => ({
			badge: Option.getOrUndefined(save.badge),
			href: savePath(save),
			label: save.spoken,
			// A picture that would not load stands aside until it is tried again.
			lost: (pic, event) => surface.pictureFailed(pic, event, Option.getOrElse(save.picture, Function.constant(''))),
			mark: saveMark(h, look, save, {large: true}),
			open: link => surface.open(link, ROW_OPEN, save.id),
			src: pictureOf(look, save),
			title: save.title
		}),
		words: save => [
			...Option.toArray(Option.map(save.badge, Struct.get('label'))),
			...(Option.isNone(pictureOf(look, save)) ? [save.title] : [])
		]
	})
}

function wall(h: WebHost, screen: StashScreen) {
	if (Array.isReadonlyArrayEmpty(screen.saves)) {
		return Empty(h, {
			cause: 'Drop a link anywhere on this page, or share a link or photo to Stash from your iPhone.',
			symbol: SAVES.symbol,
			title: noneYetOf('saves')
		})
	}
	return h.lazy(
		wallTiles,
		screen.saves,
		screen.wall,
		pipe(screen.opened, Option.map(Struct.get('id')), Option.getOrElse(Function.constant('')))
	)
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
