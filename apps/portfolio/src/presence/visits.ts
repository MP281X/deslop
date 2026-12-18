import {Array, DateTime, Duration, Function, Number, Option, Record, Struct, Tuple, pipe} from 'effect'

import {VisitReport} from '#presence/contract.ts'
import type {VisitorId} from '#presence/contract.ts'

// A visit counts after twenty seconds; the fourth of an hour and later ones fold into the hour's digest; an ended visit is kept ten minutes for its summary, then forgotten.
export const VISIT = {
	counted: Duration.seconds(20),
	digestAfter: 3,
	kept: Duration.minutes(10),
	reportEvery: Duration.seconds(5)
} as const

const HOUR = Duration.hours(1)

export type Visit = {
	// Set at the first reading after the last tab closed.
	readonly endedAt: Option.Option<DateTime.Utc>
	readonly human: boolean
	readonly id: VisitorId
	readonly joinedAt: DateTime.Utc
	readonly left: boolean
	// The owner's own visit, which is never told.
	readonly quiet: boolean
	readonly report: Option.Option<VisitReport>
	readonly reportDue: Option.Option<DateTime.Utc>
	// The hour it counted in, and whether it folded into that hour's digest.
	readonly slot: Option.Option<{readonly folded: boolean; readonly hour: number}>
}

export type HourTally = {readonly count: number; readonly sites: Record<string, number>; readonly start: DateTime.Utc}

// The room's visits, in memory only: nothing here outlives the process, and an ended visit is dropped after its summary.
export type Visits = {readonly hours: Record<string, HourTally>; readonly visits: Record<string, Visit>}

export const NO_VISITS: Visits = {hours: {}, visits: {}}

// A print is the visit's strongest signal, so it counts however short the visit and is never held back by the report pace.
function printedIn(report: Option.Option<VisitReport>) {
	return Option.exists(report, Struct.get('printed'))
}

// Each change takes the visits last, so the room passes it to MutableRef.update as it is.
export const VisitLog = {
	enter: (id: VisitorId, now: DateTime.Utc, person: {readonly quiet: boolean}) => (visits: Visits) =>
		Record.has(visits.visits, id)
			? visits
			: Struct.assign(visits, {
					visits: Record.set(visits.visits, id, {
						endedAt: Option.none(),
						human: false,
						id,
						joinedAt: now,
						left: false,
						quiet: person.quiet,
						report: Option.none(),
						reportDue: Option.none(),
						slot: Option.none()
					} satisfies Visit)
				}),
	human: (id: VisitorId) => (visits: Visits) =>
		pipe(
			visits.visits,
			Record.get(id),
			Option.match({
				onNone: () => visits,
				onSome: visit =>
					Struct.assign(visits, {visits: Record.set(visits.visits, id, Struct.assign(visit, {human: true}))})
			})
		),
	// The last tab closed: a visit that never counted nor printed is forgotten, the others wait for their summary.
	leave: (id: VisitorId) => (visits: Visits) =>
		Struct.assign(visits, {
			visits: pipe(
				visits.visits,
				Record.get(id),
				Option.match({
					onNone: () => visits.visits,
					onSome: visit =>
						Option.isSome(visit.slot) || printedIn(visit.report)
							? Record.set(visits.visits, id, Struct.assign(visit, {left: true}))
							: Record.remove(visits.visits, id)
				})
			)
		}),
	// A tab's report, taken at most every five seconds per visit unless it is the first print; reading or printing counts as a person being there.
	report(visits: Visits, id: VisitorId, report: VisitReport, now: DateTime.Utc, socket: {readonly verified: boolean}) {
		return pipe(
			Record.get(visits.visits, id),
			Option.filter(
				visit =>
					!visit.left &&
					((report.printed && !printedIn(visit.report)) || !Option.exists(visit.reportDue, DateTime.isGreaterThan(now)))
			),
			Option.map(visit =>
				Struct.assign(visits, {
					visits: Record.set(
						visits.visits,
						id,
						Struct.assign(visit, {
							human:
								visit.human ||
								(socket.verified && (report.printed || Number.sumAll(Record.values(report.sections)) > 0)),
							report: Option.some(VisitReport.merge(visit.report, report)),
							reportDue: Option.some(DateTime.addDuration(now, VISIT.reportEvery))
						})
					)
				})
			)
		)
	},
	// Counts each visit that stayed twenty seconds or printed into its hour, stamps the ones that left, and drops what is past keeping.
	settle: (now: DateTime.Utc) => (visits: Visits) => {
		const hour = Math.floor(DateTime.toEpochMillis(now) / Duration.toMillis(HOUR))
		const [tally, counted] = pipe(
			Record.values(visits.visits),
			Array.filter(
				visit =>
					Option.isNone(visit.slot) &&
					!visit.quiet &&
					visit.human &&
					(printedIn(visit.report) ||
						(!visit.left &&
							pipe(visit.joinedAt, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(VISIT.counted))))
			),
			Array.mapAccum(Record.get(visits.hours, `${hour}`), (before, visit) => {
				const site = pipe(
					visit.report,
					Option.flatMap(Struct.get('referrer')),
					Option.getOrElse(Function.constant('direct'))
				)
				const current = Option.getOrElse(before, () => ({
					count: 0,
					sites: Record.empty<string, number>(),
					start: DateTime.makeUnsafe(hour * Duration.toMillis(HOUR))
				}))
				const next = {
					count: Number.increment(current.count),
					sites: Record.set(
						current.sites,
						site,
						pipe(current.sites, Record.get(site), Option.getOrElse(Function.constant(0)), Number.increment)
					),
					start: current.start
				}
				return Tuple.make(
					Option.some(next),
					Struct.assign(visit, {slot: Option.some({folded: next.count > VISIT.digestAfter, hour})})
				)
			})
		)
		return {
			hours: pipe(
				tally,
				Option.match({onNone: () => visits.hours, onSome: found => Record.set(visits.hours, `${hour}`, found)}),
				Record.filter((_, key) => Option.exists(Number.parse(key), start => start >= Number.decrement(hour)))
			),
			visits: pipe(
				Record.union(visits.visits, Record.fromIterableBy(counted, Struct.get('id')), (_, latest) => latest),
				Record.map(visit =>
					visit.left && Option.isNone(visit.endedAt) ? Struct.assign(visit, {endedAt: Option.some(now)}) : visit
				),
				Record.filter(
					visit =>
						!Option.exists(visit.endedAt, ended =>
							pipe(ended, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(VISIT.kept))
						)
				)
			)
		} satisfies Visits
	},
	// The visits that can be told: counted ones, present or ended.
	told: (visits: Visits) => ({
		hours: Record.values(visits.hours),
		visits: Array.filter(Record.values(visits.visits), visit => Option.isSome(visit.slot))
	})
}
