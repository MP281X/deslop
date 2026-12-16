import {String, Array, Function, Option, Predicate} from 'effect'

import {PaneRead, READY} from '@deslop/components/panes'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import type {ColumnOptions} from '@deslop/components/web/split'

import type {DeployScreen} from '#app'

import {processSection, tracesSite} from './screen.ts'

import {detailHistories, processIcon} from '#home/view.ts'
import {cover} from '#inventory/web.ts'
import {machinePage, problemRow, toneOf, withChart} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'

// A detail with nothing to show: one centred line.
function unavailable(line: string) {
	return {
		content: Function.constUndefined,
		read: PaneRead.Failed({message: line, retry: false}),
		title: ''
	} satisfies ColumnOptions<never>
}

// The detail beside or over the list: the machine or the service chosen, else the first service.
export function detail(h: WebHost, screen: DeployScreen, directory: Directory) {
	const app = screen.detail
	if (screen.machineSelected) return machinePage(h, screen, directory)
	if (Predicate.isUndefined(app)) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		// No exposure to open: the page itself says so.
		if (screen.exposuresPage && Option.isNone(screen.id)) {
			return {content: Function.constUndefined, read: READY, title: ''}
		}
		if (Option.isSome(screen.id) && screen.routeMissing) return unavailable('Not found')
		return unavailable('No apps')
	}
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.scopeOrigin), site => ({
				id: 'scope',
				line: undefined,
				name: 'Scope',
				tone: undefined,
				url: site.url
			}))
		),
		...Array.flatMap(app.exposures, site => {
			const tone = Predicate.isUndefined(site.status) ? undefined : toneOf(site.status)
			return Predicate.isUndefined(site.url)
				? []
				: [{id: site.id, line: site.line, name: site.label, tone, url: site.url}]
		})
	]
	return {
		content: () =>
			withChart(h, screen, directory, app, (chart, pick) => {
				const processes = processSection(app, pick)
				const histories = detailHistories(h, screen, directory.board)
				return list(h, {
					columns: true,
					key: app.item.id,
					rows: [
						Predicate.isNotUndefined(app.reason) &&
							h.div
								.key('problem')
								.class('split-chart')
								.style({color: colors[app.status.tone], overflowWrap: 'anywhere'})
								.children(app.reason),
						...chart,

						Option.isSome(app.hourProblem) && section(h, 'hour', '', problemRow(h, 'hour-problem', app.hourProblem)),
						(Predicate.isNotUndefined(histories) ||
							Array.isReadonlyArrayNonEmpty(processes.rows) ||
							Option.isSome(processes.note) ||
							Option.isSome(processes.problem)) &&
							section(h, 'processes', 'Processes', [
								...(Predicate.isNotUndefined(histories)
									? [histories]
									: Array.map(processes.rows, process =>
											Row.Root(h, {key: process.key})
												.style({'--depth': `${process.depth}`})
												.attr('data-process', '')
												.children(
													Row.Content(h).children(
														processIcon(h, process.name, process.label),
														Row.Title(h, {
															text: process.label,
															tone: process.stopped ? 'inactive' : undefined,
															wrap: true
														}),
														process.stopped && Icon(h, 'stop', 12)
													)
												)
										)),
								Option.getOrUndefined(
									Option.map(processes.note, text =>
										Row.Root(h, {key: 'processes-note'}).children(
											Row.Content(h).children(Row.Title(h, {text, tone: 'inactive'}))
										)
									)
								),
								problemRow(h, 'processes-problem', processes.problem)
							]),
						Array.isReadonlyArrayNonEmpty(links) &&
							section(
								h,
								'links',
								'',
								// Each row is its link out, marked as leaving the app, as a pass's journey links are.
								Array.map(links, link =>
									Row.Root(h, {key: link.id}).children(
										Row.External(h, {href: link.url}).children(
											Predicate.isUndefined(link.line) || String.isEmpty(link.line)
												? Row.Title(h, {text: link.name, tone: link.tone})
												: Row.Labels(h).children(
														Row.Title(h, {text: link.name, tone: link.tone}),
														Row.Line(h, {wrap: true}).children(link.line)
													),
											Icon(h, 'arrow.up.right', 14)
										)
									)
								)
							),
						(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
							section(h, 'facts', 'Details', [
								problemRow(h, 'restarts-problem', app.restartProblem),
								...Array.map(app.facts, fact =>
									Row.Root(h, {key: fact.id}).children(
										Row.Content(h).children(
											Row.Title(h, {text: fact.label}),
											!String.isEmpty(fact.value) && Row.Value(h, {text: fact.value, wrap: true})
										)
									)
								)
							])
					]
				})
			}),
		lead: cover(h, app.item),
		read: READY,
		status: app.status.tone === 'healthy' ? undefined : Row.State(h, app.status.tone, app.status.text),

		title: app.name
	} satisfies ColumnOptions<never>
}
