import './system.css'

import {
	Array,
	Cause,
	DateTime,
	Effect,
	Equal,
	FiberSet,
	Function,
	Number,
	Option,
	Predicate,
	Record,
	Redacted,
	Schema,
	Struct,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {AnswerCard} from './answer.ts'
import {TagLink, TagRail} from './article.ts'
import {accountNotice, failureToast, webComponents} from './components.ts'
import {Button, LinkButton} from './controls.ts'
import {BlockLabel, Facts} from './detail.ts'
import {Question} from './feedback.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import type {WebHost} from './page.ts'
import {Graph, rowParts} from './row.ts'
import type {StepOptions} from './row.ts'
import {Screen, Shell} from './shell.ts'
import {Opened, Split} from './split.ts'
import {Mark} from './status.ts'

import {appMarkOf, failureAlert} from '#src/shared/components.ts'
import {dayOf, inZone, isSameDay, noneOf} from '#src/shared/format.ts'
import type {Press, Selection} from '#src/shared/model.ts'
import {WALL_RANGE, WallRange} from '#src/shared/range.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {FAILED, HOUR_QUARTERS, QUIET_WEEK, UNMEASURED, squareOpacity} from '#src/shared/squares.ts'
import {Hour, PASTE, Tile, TileMark, TilePress, TileRemoval, Wall, partColor, tileColor} from '#src/shared/wall.ts'
import type {Health, Timeline, WallScreenOptions} from '#src/shared/wall.ts'

// How high an hour's usual stands over one with nothing in it.
const USUAL = 0.25
// How many marks fit comfortably on one collapsed chat line without crowding a phone.
export const LINE_MARKS = 6

export const TONES = {broken: 'error', fine: undefined, odd: 'warning'} as const satisfies Record<Health, unknown>

// An app's own icon by its name in the catalog, as a mark.
export function appIcon(app: string) {
	return Option.match(appMarkOf(app), {onNone: () => ({}), onSome: source => ({pixel: true, source})})
}

// What stands for a tile or one of its shares: an app's icon, a logo, or a symbol.
export function TileIcon<M>(h: Html.H<M>, mark: TileMark) {
	return Mark(
		h,
		TileMark.match(mark, {
			App: found => appIcon(found.app),
			Brand: Struct.pick(['brand']),
			Logo: Struct.pick(['source']),
			Symbol: Struct.pick(['symbol'])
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

// What happened in some hours, each under its own.
function labelsOf(hours: readonly Hour[]) {
	return Array.flatMap(hours, (hour, at) => Option.toArray(Option.map(hour.label, label => ({at, label}))))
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

export function standing(tile: Tile) {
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

// A tile as a row of squares: its mark, its name over its number, and its week, each square as opaque as it was busy then, an hour to a column of eight. What nobody measured is left out.
function squareRow<M>(h: Html.H<M>, tile: Tile, cells: string) {
	const outlines = pipe(
		Array.fromIterable(cells),
		Array.map((cell, at) => ({
			cell,
			outline: `M${Math.floor(at / HOUR_QUARTERS) * 8} ${(at % HOUR_QUARTERS) * 8}h7v7h-7z`
		})),
		Array.filter(square => square.cell !== UNMEASURED),
		Array.groupBy(Struct.get('cell')),
		Record.toEntries
	)
	return [
		TileIcon(h, Tile.face(tile)),
		h.span
			.class('ui-row-name')
			.children(
				h.span.children(tile.name),
				h.span.attr('data-tone', TONES[tile.health]).children(tile.health === 'fine' ? tile.figure : standing(tile))
			),
		h.span.class('ui-squares-week').children(
			h
				.el('svg')
				.attrs({'aria-hidden': 'true', viewBox: '0 0 1344 32'})
				.children(
					...Array.map(outlines, found =>
						h
							.el('path')
							.key(found[0])
							.attrs({
								d: pipe(found[1], Array.map(Struct.get('outline')), Array.join('')),
								'data-tone': found[0] === FAILED ? 'error' : undefined,
								opacity: found[0] === FAILED ? undefined : `${squareOpacity(found[0])}`
							})
					)
				)
		)
	]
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
		lead: TileIcon(h, Tile.face(tile)),
		title: tile.name
	})
}

// The colour a tile's line or a share's bar is drawn in: its app's, light and dark.
function ink(color: ReturnType<typeof tileColor>) {
	return Option.match(color, {
		onNone: () => ({}),
		onSome: found => ({'--tile': `light-dark(${found.light}, ${found.dark})`})
	})
}

// The address of a tile opened, or of the list, over the range shown, also in a tab of its own.
function addressOf(tile: Option.Option<string>, range: WallScreenOptions['range']) {
	const search = new URLSearchParams(
		Array.getSomes([
			Option.map(tile, id => ['tile', id]),
			pipe(
				range,
				Option.map(Struct.get('shown')),
				Option.filter(shown => shown !== WALL_RANGE),
				Option.map(shown => ['range', shown])
			)
		])
	)
	return search.size === 0 ? '/' : `/?${search}`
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
		readonly range: WallScreenOptions['range']
		readonly shown: Option.Option<Tile>
		readonly wall: Wall
	}
) {
	return Array.map(tiles, (tile, at) => {
		const cells = Wall.cells(options.wall, tile)
		const named = tile.health === 'fine' && !tile.dimmed ? `${tile.name}, fine` : tile.name
		return options
			.open(RowLink(h, Option.some(addressOf(Option.some(tile.id), options.range))), ROW_OPEN, tile.id)
			.key(tile.id)
			.class('ui-row')
			.attrs({
				'aria-current': options.chosen && Option.contains(options.shown, tile) ? 'true' : undefined,
				'aria-label': Option.isSome(cells) ? Wall.spoken(options.wall, tile) : `${named}, ${endOf(tile)}`,
				'data-apart': pipe(
					Array.get(tiles, Number.decrement(at)),
					Option.filter(above => !Equal.equals(above.kind, tile.kind)),
					Option.as(''),
					Option.getOrUndefined
				),
				'data-dimmed': tile.dimmed ? '' : undefined,
				'data-row-link': '',
				'data-shown': !options.chosen && Option.contains(options.shown, tile) ? '' : undefined
			})
			.style(ink(tileColor(tile, options.app)))
			.children(...Option.match(cells, {onNone: () => tileRow(h, tile), onSome: week => squareRow(h, tile, week)}))
	})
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
function leaveOf(tile: Tile, screen: WallScreenOptions) {
	return ((control, event) =>
		Option.match(tile.within, {
			onNone: () => screen.selection.back(control, event),
			onSome: holder => screen.selection.select(control, event, holder)
		})) satisfies Press
}

// The opened tile's buttons: what it offers, where it leads, and what ends for good.
function openedActs<M>(h: Html.H<M>, tile: Tile, screen: WallScreenOptions) {
	const acts = Array.getSomes([
		Option.liftPredicate(
			Button(h, {disabled: screen.running, variant: 'primary'}).children('Paste').onMount(PasteOnPress({})),
			() => tile.takes
		),
		Option.map(tile.url, href =>
			LinkButton(h, {external: true, href}).children(`Open ${tile.name}`, Icon(h, 'arrow.up.right'))
		),
		Option.map(tile.removal, removal => {
			const end = TileRemoval.act(removal)
			return screen
				.ask(Button(h, {disabled: screen.running, variant: 'danger'}), 'click', tile.id)
				.children(Icon(h, end.symbol), end.label)
		})
	])
	return Array.isReadonlyArrayNonEmpty(acts) && h.div.class('ui-opened-acts').children(...acts)
}

function peakText(peak: string) {
	return `peak ${peak}`
}

// When the highest step of a timeline stood, none when every step was empty or zero.
function peakStepAt(timeline: Timeline, steps: readonly Option.Option<number>[]) {
	if (Array.isReadonlyArrayEmpty(steps)) return Option.none<DateTime.Utc>()
	const from = DateTime.toEpochMillis(timeline.from)
	const to = DateTime.toEpochMillis(timeline.to)
	return Option.map(Hour.peakIndex(steps), at =>
		DateTime.makeUnsafe(from + Number.round(((at + 0.5) / steps.length) * (to - from), 0))
	)
}

// When a chart's peak hour or day stood, in this device's clock.
function peakWhen(hours: readonly Hour[], options: {readonly days: boolean}) {
	return Option.flatMap(Hour.peakOf(hours), hour =>
		Option.flatMap(Hour.end(hours), now => Hour.when(hour, {days: options.days, now}))
	)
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

// What an opened tile says under how it stands and why: its numbers over time, who took how much, its facts, and the one thing to do about it.
function openedParts<M>(h: Html.H<M>, tile: Tile, screen: Option.Option<WallScreenOptions>) {
	return [
		...Array.flatMap(Option.toArray(tile.timeline), timeline =>
			Array.map(timeline.charts, found =>
				chart(h, {
					from: endIn(timeline, timeline.from),
					label: found.label,
					marks: timeline.marks,
					steps: rangeSteps(tile, timeline, found.steps),
					to: endIn(timeline, timeline.to),
					trailing: Array.join(
						[
							...Option.toArray(found.now),
							peakText(found.peak),
							...Option.toArray(Option.map(peakStepAt(timeline, found.steps), at => endIn(timeline, at)))
						],
						' · '
					)
				})
			)
		),
		Array.isReadonlyArrayNonEmpty(tile.hours) &&
			!Array.some(tile.measures, measure => Tile.counts(tile, measure)) &&
			chart(h, {
				from: '24 h ago',
				label: Option.match(tile.counted, {onNone: Function.constant('Last 24 hours'), onSome: Struct.get('label')}),
				marks: labelsOf(tile.hours),
				steps: daySteps(tile.hours),
				to: 'Now',
				trailing: pipe(
					tile.counted,
					Option.flatMap(Struct.get('peak')),
					Option.match({
						onNone: () => Hour.peakText(tile.hours, {days: false, prefix: 'peak '}),
						onSome: peak =>
							Option.some(Array.join([peakText(peak), ...Option.toArray(peakWhen(tile.hours, {days: false}))], ' · '))
					}),
					Option.getOrUndefined
				)
			}),
		// A day with anything in it stands over one with nothing, however little.
		...Array.map(tile.measures, measure => {
			const days = Option.isSome(measure.from)
			const peak = Option.match(
				pipe(
					tile.counted,
					Option.filter(() => Tile.counts(tile, measure)),
					Option.flatMap(Struct.get('peak'))
				),
				{
					onNone: () =>
						Option.map(Hour.peakText(measure.hours, {days, prefix: 'peak ', shown: measure.figure}), text =>
							Option.exists(Hour.peakOf(measure.hours), hour => Option.contains(hour.value, measure.figure))
								? Option.getOrElse(peakWhen(measure.hours, {days}), () => text)
								: text
						),
					onSome: found =>
						Option.some(Array.join([peakText(found), ...Option.toArray(peakWhen(measure.hours, {days}))], ' · '))
				}
			)
			return chart(h, {
				from: Option.getOrElse(measure.from, Function.constant('24 h ago')),
				label: measure.words,
				marks: labelsOf(measure.hours),
				steps: days
					? Array.map(measure.hours, day => ({
							reach: Option.some(Number.max(Hour.reach(day), 0.03 * Number.min(1, day.much)))
						}))
					: daySteps(measure.hours),
				to: days ? 'Today' : 'Now',
				trailing: Array.join([measure.figure, ...Option.toArray(peak)], ' · ')
			})
		}),
		Array.isReadonlyArrayNonEmpty(tile.parts) &&
			h.ul
				.key('shares')
				.class('ui-shares')
				.children(
					...Array.map(tile.parts, (part, at) =>
						h.li
							// Two of them can share a name.
							.key(`${at}`)
							.style({...ink(partColor(part)), '--share': `${part.share}`})
							.children(
								...Option.toArray(Option.map(part.mark, mark => TileIcon(h, mark))),
								h.strong.children(part.name),
								h.span.children(part.value)
							)
					)
				),
		Array.isReadonlyArrayNonEmpty(tile.facts) && Facts(h, 'facts', tile.facts),
		...Option.toArray(Option.map(screen, found => openedActs(h, tile, found)))
	]
}

// A tile opened beside the list, or over it on a phone. One that holds others opens into a list of them, and each of those leads back to it.
function openedTile<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {
		readonly app: string
		readonly chosen: boolean
		readonly held: readonly Tile[]
		readonly screen: WallScreenOptions
		readonly wall: Wall
	}
) {
	const section = Opened(h, {
		chosen: options.chosen,
		href: addressOf(Option.some(tile.id), options.screen.range),
		id: tile.id,
		label: tile.name
	}).style(ink(tileColor(tile, options.app)))
	// What is pasted here, by its button or by ⌘V, goes to the action that takes it.
	return (
		tile.takes
			? options.screen.act(
					section,
					'paste',
					payload =>
						Option.map(Schema.decodeUnknownOption(Schema.Struct({text: Schema.String}))(payload), paste =>
							TilePress.make({action: PASTE, pasted: Option.some(Redacted.make(paste.text))})
						),
					Option.some(tile.id)
				)
			: section
	).children(
		h.p
			.class('ui-opened-state')
			.attr('data-tone', TONES[tile.health])
			.children(
				h.strong.children(tile.figure),
				// What it counts, and since when it runs over the range asked for.
				h.span.children(
					pipe(
						tile.timeline,
						Option.flatMap(timeline => Option.map(timeline.up, at => `since ${momentOf(at, timeline.to)}`)),
						Option.match({
							onNone: () => tile.words,
							onSome: since => `${tile.words} ${tile.health === 'fine' ? since : `· up ${since}`}`
						})
					)
				),
				...Option.toArray(Option.map(tile.cause, cause => h.small.children(cause)))
			),
		...(Array.isReadonlyArrayNonEmpty(options.held)
			? [
					h.div
						.class('ui-opened-held ui-rows')
						.children(
							...links(h, options.held, {
								app: options.app,
								chosen: false,
								open: options.screen.selection.select,
								range: options.screen.range,
								shown: Option.none(),
								wall: options.wall
							})
						)
				]
			: openedParts(h, tile, Option.some(options.screen)))
	)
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

function lineMarks<M>(h: Html.H<M>, tiles: readonly Tile[]) {
	return pipe(
		tiles,
		Array.take(LINE_MARKS),
		Array.map(tile => TileIcon(h, Tile.face(tile)))
	)
}

// What a card opens on for one tile: why it stands so, then what it holds or its numbers. Nothing when it has neither.
export function TileCardBody<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {readonly app: string; readonly held: readonly Tile[]}
) {
	const content = [
		...Option.toArray(Option.map(tile.cause, cause => h.p.children(cause))),
		...(Array.isReadonlyArrayNonEmpty(options.held)
			? [plainRows(h, options.held)]
			: openedParts(h, tile, Option.none()))
	]
	if (!Array.some(content, Predicate.isTruthy)) return undefined
	return h.section
		.class('ui-opened')
		.style(ink(tileColor(tile, options.app)))
		.children(...content)
}

// One tile alone: its name in colour with what is wrong, else that it is fine and how it stands.
function aloneCard<M>(h: Html.H<M>, tile: Tile, options: {readonly app: string; readonly held: readonly Tile[]}) {
	const fine = tile.health === 'fine'
	const state = tile.dimmed
		? endOf(tile)
		: pipe(
				tile.timeline,
				Option.flatMap(timeline => Option.map(timeline.up, at => `up since ${momentOf(at, timeline.to)}`)),
				Option.getOrElse(() => standing(tile))
			)
	return AnswerCard(h, {
		body: TileCardBody(h, tile, options),
		detail: fine ? state : standing(tile),
		headline: fine && !tile.dimmed ? `${tile.name} fine` : tile.name,
		marks: lineMarks(h, [tile]),
		tone: TONES[tile.health]
	})
}

// The same list as a card in a chat: "All 8 fine", or in colour who is not. One tile alone opens on its own numbers.
export function WallCard<M>(
	h: Html.H<M>,
	options: {
		readonly app: string
		// How many of its rows are what it counts, such as apps.
		readonly count: number
		readonly noun: string
		readonly tiles: readonly Tile[]
	}
) {
	const wall = Wall.make({tiles: options.tiles})
	const tiles = options.tiles.length === 1 ? options.tiles : Wall.ranked(wall)
	const [first, ...others] = tiles
	if (Predicate.isUndefined(first)) {
		return AnswerCard(h, {headline: noneOf(options.noun), marks: [Mark(h, appIcon(options.app))]})
	}
	if (Array.isReadonlyArrayEmpty(others)) {
		return aloneCard(h, first, {app: options.app, held: Wall.held(wall, first.id)})
	}
	const body = plainRows(h, tiles)
	const [lead, ...more] = Array.filter(tiles, tile => tile.health !== 'fine')
	if (Predicate.isNotUndefined(lead)) {
		return AnswerCard(h, {
			body,
			detail: standing(lead),
			headline: Array.isReadonlyArrayEmpty(more) ? lead.name : `${lead.name} +${more.length}`,
			marks: lineMarks(h, [lead, ...more]),
			tone: TONES[lead.health]
		})
	}
	if (Array.every(tiles, Struct.get('dimmed'))) {
		return AnswerCard(h, {body, headline: noneOf(options.noun), marks: [Mark(h, appIcon(options.app))]})
	}
	return AnswerCard(h, {
		body,
		headline: options.count > 1 ? `All ${options.count} fine` : 'All fine',
		marks: lineMarks(h, tiles)
	})
}

// The list before its first answer: the lines of as many rows as it will likely hold, or its rows of squares, quiet.
function WallBones<M>(
	h: Html.H<M>,
	options: {readonly app: string; readonly opening: boolean; readonly tiles: number | readonly string[]}
) {
	return h.div
		.key('wall')
		.class('ui-split')
		.attrs({'aria-label': 'Loading', 'data-opening': options.opening ? '' : undefined, role: 'status'})
		.children(
			h.div.class('ui-split-list ui-rows').children(
				...(Predicate.isNumber(options.tiles)
					? Array.makeBy(options.tiles, at => h.div.key(`${at}`).class('ui-row'))
					: Array.map(Wall.waiting(options.tiles).tiles, tile =>
							h.div
								.key(tile.id)
								.class('ui-row')
								.style(ink(tileColor(tile, options.app)))
								.children(...squareRow(h, tile, QUIET_WEEK))
						))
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
		// About how many tiles it has, or the ids of its rows of squares, for the shapes before its first answer.
		readonly tiles: number | readonly string[]
	}
): View.Content<never> {
	const screen = options.screen
	const chosen = Option.flatMap(screen.wall, wall => Wall.opened(wall, screen.opened))
	// Rows of squares have the whole page until one is opened; any other list has its first beside it.
	const shown = Option.orElse(chosen, () =>
		pipe(
			screen.wall,
			Option.filter(wall => Option.isNone(wall.squares)),
			Option.flatMap(wall => Array.head(Wall.ranked(wall))),
			Option.map(tile => ({on: tile, tile}))
		)
	)
	return Option.getOrElse(shellProblem(h, webComponents(), screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: options.app,
				list: {
					content: () =>
						Option.getOrUndefined(
							Option.map(screen.wall, wall =>
								// What needs a look first, beside the one that is open, or the first while none is. On a phone the list fills the page and the open one lies over it.
								Split(h, {
									key: Option.some(options.app),
									label: options.name,
									leave: Option.map(chosen, found => leaveOf(found.tile, screen)),
									opened: Option.getOrUndefined(
										Option.map(shown, found =>
											openedTile(h, found.tile, {
												app: options.app,
												chosen: Option.isSome(chosen),
												held: Wall.held(wall, found.tile.id),
												screen,
												wall
											})
										)
									),
									rows: links(h, Wall.ranked(wall, screen.opened), {
										app: options.app,
										chosen: Option.isSome(chosen),
										open: screen.selection.select,
										range: screen.range,
										shown: Option.map(shown, Struct.get('on')),
										wall
									})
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
												href: addressOf(screen.opened, Option.some({...range, shown: id})),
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
					waiting: () => WallBones(h, {...options, opening: Option.isSome(screen.opened)})
				},
				name: options.name,
				notice: Option.getOrUndefined(screen.notice),
				opened: Option.map(shown, found => ({
					back: Option.map(chosen, open => ({
						// The list, or the tile that holds this one.
						...(open.on === open.tile
							? {href: addressOf(Option.none(), screen.range), label: options.name}
							: {href: addressOf(Option.some(open.on.id), screen.range), label: open.on.name}),
						press: leaveOf(open.tile, screen)
					})),
					lead: TileIcon(h, Tile.face(found.tile)),
					title: found.tile.name
				})),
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
