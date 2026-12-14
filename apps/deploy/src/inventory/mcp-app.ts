import type {DateTime} from 'effect'
import {Array, Function, Number, Option, Record, Result, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {capacityFigure, figureText, inZone, memoryFigure, percentFigure, rangeLabel} from '@deslop/components/format'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list} from '@deslop/components/web/split'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {InventoryItem, Snapshot} from './contract.ts'
import type {inventoryPage} from './page.ts'
import {host, listItem, soonestJob} from './screen.ts'
import {itemOwner} from './shared.ts'
import {figureCell} from './web.ts'

import type {DeployError} from '#machine/contract.ts'
import {historyWarning, usageFigures} from '#machine/screen.ts'
import type {UsageFigures} from '#machine/screen.ts'
import type {HistoryRead} from '#metrics/contract.ts'
import {meansOf} from '#metrics/screen.ts'
import {processRows} from '#processes/screen.ts'

export const HEALTH: AppUri = 'ui://deploy/health'

// The sandboxed frame loads no files, so the chevron is drawn inline: the system's 1 px stroke at 12 px.
function chevron(h: WebHost) {
	return h.span.class('deploy-chevron').children(
		h
			.el('svg')
			.attrs({
				'aria-hidden': 'true',
				fill: 'none',
				height: '12',
				stroke: 'currentColor',
				viewBox: '0 0 24 24',
				width: '12'
			})
			.children(
				h
					.el('path')
					.attrs({d: 'M9.5 6l6 6-6 6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-width': '2'})
			)
	)
}

// A row that opens: its chevron in the mark's slot, its name, then its mean CPU and RAM.
function opening(h: WebHost, key: string, name: View.Input<never>, usage: UsageFigures, body: View.Input<never>) {
	return h.details
		.key(key)
		.class('deploy-fold deploy-entry')
		.attr('data-item', key)
		.children(
			h.summary
				.class('deploy-cells')
				.children(
					h.span.class('deploy-name').children(chevron(h), name),
					figureCell(h, 'CPU', usage.cpu, 'percent'),
					figureCell(h, 'RAM', usage.memory, 'memory')
				),
			h.div.class('deploy-inside').children(body)
		)
}

// A fact inside an open row: its label, then its value.
function fact(h: WebHost, label: string, value: View.Input<never>) {
	return h.div.key(label).class('deploy-fact').children(h.span.class('deploy-quiet').children(label), value)
}

// What an open app holds: its unit, port and address, then its processes as a tree on the same columns.
function appInside(
	h: WebHost,
	item: InventoryItem,
	entry: Option.Option<ReturnType<typeof inventoryPage>['apps'][number]>,
	now: DateTime.Utc
) {
	return [
		item.kind === 'service' && fact(h, 'Unit', h.span.class('deploy-mono deploy-cut').children(item.name)),
		...pipe(
			entry,
			Option.flatMap(Struct.get('ports')),
			Option.map(ports => fact(h, 'Port', h.span.children(pipe(ports, Array.map(String.String), Array.join(', '))))),
			Option.toArray
		),
		...pipe(
			entry,
			Option.flatMap(Struct.get('url')),
			Option.map(url => fact(h, 'Exposure', h.span.class('deploy-cut').children(host(url)))),
			Option.toArray
		),
		...Array.map(processRows(item, now, Option.none()), process =>
			h.div
				.key(process.key)
				.class('deploy-cells deploy-line')
				.style({'--depth': String.String(process.depth)})
				.children(
					h.span
						.class('deploy-name deploy-process')
						.children(
							h.span.class('deploy-mono deploy-cut').children(process.label),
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
	]
}

// A group that folds: its count, and beside it the one thing worth knowing.
function group(
	h: WebHost,
	key: string,
	title: string,
	count: number,
	note: View.Input<never>,
	rows: View.Input<never>
) {
	return h.details
		.key(key)
		.class('deploy-fold')
		.attr('data-item', key)
		.children(
			h.summary.children(
				chevron(h),
				h.span.children(title),
				h.span.class('deploy-count').children(`${count}`),
				h.span.class('deploy-note').children(note)
			),
			h.div.class('deploy-inside').children(rows)
		)
}

// Deploy's list as T3 Code draws it: the machine, services and apps with their mean CPU and RAM, each opening to its facts and processes, then containers and jobs folded.
export function healthView(
	h: WebHost,
	snapshot: Snapshot,
	page: ReturnType<typeof inventoryPage>,
	history: Result.Result<HistoryRead, DeployError>,
	range: TimeFrame,
	now: DateTime.Utc
) {
	const means = Option.map(Result.getSuccess(history), found => meansOf(found.samples))
	const items = Record.fromIterableBy(snapshot.items, Struct.get('id'))
	const entries = Record.fromIterableBy(page.apps, Struct.get('id'))
	const rows = pipe(
		[...page.apps, ...Option.getOrElse(page.jobs, Array.empty)],
		Array.flatMap(entry => Option.toArray(Option.fromUndefinedOr(items[entry.id]))),
		Array.map(item => listItem({item}, snapshot.time, [], {request: Option.none(), restarts: []}))
	)
	const groups = Array.groupBy(rows, Struct.get('section'))
	const containers = groups['Containers'] ?? []
	const jobs = groups['Jobs'] ?? []
	function appRow(app: ReturnType<typeof listItem>) {
		return opening(
			h,
			app.id,
			[
				h.span.class('deploy-cut').children(app.title),
				Option.getOrUndefined(
					Option.map(app.badge, badge =>
						Row.Status(h, {tone: badge.tone === 'quiet' ? undefined : badge.tone})
							.class('deploy-status')
							.children(badge.text)
					)
				),
				app.stopped && Option.isNone(app.badge) && h.span.class('deploy-quiet').children('Stopped')
			],
			usageFigures(Option.flatMap(means, found => Record.get(found.apps, itemOwner(app.item)))),
			appInside(h, app.item, Record.get(entries, app.id), now)
		)
	}
	const mean = `${rangeLabel(range)} mean`
	return list(h, {
		key: 'health',
		rows: [
			...Option.toArray(
				Option.map(page.errors, errors =>
					h.div
						.key('errors')
						.children(Array.map(errors, message => h.p.key(message).class('deploy-problem').children(message)))
				)
			),
			...Result.match(history, {
				onFailure: error => [h.p.key('history').class('deploy-problem').children(error.message)],
				onSuccess: value =>
					Option.toArray(
						Option.map(historyWarning(value, now), notice =>
							h.p.key('history').class('deploy-problem').children(notice.line)
						)
					)
			}),
			h.div
				.key('head')
				.class('deploy-head')
				.attr('aria-hidden', 'true')
				.children(h.span.children(mean), h.span.children('CPU'), h.span.children('RAM')),
			...pipe(
				history,
				Result.getSuccess,
				Option.map(value => {
					const used = Number.sumAll(Array.map(value.disks, Struct.get('used')))
					const total = Number.sumAll(Array.map(value.disks, Struct.get('total')))
					return opening(
						h,
						'machine',
						h.span.class('deploy-cut').children(
							pipe(
								snapshot.items,
								Array.findFirst(item => Option.contains(item.self, true)),
								Option.flatMap(Struct.get('hostname')),
								Option.match({
									onNone: Function.constant('Machine'),
									onSome: name => Array.headNonEmpty(String.split(name, '.'))
								})
							)
						),
						usageFigures(Option.map(means, Struct.get('machine'))),
						[
							total > 0 &&
								fact(
									h,
									'Disk',
									h.span.children(
										`${figureText(capacityFigure(used / 1e9))} of ${figureText(capacityFigure(total / 1e9))}`
									)
								),
							Array.isReadonlyArrayNonEmpty(value.load) &&
								fact(
									h,
									'Load',
									h.span.children(
										`${pipe(
											value.load,
											Array.map(load => load.toFixed(2)),
											Array.join(' · ')
										)} over 1, 5 and 15 min`
									)
								)
						]
					)
				}),
				Option.toArray
			),
			...Array.map(['Services', 'Apps', 'Previews'], title => {
				const apps = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(apps) &&
					h.div.key(title).children(h.div.class('deploy-label').children(title), Array.map(apps, appRow))
				)
			}),
			Array.isReadonlyArrayNonEmpty(containers) &&
				group(
					h,
					'containers',
					'Containers',
					containers.length,
					Array.every(containers, Struct.get('stopped')) ? 'All stopped' : undefined,
					Array.map(containers, appRow)
				),
			Array.isReadonlyArrayNonEmpty(jobs) &&
				group(
					h,
					'jobs',
					'Jobs',
					jobs.length,
					Option.getOrUndefined(
						Option.map(soonestJob(jobs), job => [
							'Next ',
							h.span.class('deploy-mono').children(job.name),
							` at ${inZone(job.at, 'minute')}`
						])
					),
					Array.map(jobs, job =>
						h.div
							.key(job.id)
							.class('deploy-cells deploy-line')
							.children(
								h.span.class('deploy-name deploy-job').children(h.span.class('deploy-cut').children(job.title)),
								h.span.class('deploy-next').children(job.next)
							)
					)
				),
			Array.isReadonlyArrayEmpty(rows) && h.p.key('empty').class('deploy-quiet').children('No matching items'),
			Option.isSome(page.nextCursor) && h.p.key('more').class('deploy-quiet').children('More rows on the next page')
		]
	})
}

export const healthResource = layerMcpView({
	name: 'Deploy health',
	read: 'deploy_health',
	style: `
#out{--deploy-cols:minmax(0,1fr) 64px 72px}
#out .split-list>*{max-width:520px}
#out .deploy-head,#out .deploy-cells{column-gap:12px}
#out .deploy-head{min-height:24px}
#out .deploy-label{min-height:24px;display:flex;align-items:center;margin-top:8px;color:var(--ink3);font-size:12px;line-height:16px}
#out .deploy-fold{margin:0}
#out .deploy-fold:not(.deploy-entry){margin-top:8px}
#out .deploy-fold+.deploy-fold:not(.deploy-entry){margin-top:0}
#out .deploy-fold>summary{min-height:28px;margin:0;padding:0;border-radius:0}
#out .deploy-fold>summary::before,#out .deploy-fold[open]>summary::before{content:none}
#out .deploy-entry>summary{display:grid}
#out .deploy-entry[open]>summary .deploy-chevron{transform:rotate(90deg)}
#out .deploy-fold>summary:hover{background:none}
#out .deploy-cells>.deploy-name{gap:8px}
#out .deploy-line{min-height:28px;padding-inline-start:24px}
#out .deploy-process{padding-inline-start:calc(var(--depth,0) * 12px)}
#out .deploy-fact{display:grid;grid-template-columns:88px minmax(0,1fr);align-items:center;min-height:28px;padding-inline-start:24px}
#out .deploy-mono{font-size:12px}
#out .deploy-problem{margin:0 0 8px;color:var(--error)}
#out .deploy-job{padding-inline-start:0}
@container view (width < 560px){#out .deploy-fold>summary,#out .deploy-line,#out .deploy-fact{min-height:32px}}
`,
	tool: 'list_apps',
	uri: HEALTH
})
