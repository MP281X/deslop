import type {DateTime} from 'effect'
import {Array, Function, Number, Option, Predicate, Record, Result, String, Struct, pipe} from 'effect'

import {colors, webPalettes} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {Snapshot} from './contract.ts'
import type {inventoryPage} from './page.ts'
import {accessLabel, host, listItem, reasonOf} from './screen.ts'

import {usageHead, usageRow, workloadSections} from '#home/web.ts'
import type {DeployError} from '#machine/contract.ts'
import {historyWarning, machineHost} from '#machine/screen.ts'
import type {HistoryRead} from '#metrics/contract.ts'
import {NO_USAGE, meansOf} from '#metrics/screen.ts'

export const HEALTH: AppUri = 'ui://deploy/health'

export function healthView(
	h: WebHost,
	snapshot: Snapshot,
	page: ReturnType<typeof inventoryPage>,
	history: Result.Result<HistoryRead, DeployError>,
	input: {readonly cursor: Option.Option<unknown>; readonly range: TimeFrame},
	now: DateTime.Utc
) {
	const jobs = Option.getOrElse(page.jobs, Array.empty)
	const sites = Option.getOrElse(page.exposures, Array.empty)
	const means = pipe(
		history,
		Result.getSuccess,
		Option.map(value => meansOf(value.samples))
	)
	const items = Record.fromIterableBy(snapshot.items, Struct.get('id'))
	const apps = Array.flatMap([...page.apps, ...jobs], entry => {
		const item = items[entry.id]
		return Predicate.isUndefined(item)
			? []
			: [listItem({item}, snapshot.time, [], {request: Option.none(), restarts: []})]
	})
	const memoryTotal = pipe(
		history,
		Result.getSuccess,
		Option.flatMap(value => Array.last(value.samples)),
		Option.match({onNone: Function.constant(0), onSome: Struct.get('memoryTotal')})
	)
	return list(h, {
		key: 'health',
		rows: [
			usageHead(h, input.range),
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
				Option.match(means, {onNone: Function.constant(NO_USAGE), onSome: Struct.get('machine')}),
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
			...workloadSections(h, apps, means, Option.none()),
			Array.isReadonlyArrayNonEmpty(sites) &&
				section(
					h,
					'https',
					'HTTPS',
					Array.flatMap(sites, site => {
						const item = items[site.id]
						if (Predicate.isUndefined(item)) return []
						return [
							Row.Root(h, {key: site.id}).children(
								Row.Content(h).children(
									LogoTile(h, {symbol: 'globe'}),
									Row.Labels(h).children(
										Row.Title(h, {text: host(site.url), wrap: true}),
										item.health !== 'quiet' &&
											Row.Line(h, {wrap: true}).style({color: colors[item.health]}).children(reasonOf(item))
									),
									Row.Value(h, {text: accessLabel(item)})
								)
							)
						]
					})
				),
			Array.isReadonlyArrayEmpty(apps) &&
				Array.isReadonlyArrayEmpty(sites) &&
				Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No matching items'}))),
			Option.isSome(input.cursor) && Row.Action(h).key('first').attr('data-first', '').children('First page'),
			...Option.toArray(
				Option.map(page.nextCursor, cursor =>
					Row.Action(h).key('more').attrs({'data-group': cursor[0], 'data-next': cursor[1]}).children('Next page')
				)
			)
		]
	})
}

export const healthResource = layerMcpView({
	name: 'Deploy health',
	read: 'deploy_health',
	script: `
out.addEventListener('click', event => {
 const button = event.target.closest('[data-next],[data-first]')
 if (!button || out.getAttribute('aria-busy') === 'true') return
 const cursor = button.hasAttribute('data-next') ? JSON.stringify([button.dataset.group, button.dataset.next]) : undefined
 refresh({...original, cursor})
})
`,
	// The reply is wider than the web's list column, so the bars take more of it.
	style: `
@container view (width >= 440px){#out .deploy-head,#out .deploy-row-content{--deploy-columns:minmax(0,1.1fr) 92px minmax(96px,1fr) minmax(104px,1fr)}}
#out .deploy-name>.design-row-title{flex:1 1 auto}
#out .deploy-fold>summary{margin-inline:0;padding-inline:0}
#out .deploy-fold>summary::before,#out .deploy-fold[open]>summary::before{content:none}
#out.split{color-scheme:inherit}
#out .design-tile[data-pale]{background:${webPalettes.dark.tile}}
`,
	tool: 'list_apps',
	uri: HEALTH
})
