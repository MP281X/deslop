import {Array, DateTime, Function, Number, Option, Predicate} from 'effect'

import {percentOf} from '@deslop/components/format'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {processSection, tracesSite} from './screen.ts'

import {shown} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import {machinePage, problemRow, withChart} from '#machine/iphone.ts'
import type {Directory} from '#machine/iphone.ts'

function unavailableColumn(options: Parameters<typeof unavailable<never>>[1]) {
	return {content: () => unavailable<never>(system, options), read: READY, title: ''} satisfies ColumnOptions<never>
}

// A fact's row; a running count such as uptime counts up in its own text, so the screen isn't redrawn each second.
function factRow(theme: Theme, fact: NonNullable<DeployScreen['detail']>['facts'][number]) {
	const since = Option.getOrUndefined(fact.since)
	if (Predicate.isNotUndefined(since)) {
		return row<never>(system, theme, {
			action: system
				.Text<never>()
				.prop('date', DateTime.toEpochMillis(since))
				.prop('dateStyle', 'relative')
				.prop('modifiers', [
					SECONDARY,
					Modifier.cases.monospacedDigit.make({}),
					Modifier.cases.lineLimit.make({limit: 1})
				]),
			id: fact.id,
			name: fact.label
		})
	}
	return row<never>(system, theme, {id: fact.id, name: fact.label, value: fact.value})
}

// The detail beside or over the list: the machine or the service chosen, else the machine.
export function detail(h: PhoneHost, screen: DeployScreen, directory: Directory) {
	const app = screen.detail
	if (screen.machineSelected) return machinePage(h, screen, directory)
	if (Predicate.isUndefined(app)) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		// No exposure to open: the page itself says so.
		if (screen.exposuresPage && Option.isNone(screen.id)) {
			return {content: Function.constUndefined, read: READY, title: ''}
		}
		if (Option.isSome(screen.id) && screen.routeMissing) {
			return unavailableColumn({symbol: 'questionmark.folder', title: 'Not Found'})
		}
		return unavailableColumn({symbol: 'tray', title: 'No Services'})
	}
	const links = [
		...Option.toArray(
			Option.map(tracesSite(app, screen.scopeOrigin), site => ({
				color: undefined,
				id: 'scope',
				line: undefined,
				name: 'Scope',
				url: `scope://${site.path}`
			}))
		),
		...Array.flatMap(app.exposures, site => {
			const color = Predicate.isUndefined(site.status) ? undefined : iphonePalettes[directory.theme.scheme][site.status]
			// A failing address says why under its host, as a failing service does in the list.
			return Predicate.isUndefined(site.url)
				? []
				: [{color, id: site.id, line: site.line, name: site.label, url: site.url}]
		})
	]
	const palette = iphonePalettes[directory.theme.scheme]
	return {
		// A service's page: its CPU and RAM histories, active processes, links and facts. All but the chart is drawn from the inventory already held, so the page is whole on the first frame.
		content: () =>
			withChart(
				h,
				directory,
				{cpu: shown(app.cpu, percentOf), id: Option.some(itemOwner(app.item)), key: `detail:${app.item.id}`},
				(chart, pick) => {
					const processes = processSection(app, pick)
					return list<never>(system, {
						key: app.item.id,
						rows: [
							(app.status.tone !== 'healthy' || Predicate.isNotUndefined(app.reason)) &&
								section<never>(
									system,
									'state',
									'',
									row<never>(system, directory.theme, {
										color: palette[app.status.tone],
										id: 'status',
										name: app.status.text,
										subtitle: app.reason,
										subtitleColor: palette[app.status.tone],
										wrap: true
									})
								),
							...(app.charted ? chart : []),
							// The hour's one read failed: one line says so, with the one Retry.
							Option.isSome(app.hourProblem) &&
								section<never>(system, 'hour', '', problemRow(directory, 'hour-problem', app.hourProblem)),
							(Array.isReadonlyArrayNonEmpty(processes.rows) ||
								Option.isSome(processes.note) ||
								Option.isSome(processes.problem)) &&
								section<never>(system, 'processes', processes.title, [
									...Array.map(processes.rows, process =>
										row<never>(system, directory.theme, {
											// One that stopped within the hour steps back, and says so where its memory was.
											color: process.stopped ? palette.ink2 : undefined,
											id: process.key,
											mark:
												process.depth > 0
													? system
															.Spacer<never>()
															.prop('modifiers', [
																Modifier.cases.frame.make({width: Option.some(Number.min(5, process.depth) * 12)})
															])
													: undefined,
											name: process.label,
											value: process.value,
											wrap: true
										})
									),
									Option.getOrUndefined(
										Option.map(processes.note, name =>
											row<never>(system, directory.theme, {color: palette.ink2, id: 'processes-note', name})
										)
									),
									problemRow(directory, 'processes-problem', processes.problem)
								]),
							Array.isReadonlyArrayNonEmpty(links) &&
								section<never>(
									system,
									'links',
									'',
									Array.map(links, link =>
										linkRow<never>(
											system,
											directory.theme,
											{
												color: link.color,
												id: link.id,
												name: link.name,
												opens: 'outside',
												subtitle: link.line,
												wrap: true
											},
											el => screen.openUrl(el, 'buttonPress', link.url)
										)
									)
								),
							(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
								section<never>(system, 'facts', 'Details', [
									problemRow(directory, 'restarts-problem', app.restartProblem),
									...Array.map(app.facts, fact => factRow(directory.theme, fact))
								])
						]
					})
				}
			),
		read: READY,

		title: app.name
	} satisfies ColumnOptions<never>
}
