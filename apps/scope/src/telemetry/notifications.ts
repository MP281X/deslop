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

const EXPOSURE_STEPS = HashSet.fromIterable(['Exposures.lasting', 'Exposures.reconcile'])
const OUTAGE_CAUSES = HashSet.fromIterable([
	'HTTP 502 · Bad Gateway',
	'HTTP 503 · Service Unavailable',
	'Connection refused',
	'Connection reset',
	'Connection timed out',
	'Connection closed',
	'The authorization service is temporarily unavailable'
])
const ANCHOR = Order.mapInput(Order.Tuple([Order.Boolean, DateTime.Order]), (incident: Incident) =>
	Tuple.make(incident.open && incident.state !== 'solved', incident.chainEnd)
)

function isSharedStep(span: string) {
	return Option.isSome(String.match(span, /^(?:GET|POST|PUT|PATCH|DELETE) \//u)) || String.startsWith(span, 'Auth.')
}

function stateOf(
	items: Array.NonEmptyReadonlyArray<Incident>,
	options: {readonly open: boolean; readonly shared: boolean}
) {
	const states = Array.map(items, Struct.get('state'))
	const hasClear = Array.contains(states, 'unproven') || Array.contains(states, 'solved')
	if (Array.contains(states, 'failing') && (options.open || !options.shared || !hasClear)) return 'failing' as const
	if (Array.contains(states, 'unproven') || (Array.contains(states, 'failing') && hasClear)) return 'unproven' as const
	return 'solved' as const
}

function clusterOf(key: string, grouped: Array.NonEmptyReadonlyArray<Incident>) {
	const quietMs = Duration.toMillis(RULES.quiet)
	const anchor = Array.max(grouped, ANCHOR)
	const matched = Array.filter(
		grouped,
		inc =>
			DateTime.toEpochMillis(inc.chainEnd) >= DateTime.toEpochMillis(anchor.chainStart) - quietMs &&
			DateTime.toEpochMillis(inc.chainStart) <= DateTime.toEpochMillis(anchor.chainEnd) + quietMs
	)
	const items = Array.isReadonlyArrayNonEmpty(matched) ? matched : grouped
	const open = Array.some(items, inc => inc.open && inc.state !== 'solved')
	const state = stateOf(items, {open, shared: String.startsWith(key, 'shared:')})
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
		state,
		updated: Array.isReadonlyArrayNonEmpty(unproven) && Array.every(unproven, Struct.get('updated'))
	}
}

function coveredByDeploy(cluster: ReturnType<typeof clusterOf>, deploy: ActiveFaults) {
	if (!cluster.active) return false
	if (cluster.cause === 'Disk is full' && deploy.disk) return true
	const cutoff = DateTime.toEpochMillis(cluster.chainStart) + Duration.toMillis(RULES.quiet)
	const inWindow = Array.filter(deploy.apps, fault => DateTime.toEpochMillis(fault.since) <= cutoff)
	if (HashSet.has(EXPOSURE_STEPS, cluster.failingSpan)) {
		const downApps = HashSet.fromIterable(Array.map(inWindow, Struct.get('app')))
		return Array.every(cluster.incidents, inc =>
			Option.exists(inc.error, err =>
				pipe(
					err,
					String.split('. '),
					Array.every(part => HashSet.has(downApps, String.split(part, ': ')[0]))
				)
			)
		)
	}
	const step = publicText(cluster.failingSpan)
	if (
		!HashSet.has(OUTAGE_CAUSES, cluster.cause) ||
		!Array.contains(
			[
				cluster.key === 'shared:sign-in',
				isSharedStep(step),
				Array.every(cluster.incidents, i => publicText(i.failingSpan) === publicText(i.name))
			],
			true
		)
	) {
		return false
	}
	const isGateway = cluster.key === 'shared:sign-in' || HashSet.has(GATEWAY_STEPS, cluster.failingSpan)
	return Array.some(
		inWindow,
		fault =>
			(fault.app === 'gateway' && isGateway) ||
			Array.every(cluster.incidents, inc => appName(inc.service) === fault.app || appName(inc.sender) === fault.app)
	)
}

function noticeFor(cluster: ReturnType<typeof clusterOf>, now: DateTime.Utc) {
	const app = cluster.apps.length === 1 ? Option.fromUndefinedOr(cluster.apps[0]) : Option.none<string>()
	const step = cluster.key === 'shared:sign-in' ? 'Sign-in checks' : publicText(cluster.failingSpan)
	const apps = pipe(cluster.apps, Array.map(appTitle), Array.join(', '))
	const routes = pipe(
		cluster.incidents,
		Array.map(inc => publicText(inc.name)),
		Array.dedupe,
		Array.sort(Order.String)
	)
	const base = {
		id: NoticeId.make(`fault:${cluster.key}`),
		path: Option.some(Option.match(app, {onNone: Function.constant('/'), onSome: name => Tile.address(name)})),
		reopen: Option.some(Duration.zero),
		thread: 'failures'
	}
	if (!cluster.active) {
		const recovery = cluster.updated
			? Tuple.make('may be fixed', 'a newer release runs')
			: Tuple.make('works again', 'passed since it last failed')
		const [said, why] = cluster.state === 'solved' ? Tuple.make('recovered', 'enough clean runs since') : recovery
		const subject = Option.match(app, {onNone: Function.constant(step), onSome: appTitle})
		const lead = Option.match(app, {
			onNone: Function.constant(apps),
			onSome: () => (routes.length === 1 ? routes[0] : step)
		})
		return Notice.make({
			...base,
			body: `${lead} · ${why}`,
			level: 'passive',
			replaces: true,
			title: `${subject} ${said}`
		})
	}
	const started = momentOf(cluster.chainStart, now)
	const runs = countOf(cluster.failures, 'run', 'runs')
	const routeCount = pipe(
		cluster.incidents,
		Array.map(inc => `${appName(inc.service)}:${publicText(inc.name)}`),
		Array.dedupe
	).length
	const routeWords = countOf(routeCount, 'route', 'routes')
	return Notice.make({
		...base,
		...Option.match(app, {
			onNone: () => ({
				body: `${apps} · ${runs} across ${routeWords} since ${started}`,
				title: cluster.cause === step ? `${apps}: ${step}` : `${step}: ${cluster.cause}`
			}),
			onSome: name => {
				const atStep = step === routes[0] || step === cluster.cause ? '' : ` at ${step}`
				return {
					body:
						routeCount > 1
							? `${runs} across ${routeWords} failed at ${step} since ${started}`
							: `${runs} of ${routes[0]} failed${atStep} since ${started}`,
					title: `${appTitle(name)}: ${cluster.cause}`
				}
			}
		})
	})
}

// One alert per underlying cause, joined across routes and apps by shared failing step and time. Once Deploy covers an outage, Scope stays quiet on those same failures until a newer failure arrives.
export function scopeAlerts(
	incidents: readonly Incident[],
	now: DateTime.Utc,
	options: {
		readonly covered?: Readonly<Record<string, number>>
		readonly deploy?: Option.Option<ActiveFaults>
		readonly deployDown?: Option.Option<DateTime.Utc>
	} = {}
) {
	const deploy = options.deploy ?? Option.none<ActiveFaults>()
	const priorCovered = options.covered ?? {}
	const childSteps = pipe(
		incidents,
		Array.flatMap(inc => (publicText(inc.firstSpan) === publicText(inc.name) ? [] : [publicText(inc.firstSpan)])),
		HashSet.fromIterable
	)
	const clusters = pipe(
		incidents,
		Array.groupBy(incident => {
			const first = publicText(incident.firstSpan)
			if (HashSet.has(GATEWAY_STEPS, first)) return 'shared:sign-in'
			return isSharedStep(first) && HashSet.has(childSteps, first)
				? `shared:${first}`
				: `app:${appName(incident.sender)}:${first}`
		}),
		Record.toEntries,
		Array.map(entry => clusterOf(entry[0], entry[1]))
	)
	const covered = pipe(
		clusters,
		Array.flatMap(cluster => {
			const endMs = DateTime.toEpochMillis(cluster.chainEnd)
			const prior = pipe(priorCovered, Record.get(cluster.key), Option.getOrElse(Function.constant(-1)))
			if (Option.exists(deploy, active => coveredByDeploy(cluster, active))) {
				return [Tuple.make(cluster.key, Number.max(prior, endMs))]
			}
			return endMs <= prior ? [Tuple.make(cluster.key, prior)] : []
		}),
		Record.fromIterableWith(Function.identity)
	)
	const deployNotice = pipe(
		options.deployDown ?? Option.none<DateTime.Utc>(),
		Option.map(since => ({
			body: `Not answering since ${momentOf(since, now)}`,
			level: 'time-sensitive' as const,
			replaces: false,
			title: 'Deploy is unreachable'
		})),
		Option.orElse(() =>
			Option.as(deploy, {body: 'Answering again.', level: 'passive' as const, replaces: true, title: 'Deploy is back'})
		),
		Option.map(found =>
			Notice.make({
				...found,
				id: NoticeId.make('fault:app:deploy:unreachable'),
				path: Option.some(Tile.address('deploy')),
				thread: 'failures'
			})
		),
		Option.toArray
	)
	return {
		covered,
		notices: pipe(
			clusters,
			Array.filter(cluster => !Record.has(covered, cluster.key)),
			Array.map(cluster => noticeFor(cluster, now)),
			Array.appendAll(deployNotice)
		)
	}
}

export function scopeNotices(incidents: readonly Incident[], now: DateTime.Utc) {
	return scopeAlerts(incidents, now).notices
}
