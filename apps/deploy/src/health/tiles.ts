import {
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {appTitle} from '@deslop/components/components'
import {countFormat, dayOf, inZone, isSameDay, nounOf, percentOf, windowOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {Chart, HOURS, Hour, Tile, TileId, TileMark, Timeline} from '@deslop/components/wall'
import type {Health} from '@deslop/components/wall'

import {executableMark} from './marks.ts'
import type {Trouble} from './trouble.ts'

import {MACHINE} from '#inventory/contract.ts'
import type {AppId, InventoryItem, ItemId, ProcessTrack, Snapshot} from '#inventory/contract.ts'
import {CADDY_UNIT, deslopApp, itemOwner, workloadTitle, workloads} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import type {HistoryRead, Sample} from '#metrics/contract.ts'
import {slotAt} from '#metrics/history.ts'
import {bytesLabel, meansOf} from '#metrics/shared.ts'
import type {Usage} from '#metrics/shared.ts'

// A helper's name holds what it runs among other words.
const BRANDS = [
	{pattern: /\bt3 ?code\b/iu, program: 't3code'},
	{pattern: /\b(?:postgres|postgresql|pg)\b/iu, program: 'postgres'},
	{pattern: /\bredis\b/iu, program: 'redis'}
]

// The machine is strange from this share of its processor over the last half hour, however briefly it works harder.
const BUSY = 90
// The hours of a failure reach high, however little a stopped app uses, and under the still share of the processor a shiver is no busy hour.
const LOAD = {down: 2.2, still: 0.05} as const

const HELPERS = TileId.make('helpers')

// The release an app runs, and when it was installed.
export type Release = {readonly at: DateTime.Utc; readonly version: string}

export type Past = ReturnType<typeof pastOf>

export type Reads = {
	// Why each broken app stopped, as its own last words say it.
	readonly causes: Readonly<Record<ItemId, string>>
	// The last day.
	readonly history: HistoryRead
	// The range a page asked for, which its tiles draw in place of the day.
	readonly past: Option.Option<Past>
	// What the machine is running out of.
	readonly pressure: {readonly disk: Option.Option<string>; readonly memory: Option.Option<string>}
	readonly releases: Readonly<Record<string, Release>>
	readonly snapshot: Snapshot
	readonly troubles: HashMap.HashMap<ItemId, Trouble>
}

// A tile, and the items of the machine it stands for; an item of a helper stands under the tile that holds it too, which comes first.
export type Stand = {readonly items: readonly ItemId[]; readonly tile: Tile}

// The tile each item stands on, a helper's own rather than the one that holds it.
export function tilesByItem(stands: readonly Stand[]) {
	return Record.fromEntries(Array.flatMap(stands, stand => Array.map(stand.items, id => Tuple.make(id, stand.tile))))
}

function symbol(name: SymbolName) {
	return TileMark.cases.Symbol.make({symbol: name})
}

function hourOf(at: DateTime.Utc, now: DateTime.Utc) {
	// What is newer than the history belongs to its last hour.
	return Number.decrement(HOURS) - Number.max(0, Math.floor(Duration.toHours(DateTime.distance(at, now))))
}

// What the machine and every app used on average over some samples.
function readingOf(samples: readonly Sample[]) {
	return {
		means: meansOf(samples),
		read: Array.some(samples, sample => Duration.isPositive(sample.appsCoverage)),
		storage: Option.flatMap(Array.last(samples), Struct.get('storageUsed')),
		total: Option.map(Array.last(samples), Struct.get('memoryTotal'))
	}
}

// A range a page asks for, its steps worked out once for every tile.
export function pastOf(history: HistoryRead, range: Duration.Duration) {
	return {range, readings: Array.map(history.slots, found => readingOf(Option.toArray(found))), time: history.time}
}

// The day as its 24 hours.
function dayReadings(history: HistoryRead) {
	const samples = Array.getSomes(history.slots)
	const byHour = Array.groupBy(samples, sample => `${hourOf(sample.time, history.time)}`)
	return {
		hours: Array.makeBy(HOURS, at => readingOf(byHour[`${at}`] ?? [])),
		now: meansOf(Array.takeRight(samples, 2)),
		time: history.time
	}
}

function add(values: readonly Option.Option<number>[]) {
	const known = Array.getSomes(values)
	return Option.liftPredicate(Number.sumAll(known), () => Array.isArrayNonEmpty(known))
}

// What some workloads use now, together.
function usageOf(day: ReturnType<typeof dayReadings>, ids: readonly AppId[]) {
	const uses = Array.getSomes(Array.map(ids, id => Record.get(day.now.apps, id)))
	return {
		cpu: add(Array.map(uses, Struct.get('cpu'))),
		memory: add(Array.map(uses, Struct.get('memory')))
	} satisfies Usage
}

// What some workloads used together over a reading: nothing while none of them ran, none where nobody looked.
function usedIn(reading: ReturnType<typeof readingOf>, ids: readonly AppId[], measure: keyof Usage) {
	return Option.liftPredicate(
		Number.sumAll(
			Array.map(ids, id =>
				pipe(
					Record.get(reading.means.apps, id),
					Option.flatMap(Struct.get(measure)),
					Option.getOrElse(Function.constant(0))
				)
			)
		),
		() => reading.read
	)
}

// One number over a range. Its line reaches the top at `whole`, or at its own peak.
function chartOf(
	label: string,
	values: readonly Option.Option<number>[],
	options: {readonly text: (value: number) => string; readonly whole?: number}
) {
	const peak = Array.reduce(Array.getSomes(values), 0, Number.max)
	const top = options.whole ?? peak
	return Chart.make({
		label,
		peak: options.text(peak),
		steps: Array.map(
			values,
			Option.map(value => (top > 0 ? Number.round((100 * value) / top, 0) : 0))
		)
	})
}

// A tile over the range its page asked for, in place of its day.
function pastParts(
	past: Past,
	options: {
		readonly charts: (readings: readonly ReturnType<typeof readingOf>[]) => readonly Chart[]
		readonly release?: Option.Option<Release>
		readonly since?: Option.Option<DateTime.Utc>
		readonly up?: Option.Option<DateTime.Utc>
	}
) {
	const from = DateTime.subtractDuration(past.time, past.range)
	const last = Number.decrement(past.readings.length)
	const slot = Duration.divideUnsafe(past.range, past.readings.length)
	// A step longer than a reading is the average of it, so its peak says of how long.
	const whole = pipe(slot, Duration.toHours, Number.round(0), Duration.hours, Duration.max(slot))
	const each = Duration.isGreaterThan(slot, Duration.minutes(1)) ? `, ${windowOf(whole)} average` : ''
	// The first step reaches back to where the range begins, and what is newer than the last read stands on the last.
	function stepAt(at: DateTime.Utc) {
		return Number.clamp(last - slotAt(slot, past.time) + slotAt(slot, at), {maximum: last, minimum: 0})
	}
	return {
		hours: [],
		measures: [],
		timeline: Option.some(
			Timeline.make({
				charts: Array.map(options.charts(past.readings), chart =>
					Chart.make({...Struct.pick(chart, ['label', 'steps']), peak: `${chart.peak}${each}`})
				),
				from,
				marks: pipe(
					options.release ?? Option.none(),
					Option.filter(release => DateTime.isGreaterThanOrEqualTo(release.at, from)),
					Option.map(release => ({at: stepAt(release.at), label: 'Release'})),
					Option.toArray
				),
				to: past.time,
				troubled: Option.map(options.since ?? Option.none(), stepAt),
				up: options.up ?? Option.none()
			})
		)
	}
}

// What some workloads used over a range.
function loadCharts(ids: readonly AppId[]) {
	return (readings: readonly ReturnType<typeof readingOf>[]) => [
		chartOf(
			'CPU',
			Array.map(readings, reading => usedIn(reading, ids, 'cpu')),
			{text: percentOf}
		),
		chartOf(
			'Memory',
			Array.map(readings, reading => usedIn(reading, ids, 'memory')),
			{text: bytesLabel}
		)
	]
}

// The day of some workloads, each hour against their own usual one, red or amber since what is wrong with them began.
function loadHours(
	day: ReturnType<typeof dayReadings>,
	ids: readonly AppId[],
	marks: {
		readonly health: Health
		readonly release: Option.Option<Release>
		readonly since: Option.Option<DateTime.Utc>
	}
) {
	const used = Array.map(day.hours, hour => usedIn(hour, ids, 'cpu'))
	const usual = pipe(
		Array.getSomes(used),
		Array.sort(Order.Number),
		hours => Array.get(hours, Math.floor(hours.length / 2)),
		Option.getOrElse(Function.constant(0)),
		Number.sum(LOAD.still)
	)
	const from = Option.map(marks.since, at => hourOf(at, day.time))
	const released = Option.map(marks.release, release => hourOf(release.at, day.time))
	const hours = Array.map(used, (cpu, at) => {
		const much = Option.match(cpu, {
			onNone: Function.constant(0),
			onSome: value => Number.round((value + LOAD.still) / usual, 2)
		})
		const troubled = Option.exists(from, first => at >= first)
		return Hour.make({
			health: troubled ? marks.health : 'fine',
			label: pipe(
				released,
				Option.filter(hour => hour === at),
				Option.as('Release')
			),
			much: troubled ? Number.max(LOAD.down, much) : much
		})
	})
	return {
		counted: Option.some({
			label: 'Processor',
			peak: Option.some(percentOf(Array.reduce(Array.getSomes(used), 0, Number.max)))
		}),
		hours
	}
}

// A stretch of time as a figure and its word, in its largest whole unit: 3 and "days".
function lengthOf(span: Duration.Duration) {
	const parts = Duration.parts(span)
	if (parts.days > 0) return {figure: countFormat.format(parts.days), unit: nounOf(parts.days, 'day', 'days')}
	if (parts.hours > 0) return {figure: `${parts.hours}`, unit: nounOf(parts.hours, 'hour', 'hours')}
	const minutes = Number.max(1, parts.minutes)
	return {figure: `${minutes}`, unit: nounOf(minutes, 'minute', 'minutes')}
}

// What a load uses now: a word more on a page whose charts say what it used before.
function loadFacts(usage: Usage, past: Option.Option<Past>) {
	const [memory, cpu] = Option.isSome(past) ? ['Memory now', 'CPU now'] : ['Memory', 'Processor']
	return [
		...Option.toArray(Option.map(usage.memory, value => ({label: memory, value: bytesLabel(value)}))),
		...Option.toArray(Option.map(usage.cpu, value => ({label: cpu, value: percentOf(value)})))
	]
}

function upWords(item: InventoryItem, now: DateTime.Utc) {
	return Option.match(item.started, {
		onNone: () => ({figure: item.running ? 'On' : 'Off', words: ''}),
		onSome: at => {
			const up = lengthOf(DateTime.distance(at, now))
			return {figure: up.figure, words: `${up.unit} up`}
		}
	})
}

function share(value: Option.Option<number>, whole: Option.Option<number>) {
	return Option.zipWith(
		value,
		Option.filter(whole, all => all > 0),
		(part, all) => part / all
	)
}

function shareText(value: number) {
	return percentOf(Number.round(value * 100, 0))
}

// The machine: its processor over the last half hour, then its memory and disk, the one it runs out of before the others.
function machineTile(day: ReturnType<typeof dayReadings>, reads: Reads) {
	const total = Option.some(Number.sumAll(Array.map(reads.history.disks, Struct.get('total'))))
	const used = Option.some(Number.sumAll(Array.map(reads.history.disks, Struct.get('used'))))
	const [strange, calm] = Array.partition(
		[
			{
				cause: pipe(
					day.now.machine.cpu,
					Option.filter(value => value >= BUSY),
					Option.map(Function.constant('The processor has no room left'))
				),
				label: 'CPU',
				now: Option.map(day.now.machine.cpu, value => value / 100),
				share: (reading: ReturnType<typeof readingOf>) => Option.map(reading.means.machine.cpu, value => value / 100),
				words: 'processor'
			},
			{
				cause: reads.pressure.memory,
				label: 'Memory',
				now: share(day.now.machine.memory, Option.flatMap(Array.last(day.hours), Struct.get('total'))),
				share: (reading: ReturnType<typeof readingOf>) => share(reading.means.machine.memory, reading.total),
				words: 'memory'
			},
			{
				cause: reads.pressure.disk,
				label: 'Disk',
				now: share(used, total),
				share: (reading: ReturnType<typeof readingOf>) => share(reading.storage, total),
				words: 'disk'
			}
		],
		measure => (Option.isSome(measure.cause) ? Result.succeed(measure) : Result.fail(measure))
	)
	const measures = [...strange, ...calm]
	const drawn = Array.map(measures, measure => ({
		figure: Option.match(measure.now, {onNone: Function.constant('–'), onSome: shareText}),
		hours: Array.map(day.hours, (hour, at) =>
			Hour.make({
				health: Option.isSome(measure.cause) && at === Number.decrement(HOURS) ? 'odd' : 'fine',
				much: Option.match(measure.share(hour), {onNone: Function.constant(0), onSome: filled => Hour.full(filled)})
			})
		),
		words: measure.words
	}))
	const lead = drawn[0]
	return Tile.make({
		brief: Option.map(Array.head(drawn), Struct.get('figure')),
		cause: Option.flatMap(Array.head(strange), Struct.get('cause')),
		facts: [],
		figure: lead?.figure ?? '–',
		health: Array.isArrayEmpty(strange) ? 'fine' : 'odd',
		hours: lead?.hours ?? [],
		id: TileId.make(MACHINE),
		mark: Option.some(symbol('cpu')),
		measures: Array.drop(drawn, 1),
		name: 'Machine',
		words: lead?.words ?? '',
		...Option.match(reads.past, {
			onNone: () => ({}),
			onSome: past =>
				pastParts(past, {
					charts: readings =>
						Array.map(measures, measure =>
							chartOf(measure.label, Array.map(readings, measure.share), {text: shareText, whole: 1})
						)
				})
		})
	})
}

// An address that does not work as it should, though what serves it does.
function brokenSite(row: Row) {
	return Array.findFirst(row.exposures, site => row.item.running && site.health !== 'quiet')
}

function siteOf(row: Row) {
	return pipe(row.exposures, Array.map(Struct.get('url')), Option.firstSomeOf)
}

// What stands on a tile of one service or container, whoever it belongs to.
function workloadTile(
	row: Row,
	day: ReturnType<typeof dayReadings>,
	reads: Reads,
	options: {readonly down: Health; readonly release: Option.Option<Release>}
) {
	const ids = [itemOwner(row.item)]
	const usage = usageOf(day, ids)
	const trouble = HashMap.get(reads.troubles, row.item.id)
	const since = Option.map(trouble, Struct.get('since'))
	const site = brokenSite(row)
	const health = Option.match(trouble, {
		onNone: () => (Option.isSome(site) ? 'odd' : 'fine'),
		onSome: Function.constant(options.down)
	}) satisfies Health
	return {
		...pipe(
			trouble,
			Option.map(found => {
				const down = lengthOf(DateTime.distance(found.since, day.time))
				return {
					cause: Option.some(reads.causes[row.item.id] ?? found.reason),
					// How long it has been down or, where it comes back for a while each time, how often this hour.
					...Option.match(found.restarts, {
						onNone: () => ({figure: down.figure, words: `${down.unit} down`}),
						onSome: restarts => ({
							figure: countFormat.format(restarts),
							words: `${nounOf(restarts, 'restart', 'restarts')} this hour`
						})
					})
				}
			}),
			Option.orElse(() =>
				Option.map(site, found => ({
					cause: Option.map(found.failure, Struct.get('reason')),
					figure: '1',
					words: 'address down'
				}))
			),
			Option.getOrElse(() => ({cause: Option.none<string>(), ...upWords(row.item, day.time)}))
		),
		brief: Option.map(usage.memory, bytesLabel),
		facts: [
			// What is down uses nothing.
			...(row.item.running ? loadFacts(usage, reads.past) : []),
			...Option.toArray(Option.map(options.release, found => ({label: 'Release', value: found.version})))
		],
		health,
		...Option.match(reads.past, {
			onNone: () => loadHours(day, ids, {health, release: options.release, since}),
			onSome: past =>
				pastParts(past, {
					charts: loadCharts(ids),
					release: options.release,
					since,
					up: Option.filter(row.item.started, () => health === 'fine')
				})
		}),
		url: siteOf(row)
	}
}

// What stands for a helper: the logo of what it runs, or a symbol of what it is for.
function markOf(name: string, item: InventoryItem) {
	if (item.name === CADDY_UNIT) return symbol('globe')
	if (Option.contains(item.scheduled, true)) return symbol('clock')
	const main = pipe(
		item.processes,
		Option.flatMap(
			Array.reduce(Option.none<ProcessTrack>(), (most, process) =>
				Option.exists(most, held => held.memory >= process.memory) ? most : Option.some(process)
			)
		),
		Option.match({onNone: Function.constant(''), onSome: Struct.get('name')})
	)
	return pipe(
		BRANDS,
		Array.findFirst(brand => Option.isSome(String.match(`${name} ${main}`, brand.pattern))),
		Option.match({onNone: Function.constant(name), onSome: Struct.get('program')}),
		executableMark,
		Option.match({
			onNone: () => {
				if (Option.isSome(String.match(name, /preview/iu))) return symbol('rectangle.on.rectangle')
				return symbol(item.kind === 'container' ? 'cube' : 'server.rack')
			},
			onSome: source => TileMark.cases.Logo.make({source})
		})
	)
}

// What a helper belongs to, which the first word of its name says, such as the containers an agent opens together.
function familyOf(item: InventoryItem) {
	if (Option.isSome(String.match(item.name, /^deslop-[a-z0-9-]+-update\.service$/u))) return 'Updates'
	if (item.name === CADDY_UNIT) return 'Proxy'
	return pipe(item.name, String.match(/^[^_.-]+/u), Option.match({onNone: () => item.name, onSome: found => found[0]}))
}

// A job between its runs: when it runs next.
function nextWords(rows: readonly Row[], now: DateTime.Utc) {
	const next = Array.getSomes(Array.map(rows, row => row.item.next))
	if (!Array.isArrayNonEmpty(next)) return {figure: '–', words: 'not planned'}
	const at = Array.min(next, DateTime.Order)
	return {figure: inZone(at, 'minute'), words: isSameDay(at, now) ? 'next run' : `next run, ${dayOf(at, now)}`}
}

// The helpers that work, one tile for each or for all of a kind.
function helperStand(
	rows: Array.NonEmptyReadonlyArray<Row>,
	name: string,
	reads: {readonly day: ReturnType<typeof dayReadings>; readonly past: Option.Option<Past>}
) {
	const day = reads.day
	const first = rows[0]
	const ids = Array.map(rows, row => itemOwner(row.item))
	const isJob = Option.contains(first.item.scheduled, true)
	const alone = isJob ? nextWords(rows, day.time) : upWords(first.item, day.time)
	return {
		items: Array.map(rows, row => row.item.id),
		tile: Tile.make({
			...(rows.length > 1 && !isJob ? {figure: countFormat.format(rows.length), words: 'running'} : alone),
			brief: isJob ? Option.none() : Option.map(usageOf(day, ids).memory, bytesLabel),
			facts: loadFacts(usageOf(day, ids), reads.past),
			health: 'fine',
			id: TileId.make(rows.length > 1 ? `kind:${name}` : first.item.id),
			mark: Option.some(markOf(name, first.item)),
			name,
			url: rows.length > 1 ? Option.none() : siteOf(first),
			within: Option.some(HELPERS),
			...Option.match(reads.past, {
				onNone: () => loadHours(day, ids, {health: 'fine', release: Option.none(), since: Option.none()}),
				onSome: past =>
					pastParts(past, {
						charts: loadCharts(ids),
						up: Option.filter(first.item.started, () => rows.length === 1 && !isJob)
					})
			})
		})
	} satisfies Stand
}

function helperName(item: InventoryItem) {
	return item.name === CADDY_UNIT ? 'Proxy' : workloadTitle(item)
}

// The whole screen: the machine, each app, and the helpers. A helper in trouble leaves their tile and stands beside the apps, red only when the proxy is down, since no app is reached without it.
export function standsOf(reads: Reads) {
	const day = dayReadings(reads.history)
	const rows = workloads(reads.snapshot.items)
	const byApp = pipe(
		rows,
		Array.filter(row => Option.isSome(deslopApp(row.item))),
		Record.fromIterableWith(row => Tuple.make(Option.getOrElse(deslopApp(row.item), Function.constant('')), row))
	)
	const apps = Array.flatMap(APP_NAMES, app =>
		Option.toArray(
			pipe(
				byApp,
				Record.get(app),
				Option.map(
					row =>
						({
							items: [row.item.id, ...Array.map(row.exposures, Struct.get('id'))],
							tile: Tile.make({
								...workloadTile(row, day, reads, {down: 'broken', release: Record.get(reads.releases, app)}),
								id: TileId.make(app),
								name: appTitle(app)
							})
						}) satisfies Stand
				)
			)
		)
	)
	const standing = HashSet.fromIterable(Array.flatMap(apps, Struct.get('items')))
	const [troubled, working] = pipe(
		rows,
		Array.filter(
			row => (row.item.kind === 'service' || row.item.kind === 'container') && !HashSet.has(standing, row.item.id)
		),
		Array.partition(row =>
			HashMap.has(reads.troubles, row.item.id) || Option.isSome(brokenSite(row))
				? Result.succeed(row)
				: Result.fail(row)
		)
	)
	const held = pipe(
		working,
		Array.groupBy(row => familyOf(row.item)),
		Record.values,
		Array.map(kind =>
			helperStand(kind, kind.length > 1 ? familyOf(kind[0].item) : helperName(kind[0].item), {day, past: reads.past})
		),
		Array.sortWith(stand => String.toLowerCase(stand.tile.name), Order.String)
	)
	return [
		{items: [MACHINE], tile: machineTile(day, reads)},
		...apps,
		...Array.map(troubled, row => ({
			items: [row.item.id],
			tile: Tile.make({
				...workloadTile(row, day, reads, {
					down: row.item.name === CADDY_UNIT ? 'broken' : 'odd',
					release: Option.none()
				}),
				id: TileId.make(row.item.id),
				mark: Option.some(markOf(helperName(row.item), row.item)),
				name: helperName(row.item)
			})
		})),
		...(Array.isArrayEmpty(held)
			? []
			: [
					{
						items: Array.flatMap(held, Struct.get('items')),
						tile: Tile.make({
							brief: Option.some(countFormat.format(held.length)),
							facts: [],
							figure: countFormat.format(held.length),
							health: 'fine',
							hours: [],
							id: HELPERS,
							name: 'Helpers',
							words: nounOf(held.length, 'helper', 'helpers')
						})
					}
				]),
		...held
	] satisfies readonly Stand[]
}
