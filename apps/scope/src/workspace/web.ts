import {Array, Function, Option, Order, Predicate, Struct, pipe} from 'effect'

import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Button, SegmentLink, Segmented, Toolbar} from '@deslop/components/web/controls'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {Screen, Shell, navSections} from '@deslop/components/web/shell'
import type {BackOptions, NavPage, PaneOptions} from '@deslop/components/web/shell'

import {scopeApp, type ScopeScreen} from '#app'
import {appPageOf, ScopeRoute, viewOf, type Search} from '#reads'

import {appTitle, sourceMark, ALL_APPS, SECTIONS} from '#activity/shared.ts'
import {appMark} from '#activity/web.ts'
import {detail, detailOpen} from '#detail/web.ts'
import {listContent} from '#list/web.ts'
import {metricDetail} from '#metrics/web.ts'
import {parentSearch} from '#operations/screen.ts'
import {MODE_LABELS, SourceBrowser} from '#search/screen.ts'
import type {BrowserParts} from '#search/screen.ts'
import {reloadSearch, SaveSearch, searchInput, viewLinks} from '#search/web.ts'
import type {AppName} from '#telemetry/contract.ts'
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

// The sidebar's apps: each app of the hour by name, after Scope's one section, which opens the home, All apps.
function appPages(screen: ScopeScreen) {
	const open = Option.getOrUndefined(Option.map(screen.operationHeading, Struct.get('app'))) ?? screen.activeApp
	return pipe(
		screen.hour.overview?.rows ?? [],
		Array.sortWith(Struct.get('name'), Order.String),
		Array.map(
			row =>
				({
					count: Option.none(),
					current: !screen.overviewActive && open === row.app,
					href: screen.links.app(row.app),
					label: row.name,
					mark: Option.fromUndefinedOr(sourceMark(row.app)),
					press: Option.some((el, event) => screen.openApp(el, event, row.app)),
					symbol: Option.some('terminal')
				}) satisfies NavPage
		)
	)
}

// An app's mark and its Runs · Logs · Metrics switch at the head of its list; the home has neither.
function appHead(h: WebHost, screen: ScopeScreen, filter: BrowserParts, app: Option.Option<AppName>) {
	return Option.match(app, {
		onNone: () => ({}),
		onSome: found => ({
			filters: Segmented(h, 'Views').children(
				Array.map(viewLinks(screen.route, filter), link =>
					link.press(SegmentLink(h, {current: link.current, href: link.href, label: link.label}), ROW_OPEN).key(link.id)
				)
			),
			lead: appMark(h, found)
		})
	})
}

// The list column: the home, an app's runs, logs or metrics under its views, or an operation's runs beside its trace.
function list(h: WebHost, screen: ScopeScreen, filter: BrowserParts) {
	const toolbar = Toolbar(h, screen.toolbar)
	const heading = Option.getOrUndefined(screen.operationHeading)
	const source = Option.getOrUndefined(screen.directorySource)
	if (filter.mode !== 'operations') {
		return {
			content: () => listContent(h, screen, filter),
			controls: toolbar,
			...appHead(h, screen, filter, screen.directorySource),
			// The log search draws its own state under the field, which stays while it reads.
			read: filter.mode === 'logs' ? READY : screen.metricsRead,
			title: Predicate.isUndefined(source) ? MODE_LABELS[filter.mode] : appTitle(source),
			waiting: () => listContent(h, screen, filter)
		} satisfies PaneOptions<never>
	}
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
		...appHead(h, screen, filter, Option.fromUndefinedOr(app)),
		read: screen.hour.read,
		subtitle: screen.hour.title ?? (Predicate.isUndefined(app) ? TRACE_WORDS.lastHour : undefined),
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
									account: {...screen.accountSignOut, signIn: screen.authenticate},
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
									extra: {label: 'Apps', pages: appPages(screen)},
									list: list(h, screen, filter),
									name: 'Scope',
									notice: screen.notice ?? screen.disclosures.notice ?? filter.notice,
									retry: screen.retry,
									// The logs' and metrics' own search, else the bar's field only jumps.
									search: filter.mode === 'operations' ? undefined : searchInput(h, filter),
									sections: navSections(SECTIONS, {
										current: 'overview',
										href: () => screen.links.overview(false),
										press: () => (el, event) => screen.openOverview(el, event, false)
									})
								}),
								...Option.toArray(accountNotice(h, screen.accountSignOut))
							),
					onSome: Function.identity
				})
		})
	)
}
