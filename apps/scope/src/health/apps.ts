import {Array, DateTime, Duration, Function, HashSet, Number, Option, Order, Record, Struct, Tuple, pipe} from 'effect'

import {SIGN_IN_APPS} from '@deslop/components/apps'
import {appTitle} from '@deslop/components/components'
import {countFormat, countOf, durationOf, momentOf, noneYetOf, nounOf} from '@deslop/components/format'
import {FAILED, QUARTER_MS, Squares, UNMEASURED, levelOf, usualRuns} from '@deslop/components/squares'
import {HOURS, Hour, Tile, TileId, TilePart} from '@deslop/components/wall'

import {AppChoice} from './contract.ts'

import type {BatteryDay} from '#battery/contract.ts'
import {batteryOf} from '#battery/days.ts'
import {AppName, appName} from '#telemetry/contract.ts'
import type {ReleaseVersion, TraceId} from '#telemetry/contract.ts'
import type {Incident} from '#telemetry/incidents.ts'
import type {Day, HourUse, Week} from '#telemetry/quarters.ts'
import {usualOf} from '#telemetry/range.ts'
import {causeOf, isReliablySlow} from '#telemetry/shared.ts'

// An app is slower than its own usual when its last hour ran at twice it or more, over enough runs and on enough of them that no single route, however slow, says so alone. One route a hundred times its usual counts as `most`, or it would stand for its whole app.
const SLOWER = {most: 3, ratio: 2, runs: 20, share: 0.3} as const

// An opened app names this many of its own routes, and one that this many apps run is the runtime's.
const ROUTES = {most: 5, shared: 3} as const

type AppHealth = {
	readonly app: AppChoice
	// Where to look at what broke it.
	readonly release: Option.Option<ReleaseVersion>
	readonly runs: number
	readonly tile: Tile
	readonly trace: Option.Option<TraceId>
}

// How many times its usual a route took. One with no usual yet counts as usual.
function timesOf(use: HourUse, day: Day) {
	return pipe(
		usualOf(day.usual, use.key),
		Option.map(Duration.toMillis),
		Option.flatMap(usual => Number.divide(Duration.toMillis(use.typicalMs), usual)),
		Option.getOrElse(Function.constant(1))
	)
}

function ratioOf(use: HourUse, day: Day) {
	return Number.min(SLOWER.most, timesOf(use, day))
}

function runsOf(uses: readonly {readonly runs: number}[]) {
	return Number.sumAll(Array.map(uses, Struct.get('runs')))
}

// How long these runs took against what their routes usually take, each route by how often it ran, and the route that slows them the most when they are slow together.
function paceOf(uses: readonly HourUse[], day: Day) {
	const runs = runsOf(uses)
	const much = pipe(
		Number.sumAll(Array.map(uses, use => use.runs * ratioOf(use, day))),
		Number.divide(runs),
		Option.getOrElse(Function.constant(0))
	)
	const slow = Array.filter(uses, use => isReliablySlow(use.typicalMs, usualOf(day.usual, use.key), use.runs))
	const isSlower = runs >= SLOWER.runs && much >= SLOWER.ratio && runsOf(slow) >= runs * SLOWER.share
	return {
		much: Number.round(much, 2),
		slowed: Array.match(isSlower ? slow : [], {
			onEmpty: Option.none,
			onNonEmpty: found =>
				Option.some(
					Array.max(
						found,
						Order.mapInput(Order.Number, use => use.runs * ratioOf(use, day))
					)
				)
		})
	}
}

// What broke, where and in which release, as its tile and its agent say it.
function brokenBy(incident: Incident, now: DateTime.Utc) {
	return {
		cause: Option.some(causeOf({error: incident.error, span: incident.failingSpan})),
		facts: [
			{label: 'Route', value: incident.name},
			...Option.toArray(Option.map(incident.version, value => ({label: 'Failed in', value}))),
			{label: 'Last failed', value: momentOf(incident.failedAt, now)}
		]
	}
}

// A failure that may be over: a newer release runs, or the step passed again, but too seldom yet to tell.
function unproven(incident: Incident, now: DateTime.Utc) {
	return {
		...brokenBy(incident, now),
		health: 'odd' as const,
		past: Option.some(incident.failedAt),
		...(incident.updated
			? {
					brief: Option.some('Maybe fixed'),
					figure: `${countFormat.format(incident.clean)}/${countFormat.format(incident.needed)}`,
					words: 'clean runs since the update'
				}
			: {
					brief: Option.some('Works again'),
					figure: countFormat.format(incident.failures),
					words: `${nounOf(incident.failures, 'failure', 'failures')}, works again`
				})
	}
}

// One app from its runs of the day and its failures of the week.
function appOf(
	app: AppChoice,
	read: {
		readonly battery: ReturnType<typeof batteryOf>
		readonly day: Day
		readonly incidents: readonly Incident[]
		readonly now: DateTime.Utc
		// What its own routes ran, the busiest first.
		readonly routes: readonly {readonly name: string; readonly runs: number}[]
		readonly runs: number
		readonly uses: readonly HourUse[]
	}
) {
	const byHour = Array.groupBy(read.uses, use => `${use.at}`)
	const paces = Array.makeBy(HOURS, at => {
		const uses = byHour[`${at}`] ?? []
		return {...paceOf(uses, read.day), runs: runsOf(uses)}
	})
	const ran = pipe(
		paces,
		Array.map(Struct.get('runs')),
		Array.filter(Number.isGreaterThan(0)),
		Array.sort(Order.Number)
	)
	const usually = pipe(ran, Array.get(Math.floor(ran.length / 2)), Option.getOrElse(Function.constant(1)))
	function hourAt(at: DateTime.Utc) {
		// What began since the day was read belongs to its last hour.
		return Number.min(Number.decrement(HOURS), Math.floor(Duration.toHours(DateTime.distance(read.day.from, at))))
	}
	// The first and last hour of each incident, one still going up to now.
	const broken = Array.map(read.incidents, incident => ({
		maximum: hourAt(incident.open ? read.now : incident.chainEnd),
		minimum: hourAt(incident.chainStart)
	}))
	const peakRuns = Hour.peakIndex(Array.map(paces, pace => Option.some(pace.runs)))
	const peakMuch = Hour.peakIndex(Array.map(paces, pace => Option.some(pace.much)))
	const shared = {
		counted: Option.some({
			label: 'Runs',
			peak: Option.map(Array.last(ran), most => `${countFormat.format(most)} an hour`)
		}),
		hours: Array.map(paces, (pace, at) => {
			// However few, an hour with runs is not an empty one.
			const much = pace.runs > 0 ? Number.max(0.1, Number.round(pace.runs / usually, 2)) : 0
			const base = {
				at: Option.some(DateTime.add(read.day.from, {hours: at})),
				peak: Option.contains(peakRuns, at),
				value: pace.runs > 0 ? Option.some(countOf(pace.runs, 'run', 'runs')) : Option.none<string>()
			}
			// The hours of a failure, also once it is over, and slow ones stand high enough to see their colour, and below the busiest.
			if (Array.some(broken, hours => Number.between(at, hours))) {
				return Hour.make({...base, health: 'broken', much: Number.max(0.5, much)})
			}
			return Option.isSome(pace.slowed)
				? Hour.make({...base, health: 'odd', much: Number.max(0.5, much)})
				: Hour.make({...base, health: 'fine', much})
		}),
		id: TileId.make(app),
		// How long they took, against their usual.
		measures: [
			...pipe(
				paces,
				Array.map(Struct.get('much')),
				Array.reduce(0, Number.max),
				Option.liftPredicate(most => most > 0),
				Option.map(most => ({
					figure: `${Number.round(most, 1)}× usual`,
					hours: Array.map(paces, (pace, at) =>
						Hour.make({
							at: Option.some(DateTime.add(read.day.from, {hours: at})),
							health: Option.isSome(pace.slowed) ? 'odd' : 'fine',
							much: pace.much,
							peak: Option.contains(peakMuch, at),
							value: pace.much > 0 ? Option.some(`${Number.round(pace.much, 1)}× usual`) : Option.none()
						})
					),
					words: 'Peak time per run'
				})),
				Option.toArray
			),
			...read.battery.measures
		],
		name: appTitle(app)
	}
	const failing = Array.filter(read.incidents, incident => incident.state === 'failing')
	if (Array.isReadonlyArrayNonEmpty(failing)) {
		const open = Array.filter(failing, Struct.get('open'))
		// What nothing has run since stays broken, and stands after what fails now.
		const told = Array.isReadonlyArrayNonEmpty(open) ? open : failing
		const failures = Number.sumAll(Array.map(told, Struct.get('failures')))
		const since = momentOf(pipe(told, Array.map(Struct.get('chainStart')), Array.min(DateTime.Order)), read.now)
		const worst = Array.max(told, Order.mapInput(Order.Number, Struct.get('failures')))
		const newest = Array.max(told, Order.mapInput(DateTime.Order, Struct.get('failedAt')))
		return {
			app,
			release: worst.version,
			runs: read.runs,
			tile: Tile.make({
				...shared,
				...brokenBy(worst, read.now),
				brief: Option.some(`Broken since ${since}`),
				figure: countFormat.format(failures),
				health: 'broken',
				past: Option.liftPredicate(newest.failedAt, () => Array.isReadonlyArrayEmpty(open)),
				words: `failed since ${since}`
			}),
			trace: worst.trace
		} satisfies AppHealth
	}
	const calm = Option.match(paceOf(byHour[`${Number.decrement(HOURS)}`] ?? [], read.day).slowed, {
		onNone: () =>
			Option.match(read.battery.jump, {
				onNone: () =>
					Tile.make({
						...shared,
						brief: Option.some(`${countFormat.format(read.runs)} ${nounOf(read.runs, 'run', 'runs')}`),
						facts: [],
						figure: countFormat.format(read.runs),
						health: 'fine',
						parts: pipe(
							read.routes,
							Array.take(ROUTES.most),
							Array.map(route =>
								TilePart.make({
									name: route.name,
									share: route.runs / (read.routes[0]?.runs ?? 1),
									value: countFormat.format(route.runs)
								})
							)
						),
						words: `${nounOf(read.runs, 'run', 'runs')} in the last day`
					}),
				onSome: jump =>
					Tile.make({
						...shared,
						facts: [
							{label: 'Day', value: jump.date},
							{label: 'Usually', value: durationOf(jump.usual)}
						],
						figure: durationOf(jump.background),
						health: 'odd',
						words: 'in iPhone background'
					})
			}),
		onSome: route =>
			Tile.make({
				...shared,
				facts: [
					{label: 'Route', value: route.key.name},
					{label: 'Takes', value: durationOf(route.typicalMs)},
					...Option.toArray(
						Option.map(usualOf(read.day.usual, route.key), usual => ({label: 'Usually', value: durationOf(usual)}))
					)
				],
				figure: `${Number.round(timesOf(route, read.day), 1)}×`,
				health: 'odd',
				words: 'slower'
			})
	})
	const maybe = pipe(
		read.incidents,
		Array.filter(incident => incident.state === 'unproven'),
		Option.liftPredicate(found => Array.isReadonlyArrayNonEmpty(found)),
		Option.map(Array.max(Order.mapInput(DateTime.Order, (incident: Incident) => incident.failedAt)))
	)
	return {
		app,
		release: Option.flatMap(maybe, Struct.get('version')),
		runs: read.runs,
		tile: Option.match(maybe, {
			onNone: () => calm,
			onSome: incident => Tile.make({...shared, ...unproven(incident, read.now)})
		}),
		trace: Option.flatMap(maybe, Struct.get('trace'))
	} satisfies AppHealth
}

// Every app of ours over the last day: broken while a route of its fails and nothing says that is over, odd while a newer release or a clean run says it may be and while it runs slower than its own usual or its iPhone app is at work unseen far longer than it usually is, else fine.
export function appsOf(day: Day, found: readonly Incident[], battery: readonly BatteryDay[], now: DateTime.Utc) {
	const incidents = Array.groupBy(found, incident => appName(incident.service))
	const phones = HashSet.fromIterable<string>(SIGN_IN_APPS)
	const costs = Array.groupBy(battery, Struct.get('app'))
	// What the runtime does in every app says nothing of one, such as the look for an update.
	const own = pipe(
		day.uses,
		Array.groupBy(ran => ran.key.name),
		Record.filter(ran => Array.dedupe(Array.map(ran, each => each.key.app)).length < ROUTES.shared),
		Record.values,
		Array.flatten
	)
	return Array.map(AppChoice.literals, name => {
		const app = AppName.make(name)
		const cost = batteryOf(costs[name] ?? [], now)
		const health = appOf(name, {
			battery: cost,
			day,
			incidents: incidents[app] ?? [],
			now,
			// The same name from its web page and its server is one route.
			routes: pipe(
				own,
				Array.filter(ran => ran.key.app === app),
				Array.groupBy(ran => ran.key.name),
				Record.toEntries,
				Array.map(route => ({name: route[0], runs: runsOf(route[1])})),
				Array.sortWith(Struct.get('name'), Order.String),
				Array.sortWith(Struct.get('runs'), Order.flip(Order.Number))
			),
			runs: runsOf(Array.filter(day.uses, ran => ran.key.app === app)),
			uses: Array.filter(day.uses, use => use.key.app === app)
		})
		if (!HashSet.has(phones, name) || Array.isReadonlyArrayNonEmpty(cost.measures)) return health
		const untold = {label: 'iPhone battery', value: noneYetOf('reports')}
		return {...health, tile: Tile.make(Struct.assign(health.tile, {facts: [...health.tile.facts, untold]}))}
	})
}

function quarterOf(at: DateTime.Utc) {
	return Math.floor(DateTime.toEpochMillis(at) / QUARTER_MS)
}

// The last week of every app, a square to a quarter of an hour: red while a route of it kept failing, as in its opened tile, else as bright as it was busy.
export function squaresOf(week: Week, incidents: readonly Incident[], now: DateTime.Utc) {
	const failed = Array.groupBy(incidents, incident => appName(incident.service))
	const ran = Array.groupBy(week.runs, Struct.get('app'))
	return Squares.make({
		from: week.from,
		rows: Record.fromIterableWith(AppChoice.literals, name => {
			const app = AppName.make(name)
			const byQuarter = Record.fromIterableWith(ran[app] ?? [], found => Tuple.make(`${found.quarter}`, found.runs))
			const runs = Array.map(Array.range(week.from, week.last), quarter => byQuarter[`${quarter}`] ?? 0)
			const usual = usualRuns(runs, week.from)
			const spans = Array.map(failed[app] ?? [], incident => ({
				maximum: quarterOf(incident.open ? now : incident.chainEnd),
				minimum: quarterOf(incident.chainStart)
			}))
			return [
				name,
				pipe(
					runs,
					Array.map((many, at) => {
						const quarter = week.from + at
						if (Array.some(spans, span => Number.between(quarter, span))) return FAILED
						return many > 0 || HashSet.has(week.heard, quarter) ? levelOf(many, usual) : UNMEASURED
					}),
					Array.join('')
				)
			]
		})
	})
}
