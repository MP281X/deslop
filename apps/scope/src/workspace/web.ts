import {Array, Function, Option, Order, Predicate, Struct, pipe} from 'effect'

import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Button, Toolbar} from '@deslop/components/web/controls'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import type {BackOptions, NavPage, PaneOptions} from '@deslop/components/web/shell'

import {scopeApp, type ScopeScreen} from '#app'
import {appPageOf, ScopeRoute, viewOf, type Search} from '#reads'

import {appTitle, sourceMark, ALL_APPS} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {detail, detailOpen} from '#detail/web.ts'
import {listContent} from '#list/web.ts'
import {metricDetail} from '#metrics/web.ts'
import {parentSearch} from '#operations/screen.ts'
import {MODE_LABELS, SourceBrowser} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {reloadSearch, SaveSearch, searchField, viewLinks} from '#search/web.ts'
import {TRACE_WORDS} from '#traces/screen.ts'

const ui = webComponents<never>()

function parent(search: Search, press: BackOptions['press']) {
	const target = parentSearch(search, {dismissed: false})
	const link = {href: ScopeRoute.print(ScopeRoute.Home({search: target})), press}
	if (Option.isSome(target.operation)) return {...link, label: 'Runs', symbol: 'list.bullet' as const}
	if (Option.isSome(target.trace)) return {...link, label: 'Trace', symbol: 'list.bullet' as const}
	if (appPageOf(target)) return {...link, label: 'Operations', symbol: 'list.bullet' as const}
	if (viewOf(target) === 'logs') return {...link, label: MODE_LABELS.logs, symbol: 'doc.text' as const}
	if (viewOf(target) === 'metrics') return {...link, label: MODE_LABELS.metrics, symbol: 'waveform.path.ecg' as const}
	return {...link, label: ALL_APPS, symbol: 'waveform.path.ecg' as const}
}

// The sidebar: All apps, each app of the hour by name, then the logs and the metrics.
function pages(screen: ScopeScreen, filter: BrowserParts) {
	const operations = filter.mode === 'operations'
	const open = Option.getOrUndefined(Option.map(screen.operationHeading, Struct.get('app'))) ?? screen.activeApp
	const page = {count: Option.none(), mark: Option.none(), section: Option.none(), share: Option.none()}
	return [
		{
			...page,
			current: operations && screen.overviewActive,
			href: screen.links.overview(false),
			label: ALL_APPS,
			press: Option.some((el, event) => screen.openOverview(el, event, false)),
			symbol: Option.some('waveform.path.ecg')
		} satisfies NavPage,
		...pipe(
			screen.hour.overview?.rows ?? [],
			Array.sortWith(Struct.get('name'), Order.String),
			Array.map(
				row =>
					({
						...page,
						current: operations && !screen.overviewActive && open === row.app,
						href: screen.links.app(row.app),
						label: row.name,
						mark: Option.fromUndefinedOr(sourceMark(row.app)),
						press: Option.some((el, event) => screen.openApp(el, event, row.app)),
						symbol: Option.some('terminal')
					}) satisfies NavPage
			)
		),
		...pipe(
			viewLinks(screen.route, filter),
			Array.drop(1),
			Array.map(
				(link, index) =>
					({
						...page,
						current: link.current,
						href: link.href,
						label: link.label,
						press: Option.some(link.press),
						section: Option.liftPredicate('Tools', () => index === 0),
						symbol: Option.some(link.symbol)
					}) satisfies NavPage
			)
		)
	]
}

// The list column: the log search or the metrics under their field, an operation's runs beside its trace, or the hour's timeline with Live while it replays.
function list(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const toolbar = Toolbar(h, screen.toolbar)
	if (filter.mode !== 'operations') {
		return {
			content: () => listContent(h, screen, filter),
			controls: toolbar,
			// The log search draws its own state under the field, which stays while it reads.
			read: filter.mode === 'logs' ? READY : screen.metricsRead,
			search: searchField(h, filter),
			title: MODE_LABELS[filter.mode],
			waiting: () => listContent(h, screen, filter)
		} satisfies PaneOptions<never>
	}
	const heading = Option.getOrUndefined(screen.operationHeading)
	if (screen.tracePage && Predicate.isNotUndefined(heading)) {
		return {
			code: true,
			content: () => listContent(h, screen, filter),
			controls: toolbar,
			lead: appMark(h, heading.app),
			read: READY,
			subtitle: heading.side,
			title: heading.name
		} satisfies PaneOptions<never>
	}
	const app = heading?.app ?? screen.appPage
	return {
		content: () => listContent(h, screen, filter),
		controls: [!screen.hour.live && screen.live(Button(h), 'click').key('live').children(TRACE_WORDS.live), toolbar],
		lead: Predicate.isUndefined(app) ? undefined : appMark(h, app),
		read: screen.hour.read,
		subtitle: screen.hour.title,
		title: Predicate.isUndefined(app) ? ALL_APPS : appTitle(app)
	} satisfies PaneOptions<never>
}

// Scope on the web: the apps and tools in the sidebar, the hour's timeline or a tool's rows in the list, and a trace, an operation's runs or a metric in the detail.
export function ScopeWebApp(elements: WebVocabulary) {
	const previous = reloadSearch()
	return scopeApp(elements, (h, screen) =>
		SourceBrowser(h, {
			key: 'source',
			props: {
				app: screen.directorySource,
				draft: Option.filter(
					previous,
					saved => screen.accountGeneration === 0 && Option.contains(screen.searchOwner, saved.owner)
				),
				range: screen.range,
				route: screen.route,
				web: true
			},
			view: filter =>
				Option.match(shellProblem(h, ui, screen), {
					onNone: () =>
						Screen(h)
							.onMount(SaveSearch({owner: screen.searchOwner, value: filter.value}))
							.children(
								Shell(h, {
									app: 'scope',
									back: detailOpen(screen)
										? Option.some(parent(screen.route.search, screen.selection.back))
										: Option.none(),
									detail: Option.match(screen.metric, {
										onNone: () => detail(h, screen),
										onSome: metric => metricDetail(h, metric, screen.range)
									}),
									// What the detail holds, so a fold keeps its place and another one starts at the top.
									detailKey: pipe(
										Option.map(screen.route.search.trace, id =>
											screen.detail.state === 'ready' ? `${id}:${screen.detail.page}` : id
										),
										Option.orElse(() => Option.map(screen.metric, metric => `metric:${metric.app}:${metric.name}`)),
										Option.orElse(() =>
											Option.map(screen.route.search.operation, operation =>
												Array.join(
													[
														'operation',
														...Option.toArray(screen.route.search.source),
														operation,
														...Option.toArray(screen.route.search.side)
													],
													':'
												)
											)
										)
									),
									list: list(h, screen, filter),
									name: 'Scope',
									notice: screen.notice ?? screen.disclosures.notice ?? filter.notice,
									pages: pages(screen, filter),
									retry: screen.retry,
									wide: screen.tracePage
								}),
								...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
							),
					onSome: Function.identity
				})
		})
	)
}
