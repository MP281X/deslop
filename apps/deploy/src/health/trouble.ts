import {Array, DateTime, Duration, Function, HashMap, Option, Record, String, Struct, Tuple, pipe} from 'effect'

import type {Health} from '@deslop/components/wall'
import {APPS_BY_USE, standingFailures} from '@deslop/components/wall'

import type {AppStarts, InventoryItem, ItemId, Snapshot} from '#inventory/contract.ts'
import {CADDY_UNIT, STOPPED_CLEAN, workloads} from '#inventory/shared.ts'
import type {crashesOf} from '#push/policy.ts'

// What an app's own last words say went wrong, never the words themselves, which may hold private data.
const PLAIN = [
	[/ENOSPC|SQLITE_FULL|no space left|disk is full/iu, 'The disk is full'],
	[/EADDRINUSE|address already in use/iu, 'Its port is taken'],
	[/SQLITE_(?:CANTOPEN|CORRUPT|NOTADB)|unable to open database|database disk image/iu, 'Can’t open its database'],
	[/SQLITE_BUSY|database is locked/iu, 'Its database is locked'],
	[/MigrationError/u, 'Can’t update its database'],
	[/ERR_MODULE_NOT_FOUND|Cannot find (?:module|package)/iu, 'Part of its code is missing'],
	[/ConfigError/u, 'A setting is missing or wrong'],
	[/heap out of memory/iu, 'Out of memory'],
	[/EACCES|EPERM|permission denied/iu, 'Not allowed to open its files']
] as const

// An update's restart and a lone crash are over within this.
const PASSING = Duration.minutes(1)
// An app up for less than this between two crashes was never back.
const SETTLED = Duration.minutes(2)

export type Trouble = {
	readonly reason: string
	// How often it came back this hour, when it keeps crashing yet runs for a while in between.
	readonly restarts: Option.Option<number>
	readonly since: DateTime.Utc
}

export type Check = {
	readonly loops: ReturnType<typeof crashesOf>
	readonly now: DateTime.Utc
	readonly since: Since
	readonly starts: AppStarts
}
export type Since = HashMap.HashMap<ItemId, DateTime.Utc>

// Up for less than what counts as back.
function isFresh(item: InventoryItem, now: DateTime.Utc) {
	return (
		item.running &&
		Option.exists(item.started, at => pipe(at, DateTime.distance(now), Duration.isLessThanOrEqualTo(SETTLED)))
	)
}

// What keeps a service or container from working, if anything does, and since when.
function troubleOf(item: InventoryItem, read: Check) {
	const run = Array.findFirst(read.starts, app => Option.contains(item.app, app.app))
	const stops = Array.flatMap(Option.toArray(run), Struct.get('stops'))
	const last = Array.head(stops)
	const looping = Array.some(read.loops, loop => !loop.steady && Option.contains(item.app, loop.app))
	const known = HashMap.get(read.since, item.id)
	// The journal's hour knows the apps alone. Anything else that comes up again long after it first went down keeps restarting.
	const wavering =
		Option.isNone(item.app) &&
		isFresh(item, read.now) &&
		Option.exists(Option.all({down: known, up: item.started}), at =>
			pipe(at.down, DateTime.distance(at.up), Duration.isGreaterThan(PASSING))
		)
	// An app of ours always runs, and so does the proxy before them; anything else may rest.
	const stopped = !item.running && (item.name === CADDY_UNIT || Option.isSome(item.app))
	if (!Array.contains([item.failed, stopped, looping, wavering], true)) return Option.none()
	const failedAt = Option.flatMap(item.failure, Struct.get('at'))
	// It went down with the end of its last run that lasted.
	const ended = pipe(
		run,
		// The journal is read once a minute, so the run that just ended may not have its end in it yet.
		Option.flatMap(found => Array.last(found.at)),
		Option.filter(
			at => (item.failed || stopped) && !Option.exists(last, stop => DateTime.isGreaterThanOrEqualTo(stop.at, at))
		),
		Option.map(started => {
			const at = Option.getOrElse(failedAt, Function.constant(read.now))
			return {at, ran: Option.some(DateTime.distance(started, at))}
		}),
		Option.toArray,
		Array.appendAll(stops),
		Array.findFirst(stop => Option.exists(stop.ran, Duration.isGreaterThan(SETTLED))),
		Option.map(Struct.get('at'))
	)
	const since = pipe(
		known,
		// What was known is about an earlier trouble when a run has lasted since.
		Option.filter(at => !Option.exists(ended, DateTime.isGreaterThan(at))),
		Option.orElse(() => ended),
		Option.orElse(() => Option.map(Array.last(stops), Struct.get('at'))),
		Option.orElse(() => failedAt),
		Option.getOrElse(Function.constant(read.now))
	)
	return Option.some({
		// It may still come back by itself.
		passing:
			(!item.failed || String.endsWith(item.state, 'auto-restart') || item.state === 'restarting') &&
			!looping &&
			pipe(since, DateTime.distance(read.now), Duration.isLessThan(PASSING)),
		reason: pipe(
			item.failure,
			Option.map(Struct.get('reason')),
			Option.orElse(() =>
				pipe(
					Array.findFirst(stops, stop => stop.reason !== STOPPED_CLEAN),
					Option.filter(() => item.failed || looping),
					Option.map(Struct.get('reason'))
				)
			),
			Option.getOrElse(() => {
				if (item.failed) return 'Not answering'
				return wavering ? 'Keeps restarting' : STOPPED_CLEAN
			})
		),
		restarts: pipe(
			run,
			Option.filter(() => item.running && !item.failed && !isFresh(item, read.now)),
			Option.map(found => found.at.length)
		),
		since
	} satisfies Trouble & {passing: boolean})
}

// The crashes of an app that still count: its next release solves them by running, as an app goes to one only once that answers.
export function standingCrashes(
	app: string,
	read: {readonly now: DateTime.Utc; readonly release: Option.Option<DateTime.Utc>; readonly starts: AppStarts}
) {
	const crashes = pipe(
		read.starts,
		Array.filter(found => found.app === app),
		Array.flatMap(Struct.get('crashes')),
		Array.map(crash => ({...crash, count: 1, solved: Option.exists(read.release, DateTime.isGreaterThan(crash.at))}))
	)
	return standingFailures(crashes, {now: read.now, words: ['crash', 'crashes']})
}

// Everything in trouble, with since when each has been, which the next reading carries on: the journal's hour forgets what broke before it.
export function troublesOf(items: readonly InventoryItem[], read: Check) {
	const found = pipe(
		items,
		Array.map(item => Option.map(troubleOf(item, read), trouble => Tuple.make(item.id, trouble))),
		Array.getSomes
	)
	return Tuple.make(
		HashMap.fromIterable(Array.filter(found, entry => !entry[1].passing)),
		// What this reading did not hold keeps its time, since the alerts read the services alone, and so does what only just came up.
		pipe(
			read.since,
			HashMap.removeMany(
				pipe(
					items,
					Array.filter(item => !isFresh(item, read.now)),
					Array.map(Struct.get('id'))
				)
			),
			HashMap.setMany(Array.map(found, entry => Tuple.make(entry[0], entry[1].since)))
		)
	)
}

export function causeOf(log: string) {
	return pipe(
		String.split(log, '\n'),
		Array.reverse,
		Array.flatMap(line => Option.toArray(Array.findFirst(PLAIN, cause => Option.isSome(String.match(line, cause[0]))))),
		Array.head,
		Option.map(cause => cause[1])
	)
}

export type Release = {readonly at: DateTime.Utc; readonly confirmed: boolean; readonly version: string}
export type Verdict = Array.ReadonlyArray.Infer<ReturnType<typeof assess>>

export function assess(
	snapshot: Snapshot,
	read: {
		readonly now: DateTime.Utc
		readonly releases: Readonly<Record<string, Release>>
		readonly starts: AppStarts
		readonly troubles: HashMap.HashMap<ItemId, Trouble>
	}
) {
	const incomplete = Array.some(
		snapshot.errors,
		error => String.startsWith(error, 'Journal:') || String.startsWith(error, 'Exposures:')
	)
	return Array.map(workloads(snapshot), row => {
		const release = Option.flatMap(row.item.app, app => Record.get(read.releases, app))
		const trouble = HashMap.get(read.troubles, row.item.id)
		const crashes = Option.flatMap(row.item.app, app =>
			standingCrashes(app, {
				...read,
				release: pipe(release, Option.filter(Struct.get('confirmed')), Option.map(Struct.get('at')))
			})
		)
		const address = Option.flatMap(row.site, Struct.get('failure'))
		const stale = row.item.stale || (incomplete && Option.isNone(trouble) && Option.isSome(row.item.app))
		const failure = pipe(
			Option.map(trouble, Struct.get('reason')),
			Option.orElse(() => Option.map(crashes, found => found.newest.reason)),
			Option.orElse(() => address)
		)
		const main =
			Option.exists(row.item.app, app => Array.contains<string>(APPS_BY_USE, app)) || row.item.name === CADDY_UNIT
		const severity: Health = Option.isSome(crashes) || (main && Option.isSome(trouble)) ? 'broken' : 'odd'
		const health: Health = stale || Option.isNone(failure) ? 'fine' : severity
		return {
			...row,
			address,
			crashes,
			failure,
			health,
			release,
			running: Option.liftPredicate(row.item.running, () => !row.item.stale),
			stale,
			trouble
		}
	})
}
