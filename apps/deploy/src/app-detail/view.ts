import {Array, Boolean, Filter, Option, String, pipe} from 'effect'

import {sectionRows} from '@deslop/components/components'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'
import {scopePath} from '#reads'
import type {DeployUi} from '#view'

import {ItemId} from '#inventory/contract.ts'
import {load} from '#machine/view.ts'
import type {Fact} from '#machine/view.ts'

export function tracesSite(app: NonNullable<DeployScreen['detail']>, range: TimeFrame) {
	return Option.map(scopePath(app.item, range), path => ({
		id: ItemId.make('traces'),
		label: 'Traces',
		line: undefined,
		path,
		status: undefined,
		url: `https://scope.mp281x.xyz${path}`
	}))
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
				Array.filter(item => String.startsWith(item.label, 'Reach: ')),
				Array.map(item => ({...item, label: String.slice(item.label, 'Reach: '.length)}))
			),
			screen.choose
		)
	)
	const details = sectionRows(host, ui, 'details', 'Details', [
		...Boolean.match(ui.factStrip === undefined, {
			onFalse: () => [],
			onTrue: () =>
				Option.toArray(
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
