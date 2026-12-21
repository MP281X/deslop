import {String, Array, Function, Option, Predicate} from 'effect'

import {NOT_FOUND, STATUS, noneOf} from '@deslop/components/format'
import type {SymbolName} from '@deslop/components/model'
import {READY} from '@deslop/components/panes'
import {STATE_SYMBOLS, sectionOf} from '@deslop/components/sections'
import {Icon} from '@deslop/components/web'
import {Tree, TreeRow} from '@deslop/components/web/chart'
import {BlockLabel, Block, Facts} from '@deslop/components/web/detail'
import {Empty, Notice} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Chip} from '@deslop/components/web/status'
import {Cell, Meta, RowExternal, Table, TableRow, Text} from '@deslop/components/web/table'

import type {DeployScreen} from '#app'

import {LIVE, processSection, tracesSite} from './screen.ts'

import {processTree} from '#home/view.ts'
import {cover, processCover} from '#inventory/web.ts'
import {hostPane, problemRow, toneOf, usageBlocks} from '#machine/web.ts'
import type {Directory} from '#machine/web.ts'
import {SECTIONS} from '#workspace/screen.ts'

const LINK = {label: 'Link', width: 'minmax(0, 1fr)'}

// A detail with nothing to show: a quiet state, not a failure, as the iPhone draws it.
function unavailable(
	h: WebHost,
	options: {readonly cause?: string; readonly symbol: SymbolName; readonly title: string}
) {
	return {content: () => Empty(h, options), read: READY, title: ''} satisfies PaneOptions<never>
}

// The detail beside or over the list: the service chosen, else the one in the worst trouble, else the machine.
export function detail(h: WebHost, screen: DeployScreen, directory: Directory) {
	const app = screen.detail
	if (screen.machineSelected) return hostPane(h, screen, directory)
	if (Predicate.isUndefined(app)) {
		if (Option.isNone(screen.machine)) return {content: Function.constUndefined, read: screen.inventoryRead, title: ''}
		// No exposure to open: the page itself says so.
		if (screen.exposuresPage && Option.isNone(screen.id)) {
			return {content: Function.constUndefined, read: READY, title: ''}
		}
		if (Option.isSome(screen.id) && screen.routeMissing) {
			return unavailable(h, {symbol: STATE_SYMBOLS.missing, title: NOT_FOUND})
		}
		return unavailable(h, {symbol: sectionOf(SECTIONS, 'apps').symbol, title: noneOf('apps')})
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
	const processes = processSection(app, LIVE)
	const tree = processTree(h, screen)
	return {
		content: () => [
			Predicate.isNotUndefined(app.reason) &&
				Notice(h, {text: app.reason, tone: app.status.tone === 'error' ? 'error' : 'warning'}).key('problem'),
			...usageBlocks(h, screen, directory, app),
			problemRow(h, 'hour-problem', app.hourProblem),
			(Predicate.isNotUndefined(tree) ||
				Array.isReadonlyArrayNonEmpty(processes.rows) ||
				Option.isSome(processes.note) ||
				Option.isSome(processes.problem)) &&
				Block(h, {flush: Predicate.isNotUndefined(tree), key: 'processes', label: 'Processes'}).children(
					BlockLabel(h, {count: processes.rows.length, label: 'Processes'}),
					tree ??
						Tree(h, 'Processes').children(
							Array.map(processes.rows, process =>
								TreeRow(h, {
									depth: process.depth,
									key: process.key,
									lead: processCover(h, process.name, process.label),
									meta: process.stopped ? STATUS.stopped : undefined,
									name: process.label
								})
							)
						),
					Option.getOrUndefined(Option.map(processes.note, text => Meta(h, text))),
					problemRow(h, 'processes-problem', processes.problem)
				),
			Array.isReadonlyArrayNonEmpty(links) &&
				Block(h, {flush: true, key: 'links', label: 'Links'}).children(
					BlockLabel(h, {label: 'Links'}),
					// Each row is its link out, marked as leaving the app.
					Table(h, {
						columns: [LINK],
						headless: true,
						key: 'links',
						label: 'Links',
						rows: Array.map(links, link =>
							TableRow(h, {key: link.id}).children(
								Cell(h, LINK, {name: true}).children(
									RowExternal(h, {href: link.url}).children(Text(h, {text: link.name, tone: link.tone})),
									Predicate.isNotUndefined(link.line) && !String.isEmpty(link.line) && Meta(h, link.line),
									Icon(h, 'arrow.up.right', 14)
								)
							)
						)
					})
				),
			(Array.isReadonlyArrayNonEmpty(app.facts) || Option.isSome(app.restartProblem)) &&
				Block(h, {key: 'facts', label: 'Details'}).children(
					problemRow(h, 'restarts-problem', app.restartProblem),
					Facts(
						h,
						'facts',
						Array.map(app.facts, fact => ({key: fact.id, label: fact.label, value: fact.value}))
					)
				)
		],
		lead: cover(h, app.item),
		read: READY,
		status: app.status.tone === 'healthy' ? undefined : Chip(h, {label: app.status.text, tone: app.status.tone}),
		title: app.name
	} satisfies PaneOptions<never>
}
