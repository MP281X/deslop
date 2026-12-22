import type {Predicate} from 'effect'
import {Array, Option, Struct, pipe} from 'effect'

import type {MenuItem} from '@deslop/components/model'
import {Control} from '@deslop/components/model'
import type {Tone} from '@deslop/components/tokens'
import {Spark} from '@deslop/components/web/chart'
import {List} from '@deslop/components/web/list'
import type {ListColumnOptions} from '@deslop/components/web/list'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'
import {Cell, Meta, RowTarget, TableRow, Text} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'
import {DeployRoute, RANGE} from '#reads'

import {MACHINE} from '#inventory/contract.ts'
import type {ItemId} from '#inventory/contract.ts'
import {cover} from '#inventory/web.ts'
import type {AppEntry, Overview} from '#overview/screen.ts'

const COLUMNS = {
	end: {end: true, label: 'CPU', width: '96px'},
	name: {label: 'Name', width: 'minmax(0, 1fr)'}
} satisfies Record<string, ListColumnOptions>

type RowOptions = {
	readonly entry: Option.Option<AppEntry>
	readonly id: ItemId
	readonly spark: Overview['spark']
	readonly title: string
}

// An item's own page, with the span on screen, which stays in the address.
export function itemHref(screen: DeployScreen, id: ItemId) {
	return DeployRoute.print(
		DeployRoute.Home({
			search: {app: Option.some(id), range: Option.liftPredicate(screen.range, range => range !== RANGE)}
		})
	)
}

// Its little CPU graph on one scale for every row, in the alarm's ink while it needs the person.
export function RowSpark(
	h: WebHost,
	options: {readonly spark: Overview['spark']; readonly title: string; readonly tone: Option.Option<Tone>}
) {
	return Option.getOrUndefined(
		Option.map(options.spark, points =>
			Spark(h, {
				label: `${options.title} CPU`,
				max: 1,
				points: Array.map(points, Option.some),
				tone: Option.getOrUndefined(options.tone)
			})
		)
	)
}

// What needs nothing, of one kind.
function calm(kind: AppEntry['group']) {
	return (entry: AppEntry) => !entry.needs && entry.group === kind
}

// The machine, then what needs the person, then the rest by kind.
export function itemList(h: WebHost, screen: DeployScreen, overview: Overview) {
	const machine = {
		entry: Option.none<AppEntry>(),
		id: MACHINE,
		spark: overview.spark,
		title: overview.title
	} satisfies RowOptions
	function group(key: string, title: string, shown: Predicate.Predicate<AppEntry>) {
		const rows = pipe(
			overview.apps,
			Array.filter(shown),
			Array.map(
				entry =>
					({entry: Option.some(entry), id: entry.id, spark: entry.spark, title: entry.title}) satisfies RowOptions
			)
		)
		return {count: rows.length, key, rows, title}
	}
	return List(h, {
		columns: [COLUMNS.name, COLUMNS.end],
		// Only a row the person picked is brought into view: folded, the list stands under the page the launch opened on.
		current: screen.picked,
		groups: [
			{key: 'machine', rows: [machine]},
			group('needs', 'Needs you', Struct.get('needs')),
			group('services', 'Running', entry => calm('services')(entry) && entry.running),
			group('stopped', 'Not running', entry => calm('services')(entry) && !entry.running),
			group('jobs', 'Jobs', calm('jobs')),
			group('exposures', 'Addresses', calm('exposures'))
		],
		key: 'items',
		label: 'Machine and apps',
		menu: row => ({
			choose: screen.copyAddress,
			// Its address and its requests in Scope, each a page elsewhere.
			items: Option.match(row.entry, {
				onNone: Array.empty<MenuItem>,
				onSome: entry => {
					const address = Array.head(entry.app.sites)
					return Array.getSomes([
						Option.map(address, site =>
							Control.cases.Link.make({
								href: site.url,
								id: `open:${entry.id}`,
								label: `Open ${entry.title}`,
								symbol: Option.some('globe')
							})
						),
						Option.map(entry.scope, scope =>
							Control.cases.Link.make({
								href: scope.url,
								id: `scope:${entry.id}`,
								label: 'Show in Scope',
								symbol: Option.some('waveform.path.ecg')
							})
						),
						Option.map(address, site =>
							Control.cases.Command.make({id: site.url, label: 'Copy address', symbol: Option.some('link')})
						)
					])
				}
			}),
			label: row.title
		}),
		row: row => {
			const alarmed = Option.filter(row.entry, Struct.get('needs'))
			const tone = Option.map(alarmed, Struct.get('tone'))
			const next = pipe(
				row.entry,
				Option.filter(entry => !entry.needs && Option.isNone(entry.spark)),
				Option.flatMap(Struct.get('next'))
			)
			return TableRow(h, {key: row.id}).children(
				Cell(h, COLUMNS.name, {name: true}).children(
					Option.match(row.entry, {onNone: () => Mark(h, {symbol: 'server.rack'}), onSome: entry => cover(h, entry)}),
					RowTarget(
						h,
						{href: itemHref(screen, row.id), open: link => screen.openItem(link, ROW_OPEN, row.id)},
						{current: row.id === overview.id}
					).children(Text(h, {text: row.title})),
					// Only what needs the person says why; a calm item is its name and its graph.
					Option.getOrUndefined(
						pipe(
							alarmed,
							Option.flatMap(Struct.get('line')),
							Option.map(line => Meta(h, line, Option.none(), {tone: Option.getOrUndefined(tone)}))
						)
					)
				),
				Cell(h, COLUMNS.end).children(
					RowSpark(h, {spark: row.spark, title: row.title, tone}),
					Option.getOrUndefined(Option.map(next, at => Text(h, {text: at})))
				)
			)
		}
	})
}
