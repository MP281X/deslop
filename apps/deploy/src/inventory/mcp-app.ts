import {Array, Option, Predicate, Record, Result, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import type {View} from 'effect/ui'

import {bars} from '@deslop/components/board'
import {colors} from '@deslop/components/styles'
import {kpiStrip} from '@deslop/components/web/hero'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {chartCell, list, section} from '@deslop/components/web/split'
import {deployProcesses} from '@deslop/components/web/styles/deploy'
import {splitHead} from '@deslop/components/web/styles/split'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import {TIME_FRAME_DURATIONS, TimeFrame} from '@deslop/runtime/shared/time'

import type {ProcessSummary, Snapshot} from './contract.ts'
import type {inventoryPage} from './page.ts'
import {SECTIONS, listItem, shown} from './screen.ts'

import type {DeployError} from '#machine/contract.ts'
import {boardOfHistory, cpuLabel, historyWarning} from '#machine/screen.ts'
import type {Moment} from '#machine/screen.ts'
import {boardChart, momentOf, workloadRow} from '#machine/web.ts'
import type {HistoryRead, MetricSeries} from '#metrics/contract.ts'
import {MetricSummary, resourceHistory} from '#metrics/handlers.ts'
import {cpuPercentOf} from '#metrics/screen.ts'

export const HEALTH: AppUri = 'ui://deploy/health'

const latest = {at: Option.none<number>(), watch: undefined}

// The same bars, scale and ticks as the machine, without the live screen's slider.
function chart(h: WebHost, history: HistoryRead, range: TimeFrame, label: string, series: MetricSeries) {
	const board = boardOfHistory(history, range)
	const summary = MetricSummary.of(series)
	const bounds =
		summary.samples === 0 ? 'No samples' : `min ${shown(summary.min, cpuLabel)} · max ${shown(summary.max, cpuLabel)}`

	return h.div
		.key(label)
		.children(
			chartCell(h, {
				chart: boardChart(board, {historyRange: range}, latest, {
					format: cpuLabel,
					height: '112px',
					label,
					up: Array.flatMap(series, (value, at) =>
						Option.match(value, {
							onNone: Array.empty,
							onSome: pct => bars(at, [{color: colors.accent.deploy, value: pct}], 100)
						})
					)
				}),
				total: Option.some({unit: `${label} · ${bounds}`, value: shown(summary.last, cpuLabel)})
			})
		)
}

// Keep the page's ancestor paths but never put a PID in markup.
function processes(h: WebHost, nodes: readonly ProcessSummary[]): View.Input<never> {
	return Array.map(nodes, (node, index) =>
		h.div
			.key(`${index}`)
			.children(
				Row.Root(h, {key: 'process'}).children(
					Row.Content(h).children(
						Option.match(node.detail, {
							onNone: () => Row.Title(h, {text: node.name, wrap: true}),
							onSome: detail =>
								Row.Labels(h).children(
									Row.Title(h, {text: node.name, wrap: true}),
									Row.Line(h, {wrap: true}).children(detail)
								)
						}),
						Row.Value(h, {text: `${shown(node.cpu, cpuPercentOf)} · ${node.mib} MiB`, wrap: true})
					)
				),
				Option.getOrUndefined(
					Option.map(node.children, children =>
						h.div.class('deploy-processes').style(deployProcesses).children(processes(h, children))
					)
				)
			)
	)
}

function workload(
	h: WebHost,
	app: ReturnType<typeof listItem>,
	moment: Option.Option<Moment>,
	entry: Option.Option<ReturnType<typeof inventoryPage>['apps'][number]>
) {
	const job = app.item.running ? 'Running' : 'Idle'
	const status = app.job ? job : String.capitalize(app.item.state)
	return h.details
		.key(app.id)
		.attr('data-item', app.id)
		.children(
			h.summary.children(workloadRow(h, app, {moment, valued: true})),
			Row.Root(h, {key: 'state'}).children(
				Row.Content(h).children(
					Row.Title(h, {text: status, wrap: true}),
					Row.Value(h, {text: app.item.name, wrap: true})
				)
			),
			Option.getOrUndefined(
				Option.map(entry, service =>
					h.div.children(
						Option.getOrUndefined(
							Option.map(service.ports, ports =>
								Row.Root(h, {key: 'ports'}).children(
									Row.Content(h).children(
										Row.Title(h, {text: 'Ports', wrap: true}),
										Row.Value(h, {text: pipe(ports, Array.map(String.String), Array.join(', ')), wrap: true})
									)
								)
							)
						),
						Option.getOrUndefined(
							Option.map(service.url, url =>
								Row.Root(h, {key: 'url'}).children(
									Row.Content(h).children(
										Row.Title(h, {text: 'HTTPS', wrap: true}),
										Row.Value(h, {text: url, wrap: true})
									)
								)
							)
						),
						Option.match(service.processes, {
							onNone: () =>
								Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No processes'}))),
							onSome: nodes => section(h, 'processes', 'Processes · CPU / RAM', processes(h, nodes))
						}),
						Option.getOrUndefined(
							Option.map(service.processesOmitted, count =>
								Row.Root(h, {key: 'omitted'}).children(
									Row.Content(h).children(Row.Title(h, {text: `${count} processes outside this page`}))
								)
							)
						)
					)
				)
			)
		)
}

export function healthView(
	h: WebHost,
	snapshot: Snapshot,
	page: ReturnType<typeof inventoryPage>,
	history: Result.Result<HistoryRead, DeployError>,
	range: TimeFrame,
	now: DateTime.Utc
) {
	const jobs = Option.getOrElse(page.jobs, Array.empty)
	const sites = Option.getOrElse(page.exposures, Array.empty)
	const all = [...page.apps, ...jobs, ...sites]
	const failures = Array.countBy(all, item => Option.isSome(item.failure))
	const moment = pipe(
		history,
		Result.getSuccess,
		Option.flatMap(value => momentOf(boardOfHistory(value, range), latest).moment)
	)
	const items = Record.fromIterableBy(snapshot.items, Struct.get('id'))
	const services = Record.fromIterableBy(page.apps, Struct.get('id'))
	const groups = pipe(
		[...page.apps, ...jobs],
		Array.flatMap(entry => {
			const item = items[entry.id]
			return Predicate.isUndefined(item)
				? []
				: [listItem({item}, snapshot.time, [], {request: Option.none(), restarts: []})]
		}),
		Array.groupBy(app => (app.item.health === 'error' ? 'Needs attention' : app.section))
	)

	return list(h, {
		key: 'health',
		rows: [
			kpiStrip(h, 'inventory', [
				{color: failures > 0 ? colors.error : undefined, label: 'Failing', value: `${failures}`},
				{label: 'Apps', value: `${page.apps.length}`},
				{label: 'Jobs', value: `${jobs.length}`},
				{label: 'HTTPS', value: `${sites.length}`}
			]),
			...pipe(
				page.errors,
				Option.getOrElse(Array.empty),
				Array.map(message =>
					Row.Root(h, {key: message}).children(
						Row.Content(h).children(Row.Title(h, {text: message, tone: 'error', wrap: true}))
					)
				)
			),
			h.header
				.class('split-head')
				.style(splitHead)
				.children(
					h.div
						.class('split-range')
						.attrs({'aria-label': 'Range', role: 'group'})
						.children(
							Array.map(TimeFrame.literals, frame =>
								h.button
									.key(frame)
									.attrs({'aria-pressed': frame === range ? 'true' : 'false', 'data-range': frame, type: 'button'})
									.children(frame)
							)
						)
				),
			...Result.match(history, {
				onFailure: error => [
					Row.Root(h, {key: 'history'}).children(
						Row.Content(h).children(Row.Title(h, {text: error.message, tone: 'error', wrap: true}))
					)
				],
				onSuccess: value => {
					const historyPage = resourceHistory({history: value, snapshot}, TIME_FRAME_DURATIONS[range])
					return [
						...Option.toArray(
							Option.map(historyWarning(value, now), notice =>
								Row.Root(h, {key: 'history'}).children(
									Row.Content(h).children(
										Row.Title(h, {
											text: notice.line,
											tone: Option.isSome(value.error) ? 'error' : 'warning',
											wrap: true
										})
									)
								)
							)
						),
						chart(h, value, range, 'CPU', historyPage.cpuPct),
						chart(h, value, range, 'Memory', historyPage.memoryPct),
						chart(h, value, range, 'Disk', historyPage.diskPct),
						Array.isReadonlyArrayNonEmpty(historyPage.apps) &&
							h.details.attr('data-item', 'memory').children(
								h.summary.children(
									Row.Root(h, {key: 'top'}).children(
										Row.Content(h).children(Row.Title(h, {text: 'Highest memory use'}))
									)
								),
								pipe(
									historyPage.apps,
									Array.take(6),
									Array.map((app, index) =>
										Row.Root(h, {key: `usage:${index}`}).children(
											Row.Content(h).children(
												Row.Title(h, {text: app.name, wrap: true}),
												Row.Value(h, {text: `${shown(app.cpu, cpuPercentOf)} · ${app.mib} MiB`, wrap: true})
											)
										)
									)
								)
							)
					]
				}
			}),
			...Array.map(['Needs attention', ...SECTIONS], title => {
				const group = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(group) &&
					section(
						h,
						title,
						title,
						Array.map(group, app => workload(h, app, moment, Record.get(services, app.id)))
					)
				)
			}),
			Array.isReadonlyArrayNonEmpty(sites) &&
				section(
					h,
					'https',
					'HTTPS',
					Array.map(sites, site =>
						h.details
							.key(site.id)
							.attr('data-item', site.id)
							.children(
								h.summary.children(
									Row.Root(h, {key: site.id}).children(
										Row.Content(h).children(
											Option.match(site.failure, {
												onNone: () => Row.Title(h, {text: site.name, wrap: true}),
												onSome: failure =>
													Row.Labels(h).children(
														Row.Title(h, {text: site.name, tone: 'error', wrap: true}),
														Row.Line(h, {wrap: true}).children(failure)
													)
											}),
											Row.Value(h, {
												text: Option.match(site.port, {
													onNone: () => site.access,
													onSome: port => `${site.access} → :${port}`
												}),
												wrap: true
											})
										)
									)
								),
								Row.Root(h, {key: 'url'}).children(Row.Content(h).children(Row.Title(h, {text: site.url, wrap: true})))
							)
					)
				),
			Array.isReadonlyArrayEmpty(all) &&
				Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No matching items'}))),
			Option.isSome(page.nextCursor) &&
				Row.Root(h, {key: 'more'}).children(Row.Content(h).children(Row.Title(h, {text: 'More rows on the next page'})))
		]
	})
}

export const healthResource = layerMcpView({
	name: 'Deploy health',
	read: 'deploy_health',
	script: `
let change = 0
out.addEventListener('click', async event => {
  const button = event.target.closest('[data-range]')
  if (!button) return
  const request = ++change, previous = out.querySelectorAll('details')
  await refresh({...original, range: button.dataset.range})
  if (change !== request) return
  if (document.activeElement === document.body) out.querySelector('[aria-pressed=true]')?.focus({preventScroll:true})
  const opened = new Set([...previous].filter(item => item.open).map(item => item.dataset.item))
  for (const item of out.querySelectorAll('details')) if (opened.has(item.dataset.item)) item.open = true
})
`,
	style: `
#out .split-range [aria-pressed=true]{color:var(--design-canvas)}
#out[aria-busy=true] .split-chart{opacity:.5}
`,
	tool: 'list_apps',
	uri: HEALTH
})
