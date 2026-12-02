import {Array, Boolean, Filter, Option, String, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'

import type {DeployScreen} from '#app'
import {scopePath} from '#reads'
import type {DeployUi} from '#view'

import {ItemId} from '#inventory/contract.ts'
import {load} from '#machine/view.ts'
import type {Fact} from '#machine/view.ts'

export function tracesLink<H, C, S>(
	host: H,
	screen: DeployScreen,
	ui: DeployUi<H, C, S>,
	app: NonNullable<DeployScreen['detail']>
) {
	return Option.map(scopePath(app.item, screen.range), path =>
		ui.site(
			host,
			{
				id: ItemId.make('traces'),
				label: 'Traces',
				line: undefined,
				status: undefined,
				url: `https://scope.mp281x.xyz${path}`
			},
			() => (element, event) => screen.openUrl(element, event, `scope://${path}`)
		)
	)
}

export function serviceFacts<H, C, S>(
	host: H,
	screen: DeployScreen,
	ui: DeployUi<H, C, S>,
	app: NonNullable<DeployScreen['detail']>
) {
	const [primary, rest] = Array.partition(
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
		Filter.fromPredicate(fact => ui.factStrip !== undefined && Array.contains(['Memory', 'CPU', 'Port'], fact.label))
	)
	const summary = Option.map(Option.fromUndefinedOr(ui.factStrip), draw =>
		draw(
			host,
			primary,
			pipe(
				screen.actions,
				Array.flatMap(action => action.menu ?? []),
				Array.filter(item => String.startsWith('Reach: ')(item.label)),
				Array.map(item => ({...item, label: String.slice('Reach: '.length)(item.label)}))
			),
			screen.choose
		)
	)
	const details = sectionRows(host, ui, 'details', 'Details', [
		...Boolean.match(ui.factStrip === undefined, {
			onFalse: () => [],
			onTrue: () =>
				Option.toArray(
					Option.map(tracesLink(host, screen, ui, app), link =>
						ui.row(host, {active: false, item: {id: 'scope', line: '', title: 'Scope'}, trailing: link})
					)
				)
		}),
		...Array.map(rest, (entry: Fact) =>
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
	])
	return Option.match(summary, {
		onNone: () => ({after: [], before: details}),
		onSome: strip => ({after: details, before: [strip]})
	})
}
