import {Array, Option, Predicate} from 'effect'

import {couldNotLoad} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Button, Segmented, SegmentButton} from '@deslop/components/web/controls'
import {ExternalLink} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import {InlineExpand} from '@deslop/components/web/inline-expand'
import type {WebHost} from '@deslop/components/web/page'
import {bones} from '@deslop/components/web/place'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Mark, Chip} from '@deslop/components/web/status'
import {Meta, Table, TableGroup} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'

import {detail} from '#app-detail/web.ts'
import {heatFigure, hostStrip} from '#home/view.ts'
import {rowLabel} from '#inventory/screen.ts'
import {cover} from '#inventory/web.ts'

// The span every figure reads, inline: 10 m · 1 h · 24 h · 7 d, and 30 d.
export function rangeSwitch(h: WebHost, screen: DeployScreen) {
	return Segmented(h, 'Range').children(
		Array.map(Range.literals, range =>
			screen.pickSpan(SegmentButton(h, {current: screen.range === range, label: range}), 'click', range)
		)
	)
}

export function machinePage(h: WebHost, screen: DeployScreen) {
	const failed = PaneRead.is('Failed')(screen.inventoryRead) ? screen.inventoryRead : undefined
	return {
		content: () => [
			hostStrip(h, screen),
			Predicate.isNotUndefined(failed)
				? Empty(h, {
						actions: [screen.retry(Button(h), 'click').children('Retry')],
						cause: failed.cause,
						symbol: STATE_SYMBOLS.failed,
						title: couldNotLoad(failed.noun),
						tone: 'error'
					})
				: Table(h, {
						columns: [{label: 'Name', width: 'minmax(0, 1fr)'}],
						groups: Array.map(screen.groups, group =>
							TableGroup(h, {
								count: group.entries.length,
								key: group.title,
								rows: Array.map(group.entries, entry => {
									const app = entry.app
									const failure = screen.failure(app.item)
									const expanded = Option.contains(screen.id, app.id)
									return InlineExpand(h, {
										badges: [
											Predicate.isNotUndefined(failure) &&
												ExternalLink(h, {href: failure.url, label: `${app.title}, ${failure.label} in Scope`}).children(
													Chip(h, {label: failure.label, tone: 'error'})
												),
											...Array.map(app.sites, site =>
												ExternalLink(h, {href: site.url, title: site.access}).key(site.id).children(site.label)
											),
											Predicate.isNotUndefined(entry.line) && Meta(h, entry.line, Option.none(), {tone: entry.tone})
										],
										detail: expanded && Predicate.isNotUndefined(screen.detail) && detail(h, screen, screen.detail),
										expanded,
										key: app.id,
										label: rowLabel(app),
										mark: cover(h, app.item),
										name: app.title,
										toggle: button => screen.expandApp(button, 'click', app.id),
										value: heatFigure(h, screen, entry, {charted: app.item.kind !== 'port'})
									})
								}),
								title: group.title,
								trailing: 'CPU'
							})
						),
						headless: true,
						key: 'services'
					})
		],
		controls: rangeSwitch(h, screen),
		lead: Mark(h, {symbol: 'server.rack'}),
		read: Predicate.isNotUndefined(failed) ? READY : screen.inventoryRead,
		title: screen.machineTitle,
		waiting: () => [hostStrip(h, screen), bones(h, 'services', 12, {head: true, mark: true, twoLine: true})]
	} satisfies PaneOptions<never>
}
