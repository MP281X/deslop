import {Array, DateTime, Duration, Function, Number, Option, Order, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {countFormat, durationOf, nounOf, spanOf} from '@deslop/components/format'
import {HOURS, Hour, Tile, TileAction, TileActionId, TileId, Wall} from '@deslop/components/wall'
import {AppName} from '@deslop/runtime/shared/activity'

import {AppChoice} from './contract.ts'

import {appName} from '#telemetry/contract.ts'
import type {ReleaseVersion, TraceId} from '#telemetry/contract.ts'
import type {RouteIncident} from '#telemetry/notifications.ts'
import {usualOf} from '#telemetry/range.ts'
import type {RangeFrame} from '#telemetry/range.ts'
import type {SlotUse} from '#telemetry/runs.ts'
import {causeOf, isReliablySlow} from '#telemetry/shared.ts'

// An app is slower than its own usual when its last hour ran at twice it or more, over enough runs and on enough of them that no single route, however slow, says so alone. One route a hundred times its usual counts as `most`, or it would stand for its whole app.
const SLOWER = {most: 3, ratio: 2, runs: 20, share: 0.3} as const

// Requests a client holds open on purpose: how long they last is a wait, not work.
const HELD_OPEN: readonly string[] = ['GET /api/identify/changes', 'POST /mcp']

// What a broken tile offers.
export const FIX = TileActionId.make('fix')

// The failure an agent is asked to repair.
export type Incident = {
	readonly cause: string
	readonly id: string
	readonly release: Option.Option<ReleaseVersion>
	readonly route: string
	readonly trace: Option.Option<TraceId>
}

export type AppHealth = {readonly app: AppChoice; readonly incident: Option.Option<Incident>; readonly tile: Tile}

// How many times its usual a route took in a slot. One with no usual yet counts as usual.
function ratioOf(use: SlotUse, frame: RangeFrame) {
	return pipe(
		usualOf(frame.usual, use.key),
		Option.map(Duration.toMillis),
		Option.filter(usual => usual > 0),
		Option.match({
			onNone: Function.constant(1),
			onSome: usual => Number.min(SLOWER.most, Duration.toMillis(use.typicalMs) / usual)
		})
	)
}

function runsOf(uses: readonly SlotUse[]) {
	return Number.sumAll(Array.map(uses, Struct.get('runs')))
}

// How long these runs took against what their routes usually take, each route by how often it ran, and the route that slows them the most when they are slow together.
function paceOf(uses: readonly SlotUse[], frame: RangeFrame) {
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

function tenths(value: number) {
	return `${Number.round(value, 1)}`
}

// One app from its runs of the day and the failures still going.
function appOf(
	app: AppChoice,
	read: {
		readonly failing: readonly RouteIncident[]
		readonly frame: RangeFrame
		readonly now: DateTime.Utc
		readonly uses: readonly SlotUse[]
	}
) {
	const byHour = Array.groupBy(read.uses, use => `${hourOf(use.at, read.frame)}`)
	const since = pipe(
		read.failing,
		Array.map(Struct.get('chainStart')),
		Array.getSomes,
		Array.match({onEmpty: Option.none, onNonEmpty: starts => Option.some(Array.min(starts, DateTime.Order))})
	)
	const broke = Option.map(since, start => hourOf(DateTime.toEpochMillis(start) / read.frame.slot, read.frame))
	const shared = {
		hours: Array.makeBy(HOURS, at => {
			const pace = paceOf(byHour[`${at}`] ?? [], read.frame)
			// The hours of a failure reach high, however quick it is to fail.
			if (Option.exists(broke, from => at >= from)) {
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
		const incident = {
			cause: causeOf({error: worst.error, span: Option.getOrElse(worst.failingSpan, Function.constant(worst.name))}),
			id: `${app}:${worst.runtime}:${worst.name}:${Option.match(worst.chainStart, {onNone: Function.constant(0), onSome: DateTime.toEpochMillis})}`,
			release: worst.version,
			route: worst.name,
			trace: worst.trace
		} satisfies Incident
		return {
			app,
			incident: Option.some(incident),
			tile: Tile.make({
				...shared,
				cause: Option.some(incident.cause),
				facts: [
					{label: 'Route', value: incident.route},
					...Option.toArray(Option.map(incident.release, value => ({label: 'Release', value}))),
					...Option.toArray(
						Option.map(since, start => ({label: 'For', value: spanOf(DateTime.distance(start, read.now))}))
					)
				],
				figure: countFormat.format(failures),
				health: 'broken',
				words: `${nounOf(failures, 'run', 'runs')} failed`
			})
		} satisfies AppHealth
	}
	const pace = paceOf(
		// The slots that make the last hour, of 24 minutes each.
		Array.filter(read.uses, use => use.at > read.frame.last - 3),
		read.frame
	)
	// What half the runs stayed within.
	const typical = pipe(
		read.uses,
		Array.sortWith(Struct.get('typicalMs'), Duration.Order),
		Array.scan({runs: 0, typicalMs: Duration.zero}, (sofar, use) => ({
			runs: sofar.runs + use.runs,
			typicalMs: use.typicalMs
		})),
		Array.findFirst(sofar => sofar.runs > 0 && sofar.runs * 2 >= runsOf(read.uses)),
		Option.map(found => Number.max(0.1, Duration.toSeconds(found.typicalMs)))
	)
	const tile = Option.match(pace.slowed, {
		onNone: () =>
			Tile.make({
				...shared,
				facts: [{label: 'Runs today', value: countFormat.format(runsOf(read.uses))}],
				figure: tenths(Option.getOrElse(typical, Function.constant(0))),
				health: 'fine',
				words: 'seconds'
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
				figure: `${tenths(pace.much)}×`,
				health: 'odd',
				words: 'slower'
			})
	})
	return {app, incident: Option.none(), tile} satisfies AppHealth
}

// Every app of ours over the last day: broken while a route of its keeps failing, as its alert says, odd while it runs slower than its own usual, else fine.
export function appsOf(frame: RangeFrame, routes: readonly RouteIncident[], now: DateTime.Utc) {
	const uses = pipe(
		frame.uses,
		Array.filter(use => !Array.contains(HELD_OPEN, use.key.name)),
		Array.groupBy(use => use.key.app)
	)
	const failing = pipe(
		routes,
		Array.filter(route => route.incident && route.open),
		Array.groupBy(route => appName(route.service))
	)
	return Array.map(AppChoice.literals, name => {
		const app = AppName.make(name)
		return appOf(name, {failing: failing[app] ?? [], frame, now, uses: uses[app] ?? []})
	})
}

// The wall of them. A broken one offers an agent to repair it, once, where one can be asked.
export function wallOf(apps: readonly AppHealth[], asked: Option.Option<(incident: Incident) => boolean>) {
	return Wall.make({
		tiles: Array.map(apps, app =>
			Tile.make({
				...Struct.pick(app.tile, Struct.keys(Tile.fields)),
				action: Option.zipWith(app.incident, asked, (incident, isAsked) => {
					const done = isAsked(incident)
					return TileAction.make({done, id: FIX, label: done ? 'Agent is on it' : 'Ask agent to fix'})
				})
			})
		)
	})
}
