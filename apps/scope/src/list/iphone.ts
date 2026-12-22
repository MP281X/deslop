import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'
import {command, titledLabel} from '@deslop/components/native/commands'
import {text} from '@deslop/components/native/grouped'
import {MirrorChart} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {
	MONO_VALUE,
	linkRow,
	rowAction,
	fact,
	list,
	opensMark,
	row,
	section,
	shownRow
} from '@deslop/components/native/pane'
import {placeholder} from '@deslop/components/native/states'
import {system, packageView, neutralTint} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {PaneRead, shownItem} from '@deslop/components/panes'
import {pickMenu} from '@deslop/components/range'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme, Tone} from '@deslop/components/tokens'
import type {AppName} from '@deslop/runtime/shared/activity'

import type {ScopeScreen} from '#app'
import {deployPath} from '#reads'

import {SLOTS} from '#activity/contract.ts'
import {appTile} from '#activity/iphone.ts'
import {appTitle, heatPoints} from '#activity/shared.ts'
import type {RouteRow} from '#directory/screen.ts'
import {failingName} from '#metrics/screen.ts'
import type {MetricRow} from '#metrics/screen.ts'
import {SEARCH_WORDS} from '#search/screen.ts'
import {appName, type LogLevel} from '#telemetry/contract.ts'
import {logSummary} from '#telemetry/shared.ts'

// The ink a state word takes: only a state that needs a look has one.
function inkOf(scheme: Scheme, tone: Tone) {
	return tone === 'healthy' || tone === 'inactive' ? undefined : iphonePalettes[scheme][tone]
}

type LogLineEncoded = {color?: string; level: string; message: string; time: string}
const lineView = packageView<LogLineEncoded>('LogLineView', {}, 'ScopeWaterfall')

export function logRow(
	scheme: Scheme,
	log: {readonly id: string; readonly level: LogLevel; readonly message: string; readonly time: string}
) {
	const palette = iphonePalettes[scheme]
	const warning = log.level === 'warn' ? palette.warning : undefined
	return lineView<never>()
		.key(log.id)
		.prop('message', String.replace(log.message, /[\r\n]+/gu, ' '))
		.prop('time', log.time)
		.prop('level', log.level)
		.prop('color', log.level === 'error' ? palette.error : warning)
}

// Stack latency below the name at large type sizes and in the narrow portrait sidebar.
function heading(screen: ScopeScreen, theme: Theme, item: RouteRow) {
	const title = text(item.name, [
		Modifier.cases.lineLimit.make({limit: 1}),
		Modifier.cases.truncationMode.make({mode: 'middle'})
	])
	const latency = text(item.figure, [MONO_VALUE, SECONDARY, Modifier.cases.fixedSize.make({horizontal: true})])
	if (theme.large || (screen.wide && theme.height > theme.width)) {
		return system.Column<never>().prop('alignment', 'leading').prop('spacing', 2).children(title, latency)
	}
	return system
		.Stack<never>()
		.prop('alignment', 'firstTextBaseline')
		.prop('spacing', 8)
		.children(title, system.Spacer<never>(), latency)
}

function summary(line: string, theme: Theme, tone: Tone) {
	const ink = inkOf(theme.scheme, tone)
	return text(String.replace(line, /[\r\n]+/gu, ' '), [
		Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
		Modifier.cases.lineLimit.make({limit: 2}),
		Predicate.isUndefined(ink) ? SECONDARY : Modifier.cases.foregroundStyle.make({style: ink})
	])
}

// A route in a list, wherever it shows: while the open Duo only shows its run beside the list, a tap on it is the choice, so it holds across a fold.
function listedRoute(
	screen: ScopeScreen,
	theme: Theme,
	item: RouteRow,
	shown: Option.Option<string>,
	id: string = item.id
) {
	return shownRow<never>(
		system,
		system
			.Column<never>()
			.key(id)
			.prop('alignment', 'leading')
			.prop('spacing', 2)
			.prop('modifiers', [
				Modifier.cases.rowAnchor.make({key: id, selects: Option.some(item.id)}),
				Modifier.cases.tag.make({tag: item.id}),
				Modifier.cases.contentShape.make({shape: 'rectangle'}),
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				Modifier.cases.accessibilityLabel.make({label: item.label})
			])
			.children(
				heading(screen, theme, item),
				summary(item.failing ? Option.getOrElse(item.cause, () => item.line) : item.line, theme, item.tone),
				item.failing &&
					Option.isSome(item.cause) &&
					text(Array.join([...Option.toArray(item.word), item.appTitle, item.failedCount], ' · '), [
						Modifier.cases.font.make({textStyle: Option.some('footnote')}),
						SECONDARY
					])
			),
		{
			id,
			press: (el, event) => screen.openRoute(el, event, item),
			shown: screen.defaultShown && Option.contains(shown, item.id)
		}
	)
}

export function deployLink(screen: ScopeScreen, theme: Theme, app: AppName) {
	return linkRow<never>(
		system,
		theme,
		{id: 'deploy', label: `Open ${appTitle(app)} in Deploy`, name: 'Deploy', opens: 'outside', value: appTitle(app)},
		el => screen.openLink(el, 'buttonPress', `deploy://${deployPath(app)}`)
	)
}

function waiting(key: string, title: string, count: number) {
	return section<never>(
		system,
		key,
		title,
		Array.makeBy(count, index => placeholder<never>(system, `${key}:${index}`))
	)
}

// The newest errors link to their trace and open the span that logged them.
function logRows(screen: ScopeScreen, theme: Theme) {
	if (screen.errorsLoading) return [waiting('logs', 'Latest errors', 1)]
	if (Array.isReadonlyArrayEmpty(screen.errors)) {
		return [
			section<never>(system, 'logs', 'Latest errors', [
				fact<never>(system, theme, {id: 'no-errors', name: screen.errorProblem ?? SEARCH_WORDS.noErrors(screen.range)})
			])
		]
	}
	return [
		section<never>(
			system,
			'logs',
			'Latest errors',
			Array.map(screen.errors, log => {
				const line = logRow(theme.scheme, {
					id: `log:${log.id}`,
					level: log.level,
					message: `${Option.isSome(screen.openApp) ? '' : `${appTitle(appName(log.service))} · `}${logSummary(log.message, log.level)}`,
					time: inZone(log.time, 'second')
				})
				return Option.match(log.trace, {
					onNone: () => line,
					onSome: trace =>
						screen.logTarget(
							system
								.Button<never>()
								.key(`log:${log.id}`)
								.prop('modifiers', [
									Modifier.cases.buttonStyle.make({style: 'plain'}),
									Modifier.cases.tag.make({tag: `log:${log.id}`}),
									Modifier.cases.rowAnchor.make({key: `log:${log.id}`, selects: Option.some(`log:${log.id}`)})
								])
								.children(line),
							'buttonPress',
							log.id,
							trace,
							log.span
						)
				})
			})
		)
	]
}

// A metric's row, which the list's selection opens: its app's tile, its name, red while an outcome fails, its kind under it, and its figure.
function metricRow(theme: Theme, metric: MetricRow) {
	return row<never>(system, theme, {
		action: opensMark<never>(system, 'inside'),
		color: metric.failing ? iphonePalettes[theme.scheme].error : undefined,
		id: metric.id,
		mark: appTile(system, theme.scheme, metric.app, metric.failing ? {failing: true} : {}),
		name: failingName(metric.name, {failing: metric.failing}),
		subtitle: metric.line,
		value: metric.value
	})
}

// The metrics of the hour, the failing ones first; a row opens its chart and labels.
function metricList(screen: ScopeScreen, theme: Theme) {
	if (PaneRead.is('Loading')(screen.metricsRead)) return [waiting('metrics', 'Metrics', 1)]

	if (Array.isReadonlyArrayEmpty(screen.metricRows)) {
		return [
			section<never>(system, 'metrics', 'Metrics', [
				fact<never>(system, theme, {
					id: 'no-metrics',
					name: screen.metricProblem ?? SEARCH_WORDS.noMetrics(screen.range)
				})
			])
		]
	}
	return [
		section<never>(
			system,
			'metrics',
			'Metrics',
			Array.map(screen.metricRows, metric => metricRow(theme, metric))
		)
	]
}

// The same pinned routes on both sides of a fold.
function overviewRows(screen: ScopeScreen, theme: Theme, shown: Option.Option<string>) {
	const loading = PaneRead.is('Loading')(screen.overviewRead)
	const heat = Option.getOrElse(screen.heat, () => ({bars: [], label: 'Peak'}))

	return [
		section<never>(system, 'heat', heat.label, [
			Option.isNone(screen.heat)
				? placeholder<never>(system, 'strip', [Modifier.cases.frame.make({height: Option.some(36)})])
				: MirrorChart<never>({
						down: [],
						history: true,
						readouts: [],
						slots: SLOTS,
						span: screen.range,
						ticks: [],
						up: heatPoints(heat, {
							error: iphonePalettes[theme.scheme].error,
							muted: iphonePalettes[theme.scheme].ink2,
							warning: iphonePalettes[theme.scheme].warning
						})
					})
						.key('strip')
						.prop('modifiers', [
							Modifier.cases.frame.make({height: Option.some(36)}),
							Modifier.cases.accessibilityLabel.make({label: heat.label})
						])
		]),
		Predicate.isNotUndefined(screen.noRoutes) &&
			section<never>(system, 'no-routes', '', [fact<never>(system, theme, {id: 'no-routes', name: screen.noRoutes})]),
		loading
			? waiting('attention', 'Failing routes', 1)
			: Array.isReadonlyArrayNonEmpty(screen.look) &&
				section<never>(
					system,
					'attention',
					'Failing routes',
					Array.map(screen.look, item => listedRoute(screen, theme, item, shown)),
					{count: screen.look.length}
				),
		loading
			? waiting('slowest', 'Slowest routes', 3)
			: Array.isReadonlyArrayNonEmpty(screen.slowest) &&
				section<never>(
					system,
					'slowest',
					'Slowest routes',
					Array.map(screen.slowest, item => listedRoute(screen, theme, item, shown, `slowest:${item.id}`))
				),
		...logRows(screen, theme),
		...metricList(screen, theme),
		Array.isReadonlyArrayNonEmpty(screen.other) &&
			section<never>(
				system,
				'other',
				'Other routes',
				Array.map(screen.other, item => listedRoute(screen, theme, item, shown))
			)
	]
}

// Keep the app filter with its rows, including in an empty range. The time switch stays above the list.
export function sectionList(screen: ScopeScreen, theme: Theme, layout: {readonly beside: boolean}) {
	// The menu label fills its list row so the name, space and chevrons share a tap target.
	const menu = pickMenu(screen.pick)
	const label = system
		.Stack<never>()
		.prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
		.children(
			titledLabel<never>(system, menu.label, menu.nativeSymbol),
			system.Spacer<never>(),
			system
				.Image<never>()
				.prop('systemName', 'chevron.up.chevron.down')
				.prop('modifiers', [SECONDARY, Modifier.cases.accessibilityHidden.make({hidden: true})])
		)
	const appMenu = system
		.Menu<never>()
		.key(menu.id)
		.prop('modifiers', [neutralTint, Modifier.cases.accessibilityLabel.make({label: menu.label})])
		.children(
			system.Slot<never>().prop('name', 'label').children(label),
			...Array.map(menu.items, item => command<never>(system, item, screen.pick.choose))
		)
	const selected = shownItem<string>({
		beside: layout.beside,
		chosen: Option.filter(screen.selection.id, () => !screen.defaultShown),
		opensOn: Option.map(screen.activeRow, Struct.get('id'))
	})
	return list<never>(system, {
		grouped: true,
		key: screen.section,
		rows: [
			appMenu,
			screen.failures &&
				rowAction<never>(system, {disabled: false, label: 'Failures only', secondary: true, symbol: 'xmark'}, el =>
					screen.clearFailures(el, 'buttonPress')
				),
			...Option.toArray(Option.map(screen.openApp, app => deployLink(screen, theme, app))),
			...overviewRows(screen, theme, selected)
		],
		selection: {
			id: pipe(
				screen.log,
				Option.map(id => `log:${id}`),
				Option.orElse(() => selected)
			),
			select: screen.chosen
		}
	})
}
