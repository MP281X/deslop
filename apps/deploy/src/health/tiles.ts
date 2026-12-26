import {
	Array,
	DateTime,
	Duration,
	Equal,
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

import {appTitle} from '@deslop/components/components'
import {countFormat, dayOf, inZone, isSameDay, nounOf, percentOf, windowOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {APPS_BY_USE, Chart, HOURS, Hour, Tile, TileId, TileMark, TilePart, Timeline} from '@deslop/components/wall'
import type {Health} from '@deslop/components/wall'

import {BRANDS} from './marks.ts'
import {standingCrashes} from './trouble.ts'
import type {Trouble} from './trouble.ts'

import {MACHINE} from '#inventory/contract.ts'
import type {AppId, AppStarts, InventoryItem, ItemId, Snapshot} from '#inventory/contract.ts'
import {CADDY_UNIT, itemOwner, workloadTitle, workloads} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'
import type {HistoryRead, Sample} from '#metrics/contract.ts'
import {midOf, slotAt} from '#metrics/history.ts'
import {bytesLabel, meansOf} from '#metrics/shared.ts'
import type {Usage} from '#metrics/shared.ts'

// The machine is strange from this share of its processor over the last half hour, however briefly it works harder.
const BUSY = 90
// The hours of a failure reach high, however little a stopped app uses, and under the still share of the processor a shiver is no busy hour.
const LOAD = {down: 2.2, still: 0.05} as const

// What a load uses, its memory first, which its row ends with.
const LOADS = [
	{label: 'Memory', measure: 'memory', symbol: 'memorychip', text: bytesLabel},
	{label: 'CPU', measure: 'cpu', symbol: 'cpu', text: percentOf}
] as const
// The machine names this many of those who use the most memory.
const HEAVIEST = 5

const HELPERS = TileId.make('helpers')

// The installed release and its folder time.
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
	readonly starts: AppStarts
	readonly troubles: HashMap.HashMap<ItemId, Trouble>
}

// A tile, and the items of the machine it stands for; an item of a helper stands under the tile that holds it too, which comes first.
export type Stand = {readonly items: readonly ItemId[]; readonly tile: Tile}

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
		read: Array.some(samples, sample => Option.isSome(sample.apps)),
		storage: Option.flatMap(Array.last(samples), Struct.get('storageUsed')),
		total: Option.map(Array.last(samples), Struct.get('memoryTotal'))
	}
}

// A range a page asks for, its steps worked out once for every tile, each with when it stood.
export function pastOf(history: HistoryRead, range: Duration.Duration) {
	return {
		range,
		readings: Array.map(history.slots, found => ({...readingOf(Option.toArray(found)), at: Option.map(found, midOf)})),
		time: history.time
	}
}

// The day as its 24 hours.
function dayReadings(history: HistoryRead) {
	const samples = Array.getSomes(history.slots)
	const byHour = Array.groupBy(samples, sample => `${hourOf(midOf(sample), history.time)}`)
	return {
		hours: Array.makeBy(HOURS, at => readingOf(byHour[`${at}`] ?? [])),
		// The processor jumps, so what it uses now is its last half hour's average; memory is as last read, or the last average that has the apps where that reading missed them.
		now: {
			cpu: meansOf(Array.takeRight(samples, 2)),
			memory: pipe(
				history.latest,
				Option.filter(point => Option.isSome(point.apps)),
				Option.orElse(() => Array.findLast(samples, sample => Option.isSome(sample.apps))),
				Option.toArray,
				meansOf
			)
		},
		time: history.time
	}
}

function add(values: readonly Option.Option<number>[]) {
	const known = Array.getSomes(values)
	return Option.liftPredicate(Number.sumAll(known), () => Array.isArrayNonEmpty(known))
}

// What some workloads use now, together.
function usageOf(day: ReturnType<typeof dayReadings>, ids: readonly AppId[]) {
	function used(measure: keyof Usage) {
		return add(Array.map(ids, id => pipe(day.now[measure].apps, Record.get(id), Option.flatMap(Struct.get(measure)))))
	}
	return {cpu: used('cpu'), memory: used('memory')} satisfies Usage
}

// When an hour of the day stood: the last one, as high as now, is this clock hour.
function timeOf(
	day: ReturnType<typeof dayReadings>,
	at: number,
	used: Option.Option<number>,
	now: Option.Option<number>
) {
	return Option.some(
		at === Number.decrement(HOURS) && Option.isSome(used) && Equal.equals(used, now)
			? Hour.clockAt(day.time, 0)
			: Hour.rollingAt(day.time, at)
	)
}

// The hours of a day, the last no lower than what it stands at now.
function upTo(now: Option.Option<number>, hours: readonly Option.Option<number>[]) {
	return Array.map(hours, (used, at) =>
		at === Number.decrement(HOURS) ? Order.max(Option.makeOrder(Order.Number))(used, now) : used
	)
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
	readings: Past['readings'],
	options: {
		readonly now: Option.Option<number>
		readonly text: (value: number) => string
		readonly used: (reading: Past['readings'][number]) => Option.Option<number>
		readonly whole?: number
	}
) {
	const values = Array.map(readings, options.used)
	const peak = Array.reduce(Array.getSomes(values), 0, Number.max)
	const top = options.whole ?? peak
	return Chart.make({
		label,
		now: Option.map(options.now, options.text),
		// What it stands at now may be higher than any step's average.
		peak: options.text(Array.reduce(Option.toArray(options.now), peak, Number.max)),
		peakAt: pipe(
			Hour.peakIndex(values),
			Option.flatMap(at => Array.get(readings, at)),
			Option.flatMap(Struct.get('at'))
		),
		steps: Array.map(
			values,
			Option.map(value => (top > 0 ? Number.round((100 * value) / top, 0) : 0))
		),
		values: Array.map(values, Option.map(options.text))
	})
}

// When something was wrong: since one moment, or at a few that passed by themselves.
type Troubled = {readonly at: readonly DateTime.Utc[]; readonly since: Option.Option<DateTime.Utc>}

const CALM: Troubled = {at: [], since: Option.none()}

// The steps in which something was wrong, of a line from one moment to its last step. What passed before it began is not on it.
function stepsIn(
	troubled: Troubled,
	line: {readonly from: DateTime.Utc; readonly last: number; readonly stepAt: (at: DateTime.Utc) => number}
) {
	return Option.match(troubled.since, {
		onNone: () =>
			pipe(troubled.at, Array.filter(DateTime.isGreaterThan(line.from)), Array.map(line.stepAt), Array.dedupe),
		onSome: since => Array.range(line.stepAt(since), line.last)
	})
}

// A tile over the range its page asked for, in place of its day.
function pastParts(
	past: Past,
	options: {
		readonly charts: (readings: Past['readings']) => readonly Chart[]
		readonly release?: Option.Option<Release>
		readonly troubled?: Troubled
		readonly up?: Option.Option<DateTime.Utc>
	}
) {
	const from = DateTime.subtractDuration(past.time, past.range)
	const last = Number.decrement(past.readings.length)
	const slot = Duration.divideUnsafe(past.range, past.readings.length)
	// A step longer than a reading is the average of it, so its peak says of how long, unless that is what it stands at now.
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
				charts: Array.map(options.charts(past.readings), chart => {
					const isNow = Option.contains(chart.now, chart.peak)
					return Chart.make({
						...Struct.pick(chart, ['label', 'now', 'steps', 'values']),
						peak: isNow ? chart.peak : `${chart.peak}${each}`,
						// The first step reaches back past where the range begins.
						peakAt: isNow ? Option.none() : Option.map(chart.peakAt, DateTime.max(from))
					})
				}),
				from,
				marks: pipe(
					options.release ?? Option.none(),
					Option.filter(release => DateTime.isGreaterThanOrEqualTo(release.at, from)),
					Option.map(release => ({at: stepAt(release.at), label: 'Release'})),
					Option.toArray
				),
				to: past.time,
				troubled: stepsIn(options.troubled ?? CALM, {from, last, stepAt}),
				up: options.up ?? Option.none()
			})
		)
	}
}

// What some workloads used over a range, and now.
function loadCharts(ids: readonly AppId[], now: Usage) {
	return (readings: Past['readings']) =>
		Array.map(LOADS, load =>
			chartOf(load.label, readings, {
				now: now[load.measure],
				text: load.text,
				used: reading => usedIn(reading, ids, load.measure)
			})
		)
}

// The day of some workloads in one measure, each hour against their own usual one, red or amber where something was wrong with them.
function hoursOf(
	day: ReturnType<typeof dayReadings>,
	load: {readonly now: Option.Option<number>; readonly used: readonly Option.Option<number>[]},
	marks: {
		readonly health: Health
		readonly release: Option.Option<Release>
		readonly text: (value: number) => string
		readonly troubled: Troubled
	}
) {
	const usual = pipe(
		Array.getSomes(load.used),
		Array.sort(Order.Number),
		hours => Array.get(hours, Math.floor(hours.length / 2)),
		Option.getOrElse(Function.constant(0)),
		Number.sum(LOAD.still)
	)
	const wrong = HashSet.fromIterable(
		stepsIn(marks.troubled, {
			from: DateTime.subtract(day.time, {hours: HOURS}),
			last: Number.decrement(HOURS),
			stepAt: at => hourOf(at, day.time)
		})
	)
	const released = Option.map(marks.release, release => hourOf(release.at, day.time))
	const peak = Hour.peakIndex(load.used)
	return Array.map(load.used, (value, at) => {
		const much = Option.match(value, {
			onNone: Function.constant(0),
			onSome: used => Number.round((used + LOAD.still) / usual, 2)
		})
		const troubled = HashSet.has(wrong, at)
		return Hour.make({
			at: timeOf(day, at, value, load.now),
			health: troubled ? marks.health : 'fine',
			label: pipe(
				released,
				Option.filter(hour => hour === at),
				Option.as('Release')
			),
			much: troubled ? Number.max(LOAD.down, much) : much,
			peak: Option.contains(peak, at),
			value: Option.map(value, marks.text)
		})
	})
}

// The day of some workloads: their processor's, which the wall draws, and each measure's with what they use now. What is down uses nothing, so its day stands alone.
function dayParts(
	day: ReturnType<typeof dayReadings>,
	ids: readonly AppId[],
	marks: Omit<Parameters<typeof hoursOf>[2], 'text'> & {readonly running: boolean}
) {
	const now = usageOf(day, ids)
	const used = Array.map(day.hours, hour => usedIn(hour, ids, 'cpu'))
	const hours = hoursOf(day, {now: Option.none(), used}, {...marks, text: percentOf})
	return {
		counted: Option.some({
			label: 'CPU',
			peak: Option.some(percentOf(Array.reduce(Array.getSomes(used), 0, Number.max)))
		}),
		hours,
		measures: Array.flatMap(marks.running ? LOADS : [], load =>
			Option.toArray(
				Option.map(now[load.measure], value => ({
					figure: load.text(value),
					hours:
						load.measure === 'cpu'
							? hours
							: hoursOf(
									day,
									{
										now: now[load.measure],
										used: upTo(
											now[load.measure],
											Array.map(day.hours, hour => usedIn(hour, ids, load.measure))
										)
									},
									// The release is told once.
									{...marks, release: Option.none(), text: load.text}
								),
					symbol: Option.some(load.symbol),
					words: load.label
				}))
			)
		)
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

// The machine: its processor's day over the levels of its memory and disk, the one it runs out of before the others, then who uses the most memory.
function machineTile(
	day: ReturnType<typeof dayReadings>,
	reads: Reads,
	beside: {readonly rows: readonly Row[]; readonly stands: readonly Stand[]}
) {
	const memory = Record.fromIterableWith(beside.rows, row =>
		Tuple.make(row.item.id, usageOf(day, [itemOwner(row.item)]).memory)
	)
	const users = pipe(
		beside.stands,
		Array.map(stand => ({
			memory: pipe(
				stand.items,
				Array.map(id => Option.flatten(Record.get(memory, id))),
				add,
				Option.getOrElse(Function.constant(0))
			),
			tile: stand.tile
		})),
		Array.filter(user => user.memory > 0),
		Array.sortWith(Struct.get('memory'), Order.flip(Order.Number)),
		Array.take(HEAVIEST)
	)
	const most = pipe(users, Array.map(Struct.get('memory')), Array.reduce(0, Number.max))
	const total = Option.some(Number.sumAll(Array.map(reads.history.disks, Struct.get('total'))))
	const used = Option.some(Number.sumAll(Array.map(reads.history.disks, Struct.get('used'))))
	const [strange, calm] = Array.partition(
		[
			{
				cause: pipe(
					day.now.cpu.machine.cpu,
					Option.filter(value => value >= BUSY),
					Option.map(Function.constant('The CPU has no room left'))
				),
				label: 'CPU',
				now: Option.map(day.now.cpu.machine.cpu, value => value / 100),
				share: (reading: ReturnType<typeof readingOf>) => Option.map(reading.means.machine.cpu, value => value / 100),
				symbol: 'cpu',
				words: 'CPU'
			},
			{
				cause: reads.pressure.memory,
				label: 'Memory',
				now: Option.map(reads.history.latest, point => point.memoryUsed / point.memoryTotal),
				share: (reading: ReturnType<typeof readingOf>) => share(reading.means.machine.memory, reading.total),
				symbol: 'memorychip',
				words: 'memory'
			},
			{
				cause: reads.pressure.disk,
				label: 'Disk',
				now: share(used, total),
				share: (reading: ReturnType<typeof readingOf>) => share(reading.storage, total),
				symbol: 'internaldrive',
				words: 'disk'
			}
		] as const,
		measure => (Option.isSome(measure.cause) ? Result.succeed(measure) : Result.fail(measure))
	)
	const measures = [...strange, ...calm]
	const lead = Array.head(measures)
	const figure = pipe(lead, Option.flatMap(Struct.get('now')), Option.map(shareText))
	return Tile.make({
		brief: figure,
		// The first says why under its own figure, any other after its name.
		cause: Option.liftPredicate(
			pipe(
				strange,
				Array.flatMap((measure, at) =>
					Array.map(Option.toArray(measure.cause), cause => (at === 0 ? cause : `${measure.label}: ${cause}`))
				),
				Array.join(' · ')
			),
			String.isNonEmpty
		),
		facts: [],
		figure: Option.getOrElse(figure, Function.constant('–')),
		health: Array.isArrayEmpty(strange) ? 'fine' : 'odd',
		id: TileId.make(MACHINE),
		mark: Option.some(symbol('cpu')),
		name: 'Machine',
		words: Option.match(lead, {onNone: Function.constant(''), onSome: Struct.get('words')}),
		...Option.match(reads.past, {
			onNone: () => ({
				hours: Array.flatMap(Option.toArray(lead), measure => {
					const shares = upTo(
						measure.now,
						Array.map(day.hours, hour => measure.share(hour))
					)
					const peak = Hour.peakIndex(shares)
					return Array.map(shares, (filled, at) =>
						Hour.make({
							// The processor's is an average, no reading of this hour.
							at: timeOf(day, at, filled, measure.label === 'CPU' ? Option.none() : measure.now),
							health: Option.isSome(measure.cause) && at === Number.decrement(HOURS) ? 'odd' : 'fine',
							much: Option.match(filled, {onNone: Function.constant(0), onSome: level => Hour.full(level)}),
							peak: Option.contains(peak, at),
							value: Option.map(filled, shareText)
						})
					)
				}),
				parts: [
					...pipe(
						Array.drop(measures, 1),
						Array.map(measure =>
							Option.map(measure.now, level =>
								TilePart.make({
									mark: Option.some(symbol(measure.symbol)),
									name: measure.label,
									share: level,
									value: shareText(level)
								})
							)
						),
						Array.getSomes
					),
					// Who uses the most memory, each against the first of them.
					...Array.map(users, (user, at) =>
						TilePart.make({
							apart: at === 0,
							mark: Option.some(Tile.face(user.tile)),
							name: user.tile.name,
							share: user.memory / most,
							value: bytesLabel(user.memory)
						})
					)
				]
			}),
			onSome: past =>
				pastParts(past, {
					charts: readings =>
						Array.map(measures, measure =>
							chartOf(measure.label, readings, {now: measure.now, text: shareText, used: measure.share, whole: 1})
						)
				})
		})
	})
}

// An address that does not work as it should, though what serves it does.
function brokenSite(row: Row) {
	return pipe(
		row.site,
		Option.filter(() => row.item.running),
		Option.flatMap(Struct.get('failure'))
	)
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
	const site = brokenSite(row)
	// What crashed and came back, while nothing is wrong with it now.
	const crashed = pipe(
		row.item.app,
		Option.filter(() => Option.isNone(trouble)),
		Option.flatMap(app =>
			standingCrashes(app, {
				now: day.time,
				release: Option.map(options.release, Struct.get('at')),
				starts: reads.starts
			})
		)
	)
	const health = Option.match(trouble, {
		onNone: () => {
			if (Option.isSome(crashed)) return 'broken'
			return Option.isSome(site) ? 'odd' : 'fine'
		},
		onSome: Function.constant(options.down)
	}) satisfies Health
	const troubled = {
		at: Array.flatMap(Option.toArray(crashed), Struct.get('at')),
		since: Option.map(trouble, Struct.get('since'))
	} satisfies Troubled
	return {
		brief: Option.map(usage.memory, bytesLabel),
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
			Option.orElse(() => Option.map(crashed, found => ({cause: Option.some(found.newest.reason), ...found.tile}))),
			Option.orElse(() => Option.map(site, found => ({cause: Option.some(found), figure: '1', words: 'address down'}))),
			Option.getOrElse(() => ({cause: Option.none<string>(), ...upWords(row.item, day.time)}))
		),
		facts: Option.toArray(Option.map(options.release, found => ({label: 'Release', value: found.version}))),
		health,
		...Option.match(reads.past, {
			onNone: () => dayParts(day, ids, {health, release: options.release, running: row.item.running, troubled}),
			onSome: past =>
				pastParts(past, {
					// What is down uses nothing, though it did a moment ago.
					charts: loadCharts(ids, row.item.running ? usage : {cpu: Option.none(), memory: Option.none()}),
					release: options.release,
					troubled,
					up: Option.filter(row.item.started, () => health === 'fine')
				})
		}),
		url: Option.map(row.site, Struct.get('url'))
	}
}

// What stands for a helper: the logo of what it runs, or a symbol of what it is for.
function markOf(name: string, item: InventoryItem) {
	if (item.name === CADDY_UNIT) return symbol('globe')
	if (item.scheduled) return symbol('clock')
	return pipe(
		BRANDS,
		Array.findFirst(brand =>
			Option.isSome(String.match(`${name} ${Option.getOrElse(item.image, Function.constant(''))}`, brand.pattern))
		),
		Option.match({
			onNone: () => symbol(item.kind === 'container' ? 'cube' : 'server.rack'),
			onSome: brand => TileMark.cases.Logo.make({source: brand.source})
		})
	)
}

// What a helper belongs to, which the first word of its name says, such as the containers an agent opens together.
export function familyOf(item: InventoryItem): string {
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
	const usage = usageOf(day, ids)
	const isJob = first.item.scheduled
	const alone = isJob ? nextWords(rows, day.time) : upWords(first.item, day.time)
	return {
		items: Array.map(rows, row => row.item.id),
		tile: Tile.make({
			...(rows.length > 1 && !isJob ? {figure: countFormat.format(rows.length), words: 'running'} : alone),
			brief: isJob ? Option.none() : Option.map(usage.memory, bytesLabel),
			facts: [],
			health: 'fine',
			id: TileId.make(rows.length > 1 ? `kind:${name}` : first.item.id),
			kind: Option.some('helper'),
			mark: Option.some(markOf(name, first.item)),
			name,
			url: rows.length > 1 ? Option.none() : Option.map(first.site, Struct.get('url')),
			within: Option.some(HELPERS),
			...Option.match(reads.past, {
				onNone: () => dayParts(day, ids, {health: 'fine', release: Option.none(), running: true, troubled: CALM}),
				onSome: past =>
					pastParts(past, {
						charts: loadCharts(ids, usage),
						up: Option.filter(first.item.started, () => rows.length === 1 && !isJob)
					})
			})
		})
	} satisfies Stand
}

// The whole screen: the machine, each app, and the helpers. A helper in trouble leaves their tile and stands beside the apps, red only when the proxy is down, since no app is reached without it. Working helpers of one kind share a tile.
export function standsOf(reads: Reads, kindOf: (item: InventoryItem) => string) {
	const day = dayReadings(reads.history)
	const rows = workloads(reads.snapshot)
	const byApp = pipe(
		rows,
		Array.flatMap(row => Option.toArray(Option.map(row.item.app, app => Tuple.make(app, row)))),
		Record.fromEntries
	)
	const apps = Array.flatMap(APPS_BY_USE, app =>
		Option.toArray(
			pipe(
				byApp,
				Record.get(app),
				Option.map(
					row =>
						({
							items: [row.item.id, ...Option.toArray(Option.map(row.site, Struct.get('id')))],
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
		Array.filter(row => !HashSet.has(standing, row.item.id)),
		Array.partition(row =>
			HashMap.has(reads.troubles, row.item.id) || Option.isSome(brokenSite(row))
				? Result.succeed(row)
				: Result.fail(row)
		)
	)
	const held = pipe(
		working,
		Array.groupBy(row => kindOf(row.item)),
		Record.values,
		Array.map(kind =>
			helperStand(kind, kind.length > 1 ? kindOf(kind[0].item) : workloadTitle(kind[0].item), {day, past: reads.past})
		),
		Array.sortWith(stand => String.toLowerCase(stand.tile.name), Order.String)
	)
	const beside = Array.map(
		troubled,
		row =>
			({
				items: [row.item.id],
				tile: Tile.make({
					...workloadTile(row, day, reads, {
						down: row.item.name === CADDY_UNIT ? 'broken' : 'odd',
						release: Option.none()
					}),
					id: TileId.make(row.item.id),
					mark: Option.some(markOf(workloadTitle(row.item), row.item)),
					name: workloadTitle(row.item)
				})
			}) satisfies Stand
	)
	return [
		{items: [MACHINE], tile: machineTile(day, reads, {rows, stands: [...apps, ...beside, ...held]})},
		...apps,
		...beside,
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
