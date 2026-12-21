import {Array, Option, String} from 'effect'

import {RESULTS, noneFor} from '@deslop/components/format'
import {READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {RangeMenu} from '@deslop/components/web/controls'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {navSections} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Chip, Mark} from '@deslop/components/web/status'
import {Table, TableGroup, TableRow, Cell, Text, Meta} from '@deslop/components/web/table'

import {GatewayRoute} from '#reads'

import {DEVICES, deviceSymbol, ONLINE, HOME, SECTION_TITLES, shownSections} from './screen.ts'
import type {Found} from './screen.ts'

import {keysTable} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {standingOf} from '#people/screen.ts'
import {peopleTable} from '#people/web.ts'
import {sessionsTable} from '#sessions/web.ts'
import {SPEND_RANGE} from '#usage/contract.ts'
import {spendBlock, usageTable} from '#usage/web.ts'

// Gateway's sections in the sidebar under its mark, which opens the spend; each says what holds for it now, such as People's waiting count.
export function sidebar(screen: ListedScreen) {
	return navSections(shownSections({admin: screen.kind === 'directory'}), {
		current: screen.section,
		href: section =>
			GatewayRoute.Home.href({
				search: {
					range: Option.liftPredicate(screen.range, range => range !== SPEND_RANGE),
					section: Option.liftPredicate(section, found => found !== HOME)
				}
			}),
		line: screen.lines,
		press: section => (el, event) => screen.directory.open(el, event, section)
	})
}

// What the bar's query finds, each kind under its section's own rows: people, sessions, keys, then the span's spend.
function resultsPage(h: WebHost, screen: ListedScreen, found: Found) {
	const shown = {...screen, home: {...screen.home, board: found.board}, members: found.members, waiting: found.waiting}
	return {
		content: found.none
			? () => Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('matches', String.trim(screen.query))})
			: () => [
					(Array.isReadonlyArrayNonEmpty(found.waiting) || Array.isReadonlyArrayNonEmpty(found.members)) &&
						peopleTable(h, shown, {screen: shown}),
					Option.exists(found.board, board => Array.isReadonlyArrayNonEmpty(board.rows)) &&
						sessionsTable(h, shown, {title: SECTION_TITLES.sessions}),
					Array.isReadonlyArrayNonEmpty(found.keys) && keysTable(h, found.keys, {screen, title: SECTION_TITLES.keys}),
					...Option.toArray(Option.map(found.usage, spend => usageTable(h, spend)))
				],
		read: READY,
		title: RESULTS
	} satisfies PaneOptions<never>
}

function devices(h: WebHost, screen: ListedScreen) {
	if (Array.isReadonlyArrayEmpty(screen.home.devices)) return false
	const name = {label: 'Device', width: 'minmax(0, 1fr)'}
	const status = {end: true, label: 'Status', width: 'max-content'}
	return Table(h, {
		columns: [name, status],
		groups: [
			TableGroup(h, {
				count: screen.home.devices.length,
				key: 'online',
				rows: Array.map(screen.home.devices, device =>
					TableRow(h, {key: device.name, lines: 2}).children(
						Cell(h, name, {name: true}).children(
							Mark(h, {symbol: deviceSymbol(device.os)}),
							Text(h, {text: device.name}),
							Meta(h, `${device.os} · ${device.owner}`)
						),
						Cell(h, status).children(Chip(h, {label: ONLINE}))
					)
				),
				title: DEVICES
			})
		],
		headless: true,
		key: 'devices',
		label: DEVICES
	})
}

function sectionPage(h: WebHost, screen: ListedScreen) {
	const section = screen.section
	if (section === 'usage') {
		return {
			content: () => [
				spendBlock(h, screen.usage, screen.range),
				Array.isReadonlyArrayNonEmpty(screen.waiting) &&
					peopleTable(h, {members: [], waiting: screen.waiting}, {screen, standing: standingOf(screen)}),
				devices(h, screen),
				Array.isReadonlyArrayNonEmpty(screen.members) &&
					peopleTable(h, {members: screen.members, waiting: []}, {screen, standing: standingOf(screen)}),
				Array.isReadonlyArrayNonEmpty(screen.keys.rows) &&
					keysTable(h, screen.keys.rows, {screen, title: SECTION_TITLES.keys}),
				Option.exists(screen.home.board, board => Array.isReadonlyArrayNonEmpty(board.rows)) &&
					sessionsTable(h, screen, {title: SECTION_TITLES.sessions}),
				...Option.toArray(Option.map(screen.usage, usage => usageTable(h, usage)))
			],
			controls: RangeMenu(h, {choose: screen.pickRange, ranges: Range.literals, selected: screen.range}),
			read: screen.home.sectionReads.usage,
			title: 'AI spend'
		} satisfies PaneOptions<never>
	}
	return {
		content: () => {
			if (section === 'keys') return keysTable(h, screen.keys.rows, {screen})
			if (section === 'people') return peopleTable(h, screen, {screen})
			return sessionsTable(h, screen)
		},
		read: screen.home.sectionReads[section],
		title: SECTION_TITLES[section]
	} satisfies PaneOptions<never>
}

// The page its sidebar item shows, under its title and the line saying how current it is; while the bar holds a query, what it finds across every page.
export function page(h: WebHost, screen: ListedScreen) {
	return Option.match(screen.found, {
		onNone: () => sectionPage(h, screen),
		onSome: found => resultsPage(h, screen, found)
	})
}
