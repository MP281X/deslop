import {Array, DateTime, Function, Number, Option, Predicate, Record, Result, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {inZone, rangeLabel} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {Snapshot} from './contract.ts'
import type {inventoryPage} from './page.ts'
import {listItem} from './screen.ts'
import {itemOwner} from './shared.ts'
import {cover} from './web.ts'

import {DrawnGroup, appState, usageRow} from '#home/web.ts'
import type {Usage} from '#home/web.ts'
import type {DeployError} from '#machine/contract.ts'
import {boardOfHistory, historyWarning, machineHost, meanUsage} from '#machine/screen.ts'
import type {HistoryRead} from '#metrics/contract.ts'

export const HEALTH: AppUri = 'ui://deploy/health'

const NONE: Usage = {cpu: Option.none(), memory: Option.none()}

// A group's one line: its mark, its name and count, and what holds for all of it.
function summaryRow(
	h: WebHost,
	key: string,
	options: {
		readonly count: number
		readonly state: View.Input<never>
		readonly symbol: SymbolName
		readonly title: string
	}
) {
	return Row.Root(h, {key})
		.class('deploy-summary')
		.children(
			Row.Content(h).children(
				LogoTile(h, {symbol: options.symbol}),
				Row.Title(h, {text: options.title}).style({flex: 'none'}),
				h.span.class('deploy-fold-count').children(`${options.count}`),
				h.span.class('deploy-fold-state').children(options.state)
			)
		)
}

// Containers and jobs, one line each: how many, and whether any runs or when the next job does.
function folds(
	h: WebHost,
	containers: readonly ReturnType<typeof listItem>[],
	jobs: readonly ReturnType<typeof listItem>[]
) {
	if (Array.isReadonlyArrayEmpty(containers) && Array.isReadonlyArrayEmpty(jobs)) return undefined
	const running = Array.countBy(containers, app => app.item.running)
	const next = pipe(
		jobs,
		Array.flatMap(app => Option.toArray(app.item.next)),
		Array.match({
			onEmpty: () => Option.none<DateTime.Utc>(),
			onNonEmpty: found => Option.some(Array.min(found, DateTime.Order))
		})
	)
	return section(h, 'folds', '', [
		Array.isReadonlyArrayNonEmpty(containers) &&
			summaryRow(h, 'containers', {
				count: containers.length,
				state: running === 0 ? Row.State(h, 'inactive', 'All stopped') : Row.State(h, 'healthy', `${running} running`),
				symbol: 'cube',
				title: 'Containers'
			}),
		Array.isReadonlyArrayNonEmpty(jobs) &&
			summaryRow(h, 'jobs', {
				count: jobs.length,
				state: Option.match(next, {
					onNone: () => Row.State(h, 'inactive', 'None scheduled'),
					onSome: at => Row.State(h, 'progress', `Next ${inZone(at, 'minute')}`)
				}),
				symbol: 'arrow.clockwise',
				title: 'Jobs'
			})
	])
}

// The machine and every workload as the web's list draws them: the range's mean CPU and RAM, each state in its colour, containers and jobs on one line each.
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
	const board = pipe(
		history,
		Result.getSuccess,
		Option.map(value => boardOfHistory(value, range))
	)
	const items = Record.fromIterableBy(snapshot.items, Struct.get('id'))
	const apps = Array.flatMap([...page.apps, ...jobs], entry => {
		const item = items[entry.id]
		return Predicate.isUndefined(item)
			? []
			: [listItem({item}, snapshot.time, [], {request: Option.none(), restarts: []})]
	})
	const groups = Array.groupBy(apps, Struct.get('section'))
	function usageOf(app: ReturnType<typeof listItem>) {
		return Option.match(board, {
			onNone: Function.constant(NONE),
			onSome: found => meanUsage(found, Option.some(itemOwner(app.item)))
		})
	}
	const drawn = pipe(
		DrawnGroup.literals,
		Array.flatMap(title => groups[title] ?? []),
		Array.map(usageOf)
	)
	function peakOf(read: (usage: Usage) => Option.Option<number>) {
		return pipe(
			drawn,
			Array.flatMap(found => Option.toArray(read(found))),
			Array.reduce(1e-9, Number.max)
		)
	}
	const scale = {cpu: peakOf(Struct.get('cpu')), memory: peakOf(Struct.get('memory')), ring: false}
	const memoryTotal = pipe(
		history,
		Result.getSuccess,
		Option.flatMap(value => Array.last(value.samples)),
		Option.match({onNone: Function.constant(0), onSome: Struct.get('memoryTotal')})
	)
	return list(h, {
		key: 'health',
		rows: [
			h.div
				.key('head')
				.class('deploy-head')
				.attr('aria-hidden', 'true')
				.children(
					h.span.children(`${rangeLabel(range)} mean`),
					h.span.attr('data-state', '').children('State'),
					h.span.children('CPU'),
					h.span.children('RAM')
				),
			usageRow(
				h,
				{
					key: 'machine',
					mark: LogoTile(h, {symbol: 'server.rack'}),
					state: Row.State(h, 'healthy', 'Online'),
					title: Option.match(machineHost(snapshot), {
						onNone: Function.constant('Machine'),
						onSome: hostname => Array.headNonEmpty(String.split(hostname, '.'))
					})
				},
				Option.match(board, {onNone: Function.constant(NONE), onSome: found => meanUsage(found, Option.none())}),
				{cpu: 100, memory: Number.max(1, memoryTotal), ring: true}
			),
			...pipe(
				page.errors,
				Option.getOrElse(Array.empty),
				Array.map(message =>
					Row.Root(h, {key: message}).children(Row.Content(h).children(Row.State(h, 'error', message)))
				)
			),
			...Result.match(history, {
				onFailure: error => [
					Row.Root(h, {key: 'history'}).children(Row.Content(h).children(Row.State(h, 'error', error.message)))
				],
				onSuccess: value =>
					Option.toArray(
						Option.map(historyWarning(value, now), notice =>
							Row.Root(h, {key: 'history'}).children(
								Row.Content(h).children(Row.State(h, Option.isSome(value.error) ? 'error' : 'warning', notice.line))
							)
						)
					)
			}),
			...Array.map(DrawnGroup.literals, title => {
				const group = groups[title] ?? []
				return (
					Array.isReadonlyArrayNonEmpty(group) &&
					section(
						h,
						title,
						title,
						Array.map(group, app =>
							usageRow(
								h,
								{key: app.id, mark: cover(h, app.item), state: appState(h, app), title: app.title},
								usageOf(app),
								scale
							)
						)
					)
				)
			}),
			folds(h, groups['Containers'] ?? [], groups['Jobs'] ?? []),
			Array.isReadonlyArrayNonEmpty(sites) &&
				section(
					h,
					'https',
					'HTTPS',
					Array.map(sites, site =>
						Row.Root(h, {key: site.id}).children(
							Row.Content(h).children(
								LogoTile(h, {symbol: 'globe'}),
								Row.Title(h, {text: site.name}),
								Option.match(site.failure, {
									onNone: () => Row.State(h, 'healthy', site.access),
									onSome: failure => Row.State(h, 'error', failure)
								})
							)
						)
					)
				),
			Array.isReadonlyArrayEmpty(apps) &&
				Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No matching items'}))),
			Option.isSome(page.nextCursor) &&
				Row.Root(h, {key: 'more'}).children(Row.Content(h).children(Row.Title(h, {text: 'More rows on the next page'})))
		]
	})
}

export const healthResource = layerMcpView({
	name: 'Deploy health',
	read: 'deploy_health',
	// The reply is wider than the web's list column, so the bars take more of it.
	style: `
@container view (width >= 440px){#out .deploy-head,#out .deploy-row-content{--deploy-columns:minmax(0,1.1fr) 92px minmax(96px,1fr) minmax(104px,1fr)}}
#out .deploy-name>.design-row-title{flex:1 1 auto}
#out .deploy-summary .design-row-content{gap:8px}
`,
	tool: 'list_apps',
	uri: HEALTH
})
