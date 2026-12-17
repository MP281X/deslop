import {Array, Function, Number, Option, Predicate, Record, String, pipe} from 'effect'
import type {Schema} from 'effect'

import {STATUS, countOf, noMatchOf} from '@deslop/components/format'
import {Tree, TreeRow} from '@deslop/components/web/chart'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowDisclosure, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {HttpsExposure, Job, ManagedApp, ProcessSummary} from './contract.ts'
import {ACCESS, JOB_SYMBOL, markOf, schedule, symbolOf} from './screen.ts'

import {processCover} from '#inventory/web.ts'
import {bytesLabel} from '#metrics/screen.ts'

const COLUMNS = {
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	place: {label: 'Address', optional: true, width: 'max-content'},
	status: {label: 'Status', width: 'max-content'}
} as const

const RUNNING = ['active', 'running']

export const APPS: AppUri = 'ui://deploy/apps'

// An app as list_apps answers it: the unit's fields and how many of its processes the page left out.
export type AppRow = Schema.Struct.Type<typeof ManagedApp.fields> & {readonly processesOmitted: Option.Option<number>}

// What the machine reports for a unit, in the words and state colours the web uses: any state that is not running reads as stopped there.
function appStatus(app: AppRow) {
	const state = String.toLowerCase(app.state)
	if (Option.isSome(app.failure)) return {label: STATUS.failed, tone: 'error'} as const
	if (String.startsWith(state, 'activating')) return {label: STATUS.starting, tone: 'progress'} as const
	if (String.startsWith(state, 'deactivating')) return {label: STATUS.stopping, tone: 'progress'} as const
	if (Array.contains(RUNNING, state)) return {label: STATUS.running, tone: 'healthy'} as const
	return {label: STATUS.stopped, tone: 'inactive'} as const
}

// A job as the web's list reads it: failed, running, else its next run or a dash.
function jobStatus(job: Job) {
	if (Option.isSome(job.failure)) return {label: STATUS.failed, tone: 'error'} as const
	if (job.running) return {label: STATUS.running, tone: 'healthy'} as const
	const next = schedule(job.next)
	return {label: next.text, tone: next.tone}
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
	const lines = processLines(Option.getOrElse(app.processes, Array.empty), 0, app.id)
	return TableRow(h, {key: app.id}).children(
		nameCell(h, {
			failure: app.failure,
			mark: Mark(h, {
				...(Predicate.isNotUndefined(mark) && {pale: mark.pale, pixel: mark.pixel, source: mark.source}),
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
		// The summary counts every process the tree draws, children included, and says how many the page left out.
		Array.isReadonlyArrayNonEmpty(lines) &&
			RowDisclosure(h, {key: 'processes', summary: countOf(lines.length, 'process', 'processes')}).children(
				Tree(h, `${app.name} processes`).children(
					Array.map(lines, line =>
						TreeRow(h, {
							depth: line.depth,
							key: line.key,
							// Each process carries the brand of the program it runs, as the web's tree draws it.
							lead: processCover(h, line.node.program, line.node.name),
							meta: Option.getOrUndefined(line.node.detail),
							name: line.node.name,
							trailing: bytesLabel(line.node.mib * 1_048_576)
						})
					)
				),
				Option.match(app.processesOmitted, {
					onNone: Function.constUndefined,
					onSome: omitted => Meta(h, countOf(omitted, 'more process', 'more processes'))
				})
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
				label: site.access === 'public' ? ACCESS.public : ACCESS.tailnet,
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
			: Empty(h, {symbol: 'magnifyingglass', title: noMatchOf('apps')})
	]
}

export const appsResource = layerMcpView({name: 'Deploy apps', tool: 'list_apps', uri: APPS})
