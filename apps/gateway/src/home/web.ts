import {Array, Function, Option, Predicate, String} from 'effect'

import {APP_PORTS} from '@deslop/components/apps'
import {figureText} from '@deslop/components/format'
import {Range} from '@deslop/components/range'
import {Segmented, SegmentButton, IconButton} from '@deslop/components/web/controls'
import {Block, Readout} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'
import {Sankey, SankeyPanel} from '@deslop/components/web/sankey'
import {navSections} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Avatar, Mark} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'

import {SECTIONS, deviceSymbol} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'
import {personRows} from '#people/web.ts'
import {sessionRows} from '#sessions/web.ts'
import {spendContext} from '#usage/screen.ts'

const NAME = {label: 'Person', width: 'minmax(0, 1fr)'}
const ACTION = {end: true, label: 'Action', width: 'max-content'}

export function sidebar(screen: ListedScreen) {
	return navSections(SECTIONS, {
		current: 'usage',
		href: Function.constant('/'),
		press: () => (el, event) => screen.directory.open(el, event, 'usage')
	})
}

function scopeHref(path: string) {
	const url = new URL(path, location.origin)
	if (String.startsWith(url.hostname, 'gateway.')) url.hostname = String.replace(url.hostname, /^gateway\./u, 'scope.')
	else url.port = String.String(APP_PORTS.scope)
	return url.href
}

function tree(h: WebHost, screen: ListedScreen) {
	function rows(node: ListedScreen['tree'][number]) {
		const source = node.self ? 'You' : 'Tailnet'
		return [
			...(Predicate.isUndefined(node.person)
				? [
						TableRow(h, {key: node.id, lines: 1}).children(
							Cell(h, NAME, {name: true}).children(
								Avatar(h, {initial: String.toUpperCase(String.slice(node.name, 0, 1)), url: Option.none()}),
								Text(h, {text: node.name}),
								Meta(h, source)
							)
						)
					]
				: personRows(h, node.person, {screen})),
			...Array.map(node.devices, device =>
				TableRow(h, {key: `device:${device.name}`, lines: 1}).children(
					Cell(h, NAME, {depth: 1, name: true}).children(
						Mark(h, {symbol: deviceSymbol(device.os)}),
						Text(h, {text: device.name}),
						Meta(h, `${device.os} · Tailnet`)
					)
				)
			),
			...Array.map(node.sessions, session =>
				TableRow(h, {key: session.id, lines: 1}).children(
					Cell(h, NAME, {depth: 1, name: true}).children(
						Mark(h, {symbol: 'globe'}),
						Text(h, {text: session.browser}),
						Meta(h, session.age)
					),
					Cell(h, ACTION).children(
						screen.askEndSession(
							IconButton(h, {
								disabled: !screen.canEndSession,
								label: `End ${node.name} ${session.browser} session`,
								symbol: 'xmark'
							}),
							'click',
							session.id
						)
					)
				)
			),
			...(node.self
				? Array.flatMap(Option.toArray(screen.home.board), board =>
						Array.flatMap(board.rows, row => sessionRows(h, screen, row))
					)
				: [])
		]
	}
	const requests = Array.filter(screen.tree, node => node.person?.waiting === true)
	const members = Array.filter(screen.tree, node => node.person?.waiting !== true)
	return Table(h, {
		columns: [NAME, ACTION],
		groups: [
			Array.isReadonlyArrayNonEmpty(requests) &&
				TableGroup(h, {
					count: screen.requests.length,
					key: 'waiting',
					rows: Array.flatMap(requests, rows),
					title: 'Access requests'
				}),
			TableGroup(h, {count: members.length, key: 'members', rows: Array.flatMap(members, rows), title: 'People'})
		],
		headless: true,
		key: 'people',
		label: 'People'
	})
}

export function page(h: WebHost, screen: ListedScreen) {
	return {
		content: () =>
			SankeyPanel(h, {
				chart: [
					Block(h, {key: 'spend', label: 'AI spend'}).children(
						Readout(
							h,
							Option.match(screen.usage, {
								onNone: () => ({context: 'AI spend', value: '—'}),
								onSome: usage => ({
									context: `${screen.kind === 'directory' ? 'AI spend · Everyone' : 'AI spend'} · ${spendContext(usage, screen.range)}`,
									value: figureText(usage.total.spend)
								})
							})
						)
					),
					Sankey(h, {
						...screen.flow,
						href: scopeHref,
						manage: id => (el, event) => screen.manage(el, event, () => Option.some(id)),
						model: id => (el, event) => screen.highlight(el, event, () => Option.some(id)),
						writable: screen.keys.writable && !screen.keys.busy
					})
				],
				details: tree(h, screen)
			}),
		controls: Segmented(h, 'Range').children(
			Array.map(Range.literals, range =>
				screen.pickSpan(SegmentButton(h, {current: screen.range === range, label: range}), 'click', range)
			)
		),
		read: screen.home.sectionReads.usage,
		title: 'Gateway'
	} satisfies PaneOptions<never>
}
