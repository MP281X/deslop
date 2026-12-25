import './system.css'

import {
	Array,
	Cause,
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
	String,
	Struct,
	pipe
} from 'effect'
import type {DateTime} from 'effect'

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

import {failureAlert} from '#src/shared/components.ts'
import {dayOf, inZone, isSameDay, noneOf} from '#src/shared/format.ts'
import {appMarks} from '#src/shared/marks.ts'
import type {Press, Selection} from '#src/shared/model.ts'
import {WallRange} from '#src/shared/range.ts'
import {shellProblem} from '#src/shared/shell.ts'
import {Hour, PASTE, Tile, TileMark, TilePress, TileRemoval, Wall, partColor, tileColor} from '#src/shared/wall.ts'
import type {Health, Timeline, WallScreenOptions} from '#src/shared/wall.ts'

// How high an hour's usual stands over one with nothing in it.
const USUAL = 0.25
// How many marks fit comfortably on one collapsed chat line without crowding a phone.
const LINE_MARKS = 6

const icons: Record.ReadonlyRecord<string, string> = appMarks

export const TONES = {broken: 'error', fine: undefined, odd: 'warning'} as const satisfies Record<Health, unknown>

// An app's own icon by its name in the catalog, as a mark.
export function appIcon(app: string) {
	return pipe(icons, Record.get(app), Option.match({onNone: () => ({}), onSome: source => ({pixel: true, source})}))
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
		lead: TileIcon(h, Tile.face(tile)),
		title: tile.name
	})
}

// A wall's tiles as rows, what needs a look first.
function rowsOf(wall: Wall) {
	const found = Array.groupBy(Wall.drawn(wall), Struct.get('health'))
	return [...(found.broken ?? []), ...(found.odd ?? []), ...(found.fine ?? [])]
}

// The colour a tile's line or a share's bar is drawn in: its app's, deep enough to read as a thin line on white.
function ink(color: ReturnType<typeof tileColor>) {
	return Option.match(color, {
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
	return Array.map(tiles, (tile, at) =>
		options
			.open(RowLink(h, Option.some(Tile.address(tile.id))), ROW_OPEN, tile.id)
			.key(tile.id)
			.class('ui-row')
			.attrs({
				'aria-current': options.chosen && Option.contains(options.shown, tile) ? 'true' : undefined,
				'aria-label': `${tile.health === 'fine' && !tile.dimmed ? `${tile.name}, fine` : tile.name}, ${endOf(tile)}`,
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

// How an opened tile stands: since when it runs over the range asked for, else its figure.
function stateOf(tile: Tile) {
	return pipe(
		tile.timeline,
		Option.flatMap(timeline => Option.map(timeline.up, at => `up since ${momentOf(at, timeline.to)}`)),
		Option.getOrElse(() => standing(tile))
	)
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
					trailing: Array.join([...Option.toArray(found.now), peakText(found.peak)], ' · ')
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
				trailing: pipe(tile.counted, Option.flatMap(Struct.get('peak')), Option.map(peakText), Option.getOrUndefined)
			}),
		// A day with anything in it stands over one with nothing, however little.
		...Array.map(tile.measures, measure =>
			chart(h, {
				from: Option.getOrElse(measure.from, Function.constant('24 h ago')),
				label: measure.words,
				marks: labelsOf(measure.hours),
				steps: Option.isNone(measure.from)
					? daySteps(measure.hours)
					: Array.map(measure.hours, day => ({
							reach: Option.some(Number.max(Hour.reach(day), 0.03 * Number.min(1, day.much)))
						})),
				to: Option.isNone(measure.from) ? 'Now' : 'Today',
				trailing: Array.join(
					[
						measure.figure,
						...Option.toArray(
							pipe(
								tile.counted,
								Option.filter(() => Tile.counts(tile, measure)),
								Option.flatMap(Struct.get('peak')),
								Option.map(peakText)
							)
						)
					],
					' · '
				)
			})
		),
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
	}
) {
	const section = Opened(h, {chosen: options.chosen, href: Tile.address(tile.id), label: tile.name}).style(
		ink(tileColor(tile, options.app))
	)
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
			.children(Array.join([String.capitalize(stateOf(tile)), ...Option.toArray(tile.cause)], ' · ')),
		...(Array.isReadonlyArrayNonEmpty(options.held)
			? [
					h.div
						.class('ui-opened-held ui-rows')
						.children(
							...links(h, options.held, {
								app: options.app,
								chosen: false,
								open: options.screen.selection.select,
								shown: Option.none()
							})
						)
				]
			: openedParts(h, tile, Option.some(options.screen)))
	)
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

// Who is in trouble, named on the one collapsed line without opening.
function troubledHeadline(troubled: Array.NonEmptyReadonlyArray<Tile>) {
	const lead = troubled[0]
	if (troubled.length === 1) return lead.name
	if (troubled.length === 2) return `${lead.name}, ${troubled[1]?.name ?? ''}`
	return `${lead.name} +${Number.decrement(troubled.length)}`
}

function lineMarks<M>(h: Html.H<M>, tiles: readonly Tile[]) {
	return pipe(
		tiles,
		Array.take(LINE_MARKS),
		Array.map(tile => TileIcon(h, Tile.face(tile)))
	)
}

// One opened tile's charts, shares, facts or held rows for a chat card's body, with an optional compact header when shown beside other rows.
export function TileCardBody<M>(
	h: Html.H<M>,
	tile: Tile,
	options: {readonly app: string; readonly header?: boolean | undefined; readonly held?: readonly Tile[]}
) {
	const held = options.held ?? []
	const parts = Array.isReadonlyArrayNonEmpty(held) ? [plainRows(h, held)] : openedParts(h, tile, Option.none())
	const content = [
		...(options.header === true
			? [
					h.header.children(
						TileIcon(h, Tile.face(tile)),
						h.h2.children(tile.name),
						h.span.attr('data-tone', TONES[tile.health]).children(stateOf(tile))
					)
				]
			: []),
		...Option.toArray(Option.map(tile.cause, cause => h.p.children(cause))),
		...parts
	]
	if (!Array.some(content, Predicate.isTruthy)) return undefined
	return h.section
		.class('ui-opened')
		.style(ink(tileColor(tile, options.app)))
		.children(...content)
}

// One tile alone as a collapsed chat line: its name in colour with what is wrong, else fine with its figure.
function aloneCard<M>(h: Html.H<M>, tile: Tile, options: {readonly app: string; readonly held: readonly Tile[]}) {
	const body = TileCardBody(h, tile, options)
	const marks = [TileIcon(h, Tile.face(tile))]
	if (tile.health !== 'fine') {
		return AnswerCard(h, {
			body,
			detail: Array.join([standing(tile), ...Option.toArray(tile.cause)], ' · '),
			headline: tile.name,
			marks,
			tone: TONES[tile.health]
		})
	}
	return AnswerCard(h, {
		body,
		detail: tile.dimmed ? endOf(tile) : stateOf(tile),
		headline: tile.dimmed ? tile.name : `${tile.name} fine`,
		marks
	})
}

// The same list as one grey line in a chat: icons and a short answer, with trouble named in colour on the line itself; a tap opens the list or single item in place.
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
	if (Predicate.isUndefined(first)) {
		return [AnswerCard(h, {headline: noneOf(options.noun), marks: [Mark(h, appIcon(options.app))]})]
	}
	if (Array.isReadonlyArrayEmpty(others)) {
		return [aloneCard(h, first, {app: options.app, held: Wall.held(wall, first.id)})]
	}
	const tiles = [first, ...others]
	const troubled = Array.filter(tiles, tile => tile.health !== 'fine')
	const body = plainRows(h, tiles)
	if (Array.isReadonlyArrayNonEmpty(troubled)) {
		const lead = troubled[0]
		return [
			AnswerCard(h, {
				body,
				detail: troubled.length === 1 ? standing(lead) : verdict(tiles, options),
				headline: troubledHeadline(troubled),
				marks: lineMarks(h, troubled),
				tone: TONES[lead.health]
			})
		]
	}
	if (Array.every(tiles, Struct.get('dimmed'))) {
		return [AnswerCard(h, {body, headline: noneOf(options.noun), marks: lineMarks(h, tiles)})]
	}
	const [only, ...moreActive] = Array.filter(tiles, tile => !tile.dimmed)
	if (options.count === 1 && Predicate.isNotUndefined(only) && Array.isReadonlyArrayEmpty(moreActive)) {
		return [
			AnswerCard(h, {body, detail: endOf(only), headline: `${only.name} fine`, marks: [TileIcon(h, Tile.face(only))]})
		]
	}
	return [
		AnswerCard(h, {
			body,
			headline: options.count > 1 ? `All ${options.count} fine` : 'All fine',
			marks: lineMarks(h, tiles)
		})
	]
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
	const chosen = Option.flatMap(screen.wall, wall => Wall.opened(wall, screen.opened))
	const shown = Option.orElse(chosen, () =>
		pipe(
			screen.wall,
			Option.flatMap(wall => Array.head(rowsOf(wall))),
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
												screen
											})
										)
									),
									rows: links(h, rowsOf(wall), {
										app: options.app,
										chosen: Option.isSome(chosen),
										open: screen.selection.select,
										shown: Option.map(shown, Struct.get('on'))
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
				opened: Option.map(shown, found => ({
					back: Option.map(chosen, open => ({
						// The list, or the tile that holds this one.
						...(open.on === open.tile
							? {href: '/', label: options.name}
							: {href: Tile.address(open.on.id), label: open.on.name}),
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
