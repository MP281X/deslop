import {Array, DateTime, Duration, Function, Number, Option, Order, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {countFormat, durationOf, nounOf, spanOf, windowOf} from '@deslop/components/format'
import {HOURS, Hour, Tile, TileId} from '@deslop/components/wall'
import {AppName} from '@deslop/runtime/shared/activity'

import {AppChoice} from './contract.ts'

import {appName} from '#telemetry/contract.ts'
import type {ReleaseVersion, TraceId} from '#telemetry/contract.ts'
import type {Incident, RouteIncident} from '#telemetry/notifications.ts'
import {usualOf} from '#telemetry/range.ts'
import type {RangeFrame} from '#telemetry/range.ts'
import type {SlotUse, Use} from '#telemetry/runs.ts'
import {causeOf, isReliablySlow} from '#telemetry/shared.ts'

// An app is slower than its own usual when its last hour ran at twice it or more, over enough runs and on enough of them that no single route, however slow, says so alone. One route a hundred times its usual counts as `most`, or it would stand for its whole app.
const SLOWER = {most: 3, ratio: 2, runs: 20, share: 0.3} as const

type AppHealth = {
	readonly app: AppChoice
	// Where to look at what broke it.
	readonly release: Option.Option<ReleaseVersion>
	readonly runs: number
	readonly tile: Tile
	readonly trace: Option.Option<TraceId>
}

// How many times its usual a route took. One with no usual yet counts as usual.
function timesOf(use: Use, frame: RangeFrame) {
	return pipe(
		usualOf(frame.usual, use.key),
		Option.map(Duration.toMillis),
		Option.flatMap(usual => Number.divide(Duration.toMillis(use.typicalMs), usual)),
		Option.getOrElse(Function.constant(1))
	)
}

function ratioOf(use: Use, frame: RangeFrame) {
	return Number.min(SLOWER.most, timesOf(use, frame))
}

function runsOf(uses: readonly Use[]) {
	return Number.sumAll(Array.map(uses, Struct.get('runs')))
}

// How long these runs took against what their routes usually take, each route by how often it ran, and the route that slows them the most when they are slow together.
function paceOf(uses: readonly Use[], frame: RangeFrame) {
	const runs = runsOf(uses)
	const much = pipe(
		Number.sumAll(Array.map(uses, use => use.runs * ratioOf(use, frame))),
		Number.divide(runs),
		Option.getOrElse(Function.constant(0))
	)
	const slow = Array.filter(uses, use => isReliablySlow(use.typicalMs, usualOf(frame.usual, use.key), use.runs))
	const isSlower = runs >= SLOWER.runs && much >= SLOWER.ratio && runsOf(slow) >= runs * SLOWER.share
	return {
		much: Number.round(much, 2),
		slowed: Array.match(isSlower ? slow : [], {
			onEmpty: Option.none,
			onNonEmpty: found =>
				Option.some(
					Array.max(
						found,
						Order.mapInput(Order.Number, use => use.runs * ratioOf(use, frame))
					)
				)
		})
	}
}

// The hour of the day a slot fell in, the oldest first.
function hourOf(at: number, frame: RangeFrame) {
	return Math.floor(((at - frame.first) * frame.slot) / Duration.toMillis(Duration.hours(1)))
}

// How long a failure has gone on, in whole days past two.
function lastingOf(span: Duration.Duration) {
	return Duration.isLessThan(span, Duration.days(2)) ? spanOf(span) : windowOf(span)
}

// One app from its runs of the day and the failures still going.
function appOf(
	app: AppChoice,
	read: {
		readonly failing: readonly RouteIncident[]
		readonly frame: RangeFrame
		readonly hour: readonly Use[]
		readonly incidents: readonly Incident[]
		readonly now: DateTime.Utc
		readonly runs: number
		readonly uses: readonly SlotUse[]
	}
) {
	const byHour = Array.groupBy(read.uses, use => `${hourOf(use.at, read.frame)}`)
	const paces = Array.makeBy(HOURS, at => paceOf(byHour[`${at}`] ?? [], read.frame))
	const since = pipe(
		read.failing,
		Array.map(Struct.get('chainStart')),
		Array.getSomes,
		Array.match({onEmpty: Option.none, onNonEmpty: starts => Option.some(Array.min(starts, DateTime.Order))})
	)
	function hourAt(at: DateTime.Utc) {
		return hourOf(DateTime.toEpochMillis(at) / read.frame.slot, read.frame)
	}
	// The first and last hour of each incident, one still going up to now.
	const broken = Array.map(read.incidents, incident => ({
		maximum: hourAt(incident.open ? read.now : incident.chainEnd),
		minimum: hourAt(incident.chainStart)
	}))
	const shared = {
		// Its line is how long they took, so its peak is against their usual.
		counted: Option.some({
			label: 'Time per run',
			peak: pipe(
				paces,
				Array.map(Struct.get('much')),
				Array.reduce(0, Number.max),
				Option.liftPredicate(most => most > 0),
				Option.map(most => `${Number.round(most, 1)}× usual`)
			)
		}),
		hours: Array.map(paces, (pace, at) => {
			// The hours of a failure reach high, however quick it is to fail, also once it is over.
			if (Array.some(broken, hours => Number.between(at, hours))) {
				return Hour.make({health: 'broken', much: Number.max(2.2, pace.much)})
			}
			return Hour.make({health: Option.isSome(pace.slowed) ? 'odd' : 'fine', much: pace.much})
		}),
		id: TileId.make(app),
		name: appTitle(app)
	}
	if (Array.isReadonlyArrayNonEmpty(read.failing)) {
		const failures = Number.sumAll(Array.map(read.failing, Struct.get('hourFailures')))
		// The one that failed most this last hour.
		const worst = Array.max(read.failing, Order.mapInput(Order.Number, Struct.get('hourFailures')))
		return {
			app,
			release: worst.version,
			runs: read.runs,
			tile: Tile.make({
				...shared,
				cause: Option.some(
					causeOf({error: worst.error, span: Option.getOrElse(worst.failingSpan, Function.constant(worst.name))})
				),
				facts: [
					{label: 'Route', value: worst.name},
					...Option.toArray(Option.map(worst.version, value => ({label: 'Release', value}))),
					...Option.toArray(
						Option.map(since, start => ({label: 'For', value: lastingOf(DateTime.distance(start, read.now))}))
					)
				],
				figure: countFormat.format(failures),
				health: 'broken',
				words: `${nounOf(failures, 'run', 'runs')} failed`
			}),
			trace: worst.trace
		} satisfies AppHealth
	}
	const tile = Option.match(paceOf(read.hour, read.frame).slowed, {
		onNone: () =>
			Tile.make({
				...shared,
				brief: Option.some(`${countFormat.format(read.runs)} ${nounOf(read.runs, 'run', 'runs')}`),
				facts: [],
				figure: countFormat.format(read.runs),
				health: 'fine',
				words: `${nounOf(read.runs, 'run', 'runs')} today`
			}),
		onSome: route =>
			Tile.make({
				...shared,
				facts: [
					{label: 'Route', value: route.key.name},
					{label: 'Takes', value: durationOf(route.typicalMs)},
					...Option.toArray(
						Option.map(usualOf(read.frame.usual, route.key), usual => ({label: 'Usually', value: durationOf(usual)}))
					)
				],
				figure: `${Number.round(timesOf(route, read.frame), 1)}×`,
				health: 'odd',
				words: 'slower'
			})
	})
	return {app, release: Option.none(), runs: read.runs, tile, trace: Option.none()} satisfies AppHealth
}

// Every app of ours over the last day: broken while a route of its keeps failing, as its alert says, odd while it runs slower than its own usual, else fine.
export function appsOf(
	frame: RangeFrame,
	found: {readonly incidents: readonly Incident[]; readonly routes: readonly RouteIncident[]},
	now: DateTime.Utc
) {
	const failing = pipe(
		found.routes,
		Array.filter(Struct.get('open')),
		Array.groupBy(route => appName(route.service))
	)
	const incidents = Array.groupBy(found.incidents, incident => appName(incident.service))
	return Array.map(AppChoice.literals, name => {
		const app = AppName.make(name)
		function ofApp(use: Use) {
			return use.key.app === app
		}
		return appOf(name, {
			failing: failing[app] ?? [],
			frame,
			hour: Array.filter(frame.hour, ofApp),
			incidents: incidents[app] ?? [],
			now,
			runs: pipe(
				frame.counted,
				Array.filter(counted => counted.operation.app === app),
				Array.map(counted => counted.operation.count),
				Number.sumAll
			),
			uses: Array.filter(frame.uses, ofApp)
		})
	})
}
