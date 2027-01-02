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
import {GATEWAY_STEPS, RULES} from './incidents.ts'
import type {Incident} from './incidents.ts'
import {causeOf, publicText} from './shared.ts'

// Exposure spans Deploy emits when a public site is broken, already owned by Deploy's own alerts.
const EXPOSURE_STEPS = HashSet.fromIterable(['Exposures.lasting', 'Exposures.reconcile'])

// Connectivity failures caused when a service or proxy is down or restarting.
const OUTAGE_CAUSES = HashSet.fromIterable([
	'HTTP 502 · Bad Gateway',
	'HTTP 503 · Service Unavailable',
	'Connection refused',
	'Connection reset',
	'Connection timed out',
	'Connection closed',
	'The authorization service is temporarily unavailable'
])

function isSharedStep(span: string) {
	return Option.isSome(String.match(span, /^(?:GET|POST|PUT|PATCH|DELETE) \//u)) || String.startsWith(span, 'Auth.')
}

function causesMatch(scopeCause: string, deployReason: string) {
	if (String.toLowerCase(scopeCause) === String.toLowerCase(deployReason)) return true
	// Pairs of Scope failure cause and Deploy plain-log cause that name the same root fault.
	return Array.some(
		[
			['Disk is full', 'The disk is full'],
			['Cannot open database', 'Can’t open its database'],
			['Database is locked', 'Its database is locked'],
			['Permission denied', 'Not allowed to open its files']
		] as const,
		pair => pair[0] === scopeCause && pair[1] === deployReason
	)
}

// One stable fault key per underlying cause: sign-in checks share one key, shared downstream HTTP steps key by step (never mutable error wording), and app-own incidents key by their first failing span (never shifting mid-chain).
function faultKeyOf(incident: Incident, childSteps: HashSet.HashSet<string>) {
	const first = publicText(incident.firstSpan)
	if (HashSet.has(GATEWAY_STEPS, first)) return 'shared:sign-in'
	if (isSharedStep(first) && HashSet.has(childSteps, first)) {
		return `shared:${first}`
	}
	return `app:${appName(incident.sender)}:${first}`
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
	readonly open: boolean
	readonly routeCount: number
	readonly routes: readonly string[]
	readonly shared: boolean
	readonly state: Incident['state']
	readonly updated: boolean
	readonly version: Incident['version']
}

function clusterState(
	items: Array.NonEmptyReadonlyArray<Incident>,
	options: {readonly open: boolean; readonly shared: boolean}
) {
	const states = Array.map(items, Struct.get('state'))
	// On a shared step where every route is quiet and at least one passed or updated, a rarely-hit route that simply has not run since does not hold the whole outage open forever.
	const hasClear = Array.contains(states, 'unproven') || Array.contains(states, 'solved')
	if (Array.contains(states, 'failing') && (options.open || !options.shared || !hasClear)) {
		return 'failing' as const
	}
	if (Array.contains(states, 'unproven') || (Array.contains(states, 'failing') && hasClear)) {
		return 'unproven' as const
	}
	return 'solved' as const
}

// What a failure that may be over, or is, says in its alert's place.
function over(cluster: FaultCluster) {
	if (cluster.state === 'solved') return Tuple.make('recovered', 'enough clean runs since')
	return cluster.updated
		? Tuple.make('may be fixed', 'a newer release runs')
		: Tuple.make('works again', 'passed since it last failed')
}

// The cluster a fault stands as: an open outage first, then one still failing, then one unproven, then solved, then the latest.
const STANDING = Order.mapInput(
	Order.Tuple([Order.Boolean, Order.Boolean, Order.Boolean, DateTime.Order]),
	(cluster: FaultCluster) =>
		Tuple.make(cluster.open, cluster.state === 'failing', cluster.state === 'unproven', cluster.chainEnd)
)

function exposureCovered(cluster: FaultCluster, inWindow: readonly ActiveFaults['apps'][number][]) {
	const named = pipe(
		cluster.incidents,
		Array.flatMap(inc => Option.toArray(inc.error)),
		Array.flatMap(String.split('. ')),
		Array.map(entry => String.split(entry, ': ')),
		Array.filter(parts => parts.length >= 2),
		Array.map(parts => parts[0]),
		Array.filter(String.isNonEmpty),
		Array.dedupe
	)
	if (Array.isReadonlyArrayNonEmpty(named)) {
		return Array.every(named, app => Array.some(inWindow, fault => fault.app === app || fault.app === 'proxy'))
	}
	return Array.some(inWindow, fault => fault.kind === 'address' || fault.app === 'proxy')
}

// Whether Deploy is actively alerting on (or just cleared, with no newer Scope failures since) the same root cause. Never true when Deploy is unreachable or for unrelated causes in the same app.
function coveredByDeploy(cluster: FaultCluster, deploy: ActiveFaults) {
	if (!cluster.active) return false
	const quietMs = Duration.toMillis(RULES.quiet)
	// Small grace past Deploy's resolution so in-flight failures finishing right as a service comes back do not raise a fresh alert.
	const resolvedGraceMs = 30_000
	const startMs = DateTime.toEpochMillis(cluster.chainStart)
	const endMs = DateTime.toEpochMillis(cluster.chainEnd)
	if (
		cluster.cause === 'Disk is full' &&
		(deploy.disk ||
			Option.exists(deploy.diskResolvedAt, resolved => endMs <= DateTime.toEpochMillis(resolved) + resolvedGraceMs))
	) {
		return true
	}
	const inWindow = Array.filter(
		deploy.apps,
		fault =>
			startMs >= DateTime.toEpochMillis(fault.since) - quietMs &&
			!Option.exists(fault.resolvedAt, resolved => endMs > DateTime.toEpochMillis(resolved) + resolvedGraceMs)
	)
	if (HashSet.has(EXPOSURE_STEPS, cluster.failingSpan)) {
		return exposureCovered(cluster, inWindow)
	}
	// Outage connectivity causes (502/503/refused/timeout) only match a service or proxy fault at an HTTP/sign-in boundary or root route, never an app's outbound child span talking to a third party (such as Apple APNs).
	const isBoundaryOutage =
		HashSet.has(OUTAGE_CAUSES, cluster.cause) &&
		(cluster.key === 'shared:sign-in' ||
			isSharedStep(publicText(cluster.failingSpan)) ||
			Array.every(cluster.incidents, inc => publicText(inc.failingSpan) === publicText(inc.name)))
	const isGateway = cluster.key === 'shared:sign-in' || HashSet.has(GATEWAY_STEPS, cluster.failingSpan)
	return Array.some(inWindow, fault => {
		if (fault.app === 'proxy') return isBoundaryOutage
		if (!isBoundaryOutage && !causesMatch(cluster.cause, fault.reason)) return false
		if (fault.app === 'gateway' && isGateway) return true
		return (
			(startMs >= DateTime.toEpochMillis(fault.since) ||
				!Option.exists(
					Option.all({cluster: cluster.version, fault: fault.version}),
					versions => versions.fault !== versions.cluster
				)) &&
			Array.every(cluster.incidents, inc => appName(inc.service) === fault.app || appName(inc.sender) === fault.app)
		)
	})
}

function singleAppBody(cluster: FaultCluster, stepLabel: string, started: string) {
	if (cluster.routeCount > 1) {
		return `${countOf(cluster.failures, 'run', 'runs')} across ${countOf(cluster.routeCount, 'route', 'routes')} failed at ${stepLabel} since ${started}`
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
	deploy: Option.Option<ActiveFaults> = Option.none(),
	deployDown: Option.Option<DateTime.Utc> = Option.none()
) {
	const quietMs = Duration.toMillis(RULES.quiet)
	const childSteps = pipe(
		incidents,
		Array.map(inc => {
			const first = publicText(inc.firstSpan)
			return first === publicText(inc.name) ? Option.none<string>() : Option.some(first)
		}),
		Array.getSomes,
		HashSet.fromIterable
	)
	const deployNotice = Option.match(deployDown, {
		onNone: () =>
			Option.isSome(deploy)
				? [
						Notice.make({
							body: 'Answering again.',
							id: NoticeId.make('fault:app:deploy:unreachable'),
							level: 'passive',
							path: Option.some(Tile.address('deploy')),
							replaces: true,
							thread: 'failures',
							title: 'Deploy is back'
						})
					]
				: [],
		onSome: since => [
			Notice.make({
				body: `Not answering since ${momentOf(since, now)}`,
				id: NoticeId.make('fault:app:deploy:unreachable'),
				level: 'time-sensitive',
				path: Option.some(Tile.address('deploy')),
				thread: 'failures',
				title: 'Deploy is unreachable'
			})
		]
	})
	return Array.appendAll(
		pipe(
			incidents,
			Array.groupBy(incident => faultKeyOf(incident, childSteps)),
			Record.toEntries,
			Array.map(entry => {
				const [key, grouped] = entry
				const shared = String.startsWith(key, 'shared:')
				const [, tagged] = pipe(
					grouped,
					Array.sortWith(Struct.get('chainStart'), DateTime.Order),
					Array.mapAccum(Option.none<{readonly endMs: number; readonly group: number}>(), (previous, incident) => {
						const startMs = DateTime.toEpochMillis(incident.chainStart)
						const endMs = DateTime.toEpochMillis(incident.open ? now : incident.chainEnd)
						const state = Option.match(previous, {
							onNone: () => ({endMs, group: 0}),
							onSome: prior =>
								startMs <= prior.endMs + quietMs
									? {endMs: Number.max(prior.endMs, endMs), group: prior.group}
									: {endMs, group: Number.increment(prior.group)}
						})
						return Tuple.make(Option.some(state), {group: state.group, incident})
					})
				)
				return pipe(
					tagged,
					Array.groupBy(item => `${item.group}`),
					Record.values,
					Array.map(bucket => {
						const items = Array.map(bucket, Struct.get('incident'))
						const open = Array.some(items, inc => inc.open && inc.state !== 'solved')
						const state = clusterState(items, {open, shared})
						const relevant = Array.filter(items, inc => inc.state === state)
						const newest = Array.max(
							Array.isReadonlyArrayNonEmpty(relevant) ? relevant : items,
							Order.mapInput(DateTime.Order, Struct.get('failedAt'))
						)
						const unproven = Array.filter(items, inc => inc.state === 'unproven')
						return {
							active: state === 'failing' || (open && state !== 'solved'),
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
							open,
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
							shared,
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
				const stepLabel = cluster.key === 'shared:sign-in' ? 'Sign-in checks' : publicText(cluster.failingSpan)
				const appsLabel = pipe(cluster.apps, Array.map(appTitle), Array.join(', '))
				const shared = {
					id: NoticeId.make(`fault:${cluster.key}`),
					path: Option.some(
						Option.match(singleApp, {onNone: Function.constant('/'), onSome: app => Tile.address(app)})
					),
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
								body: singleAppBody(cluster, publicText(cluster.failingSpan), started),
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
						const subject = cluster.routes.length === 1 ? cluster.routes[0] : publicText(cluster.failingSpan)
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
		),
		deployNotice
	)
}
