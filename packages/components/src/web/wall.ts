import './system.css'

import {
	Array,
	Cause,
	Effect,
	FiberSet,
	Function,
	Number,
	Option,
	Predicate,
	Redacted,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {accountNotice, failureToast, webComponents} from './components.ts'
import {IconButton} from './controls.ts'
import {Question} from './feedback.ts'
import {Icon} from './icon.ts'
import type {WebHost} from './page.ts'
import {Screen, Shell} from './shell.ts'

import {ACTION_FAILED, failureAlert} from '#src/shared/components.ts'
import type {Press, Selection} from '#src/shared/model.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {HOURS, Hour, Tile, TilePress, TileRemoval, Wall, planOf, plansOf, tileColor} from '#src/shared/wall.ts'
import type {Plan, WallScreenOptions} from '#src/shared/wall.ts'

// What a screen does with its wall; a card in T3 only shows it.
export type WallPresses = {
	readonly act: WallScreenOptions['act']
	readonly ask: Press
	readonly close: Press
	readonly open: Selection['select']
	// The opened tile's action under way.
	readonly running: boolean
}

function icon<M>(h: Html.H<M>, tile: Tile) {
	return Option.match(Tile.symbol(tile), {
		onNone: () => {
			const picture = Tile.picture(tile)
			return h.img
				.class('ui-wall-icon')
				.attrs({
					alt: '',
					'data-pixel': Option.exists(picture, Struct.get('pixel')) ? '' : undefined,
					src: Option.match(picture, {onNone: Function.constant('/apple-touch-icon.png'), onSome: Struct.get('source')})
				})
		},
		onSome: symbol => h.span.class('ui-wall-icon').attr('data-symbol', '').children(Icon(h, symbol))
	})
}

// The last 24 hours: a usual hour is a dot, a bigger one stretches, and one that stood out takes the colour of its trouble. Where a tile is too small for them all, each pair stands as one, at the greater of the two.
function day<M>(h: Html.H<M>, hours: Tile['hours']) {
	const reaches = Array.map(hours, hour => Hour.reach(hour))
	return h.div
		.class('ui-wall-day')
		.attr('aria-hidden', 'true')
		.children(
			...Array.map(hours, (hour, at) =>
				h.i
					.key(`${at}`)
					.attrs({
						'data-health': hour.health === 'fine' ? undefined : hour.health,
						'data-none': hour.much === 0 ? '' : undefined
					})
					.style({
						'--pair': `${Number.max(reaches[at] ?? 0, reaches[Number.decrement(at)] ?? 0)}`,
						'--reach': `${reaches[at] ?? 0}`
					})
			)
		)
}

// The one number, sized to its tile by how many figures it has, and its words.
function figure<M>(h: Html.H<M>, tile: {readonly figure: string; readonly words: string}) {
	return h.div
		.class('ui-wall-figure')
		.children(
			h.strong.style({'--figures': `${Number.max(2, String.length(tile.figure))}`}).children(tile.figure),
			h.span.children(tile.words)
		)
}

// A trouble in the place of a picture on another screen's tile, such as a save that is stuck: its own small picture, its number and its last 24 hours.
export function TroubleFace<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {readonly leads: boolean; readonly lost: Press; readonly picture?: string | undefined}
) {
	return h.div
		.class('ui-wall-tile')
		.attrs({'data-health': tile.health, 'data-lead': options.leads ? '' : undefined})
		.children(
			Predicate.isNotUndefined(options.picture) &&
				options.lost(
					h.img
						.key(options.picture)
						.class('ui-wall-icon')
						.attrs({alt: '', decoding: 'async', referrerpolicy: 'no-referrer', src: options.picture}),
					'error'
				),
			figure(h, tile),
			day(h, tile.hours)
		)
}

// The colour of its day, which on red is white, and of a symbol, whose square is dark in both schemes.
function inks(tile: Tile, app: string) {
	return Option.match(tileColor(tile, app), {
		onNone: () => ({}),
		onSome: ink => ({'--mark': ink.dark, '--tile': `light-dark(${ink.light}, ${ink.dark})`})
	})
}

// While a tile is open as a sheet, the page under its scrim takes no focus; the tiles it holds do. Its own tile stays marked once it closes, to shrink back above the rest.
function coverPage() {
	const opened = document.querySelector<HTMLElement>('[data-opened]')
	const covered = Predicate.isNotNull(opened) && getComputedStyle(opened).position === 'fixed'
	for (const under of document.querySelectorAll('main > header, [data-tile]:not([data-opened] *)')) {
		under.toggleAttribute('inert', covered)
	}
	if (Predicate.isNull(opened)) return
	for (const tile of document.querySelectorAll<HTMLElement>('[data-tile]')) {
		tile.toggleAttribute('data-front', tile.dataset['tile'] === opened.dataset['on'])
	}
}

// A menu or a sheet over the page takes its keys.
function isCovered() {
	return Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))
}

// Focus follows the tile as it opens and returns to it as it closes, once it is drawn again, or to the first where it is gone, unless another opened. Escape closes it and ⌘V pastes into it wherever the focus is, unless a menu or a sheet over it takes the key.
const HoldOpened = Mount.make('DeslopHoldOpened', {}, (node: HTMLElement) => {
	function close(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || isCovered()) return
		event.preventDefault()
		node.querySelector<HTMLElement>('[data-close]')?.click()
	}
	function paste(event: ClipboardEvent) {
		if (isCovered() || (event.target instanceof Node && node.contains(event.target))) return
		node.dispatchEvent(new ClipboardEvent('paste', {clipboardData: event.clipboardData}))
	}
	return Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				node.focus({preventScroll: true})
				coverPage()
				document.addEventListener('keydown', close)
				document.addEventListener('paste', paste)
				addEventListener('resize', coverPage)
			}),
			() => Effect.never,
			Effect.fnUntraced(function* () {
				document.removeEventListener('keydown', close)
				document.removeEventListener('paste', paste)
				removeEventListener('resize', coverPage)
				yield* Effect.yieldNow
				coverPage()
				// One that opened inside another gives it back to its own tile there, or to that one's once both are closed.
				const next = Predicate.isNull(document.querySelector('[data-opened]'))
					? (document.querySelector<HTMLElement>(
							`[data-tile="${node.dataset['opened']}"], [data-tile="${node.dataset['on']}"]`
						) ?? document.querySelector<HTMLElement>('[data-tile]'))
					: document.querySelector<HTMLElement>(`[data-opened] [data-tile="${node.dataset['opened']}"]`)
				next?.focus({preventScroll: true})
			})
		),
		Component.noop
	)
})

// A press on Paste reads the clipboard, which the browser allows only within the press, and pastes it as ⌘V would. One it keeps from the page pastes nothing.
const PasteOnPress = Mount.make('DeslopPasteOnPress', {}, (node: HTMLElement) =>
	Effect.gen(function* () {
		const run = yield* FiberSet.makeRuntime()
		const paste = pipe(
			Effect.tryPromise({catch: Cause.fail, try: () => navigator.clipboard.readText()}),
			Effect.option,
			Effect.map(text => {
				const clipboardData = new DataTransfer()
				clipboardData.setData('text/plain', Option.getOrElse(text, Function.constant('')))
				node.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, clipboardData}))
			})
		)
		node.addEventListener('click', () => {
			// The button is off while the paste is under way, so its tile keeps the focus.
			node.closest<HTMLElement>('[data-opened]')?.focus({preventScroll: true})
			run(paste)
		})
		return yield* Effect.never
	}).pipe(Effect.scoped, Effect.as(Component.noop))
)

// The opened tile's buttons: what it offers, and what ends for good, which beside another button is its symbol alone.
function openedActs<M>(h: Html.H<M>, tile: Tile, presses: WallPresses) {
	const act = Option.map(tile.action, action => {
		const button = h.button
			.class('ui-wall-action')
			.attrs({disabled: presses.running ? '' : undefined, type: 'button'})
			.children(action.label)
		return action.paste
			? button.onMount(PasteOnPress({}))
			: presses.act(button, 'click', () => Option.some(TilePress.make({action: action.id})))
	})
	const link = Option.map(tile.url, url =>
		h.a
			.class('ui-wall-action')
			.attrs({href: url, rel: 'noreferrer', target: '_blank'})
			.children('Open', Icon(h, 'arrow.up.right'))
	)
	const isAlone = Option.isNone(act) && Option.isNone(link)
	const acts = Array.getSomes([
		act,
		link,
		Option.map(tile.removal, removal => {
			const end = TileRemoval.act(removal)
			return presses
				.ask(h.button, 'click')
				.class('ui-wall-remove')
				.attrs({'aria-label': end.label, disabled: presses.running ? '' : undefined, type: 'button'})
				.children(isAlone ? end.label : Icon(h, end.symbol))
		})
	])
	return Array.isReadonlyArrayNonEmpty(acts) && h.div.class('ui-wall-acts').children(...acts)
}

// A name for its motion that CSS accepts, whatever its id holds.
function motionOf(tile: Tile) {
	return `tile-${String.replaceAll(tile.id, /[^\w-]/gu, '-')}`
}

// A tile to press, or only to read in a card.
function face<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {readonly app: string; readonly presses: Option.Option<WallPresses>}
) {
	return Option.match(options.presses, {
		onNone: () => h.div.key(tile.id).attr('role', 'img'),
		onSome: found => found.open(h.button.key(tile.id).attr('type', 'button'), 'click', tile.id)
	})
		.class('ui-wall-tile')
		.attrs({'aria-label': Tile.spoken(tile), 'data-health': tile.health, 'data-tile': tile.id})
		.style({...inks(tile, options.app), '--motion': motionOf(tile)})
}

// What an opened tile says: its number, why, and the one thing to do about it.
function openedBody<M>(h: Html.H<M>, tile: Tile, presses: Option.Option<WallPresses>) {
	return [
		figure(h, tile),
		...Option.toArray(Option.map(tile.cause, cause => h.p.class('ui-wall-cause').children(cause))),
		Array.isReadonlyArrayNonEmpty(tile.facts) &&
			h.dl.children(
				...Array.map(tile.facts, fact =>
					h.div.key(fact.label).children(h.dt.children(fact.label), h.dd.children(fact.value))
				)
			),
		day(h, tile.hours),
		// What happened in some of its hours, written under them.
		...Array.flatMap(tile.hours, (hour, at) =>
			Option.toArray(
				Option.map(hour.label, label =>
					h.p
						.key(`label:${at}`)
						.class('ui-wall-label')
						.attr('data-late', at < HOURS / 2 ? undefined : '')
						.style({'--along': `${(at < HOURS / 2 ? at : Number.increment(at)) / HOURS}`})
						.children(label)
				)
			)
		),
		...Array.flatMap(tile.measures, measure => [figure(h, measure), day(h, measure.hours)]),
		...Option.toArray(Option.map(presses, found => openedActs(h, tile, found)))
	]
}

// A tile opened, beside the rest where the wall is wide, else a sheet over its lower half. One that holds others opens into a grid of them, and each of those leads back to it.
function openedTile<M>(
	h: Html.H<M>,
	opened: {readonly on: Tile; readonly tile: Tile},
	options: {readonly app: string; readonly held: readonly Tile[]; readonly presses: Option.Option<WallPresses>}
) {
	const isGroup = Array.isReadonlyArrayNonEmpty(options.held)
	const section = h.section
		.key(`opened:${opened.tile.id}`)
		.class('ui-wall-opened')
		.attrs({
			'aria-label': opened.tile.name,
			'data-health': opened.tile.health,
			'data-on': opened.on.id,
			'data-opened': opened.tile.id,
			tabindex: '-1'
		})
		.style({...inks(opened.tile, options.app), '--motion': motionOf(opened.on)})
	const panel = Option.isSome(options.presses) ? section.onMount(HoldOpened({})) : section
	// What is pasted here, by its button or by ⌘V, goes to the action that takes it.
	return pipe(
		opened.tile.action,
		Option.filter(Struct.get('paste')),
		Option.zipWith(options.presses, (action, found) =>
			found.act(panel, 'paste', payload =>
				Option.map(Schema.decodeUnknownOption(Schema.Struct({text: Schema.String}))(payload), paste =>
					TilePress.make({action: action.id, pasted: Option.some(Redacted.make(paste.text))})
				)
			)
		),
		Option.getOrElse(() => panel)
	).children(
		h.header.children(
			...Option.toArray(
				Option.zipWith(options.presses, opened.tile.within, (found, holder) =>
					found.open(IconButton(h, {label: opened.on.name, symbol: 'chevron.left'}), 'click', holder)
				)
			),
			!isGroup && icon(h, opened.tile),
			h.h2.children(opened.tile.name),
			Option.getOrUndefined(
				Option.map(options.presses, found =>
					found.close(IconButton(h, {label: 'Close', symbol: 'xmark'}).attr('data-close', ''), 'click')
				)
			)
		),
		...(isGroup
			? [
					h.div
						.class('ui-wall-held')
						.children(
							...Array.map(options.held, held =>
								face(h, held, options).children(icon(h, held), h.span.children(held.name), day(h, held.hours))
							)
						)
				]
			: openedBody(h, opened.tile, options.presses))
	)
}

// What a tile shows on the wall: its icon, its number once it needs a look, and its day; one that holds others shows theirs.
function faceParts<M>(h: Html.H<M>, tile: Tile, options: {readonly app: string; readonly held: readonly Tile[]}) {
	if (Array.isReadonlyArrayEmpty(options.held)) {
		return [icon(h, tile), tile.health !== 'fine' && figure(h, tile), day(h, tile.hours)]
	}
	return [
		h.div.class('ui-wall-icons').children(
			...pipe(
				options.held,
				Array.take(12),
				Array.map(held => h.span.key(held.id).style(inks(held, options.app)).children(icon(h, held)))
			)
		)
	]
}

function sizes(name: string, plan: Plan) {
	return {
		[`--${name}-across`]: `${plan.lead.across}`,
		[`--${name}-columns`]: `${plan.columns}`,
		[`--${name}-down`]: `${plan.lead.down}`,
		[`--${name}-last`]: `${plan.last}`
	}
}

// A screen's wall of tiles, each an icon over its last 24 hours. What needs a look leads at the size its trouble asks for, and a tile opens in place.
export function WallView<M>(
	h: Html.H<M>,
	options: {
		// The app whose screen it is.
		readonly app: string
		readonly opened: Option.Option<string>
		readonly presses?: WallPresses | undefined
		readonly wall: Wall
	}
): View.Input<M> {
	const presses = Option.fromUndefinedOr(options.presses)
	const tiles = Wall.drawn(options.wall)
	const opened = Wall.opened(options.wall, options.opened)
	const plans = plansOf(options.wall, {opened: Option.isSome(opened)})
	const beside = Option.match(opened, {
		onNone: () => tiles,
		onSome: found => Array.filter(tiles, other => other !== found.on)
	})
	return h.div
		.key('wall')
		.class('ui-wall')
		.attr('data-health', Wall.health(options.wall))
		.attr('data-open', Option.isSome(opened) ? '' : undefined)
		.style({...sizes('narrow', plans.narrow), ...sizes('wide', plans.wide)})
		.children(
			...Option.toArray(
				Option.map(opened, found =>
					openedTile(h, found, {app: options.app, held: Wall.held(options.wall, found.tile.id), presses})
				)
			),
			// What lies under the sheet; a press on it closes the sheet.
			...Option.toArray(
				Option.zipWith(opened, presses, (_, found) =>
					found.close(h.div.key('scrim').class('ui-wall-scrim').attr('aria-hidden', 'true'), 'click')
				)
			),
			...Array.map(tiles, tile =>
				face(h, tile, {app: options.app, presses})
					.attrs({
						'data-dimmed': tile.dimmed ? '' : undefined,
						'data-last': pipe(tiles, Array.last, Option.contains(tile)) ? '' : undefined,
						'data-last-beside': pipe(beside, Array.last, Option.contains(tile)) ? '' : undefined,
						'data-lead': tile === tiles[0] && tile.health !== 'fine' ? '' : undefined,
						'data-shown': Option.exists(opened, found => found.on === tile) ? '' : undefined
					})
					.children(...faceParts(h, tile, {app: options.app, held: Wall.held(options.wall, tile.id)}))
			)
		)
}

// The wall before its first answer: as many quiet tiles as it will likely hold.
export function WallBones<M>(h: Html.H<M>, count: number) {
	const narrow = planOf(count, {health: 'fine', opened: false, wide: false})
	const wide = planOf(count, {health: 'fine', opened: false, wide: true})
	return h.div
		.key('wall')
		.class('ui-wall')
		.attrs({'aria-label': 'Loading', role: 'status'})
		.style({...sizes('narrow', narrow), ...sizes('wide', wide)})
		.children(
			...Array.makeBy(count, at =>
				h.div
					.key(`${at}`)
					.class('ui-wall-tile')
					.attrs({'data-last': at === Number.decrement(count) ? '' : undefined, 'data-waiting': ''})
			)
		)
}

// The whole page of an app that is a wall: its bar, the wall or what its read stands at, and why the last press did nothing.
export function WallPage(
	h: WebHost,
	options: {
		readonly app: string
		readonly name: string
		readonly screen: WallScreenOptions
		// About how many tiles it has, for the shapes before its first answer.
		readonly tiles: number
	}
): View.Content<never> {
	const screen = options.screen
	return Option.getOrElse(shellProblem(h, webComponents<never>(), screen), () =>
		Screen(h).children(
			Shell(h, {
				account: {...screen.accountSignOut, signIn: screen.authenticate},
				app: options.app,
				back: Option.none(),
				list: {
					content: () =>
						Option.getOrUndefined(
							Option.map(screen.wall, wall =>
								WallView(h, {
									app: options.app,
									opened: screen.opened,
									presses: {
										act: screen.act,
										ask: screen.ask,
										close: screen.selection.back,
										open: screen.selection.select,
										running: screen.running
									},
									wall
								})
							)
						),
					read: screen.read,
					title: options.name,
					waiting: () => WallBones(h, options.tiles)
				},
				name: options.name,
				notice: Option.getOrUndefined(screen.notice),
				retry: screen.retry,
				searchless: true
			}),
			...Option.toArray(
				Option.map(screen.failure, cause =>
					failureToast(h, failureAlert({cause, dismiss: screen.failureDismiss, title: ACTION_FAILED}))
				)
			),
			...Option.toArray(accountNotice(h, screen.accountSignOut)),
			Question(h, screen.question)
		)
	)
}
