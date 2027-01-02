import './system.css'

import {
	Array,
	Cause,
	Effect,
	Equal,
	FiberSet,
	Function,
	HashSet,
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

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Answer} from './answer.ts'
import {TagLink, TagRail} from './article.ts'
import {accountNotice, failureToast, webComponents} from './components.ts'
import {Button, IconButton, LabelButton, LinkButton, Skeleton} from './controls.ts'
import {BlockLabel, Facts} from './detail.ts'
import {Question} from './feedback.ts'
import {compare, endIn} from './hour.ts'
import {Icon} from './icon.ts'
import {ROW_OPEN, RowLink} from './menu.ts'
import type {WebHost} from './page.ts'
import {Graph} from './row.ts'
import type {StepOptions} from './row.ts'
import {Screen, Shell} from './shell.ts'
import {Opened, Split} from './split.ts'
import {Avatar, Mark} from './status.ts'

import {appMarkOf, failureAlert} from '#src/shared/components.ts'
import {momentOf, noneOf} from '#src/shared/format.ts'
import {Profile} from '#src/shared/model.ts'
import type {Press} from '#src/shared/model.ts'
import {WALL_RANGE, WallRange} from '#src/shared/range.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {
	DAY_QUARTERS,
	FAILED,
	HOUR_QUARTERS,
	QUIET_WEEK,
	Squares,
	UNMEASURED,
	WEEK_DAYS,
	daySquares,
	squareOpacity
} from '#src/shared/squares.ts'
import {
	Hour,
	PASTE,
	Tile,
	TileLabel,
	TileMark,
	TilePress,
	TileRemoval,
	Wall,
	partColor,
	tileColor
} from '#src/shared/wall.ts'
import type {Health, TileAct, Timeline, WallScreenOptions} from '#src/shared/wall.ts'

// How high an hour's usual stands over one with nothing in it.
const USUAL = 0.25

export const TONES = {broken: 'error', fine: undefined, odd: 'warning'} as const satisfies Record<Health, unknown>

// An app's own icon by its name in the catalog, as a mark.
export function appIcon(app: string) {
	return Option.match(appMarkOf(app), {onNone: () => ({}), onSome: source => ({pixel: true, source})})
}

// What stands for a tile or one of its shares: an app's icon, a logo, a person's picture, or a symbol.
export function TileIcon<M>(h: Html.H<M>, mark: TileMark) {
	return TileMark.match(mark, {
		App: found => Mark(h, appIcon(found.app)),
		Brand: found => Mark(h, Struct.pick(found, ['brand'])),
		Logo: found => Mark(h, Struct.pick(found, ['source'])),
		Person: found =>
			h.span.class('ui-mark').children(Avatar(h, {initial: Profile.initial(found), url: Option.some(found.source)})),
		Symbol: found => Mark(h, Struct.pick(found, ['symbol']))
	})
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
	const troubled = HashSet.fromIterable(timeline.troubled)
	return Array.map(steps, (step, at) => ({
		reach: Option.map(step, hundredths => hundredths / 100),
		tone: HashSet.has(troubled, at) ? TONES[tile.health] : undefined
	}))
}

export function standing(tile: Tile) {
	return `${tile.figure} ${tile.words}`
}

// What its row ends with.
function endOf(tile: Tile) {
	return pipe(
		tile.brief,
		Option.filter(() => tile.health === 'fine' || Option.isSome(tile.past)),
		Option.getOrElse(() => standing(tile))
	)
}

// What its box says beside its name: how many, what is wrong, or in two words that it may be over.
function boxEnd(tile: Tile) {
	if (tile.health === 'fine') return tile.figure
	return tile.health === 'odd' ? endOf(tile) : standing(tile)
}

// Read across a pair of days before moving down a band, always ending with today on the right.
function squareBox<M>(
	h: Html.H<M>,
	tile: Tile,
	week: {readonly cells: string; readonly days: number; readonly wide: boolean}
) {
	const columns = week.wide ? 2 : 1
	return [
		TileIcon(h, Tile.face(tile)),
		h.span.class('ui-row-name').children(
			h.span.children(tile.name),
			...Option.toArray(
				pipe(
					tile.cause,
					Option.filter(() => week.wide),
					Option.map(cause => h.span.class('ui-squares-cause').children(cause))
				)
			),
			h.span.attr('data-tone', TONES[tile.health]).children(boxEnd(tile))
		),
		h.div.class('ui-squares-week').children(
			...Array.makeBy(columns, column => {
				const outlines = pipe(
					Array.makeBy(week.days, row => {
						const day = WEEK_DAYS - (week.days - row) * columns + column
						return day < 0
							? String.repeat(UNMEASURED, DAY_QUARTERS)
							: String.slice(week.cells, day * DAY_QUARTERS, Number.increment(day) * DAY_QUARTERS)
					}),
					Array.join(''),
					Array.fromIterable,
					Array.map((cell, at) => {
						const hour = Math.floor(at / HOUR_QUARTERS)
						const square = cell === UNMEASURED ? 'm0.25 0.25h6.5v6.5h-6.5z' : 'h7v7h-7z'
						return {
							cell,
							outline: `M${(hour % 24) * 8} ${Math.floor(hour / 24) * 36 + (at % HOUR_QUARTERS) * 8}${square}`
						}
					}),
					Array.groupBy(Struct.get('cell')),
					Record.toEntries
				)
				return h
					.el('svg')
					.attrs({
						'aria-hidden': 'true',
						'data-day': column === Number.decrement(columns) ? '' : undefined,
						preserveAspectRatio: 'xMidYMax slice',
						viewBox: `0 0 191 ${36 * week.days - 5}`
					})
					.children(
						...Array.map(outlines, found =>
							h
								.el('path')
								.key(found[0])
								.attrs({
									d: pipe(found[1], Array.map(Struct.get('outline')), Array.join('')),
									'data-tone': found[0] === FAILED ? 'error' : undefined,
									'data-unmeasured': found[0] === UNMEASURED ? '' : undefined,
									opacity: found[0] === FAILED || found[0] === UNMEASURED ? undefined : `${squareOpacity(found[0])}`
								})
						)
					)
			})
		)
	]
}

function tileRow<M>(h: Html.H<M>, tile: Tile) {
	const steps = Option.match(tile.timeline, {
		onNone: () => daySteps(tile.hours),
		onSome: timeline => rangeSteps(tile, timeline, timeline.charts[0]?.steps ?? [])
	})
	return [
		TileIcon(h, Tile.face(tile)),
		h.span.class('ui-row-name').children(
			h.span.children(tile.name),
			// Its labels are about it in any case; what it is beside them leads.
			Array.isReadonlyArrayNonEmpty(tile.labels) &&
				tile.health !== 'fine' &&
				h.span.attr('data-tone', TONES[tile.health]).children(` ${standing(tile)}`)
		),
		Array.isReadonlyArrayNonEmpty(steps) && Graph(h, steps),
		// What decides about it says as much, and so do its labels.
		tile.acts.length + tile.labels.length === 0 &&
			h.span.class('ui-row-end').attr('data-tone', TONES[tile.health]).children(endOf(tile))
	]
}

// The colour a line, a square or a share's bar is drawn in: its app's, light and dark.
export function ink(color: ReturnType<typeof tileColor>) {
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

function rowLabel(tile: Tile) {
	if (tile.health !== 'fine') return `${tile.name}, ${standing(tile)}`
	return `${tile.name}${tile.dimmed ? '' : ', fine'}, ${endOf(tile)}`
}

// A button of a tile's, which acts at once.
function pressAct<M>(
	button: ReturnType<typeof Button<M>>,
	act: Pick<TileAct, 'id'>,
	tile: Tile,
	screen: WallScreenOptions
) {
	return (
		screen.running
			? button
			: screen.act(button, 'click', () => Option.some(TilePress.make({action: act.id})), Option.some(tile.id))
	).key(act.id)
}

type WallView = {
	readonly app: string
	// Whether what is shown was opened, or is only the first of the list.
	readonly chosen: boolean
	readonly screen: WallScreenOptions
	readonly wall: Wall
}

// What the line over a tile's labels says: its name, and how it is while that is unlike its usual.
function labelledName(tile: Tile) {
	return tile.health === 'fine' ? tile.name : `${tile.name} ${standing(tile)}`
}

// What lies on a tile's row, as a link holds no button: what decides about it at its end, and its labels under its name.
function besides<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {readonly line: {readonly gridRow: string}; readonly screen: WallScreenOptions}
) {
	return [
		Array.isReadonlyArrayNonEmpty(tile.labels) &&
			h.div
				.key(`${tile.id} labels`)
				.class('ui-row-labels')
				.attr('data-name', labelledName(tile))
				.style(options.line)
				.children(
					...Array.map(tile.labels, label => {
						const attrs = {'aria-label': TileLabel.spoken(label, tile), 'data-look': label.look}
						return Option.match(label.id, {
							onNone: () => h.span.class('ui-label').attrs({...attrs, role: 'img'}),
							onSome: id =>
								pressAct(LabelButton(h, {waits: options.screen.running}), {id}, tile, options.screen).attrs(attrs)
						})
							.key(label.name)
							.children(label.name)
					})
				),
		...Array.match(tile.acts, {
			onEmpty: Function.constant([]),
			onNonEmpty: acts => [
				h.div
					.key(`${tile.id} acts`)
					.class('ui-row-acts')
					.style(options.line)
					.children(
						...Array.map(acts, act =>
							pressAct(
								IconButton(h, {
									label: `${act.label} ${tile.name}`,
									lit: act.leads,
									symbol: act.symbol,
									waits: options.screen.running
								}),
								act,
								tile,
								options.screen
							)
						)
					)
			]
		})
	]
}

// What its tile alone says about how a row is drawn.
function rowLook(tile: Tile) {
	return {
		'data-dimmed': tile.dimmed ? '' : undefined,
		'data-labelled': Array.isReadonlyArrayNonEmpty(tile.labels) ? '' : undefined,
		'data-past': Option.isSome(tile.past) ? '' : undefined
	}
}

// The rows of a list, each a link to its tile opened.
function links<M>(h: Html.H<M>, tiles: readonly Tile[], options: WallView, shown: Option.Option<Tile>) {
	const days = Option.match(options.wall.squares, {
		onNone: Function.constant(0),
		onSome: squares => Squares.days(squares)
	})
	// What needs a look has two boxes, so the others stand one further on.
	const wide = Option.isSome(options.wall.squares) && Option.exists(Array.head(tiles), tile => tile.health !== 'fine')
	const size = {'--days': `${days}`, '--tiles': `${tiles.length + (wide ? 1 : 0)}`}
	return Array.flatMap(tiles, (tile, at) => {
		const firstWide = wide && at === 0
		const row = Option.match(Wall.cells(options.wall, tile), {
			onNone: () => ({beside: undefined, children: tileRow(h, tile), label: rowLabel(tile)}),
			onSome: cells => ({
				beside: '',
				children: squareBox(h, tile, {cells, days, wide: firstWide}),
				label: Wall.spoken(options.wall, tile)
			})
		})
		return [
			options.screen.selection
				.select(RowLink(h, Option.some(addressOf(Option.some(tile.id), options.screen.range))), ROW_OPEN, tile.id)
				.key(tile.id)
				.class('ui-row')
				.attrs({
					'aria-current': options.chosen && Option.contains(shown, tile) ? 'true' : undefined,
					'aria-label': row.label,
					'data-apart': pipe(
						Array.get(tiles, Number.decrement(at)),
						Option.filter(above => !Equal.equals(above.kind, tile.kind)),
						Option.as(''),
						Option.getOrUndefined
					),
					'data-beside': row.beside,
					'data-row-link': '',
					'data-shown': !options.chosen && Option.contains(shown, tile) ? '' : undefined,
					'data-wide': firstWide ? '' : undefined,
					...rowLook(tile)
				})
				.style({
					...ink(tileColor(tile, options.app)),
					...size,
					...(tile.acts.length + tile.labels.length > 0 && {gridRow: `${Number.increment(at)}`})
				})
				.children(...row.children),
			...besides(h, tile, {line: {gridRow: `${Number.increment(at)}`}, screen: options.screen})
		]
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
	const acts = [
		...Array.map(tile.acts, act =>
			pressAct(
				Button(h, {variant: act.leads ? 'primary' : undefined, waits: screen.running}).children(
					Icon(h, act.symbol),
					act.label
				),
				act,
				tile,
				screen
			)
		),
		...Array.getSomes([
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
	]
	return Array.isReadonlyArrayNonEmpty(acts) && h.div.class('ui-opened-acts').children(...acts)
}

function peakText(peak: string) {
	return `peak ${peak}`
}

// The highest of a chart's hours or days and when that stood, in this device's clock: as the tile `counted` it, else as the hour says, unless it is `shown` already.
function peakSaid(
	counted: Tile['counted'],
	hours: readonly Hour[],
	options: {readonly days: boolean; readonly shown?: string}
) {
	return pipe(
		counted,
		Option.flatMap(Struct.get('peak')),
		Option.match({
			onNone: () => Hour.peakText(hours, {...options, prefix: 'peak '}),
			onSome: peak => {
				const when = Option.flatMap(Hour.peakOf(hours), hour =>
					Option.flatMap(Hour.end(hours), now => Hour.when(hour, {days: options.days, now}))
				)
				return Option.some(Array.join([peakText(peak), ...Option.toArray(when)], ' · '))
			}
		})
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
			BlockLabel(h, {
				label: options.label,
				trailing:
					Predicate.isNotUndefined(options.trailing) &&
					h.span.class('ui-chart-said').children(
						...pipe(
							options.trailing,
							String.split(' · '),
							Array.map((part, at) => h.span.key(`${at}`).children(at === 0 ? part : ` · ${part}`))
						)
					)
			}),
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

// What an opened tile says under how it stands and why: its numbers over time, who took how much, its facts, and the one thing to do about it.
function openedParts<M>(h: Html.H<M>, tile: Tile, screen: WallScreenOptions) {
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
							...Option.toArray(Option.map(found.peakAt, at => endIn(timeline, at)))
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
				trailing: Option.getOrUndefined(peakSaid(tile.counted, tile.hours, {days: false}))
			}),
		// A day with anything in it stands over one with nothing, however little.
		...Array.map(tile.measures, measure => {
			const days = Option.isSome(measure.from)
			const peak = peakSaid(
				Option.filter(tile.counted, () => Tile.counts(tile, measure)),
				measure.hours,
				{days, shown: measure.figure}
			)
			return chart(h, {
				from: Option.getOrElse(measure.from, Function.constant('24 h ago')),
				label: measure.words,
				marks: labelsOf(measure.hours),
				steps: days
					? Array.map(measure.hours, day => ({
							reach: Option.some(Number.max(Hour.reach(day), 0.03 * Number.min(1, day.much))),
							tone: TONES[day.health]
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
		openedActs(h, tile, screen)
	]
}

// A tile opened beside the list, or over it on a phone. One that holds others opens into a list of them, and each of those leads back to it.
function openedTile<M>(h: Html.H<M>, tile: Tile, options: WallView) {
	const held = Wall.held(options.wall, tile.id)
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
		...(Array.isReadonlyArrayNonEmpty(held)
			? [h.div.class('ui-opened-held ui-rows').children(...links(h, held, options, Option.none()))]
			: openedParts(h, tile, options.screen))
	)
}

// The same wall as a card in a chat, what needs a look first; one tile alone says why.
export function WallCard<M>(h: Html.H<M>, options: {readonly app: string; readonly noun: string; readonly wall: Wall}) {
	// What a tile holds stands on no wall, but may be all that was asked for.
	const tiles = options.wall.tiles.length === 1 ? options.wall.tiles : Wall.drawn(options.wall)
	const alone = tiles.length === 1
	if (Array.every(tiles, tile => tile.dimmed && String.isEmpty(tile.words))) {
		return Answer(h, {
			form: 'rows',
			items: [{key: options.noun, lead: Mark(h, appIcon(options.app)), title: noneOf(options.noun)}]
		})
	}
	return Answer(h, {
		form: 'grid',
		items: Array.map(tiles, tile => ({
			graph: Option.match(Wall.cells(options.wall, tile), {
				onNone: () => Graph(h, daySteps(tile.hours)),
				// Three rows of eight squares, the oldest hour at the top left.
				onSome: cells =>
					h
						.el('svg')
						.attrs({'aria-hidden': 'true', class: 'ui-answer-squares', viewBox: '0 0 48 18'})
						.children(
							...Array.map(daySquares(cells), (cell, at) =>
								h
									.el('path')
									.key(`${at}`)
									.attrs({
										d: `M${(at % 8) * 6} ${Math.floor(at / 8) * 6}h5v5h-5z`,
										'data-tone': cell === FAILED ? 'error' : undefined,
										opacity: cell === FAILED ? undefined : `${squareOpacity(cell)}`
									})
							)
						)
			}),
			key: tile.id,
			label: Array.join(
				[
					tile.dimmed ? `${tile.name}, ${endOf(tile)}` : Wall.spoken(options.wall, tile),
					...Option.toArray(Option.filter(tile.cause, () => alone))
				],
				', '
			),
			lead: TileIcon(h, Tile.face(tile)),
			line: pipe(
				Wall.cells(options.wall, tile),
				Option.filter(() => tile.health === 'fine' && !alone),
				Option.match({onNone: () => endOf(tile), onSome: () => tile.figure}),
				line => ({
					text: Array.join([line, ...Option.toArray(Option.filter(tile.cause, () => alone))], ' · '),
					tone: TONES[tile.health]
				})
			),
			style: ink(tileColor(tile, options.app)),
			title: tile.name
		}))
	})
}

export type WallPageOptions = {
	readonly app: string
	readonly name: string
	readonly screen: WallScreenOptions
	// About how many tiles it has, or the ids of its boxes of squares, for the shapes before its first answer.
	readonly tiles: number | readonly string[]
}

// The list before its first answer: the lines of as many rows as it will likely hold, or its boxes of squares, quiet.
function WallBones<M>(h: Html.H<M>, options: WallPageOptions) {
	const opening = Option.isSome(options.screen.opened)
	const tiles = options.tiles
	const row = h.div.class('ui-row')
	const mark = h.i.class('ui-mark')
	const value = h.i.class('ui-row-end')
	const line = [mark, h.i.class('ui-row-name'), h.i.class('ui-graph'), value]
	const rows = Predicate.isNumber(tiles)
		? Array.makeBy(tiles, at => row.key(`${at}`).children(...line))
		: Array.map(Wall.waiting(tiles).tiles, tile =>
				row
					.key(tile.id)
					.attr('data-beside', '')
					.style({...ink(tileColor(tile, options.app)), '--days': `${WEEK_DAYS}`, '--tiles': `${tiles.length}`})
					.children(...squareBox(h, tile, {cells: QUIET_WEEK, days: WEEK_DAYS, wide: false}))
			)
	return Skeleton(h)
		.key('wall')
		.class('ui-split')
		.attr('data-open', opening ? '' : undefined)
		.children(
			h.div.class('ui-split-list ui-rows').children(...rows),
			(opening || Predicate.isNumber(tiles)) &&
				h.div.class('ui-opened').children(h.p.class('ui-opened-state').children(mark, value))
		)
}

// The whole page of an app that is a wall: its bar, the wall or what its read stands at, and why the last press did nothing.
export function WallPage(h: WebHost, options: WallPageOptions): View.Content<never> {
	const screen = options.screen
	const chosen = Option.flatMap(screen.wall, wall => Wall.opened(wall, screen.opened))
	// Boxes of squares have the whole page until one is opened; any other list has its first beside it.
	const shown = Option.orElse(chosen, () =>
		pipe(
			screen.wall,
			Option.filter(wall => Option.isNone(wall.squares)),
			Option.flatMap(wall => Array.head(Wall.drawn(wall))),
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
							Option.map(screen.wall, wall => {
								const tiles = Wall.drawn(wall, screen.opened)
								const view = {app: options.app, chosen: Option.isSome(chosen), screen, wall}
								return Split(h, {
									key: Option.some(options.app),
									label: options.name,
									leave: Option.map(chosen, found => leaveOf(found.tile, screen)),
									opened: Option.getOrUndefined(Option.map(shown, found => openedTile(h, found.tile, view))),
									rows: links(h, tiles, view, Option.map(shown, Struct.get('on')))
								}).onMount(compare(tiles))
							})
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
					waiting: () => WallBones(h, options)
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
			h.span.class('ui-hidden').attrs({'aria-live': 'polite', 'data-wall-reading': ''}),
			...Option.toArray(accountNotice(h, screen.accountSignOut)),
			Question(h, screen.question)
		)
	)
}
