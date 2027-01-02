import {
	Array,
	DateTime,
	Duration,
	Function,
	HashSet,
	Number,
	Option,
	Order,
	Record,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {appTitle} from '@deslop/components/components'
import {countOf, momentOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'
import type {ActiveFaults} from '@deslop/runtime/shared/faults'

import {appName} from './contract.ts'
import {RULES} from './incidents.ts'
import type {Incident} from './incidents.ts'
import {causeOf, publicText} from './shared.ts'

// Sign-in and guest-check steps that call Gateway from every app.
const GATEWAY_STEPS = HashSet.fromIterable([
	'POST /api/identify',
	'GET /api/identify/changes',
	'POST /api/guests',
	'Auth.user'
])

// Connectivity failures that swap wording within a single outage (e.g. 502 vs connection reset).
const OUTAGE_CAUSES = HashSet.fromIterable([
	'HTTP 502 · Bad Gateway',
	'HTTP 503 · Service Unavailable',
	'Connection refused',
	'Connection reset',
	'Connection timed out',
	'Connection closed'
])

function isSharedStep(span: string) {
	return Option.isSome(String.match(span, /^(?:GET|POST|PUT|PATCH|DELETE) \//u)) || String.startsWith(span, 'Auth.')
}

function isActive(incident: Incident) {
	return incident.state === 'failing' || (incident.open && incident.state !== 'solved')
}

function causeKeyOf(cause: string) {
	return HashSet.has(OUTAGE_CAUSES, cause) ? 'outage' : cause
}

// One fault key per underlying cause: shared downstream steps (such as sign-in checks) group across routes and apps; app-own steps group across routes and runtimes of that app.
function faultKeyOf(incident: Incident, childSteps: HashSet.HashSet<string>) {
	const cause = causeOf({error: incident.error, span: incident.failingSpan})
	if (
		HashSet.has(GATEWAY_STEPS, incident.failingSpan) ||
		(isSharedStep(incident.failingSpan) && HashSet.has(childSteps, incident.failingSpan))
	) {
		return `shared:${incident.failingSpan}:${causeKeyOf(cause)}`
	}
	return `app:${appName(incident.sender)}:${incident.failingSpan}`
}

type FaultCluster = {
	readonly active: boolean
	readonly apps: readonly string[]
	readonly cause: string
	readonly chainEnd: DateTime.Utc
	readonly chainStart: DateTime.Utc
	readonly failingSpan: string
	readonly failures: number
	readonly incidents: Array.NonEmptyReadonlyArray<Incident>
	readonly key: string
	readonly routeCount: number
	readonly routes: readonly string[]
	readonly state: Incident['state']
	readonly updated: boolean
	readonly version: Incident['version']
}

function clusterState(items: Array.NonEmptyReadonlyArray<Incident>) {
	const states = Array.map(items, Struct.get('state'))
	if (Array.contains(states, 'failing')) return 'failing' as const
	if (Array.contains(states, 'unproven')) return 'unproven' as const
	return 'solved' as const
}

// What a failure that may be over, or is, says in its alert's place.
function over(cluster: FaultCluster) {
	if (cluster.state === 'solved') return Tuple.make('recovered', 'enough clean runs since')
	return cluster.updated
		? Tuple.make('may be fixed', 'a newer release runs')
		: Tuple.make('works again', 'passed since it last failed')
}

// The cluster a fault stands as: one that fails before one that may be over, and that before one solved, then the latest.
const STANDING = Order.mapInput(Order.Tuple([Order.Boolean, Order.Boolean, DateTime.Order]), (cluster: FaultCluster) =>
	Tuple.make(cluster.state === 'failing', cluster.state === 'unproven', cluster.chainEnd)
)

// Whether Deploy is already actively alerting on the root cause of this Scope fault (never true when Deploy is unreachable or silent).
function coveredByDeploy(cluster: FaultCluster, deploy: ActiveFaults) {
	if (!cluster.active) return false
	const quietMs = Duration.toMillis(RULES.quiet)
	const startMs = DateTime.toEpochMillis(cluster.chainStart)
	if (deploy.disk && cluster.cause === 'Disk is full') return true
	return Array.some(deploy.apps, fault => {
		const sinceMs = DateTime.toEpochMillis(fault.since)
		// A fault already failing well before the service went down is a separate problem.
		if (startMs < sinceMs - quietMs) return false
		if (fault.app === 'proxy') return HashSet.has(OUTAGE_CAUSES, cluster.cause)
		if (fault.app === 'gateway' && HashSet.has(GATEWAY_STEPS, cluster.failingSpan)) return true
		if (
			!Array.every(cluster.incidents, inc => appName(inc.service) === fault.app || appName(inc.sender) === fault.app)
		) {
			return false
		}
		if (
			startMs < sinceMs &&
			Option.exists(
				Option.all({cluster: cluster.version, fault: fault.version}),
				versions => versions.fault !== versions.cluster
			)
		) {
			return false
		}
		return true
	})
}

function singleAppBody(cluster: FaultCluster, stepLabel: string, started: string) {
	if (cluster.routes.length > 1) {
		return `${countOf(cluster.failures, 'run', 'runs')} across ${countOf(cluster.routes.length, 'route', 'routes')} failed at ${stepLabel} since ${started}`
	}
	const route = cluster.routes[0] ?? stepLabel
	if (stepLabel === route || stepLabel === cluster.cause) {
		return `${countOf(cluster.failures, 'run', 'runs')} of ${route} failed since ${started}`
	}
	return `${countOf(cluster.failures, 'run', 'runs')} of ${route} failed at ${stepLabel} since ${started}`
}

// One alert per underlying cause, joined across routes and apps by shared failing step, time and release, and suppressed when Deploy is already actively alerting on the same machine or service fault.
export function scopeNotices(
	incidents: readonly Incident[],
	now: DateTime.Utc,
	deploy: Option.Option<ActiveFaults> = Option.none()
) {
	const quietMs = Duration.toMillis(RULES.quiet)
	const childSteps = pipe(
		incidents,
		Array.map(inc => (inc.failingSpan === inc.name ? Option.none<string>() : Option.some(inc.failingSpan))),
		Array.getSomes,
		HashSet.fromIterable
	)
	return pipe(
		incidents,
		Array.groupBy(incident => faultKeyOf(incident, childSteps)),
		Record.toEntries,
		Array.map(entry => {
			const [key, grouped] = entry
			const [, tagged] = pipe(
				grouped,
				Array.sortWith(Struct.get('chainStart'), DateTime.Order),
				Array.mapAccum(
					Option.none<{readonly active: boolean; readonly endMs: number; readonly group: number}>(),
					(previous, incident) => {
						const startMs = DateTime.toEpochMillis(incident.chainStart)
						const endMs = DateTime.toEpochMillis(incident.open ? now : incident.chainEnd)
						const active = isActive(incident)
						const state = Option.match(previous, {
							onNone: () => ({active, endMs, group: 0}),
							onSome: prior =>
								(prior.active && active) || startMs <= prior.endMs + quietMs
									? {active: prior.active || active, endMs: Number.max(prior.endMs, endMs), group: prior.group}
									: {active, endMs, group: Number.increment(prior.group)}
						})
						return Tuple.make(Option.some(state), {group: state.group, incident})
					}
				)
			)
			return pipe(
				tagged,
				Array.groupBy(item => `${item.group}`),
				Record.values,
				Array.map(bucket => {
					const items = Array.map(bucket, Struct.get('incident'))
					const state = clusterState(items)
					const relevant = Array.filter(items, inc => inc.state === state)
					const newest = Array.max(
						Array.isReadonlyArrayNonEmpty(relevant) ? relevant : items,
						Order.mapInput(DateTime.Order, Struct.get('failedAt'))
					)
					const unproven = Array.filter(items, inc => inc.state === 'unproven')
					return {
						active: Array.some(items, isActive),
						apps: pipe(
							items,
							Array.map(inc => appName(inc.service)),
							Array.dedupe,
							Array.sort(Order.String)
						),
						cause: causeOf({error: newest.error, span: newest.failingSpan}),
						chainEnd: Array.max(items, Order.mapInput(DateTime.Order, Struct.get('chainEnd'))).chainEnd,
						chainStart: Array.min(items, Order.mapInput(DateTime.Order, Struct.get('chainStart'))).chainStart,
						failingSpan: newest.failingSpan,
						failures: pipe(items, Array.map(Struct.get('failures')), Number.sumAll),
						incidents: items,
						key,
						routeCount: pipe(
							items,
							Array.map(inc => `${appName(inc.service)}:${publicText(inc.name)}`),
							Array.dedupe
						).length,
						routes: pipe(
							items,
							Array.map(inc => publicText(inc.name)),
							Array.dedupe,
							Array.sort(Order.String)
						),
						state,
						updated: Array.isReadonlyArrayNonEmpty(unproven) && Array.every(unproven, Struct.get('updated')),
						version: newest.version
					} satisfies FaultCluster
				}),
				Array.match({onEmpty: Option.none, onNonEmpty: found => Option.some(Array.max(found, STANDING))})
			)
		}),
		Array.getSomes,
		Array.filter(cluster => !Option.exists(deploy, active => coveredByDeploy(cluster, active))),
		Array.map(cluster => {
			const singleApp = cluster.apps.length === 1 ? Option.fromUndefinedOr(cluster.apps[0]) : Option.none<string>()
			const stepLabel = publicText(cluster.failingSpan)
			const appsLabel = pipe(cluster.apps, Array.map(appTitle), Array.join(', '))
			const shared = {
				id: NoticeId.make(`fault:${cluster.key}`),
				path: Option.some(Option.match(singleApp, {onNone: Function.constant('/'), onSome: app => Tile.address(app)})),
				// It closed on a word that it may be over, so what fails after that is news again.
				reopen: Option.some(Duration.zero),
				thread: 'failures'
			}
			if (cluster.active) {
				const started = momentOf(cluster.chainStart, now)
				return Option.match(singleApp, {
					onNone: () =>
						Notice.make({
							...shared,
							body: `${appsLabel} · ${countOf(cluster.failures, 'run', 'runs')} across ${countOf(cluster.routeCount, 'route', 'routes')} since ${started}`,
							title: cluster.cause === stepLabel ? `${appsLabel}: ${stepLabel}` : `${stepLabel}: ${cluster.cause}`
						}),
					onSome: app =>
						Notice.make({
							...shared,
							body: singleAppBody(cluster, stepLabel, started),
							title: `${appTitle(app)}: ${cluster.cause}`
						})
				})
			}
			const [said, why] = over(cluster)
			return Option.match(singleApp, {
				onNone: () =>
					Notice.make({
						...shared,
						body: `${appsLabel} · ${why}`,
						level: 'passive',
						replaces: true,
						title: `${stepLabel} ${said}`
					}),
				onSome: app => {
					const subject = cluster.routes.length === 1 ? cluster.routes[0] : stepLabel
					return Notice.make({
						...shared,
						body: `${subject} · ${why}`,
						level: 'passive',
						replaces: true,
						title: `${appTitle(app)} ${said}`
					})
				}
			})
		})
	)
}
