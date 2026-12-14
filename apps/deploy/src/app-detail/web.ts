import {Array, Function, Option, Predicate, String} from 'effect'

import {memoryFigure, percentFigure, rangeLabel} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {headerActions, list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {itemOwner} from '#inventory/shared.ts'
import {figureCell, markView} from '#inventory/web.ts'
import {historyBoard, machinePage, memoryPlot, metric, noticeSection, problemRow} from '#machine/web.ts'

type Detail = NonNullable<DeployScreen['detail']>

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// The facts: label and value straight on the pane, an identifier in mono, a quiet word after where one helps.
function facts(h: WebHost, screen: DeployScreen, app: Detail) {
	return h.div
		.key('facts')
		.children(
			problemRow(h, screen, 'restarts-problem', app.restartProblem),
			Array.isReadonlyArrayNonEmpty(app.facts) &&
				h.dl
					.class('deploy-facts')
					.children(
						Array.flatMap(app.facts, fact => [
							h.dt.key(`${fact.id}:label`).children(fact.label),
							h.dd
								.key(`${fact.id}:value`)
								.children(
									Option.match(fact.action, {
										onNone: () =>
											h.span.class(fact.mono ? 'deploy-mono deploy-cut' : 'deploy-cut').children(fact.value),
										onSome: action =>
											screen
												.choose(h.button.class('deploy-fact-action').attr('type', 'button'), 'click', () =>
													Option.some(action)
												)
												.children(fact.value)
									}),
									Option.getOrUndefined(Option.map(fact.note, note => h.span.class('deploy-quiet').children(note)))
								)
						])
					)
		)
}

// The detail beside or over the list: the machine, or the service chosen. Its controls are what the service can do.
export function detail(h: WebHost, screen: DeployScreen) {
	const app = screen.detail
	if (screen.machineSelected) return machinePage(h, screen)
	if (Predicate.isUndefined(app)) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not found')
		return unavailable('No apps')
	}
	const board = historyBoard(screen)
	const traces = tracesSite(app, screen.range, screen.scopeOrigin)
	const site = Array.findFirst(app.exposures, exposure => Predicate.isNotUndefined(exposure.url))
	return {
		// A service's page: its CPU and RAM over the range, its memory chart, its processes and its facts.
		content: () =>
			list(h, {
				key: app.item.id,
				rows: [
					// The figures over the chart: CPU and RAM large, each its unit one step dimmer, as the row says them.
					!app.scheduled &&
						h.div
							.key('figures')
							.class('deploy-figures')
							.children(
								h.div.children(
									h.span.children('CPU'),
									Option.match(app.usage.cpu, {onNone: Function.constant('—'), onSome: found => Row.Figure(h, found)})
								),
								h.div.children(
									h.span.children('RAM'),
									Option.match(app.usage.memory, {
										onNone: Function.constant('—'),
										onSome: found => Row.Figure(h, found)
									})
								)
							),
					app.charted &&
						metric(h, {
							chart: Option.getOrUndefined(
								Option.map(board, found => memoryPlot(h, screen, found, itemOwner(app.item)))
							),
							figure: Option.none(),
							key: 'ram',
							note: `MB · last ${rangeLabel(screen.historyRange)}`,
							title: 'RAM'
						}),
					app.charted && noticeSection(h, screen, 'history', screen.historyNotice),
					Option.isSome(app.hourProblem) &&
						section(h, 'hour', '', problemRow(h, screen, 'hour-problem', app.hourProblem)),
					// The service's processes as a tree of executables, each line's own CPU and RAM in the list's columns.
					(Array.isReadonlyArrayNonEmpty(app.processes) || Option.isSome(app.processProblem)) &&
						metric(h, {
							chart: [
								h.div
									.key('head')
									.class('deploy-head')
									.attr('aria-hidden', 'true')
									.children(h.span, h.span.children('CPU'), h.span.children('RAM')),
								...Array.map(app.processes, process =>
									Row.Root(h, {key: process.key})
										.class('deploy-row')
										.children(
											Row.Content(h)
												.class('deploy-cells')
												.style({'--depth': String.String(process.depth)})
												.children(
													// One that stopped within the hour steps back, its figures dashes.
													h.span
														.class('deploy-name deploy-process', process.stopped && 'deploy-quiet')
														.attr('title', process.stopped ? 'Stopped within the hour' : undefined)
														.children(
															Row.Title(h, {text: process.label}).class('deploy-mono'),
															process.count > 1 && h.span.class('deploy-quiet').children(`× ${process.count}`)
														),
													figureCell(h, 'CPU', Option.map(process.cpu, percentFigure), 'percent'),
													figureCell(
														h,
														'RAM',
														Option.map(process.memory, bytes => memoryFigure(bytes / 1e6)),
														'memory'
													)
												)
										)
								),
								problemRow(h, screen, 'processes-problem', app.processProblem)
							],
							figure: Option.none(),
							key: 'processes',
							note: '',
							title: app.processTitle
						}),
					facts(h, screen, app)
				]
			}),
		controls: [
			...Option.toArray(
				Option.map(traces, found =>
					h.a
						.key('traces')
						.class('split-button')
						.attrs({href: found.url, rel: 'noreferrer', target: '_blank'})
						.children('Traces')
				)
			),
			...Option.toArray(
				Option.flatMap(site, found =>
					Option.map(Option.fromUndefinedOr(found.url), url =>
						h.a
							.key('open')
							.class('split-button')
							.attrs({'aria-label': `Open ${found.label}`, href: url, rel: 'noreferrer', target: '_blank'})
							.children('Open', Icon(h, 'arrow.up.right', 14))
					)
				)
			),
			headerActions(h, {actions: screen.actions, choose: screen.choose})
		],
		lead: markView(h, app.mark),
		read: READY,
		subtitle: Array.join(
			[...Option.toArray(Option.fromUndefinedOr(app.subtitle)), ...Option.toArray(screen.listStatus)],
			' · '
		),
		title: app.name
	} satisfies ColumnOptions<never>
}
