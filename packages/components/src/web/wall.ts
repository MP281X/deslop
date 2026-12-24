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
	Record,
	Redacted,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {DateTime} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {AnswerLead} from './answer.ts'
import {TagLink, TagRail} from './article.ts'
import {accountNotice, failureToast, webComponents} from './components.ts'
import {Button, IconButton, LinkButton} from './controls.ts'
import {BlockLabel, Facts} from './detail.ts'
import {Empty, Question} from './feedback.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import type {WebHost} from './page.ts'
import {Graph, rowParts} from './row.ts'
import type {StepOptions} from './row.ts'
import {Screen, Shell} from './shell.ts'
import {Opened, OpenedHead, Split} from './split.ts'
import {Mark} from './status.ts'

import {failureAlert} from '#src/shared/components.ts'
import {dayOf, inZone, isSameDay, noneOf} from '#src/shared/format.ts'
import {appMarks} from '#src/shared/marks.ts'
import type {Press, Selection} from '#src/shared/model.ts'
import {WallRange} from '#src/shared/range.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {Hour, Tile, TileMark, TilePress, TileRemoval, Wall, tileColor} from '#src/shared/wall.ts'
import type {Health, Timeline, WallScreenOptions} from '#src/shared/wall.ts'

// How high an hour's usual stands over one with nothing in it.
const USUAL = 0.25

// What a screen does with its wall; a card in a chat only shows it.
export type WallPresses = {
	readonly act: WallScreenOptions['act']
	readonly ask: WallScreenOptions['ask']
	readonly close: Press
	readonly open: Selection['select']
	// The opened tile's action under way.
	readonly running: boolean
}

const icons: Record.ReadonlyRecord<string, string> = appMarks

export const TONES = {broken: 'error', fine: undefined, odd: 'warning'} as const satisfies Record<Health, unknown>

// An app's own icon by its name in the catalog, as a mark.
export function appIcon(app: string) {
	return pipe(icons, Record.get(app), Option.match({onNone: () => ({}), onSome: source => ({pixel: true, source})}))
}

// What stands for a tile: its app's icon, a logo, or a symbol.
export function TileIcon<M>(h: Html.H<M>, tile: Tile) {
	return Mark(
		h,
		Option.match(tile.mark, {
			onNone: () => appIcon(tile.id),
			onSome: TileMark.match({
				Brand: Struct.pick(['brand']),
				Logo: Struct.pick(['source']),
				Symbol: Struct.pick(['symbol'])
			})
		})
	)
}

// The last 24 hours: at the foot with nothing in them, a step over it as usual, higher the further past that, and in its colour where something stood out.
function daySteps(hours: readonly Hour[]) {
	return Array.map(hours, hour => ({
		reach: Option.some(USUAL * Number.min(1, hour.much) + (1 - USUAL) * Hour.reach(hour)),
		tone: TONES[hour.health]
	}))
}

// One of its numbers over the range asked for, in the colour of what is wrong since that began.
function rangeSteps(tile: Tile, timeline: Timeline, steps: readonly Option.Option<number>[]) {
	return Array.map(steps, (step, at) => ({
		reach: Option.map(step, hundredths => hundredths / 100),
		tone: Option.exists(timeline.troubled, from => at >= from) ? TONES[tile.health] : undefined
	}))
}

// A moment as short as it can be told: the time today, the day before that.
function momentOf(at: DateTime.Utc, now: DateTime.Utc) {
	return isSameDay(at, now) ? inZone(at, 'minute') : dayOf(at, now)
}

function standing(tile: Tile) {
	return `${tile.figure} ${tile.words}`
}

// What its row ends with.
function endOf(tile: Tile) {
	return pipe(
		tile.brief,
		Option.filter(() => tile.health === 'fine'),
		Option.getOrElse(() => standing(tile))
	)
}

function tileRow<M>(h: Html.H<M>, tile: Tile) {
	const steps = Option.match(tile.timeline, {
		onNone: () => daySteps(tile.hours),
		onSome: timeline => rangeSteps(tile, timeline, timeline.charts[0]?.steps ?? [])
	})
	return rowParts(h, {
		end: endOf(tile),
		endTone: TONES[tile.health],
		graph: Array.isReadonlyArrayNonEmpty(steps) && Graph(h, steps),
		lead: TileIcon(h, tile),
		title: tile.name
	})
}

// A wall's tiles as rows, what needs a look first.
function rowsOf(wall: Wall) {
	const found = Array.groupBy(Wall.drawn(wall), Struct.get('health'))
	return [...(found.broken ?? []), ...(found.odd ?? []), ...(found.fine ?? [])]
}

// The colour a tile's line is drawn in while it is open: its app's, deep enough to read as a thin line on white.
function ink(tile: Tile, app: string) {
	return Option.match(tileColor(tile, app), {
		onNone: () => ({}),
		onSome: found => ({'--tile': `light-dark(color-mix(in srgb, ${found.light}, var(--ink) 25%), ${found.dark})`})
	})
}

// The rows of a list, each a link to its tile opened.
function links<M>(
	h: Html.H<M>,
	tiles: readonly Tile[],
	options: {
		readonly app: string
		// Whether what is shown was opened, or is only the first of the list.
		readonly chosen: boolean
		readonly open: Selection['select']
		readonly shown: Option.Option<Tile>
	}
) {
	return Array.map(tiles, tile =>
		options
			.open(RowLink(h, Option.some(Tile.address(tile.id))), ROW_OPEN, tile.id)
			.key(tile.id)
			.class('ui-row')
			.attrs({
				'aria-current': options.chosen && Option.contains(options.shown, tile) ? 'true' : undefined,
				'aria-label': `${tile.health === 'fine' && !tile.dimmed ? `${tile.name}, fine` : tile.name}, ${endOf(tile)}`,
				'data-dimmed': tile.dimmed ? '' : undefined,
				'data-row-link': '',
				'data-shown': !options.chosen && Option.contains(options.shown, tile) ? '' : undefined
			})
			.style(ink(tile, options.app))
			.children(...tileRow(h, tile))
	)
}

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

// One step back from an opened tile: to the one that holds it, or to the list.
function leaveOf(tile: Tile, presses: WallPresses) {
	return ((control, event) =>
		Option.match(tile.within, {
			onNone: () => presses.close(control, event),
			onSome: holder => presses.open(control, event, holder)
		})) satisfies Press
}

// The opened tile's buttons: what it offers, where it leads, and what ends for good.
function openedActs<M>(h: Html.H<M>, tile: Tile, presses: WallPresses) {
	const acts = Array.getSomes([
		Option.map(tile.action, action => {
			const button = Button(h, {disabled: presses.running, variant: 'primary'}).children(action.label)
			return action.paste
				? button.onMount(PasteOnPress({}))
				: presses.act(button, 'click', () => Option.some(TilePress.make({action: action.id})), Option.some(tile.id))
		}),
		Option.map(tile.url, href =>
			LinkButton(h, {external: true, href}).children(`Open ${tile.name}`, Icon(h, 'arrow.up.right'))
		),
		Option.map(tile.removal, removal => {
			const end = TileRemoval.act(removal)
			return presses
				.ask(Button(h, {disabled: presses.running, variant: 'danger'}), 'click', tile.id)
				.children(Icon(h, end.symbol), end.label)
		})
	])
	return Array.isReadonlyArrayNonEmpty(acts) && h.div.class('ui-opened-acts').children(...acts)
}

function peakText(peak: string) {
	return `peak ${peak}`
}

// One of its numbers over time, from one moment to another, what happened in between written under it.
function chart<M>(
	h: Html.H<M>,
	options: {
		readonly from: string
		readonly label: string
		readonly marks: Timeline['marks']
		readonly steps: readonly StepOptions[]
		readonly to: string
		readonly trailing?: string | undefined
	}
) {
	return h.section
		.key(options.label)
		.class('ui-chart')
		.children(
			BlockLabel(h, Struct.pick(options, ['label', 'trailing'])),
			Graph(h, options.steps),
			h.div.class('ui-chart-foot').children(
				h.span.children(options.from),
				...Array.map(options.marks, mark =>
					h.span
						.key(`mark:${mark.at}`)
						.style({'--along': `${(mark.at + 0.5) / options.steps.length}`})
						.children(mark.label)
				),
				h.span.children(options.to)
			)
		)
}

// An end of the range asked for: its time, after its day once the ends fall on two.
function endIn(timeline: Timeline, at: DateTime.Utc) {
	const time = inZone(at, 'minute')
	return isSameDay(timeline.from, timeline.to) ? time : `${dayOf(at, timeline.to)} ${time}`
}

// What an opened tile says: how it stands, why, its numbers over time, its facts, and the one thing to do about it.
function openedParts<M>(h: Html.H<M>, tile: Tile, presses: Option.Option<WallPresses>) {
	return [
		...Option.toArray(Option.map(tile.cause, cause => h.p.class('ui-opened-cause').children(cause))),
		...Array.flatMap(Option.toArray(tile.timeline), timeline =>
			Array.map(timeline.charts, found =>
				chart(h, {
					from: endIn(timeline, timeline.from),
					label: found.label,
					marks: timeline.marks,
					steps: rangeSteps(tile, timeline, found.steps),
					to: endIn(timeline, timeline.to),
					trailing: peakText(found.peak)
				})
			)
		),
		Array.isReadonlyArrayNonEmpty(tile.hours) &&
			chart(h, {
				from: '24 h ago',
				label: Option.match(tile.counted, {onNone: Function.constant('Last 24 hours'), onSome: Struct.get('label')}),
				marks: Array.flatMap(tile.hours, (hour, at) => Option.toArray(Option.map(hour.label, label => ({at, label})))),
				steps: daySteps(tile.hours),
				to: 'Now',
				trailing: pipe(tile.counted, Option.flatMap(Struct.get('peak')), Option.map(peakText), Option.getOrUndefined)
			}),
		Array.isReadonlyArrayNonEmpty(tile.facts) && Facts(h, 'facts', tile.facts),
		...Option.toArray(Option.map(presses, found => openedActs(h, tile, found)))
	]
}

function openedHead<M>(h: Html.H<M>, tile: Tile, back: View.Input<M>) {
	return OpenedHead(h, {
		back,
		end: pipe(
			tile.timeline,
			Option.flatMap(timeline => Option.map(timeline.up, at => `up since ${momentOf(at, timeline.to)}`)),
			Option.getOrElse(() => standing(tile))
		),
		endTone: TONES[tile.health],
		lead: TileIcon(h, tile),
		title: tile.name
	})
}

// A tile opened beside the list, or over it on a phone. One that holds others opens into a list of them, and each of those leads back to it.
function openedTile<M>(
	h: Html.H<M>,
	opened: {readonly on: Tile; readonly tile: Tile},
	options: {
		readonly app: string
		readonly chosen: boolean
		readonly held: readonly Tile[]
		readonly name: string
		readonly presses: WallPresses
	}
) {
	const back = IconButton(h, {
		label: Option.isSome(opened.tile.within) ? opened.on.name : options.name,
		symbol: 'chevron.left'
	}).attr('data-back', '')
	const section = Opened(h, {
		chosen: options.chosen,
		href: Tile.address(opened.tile.id),
		label: opened.tile.name,
		within: Option.isSome(opened.tile.within)
	}).style(ink(opened.tile, options.app))
	// What is pasted here, by its button or by ⌘V, goes to the action that takes it.
	return pipe(
		opened.tile.action,
		Option.filter(Struct.get('paste')),
		Option.map(action =>
			options.presses.act(
				section,
				'paste',
				payload =>
					Option.map(Schema.decodeUnknownOption(Schema.Struct({text: Schema.String}))(payload), paste =>
						TilePress.make({action: action.id, pasted: Option.some(Redacted.make(paste.text))})
					),
				Option.some(opened.tile.id)
			)
		),
		Option.getOrElse(() => section)
	).children(
		openedHead(h, opened.tile, leaveOf(opened.tile, options.presses)(back, 'click')),
		...(Array.isReadonlyArrayNonEmpty(options.held)
			? [
					h.div
						.class('ui-opened-held ui-rows')
						.children(
							...links(h, options.held, {
								app: options.app,
								chosen: false,
								open: options.presses.open,
								shown: Option.none()
							})
						)
				]
			: openedParts(h, opened.tile, Option.some(options.presses)))
	)
}

// A screen as a list of what it watches, what needs a look first, beside the one that is open, or the first while none is. On a phone the list fills the page and the open one lies over it.
export function WallView<M>(
	h: Html.H<M>,
	options: {
		// The app whose screen it is, and its name.
		readonly app: string
		readonly name: string
		readonly opened: Option.Option<string>
		readonly presses: WallPresses
		readonly wall: Wall
	}
): View.Input<M> {
	const tiles = rowsOf(options.wall)
	const chosen = Wall.opened(options.wall, options.opened)
	const shown = Option.orElse(chosen, () => Option.map(Array.head(tiles), tile => ({on: tile, tile})))
	return Split(h, {
		key: Option.some(options.app),
		label: options.name,
		leave: Option.map(chosen, found => leaveOf(found.tile, options.presses)),
		opened: Option.getOrUndefined(
			Option.map(shown, found =>
				openedTile(h, found, {
					app: options.app,
					chosen: Option.isSome(chosen),
					held: Wall.held(options.wall, found.tile.id),
					name: options.name,
					presses: options.presses
				})
			)
		),
		rows: links(h, tiles, {
			app: options.app,
			chosen: Option.isSome(chosen),
			open: options.presses.open,
			shown: Option.map(shown, Struct.get('on'))
		})
	})
}

// How many are wrong, or that none is.
function verdict(tiles: readonly Tile[], options: {readonly count: number; readonly noun: string}) {
	const found = Array.groupBy(tiles, Struct.get('health'))
	const wrong = pipe(
		[
			{health: 'broken', tiles: found.broken},
			{health: 'odd', tiles: found.odd}
		],
		Array.flatMap(some => (Predicate.isUndefined(some.tiles) ? [] : [`${some.tiles.length} ${some.health}`])),
		Array.join(', ')
	)
	if (!String.isEmpty(wrong)) return wrong
	if (Array.every(tiles, Struct.get('dimmed'))) return noneOf(options.noun)
	return options.count > 1 ? `All ${options.count} ${options.noun} fine` : 'All fine'
}

// The rows of a list where nothing is pressed.
function plainRows<M>(h: Html.H<M>, tiles: readonly Tile[]) {
	return h.ul.class('ui-rows').children(
		...Array.map(tiles, tile =>
			h.li
				.key(tile.id)
				.class('ui-row')
				.attr('data-dimmed', tile.dimmed ? '' : undefined)
				.children(...tileRow(h, tile))
		)
	)
}

// The same list as a card in a chat, under the one thing to know; one tile alone is opened.
export function WallCard<M>(
	h: Html.H<M>,
	options: {
		readonly app: string
		// How many of its rows are what it counts, such as apps.
		readonly count: number
		readonly noun: string
		// What the verdict holds for, such as today.
		readonly span?: string | undefined
		readonly tiles: readonly Tile[]
	}
): View.Children<M, never> {
	const wall = Wall.make({tiles: options.tiles})
	const [first, ...others] = options.tiles.length === 1 ? options.tiles : rowsOf(wall)
	if (Predicate.isUndefined(first)) return [Empty(h, {title: noneOf(options.noun)})]
	if (Array.isReadonlyArrayNonEmpty(others)) {
		const tiles = [first, ...others]
		return [
			AnswerLead(h, {
				named: true,
				note: {text: options.span ?? '', tone: Option.none()},
				value: {text: verdict(tiles, options), tone: Option.none()}
			}),
			plainRows(h, tiles)
		]
	}
	const held = Wall.held(wall, first.id)
	return [
		h.section
			.class('ui-opened')
			.style(ink(first, options.app))
			.children(
				openedHead(h, first, undefined),
				...(Array.isReadonlyArrayNonEmpty(held) ? [plainRows(h, held)] : openedParts(h, first, Option.none()))
			)
	]
}

// A trouble in the place of a picture on another screen, such as a save that is stuck: its own small picture, how it stands and its last 24 hours.
export function TroubleFace<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {readonly lost: Press; readonly picture?: string | undefined}
) {
	return h.div
		.class('ui-trouble')
		.children(
			Predicate.isNotUndefined(options.picture) &&
				options.lost(
					h.img
						.key(options.picture)
						.attrs({alt: '', decoding: 'async', referrerpolicy: 'no-referrer', src: options.picture}),
					'error'
				),
			h.strong.children(standing(tile)),
			Graph(h, daySteps(tile.hours))
		)
}

// The list before its first answer: the lines of as many rows as it will likely hold.
export function WallBones<M>(h: Html.H<M>, count: number) {
	return h.div
		.key('wall')
		.class('ui-split')
		.attrs({'aria-label': 'Loading', role: 'status'})
		.children(
			h.div.class('ui-split-list ui-rows').children(...Array.makeBy(count, at => h.div.key(`${at}`).class('ui-row')))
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
	return Option.getOrElse(shellProblem(h, webComponents(), screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: options.app,
				list: {
					content: () =>
						Option.getOrUndefined(
							Option.map(screen.wall, wall =>
								WallView(h, {
									app: options.app,
									name: options.name,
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
					// How far back the page looks.
					filters: Option.getOrUndefined(
						Option.map(screen.range, range =>
							TagRail(h, 'Range').children(
								...Array.map(WallRange.literals, id =>
									range
										.choose(
											TagLink(h, {
												current: range.shown === id,
												// The tile opened stays open, also in a tab of its own.
												href: `/?${Option.match(screen.opened, {onNone: Function.constant(''), onSome: tile => `tile=${encodeURIComponent(tile)}&`})}range=${id}`,
												label: id
											}),
											ROW_OPEN,
											Function.constant(Option.some(id))
										)
										.key(id)
								)
							)
						)
					),
					read: screen.read,
					title: options.name,
					waiting: () => WallBones(h, options.tiles)
				},
				name: options.name,
				notice: Option.getOrUndefined(screen.notice),
				retry: screen.retry
			}),
			...Option.toArray(
				Option.map(screen.failure, cause => failureToast(h, failureAlert({cause, dismiss: screen.failureDismiss})))
			),
			...Option.toArray(accountNotice(h, screen.accountSignOut)),
			Question(h, screen.question)
		)
	)
}
