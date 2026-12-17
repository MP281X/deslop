import {Array, Function, Number, Option, Predicate, Record, String, pipe} from 'effect'
import type {Schema} from 'effect'

import {inZone} from '@deslop/components/format'
import {Tree, TreeRow} from '@deslop/components/web/chart'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {HttpsExposure, Job, ManagedApp, ProcessSummary} from './contract.ts'
import {JOB_SYMBOL, markOf, symbolOf} from './screen.ts'

const COLUMNS = {
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	place: {label: 'Address', optional: true, width: 'max-content'},
	status: {label: 'Status', width: 'max-content'}
} as const

const STOPPED = ['inactive', 'dead', 'exited', 'stopped']

export const APPS: AppUri = 'ui://deploy/apps'

// An app as list_apps answers it: the unit's fields, whatever else its page adds.
export type AppRow = Schema.Struct.Type<typeof ManagedApp.fields>

// What the machine reports for a unit, in the words and state colours the web uses.
function appStatus(app: AppRow) {
	const state = String.toLowerCase(app.state)
	if (Option.isSome(app.failure)) return {label: 'Failed', tone: 'error'} as const
	if (state === 'running' || state === 'active') return {label: 'Running', tone: 'healthy'} as const
	if (String.startsWith(state, 'activating')) return {label: 'Starting', tone: 'progress'} as const
	if (String.startsWith(state, 'deactivating')) return {label: 'Stopping', tone: 'progress'} as const
	if (Array.contains(STOPPED, state)) return {label: 'Stopped', tone: 'inactive'} as const
	return {label: String.isEmpty(app.state) ? 'Unknown' : app.state, tone: 'inactive'} as const
}

function jobStatus(job: Job) {
	if (Option.isSome(job.failure)) return {label: 'Failed', tone: 'error'} as const
	if (job.running) return {label: 'Running', tone: 'progress'} as const
	return Option.match(job.next, {
		onNone: () => ({label: 'Idle', tone: 'inactive'}) as const,
		onSome: next => ({label: `Next ${inZone(next, 'minute')}`, tone: 'scheduled'}) as const
	})
}

function hostOf(url: string) {
	return pipe(url, String.replace(/^https?:\/\//u, ''), String.split('/'), Array.headNonEmpty)
}

function nameCell(
	h: WebHost,
	options: {
		readonly failure: Option.Option<string>
		readonly mark: ReturnType<typeof Mark<never>>
		readonly name: string
	}
) {
	return Cell(h, COLUMNS.name, {name: true}).children(
		options.mark,
		Text(h, {text: options.name}),
		Option.match(options.failure, {
			onNone: Function.constUndefined,
			onSome: failure => Text(h, {text: failure, tone: 'error'})
		})
	)
}

type ProcessLine = {readonly depth: number; readonly key: string; readonly node: ProcessSummary}

// Each process under its parent, in reading order.
function processLines(nodes: readonly ProcessSummary[], depth: number, key: string): readonly ProcessLine[] {
	return Array.flatMap(nodes, (node, index) => [
		{depth, key: `${key}.${index}`, node},
		...processLines(Option.getOrElse(node.children, Array.empty), Number.increment(depth), `${key}.${index}`)
	])
}

function appRow(h: WebHost, app: AppRow) {
	const mark = markOf(app.name, Option.none())
	const processes = Option.getOrElse(app.processes, Array.empty)
	return TableRow(h, {key: app.id}).children(
		nameCell(h, {
			failure: app.failure,
			mark: Mark(h, {
				...(Predicate.isNotUndefined(mark) && {pixel: mark.pixel, source: mark.source}),
				symbol: String.startsWith(app.id, 'docker:') ? 'cube' : symbolOf(app.name)
			}),
			name: app.name
		}),
		Cell(h, COLUMNS.place).children(
			Meta(
				h,
				pipe(
					Option.map(app.url, hostOf),
					Option.orElse(() =>
						Option.map(app.ports, ports =>
							pipe(
								ports,
								Array.map(port => `:${port}`),
								Array.join(' ')
							)
						)
					),
					Option.getOrElse(Function.constant(''))
				)
			)
		),
		// Running is the normal state: only a state that needs a look gets its chip, as on the web.
		Cell(h, COLUMNS.status).children(appStatus(app).tone !== 'healthy' && Chip(h, appStatus(app))),
		Array.isReadonlyArrayNonEmpty(processes) &&
			h.details
				.key('processes')
				.children(
					h.summary.children(`${processes.length} ${processes.length === 1 ? 'process' : 'processes'}`),
					Tree(h, `${app.name} processes`).children(
						Array.map(processLines(processes, 0, app.id), line =>
							TreeRow(h, {
								depth: line.depth,
								key: line.key,
								meta: Option.getOrUndefined(line.node.detail),
								name: line.node.name,
								symbol: symbolOf(line.node.name),
								trailing: `${line.node.mib} MB`
							})
						)
					)
				)
	)
}

function exposureRow(h: WebHost, site: HttpsExposure) {
	return TableRow(h, {key: site.id}).children(
		nameCell(h, {failure: site.failure, mark: Mark(h, {symbol: 'globe'}), name: hostOf(site.url)}),
		Cell(h, COLUMNS.place).children(
			Meta(h, Option.match(site.port, {onNone: Function.constant(''), onSome: port => `:${port}`}))
		),
		Cell(h, COLUMNS.status).children(
			Chip(h, {
				label: site.access === 'public' ? 'Public' : 'Tailnet',
				tone: Option.isSome(site.failure) ? 'error' : undefined
			})
		)
	)
}

// The page of list_apps the model received, drawn with the web's table, chips and process tree.
export function appsView(
	h: WebHost,
	page: {
		readonly apps: readonly AppRow[]
		readonly errors: Option.Option<readonly string[]>
		readonly exposures: Option.Option<readonly HttpsExposure[]>
		readonly jobs: Option.Option<readonly Job[]>
	}
) {
	const sections = Array.filter(
		[
			{key: 'apps', rows: Array.map(page.apps, app => appRow(h, app)), title: 'Apps'},
			{
				key: 'jobs',
				rows: pipe(
					page.jobs,
					Option.getOrElse(Array.empty),
					Array.map(job =>
						TableRow(h, {key: job.id}).children(
							nameCell(h, {failure: job.failure, mark: Mark(h, {symbol: JOB_SYMBOL}), name: job.name}),
							Cell(h, COLUMNS.place),
							Cell(h, COLUMNS.status).children(Chip(h, jobStatus(job)))
						)
					)
				),
				title: 'Jobs'
			},
			{
				key: 'exposures',
				rows: pipe(
					page.exposures,
					Option.getOrElse(Array.empty),
					Array.map(site => exposureRow(h, site))
				),
				title: 'HTTPS'
			}
		],
		section => Array.isReadonlyArrayNonEmpty(section.rows)
	)
	return [
		...pipe(
			page.errors,
			Option.getOrElse(Array.empty),
			Array.map((message, index) => Notice(h, {text: message, tone: 'error'}).key(`error.${index}`))
		),
		Array.isReadonlyArrayNonEmpty(sections)
			? Table(h, {
					columns: Record.values(COLUMNS),
					groups: Array.map(sections, section =>
						TableGroup(h, {count: section.rows.length, key: section.key, rows: section.rows, title: section.title})
					),
					key: 'apps',
					label: 'Deploy apps'
				})
			: Empty(h, {symbol: 'magnifyingglass', title: 'No matching items'})
	]
}

export const appsResource = layerMcpView({name: 'Deploy apps', tool: 'list_apps', uri: APPS})
