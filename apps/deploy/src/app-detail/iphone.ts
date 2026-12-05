import {Array, Boolean, Function, Option, String, pipe} from 'effect'

import {styles} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {tracesSite} from './screen.ts'

import {cover, rowActions} from '#inventory/iphone.ts'
import {itemOwner} from '#inventory/shared.ts'
import {load} from '#machine/screen.ts'
import type {Fact} from '#machine/screen.ts'
import {historyChart, historyNotices, phoneSection, workloadCharts} from '#metrics/iphone.ts'
import type {PhoneHost, PhoneLeaf, PhoneUi} from '#metrics/iphone.ts'

const PROCESS_FIGURE = {...styles.titleLine, justifyContent: 'flex-end' as const}

export function appHeading(host: PhoneHost, ui: PhoneUi, app: NonNullable<DeployScreen['detail']>) {
	const pill = (app.status !== undefined || app.item.running) && !app.scheduled && String.isNonEmpty(app.state)
	const subtitle = pipe(
		[app.subtitle, Boolean.match(pill, {onFalse: () => app.state, onTrue: Function.constant('')}), app.request ?? ''],
		Array.filter(String.isNonEmpty),
		Array.join(' · ')
	)

	return {
		badge: Boolean.match(pill, {
			onFalse: Function.constUndefined,
			onTrue: () => ui.status(host, {label: app.state, presentation: 'pill', tone: app.status ?? 'success'})
		}),
		leading: cover(host, ui, app.item, 56),
		subtitle: Option.getOrUndefined(Option.liftPredicate(subtitle, String.isNonEmpty)),
		title: app.name
	}
}

// An app's detail pane: history, facts and sites, processes and jobs.
export function appRows(host: PhoneHost, screen: DeployScreen, app: NonNullable<DeployScreen['detail']>, ui: PhoneUi) {
	const compact = Boolean.match(app.charted, {onFalse: Function.constUndefined, onTrue: () => ui.processHistory})
	const processes = Array.map(app.processes, process => ({
		cpu: process.cpu,
		depth: process.depth,
		id: process.key,
		line: process.line,
		memory: process.memory,
		title: process.label,
		trend: ui.sparkline(host, {marks: process.trend, now: screen.now, readings: process.readings ?? []})
	}))
	return [
		...Option.toArray(
			Option.map(Option.fromUndefinedOr(compact), draw =>
				draw(host, {
					app: app.item.id,
					...(app.processHistory !== undefined && {history: app.processHistory}),
					...(screen.machine?.history !== undefined && {machine: screen.machine.history}),
					name: screen.machine?.name ?? 'Machine',
					now: screen.now,
					range: screen.range,
					rows: Array.dedupeWith(app.processes, (left, right) => left.track === right.track)
				})
			)
		),
		...Boolean.match(compact === undefined, {
			onFalse: Array.empty<PhoneLeaf>,
			onTrue: () =>
				pipe(
					app,
					Option.liftPredicate(detail => detail.charted),
					Option.map(detail => historyChart(host, screen, ui, detail.readings, detail.restarts)),
					Option.toArray,
					Array.flatMap(chart => [chart, ui.rangeControl(host)])
				)
		}),
		...Boolean.match(app.charted && !screen.historyLoading && compact === undefined, {
			onFalse: () => [],
			onTrue: () => workloadCharts(host, screen, ui, itemOwner(app.item))
		}),
		...historyNotices(host, screen, ui),
		...phoneSection(host, ui, 'details', 'Details', [
			...Option.toArray(
				Option.map(tracesSite(app, screen.range), site =>
					ui.row(host, {
						active: false,
						item: {id: 'scope', line: '', title: 'Scope'},
						trailing: ui.site(
							host,
							site,
							() => (element, event) => screen.openUrl(element, event, `scope://${site.path}`)
						)
					})
				)
			),
			...Array.map(
				[
					...Boolean.match(app.scheduled, {
						onFalse: () => [
							{label: 'Memory', value: app.memory},
							{label: 'CPU', value: app.cpu}
						],
						onTrue: () => []
					}),
					...app.facts,
					...load(`${screen.machine?.name ?? 'Machine'} load`, screen.load)
				] satisfies readonly Fact[],
				(entry: Fact) =>
					ui.row(host, {
						active: false,
						item: {id: entry.label, line: entry.line ?? '', title: entry.label, trailing: entry.value}
					})
			),
			...Array.map(app.exposures, site =>
				ui.row(host, {
					active: false,
					item: {id: site.id, line: '', title: 'Site'},
					trailing: ui.site(host, site, url => (element, event) => screen.openUrl(element, event, url))
				})
			)
		]),
		...phoneSection(
			host,
			ui,
			'processes',
			'Processes · Last hour',
			Boolean.match(compact !== undefined, {
				onFalse: () =>
					Array.map(processes, process =>
						ui.row(host, {
							active: false,
							depth: process.depth,
							item: {id: process.id, line: process.line, title: process.title},
							trailing: ui.view(host, {style: styles.titleLine}, [
								ui.view(host, {style: {...PROCESS_FIGURE, width: 62}}, [ui.metric(host, {value: process.cpu})]),
								ui.view(host, {style: {...PROCESS_FIGURE, width: 64}}, [ui.metric(host, {value: process.memory})]),
								process.trend
							])
						})
					),
				onTrue: Array.empty<PhoneLeaf>
			})
		),
		...phoneSection(
			host,
			ui,
			'jobs',
			'Jobs',
			Array.map(app.jobs, job =>
				ui.row(host, {
					actions: rowActions(screen, job),
					active: false,
					cover: cover(host, ui, job.item),
					item: job,
					select: screen.selection.select
				})
			)
		)
	]
}
