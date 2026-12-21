import {Array, Option, pipe} from 'effect'

import {rangeLabel} from '@deslop/components/format'
import {list, section, fact} from '@deslop/components/native/pane'
import type {Content} from '@deslop/components/native/pane'
import {sectionsOf} from '@deslop/components/native/split'
import type {ColumnLayout, ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY, shownItem} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'

import {
	DEVICES,
	deviceSymbol,
	Fold,
	foldId,
	NO_PEOPLE,
	NO_SESSIONS,
	PEOPLE_GROUPS,
	SECTION_SYMBOLS,
	SECTION_TITLES,
	paneNotice,
	shownSections
} from './screen.ts'

import {keyDetail, keyRows} from '#ai-proxy/iphone.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {memberEntry, waitingEntry} from '#people/iphone.ts'
import {standingOf} from '#people/screen.ts'
import {sessionMore, sessionRows} from '#sessions/iphone.ts'
import {spendSection, usageSections} from '#usage/iphone.ts'
import {noCallsWithin} from '#usage/screen.ts'

// Gateway's sections in the tab bar, folded or open, each with what holds for it now, such as People's waiting count.
export function sectionMenu(screen: ListedScreen) {
	return sectionsOf(shownSections({admin: screen.kind === 'directory'}), {
		choose: screen.directory.tab,
		line: screen.lines,
		selected: screen.section
	})
}

function requests(screen: ListedScreen, theme: Theme, waiting: ListedScreen['waiting'], count: number) {
	return (
		Array.isReadonlyArrayNonEmpty(waiting) &&
		section<never>(
			system,
			'waiting',
			PEOPLE_GROUPS.waiting,
			Array.map(waiting, person => waitingEntry(screen, theme, person)),
			{count}
		)
	)
}

function people(screen: ListedScreen, theme: Theme, options: {readonly beside: boolean}) {
	return [
		requests(screen, theme, screen.waiting, standingOf(screen).waiting.length),
		Array.isReadonlyArrayNonEmpty(screen.members) &&
			section<never>(
				system,
				'members',
				PEOPLE_GROUPS.members,
				Array.flatMap(screen.members, person => {
					const entry = memberEntry(screen, theme, person)
					return [entry.shown, ...(entry.open && !options.beside ? entry.facts : [])]
				}),
				{count: standingOf(screen).members}
			)
	]
}

function overview(screen: ListedScreen, theme: Theme, layout: ColumnLayout) {
	const waiting = standingOf(screen).waiting

	return [
		spendSection(theme, screen.usage, screen.range),
		requests(screen, theme, waiting, waiting.length),
		Array.isReadonlyArrayNonEmpty(screen.home.devices) &&
			section<never>(
				system,
				'devices',
				DEVICES,
				Array.map(screen.home.devices, device =>
					fact<never>(system, theme, {
						id: device.name,
						mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: deviceSymbol(device.os)}),
						name: device.name,
						subtitle: `${device.os} · ${device.owner}`,
						wrap: true
					})
				),
				{count: screen.home.devices.length}
			),
		...(layout.beside
			? []
			: Option.match(screen.usage, {onNone: Array.empty, onSome: usage => usageSections(theme, usage)}))
	]
}

// The same selection opens inline on the cover. The overview starts with the spend breakdown beside it.
function selectedScreen(screen: ListedScreen, options: {readonly beside: boolean}) {
	const board = Option.getOrUndefined(screen.home.board)
	const fallback = {
		keys: () => Option.map(Array.head(screen.keys.rows), key => Fold.cases.Key.make({id: key.provider})),
		people: () => Option.map(Array.head(screen.members), person => Fold.cases.Person.make({id: person.id})),
		sessions: () => Option.map(Array.head(board?.rows ?? []), session => Fold.cases.Session.make({id: session.id})),
		usage: () => Option.none<Fold>()
	}
	return {
		...screen,
		fold: shownItem({beside: options.beside, chosen: screen.fold, opensOn: fallback[screen.section]()})
	}
}

export function page(screen: ListedScreen, theme: Theme) {
	const id = screen.section
	const read = screen.home.sectionReads[id]
	return {
		content: layout => {
			// With no browser signed in, the page says so in the system's empty state rather than a row.
			if (id === 'sessions' && !Option.exists(screen.home.board, board => Array.isReadonlyArrayNonEmpty(board.rows))) {
				return unavailable<never>(system, {symbol: SECTION_SYMBOLS.sessions, title: NO_SESSIONS})
			}
			if (id === 'people' && Array.isReadonlyArrayEmpty(screen.waiting) && Array.isReadonlyArrayEmpty(screen.members)) {
				return unavailable<never>(system, {symbol: SECTION_SYMBOLS.people, title: NO_PEOPLE})
			}
			const listScreen = selectedScreen(screen, {beside: layout.beside})
			return list<never>(system, {
				grouped: true,
				key: id,
				rows: {
					keys: () => section<never>(system, id, '', keyRows(listScreen, theme, layout)),
					people: () => people(listScreen, theme, layout),
					sessions: () => sessionRows(listScreen, theme, layout),
					usage: () => overview(screen, theme, layout)
				}[id]()
			})
		},
		// A failed refresh or read keeps its notice; nothing else belongs above the title.
		notice: paneNotice(screen),
		place: `gateway:${screen.accountGeneration}:${id}`,
		// Its first read waits in the inset groups its rows land in.
		placeholder: {grouped: true},
		read,
		title: SECTION_TITLES[id],
		views:
			id === 'usage'
				? {
						choose: screen.pickRange,
						items: Array.map(Range.literals, range => ({
							id: range,
							label: range === '10m' ? range : rangeLabel(range)
						})),
						selected: screen.range
					}
				: undefined,
		waiting:
			id === 'usage'
				? () => list<never>(system, {grouped: true, key: id, rows: [spendSection(theme, screen.usage, screen.range)]})
				: undefined
	} satisfies ColumnOptions<never>
}

export function detail(listed: ListedScreen, theme: Theme): ColumnOptions<never> {
	const screen = selectedScreen(listed, {beside: true})
	function column(id: string, title: string, rows: Content<never>) {
		return {
			content: () => list<never>(system, {grouped: true, key: id, rows: section<never>(system, id, '', rows)}),
			place: `gateway:${screen.accountGeneration}:${id}`,
			read: READY,
			title
		}
	}
	return pipe(
		screen.fold,
		Option.flatMap(
			Fold.match({
				Key: fold =>
					pipe(
						screen.keys.rows,
						Array.findFirst(item => item.provider === fold.id),
						Option.map(key => column(foldId(fold), key.name, keyDetail(screen, theme, key)))
					),
				Person: fold =>
					pipe(
						screen.members,
						Array.findFirst(item => item.id === fold.id),
						Option.map(person => column(foldId(fold), person.name, memberEntry(screen, theme, person).facts))
					),
				Session: fold =>
					Option.flatMap(screen.home.board, found =>
						pipe(
							found.rows,
							Array.findFirst(item => item.id === fold.id),
							Option.map(session => column(foldId(fold), session.title, sessionMore(screen, theme, found, session)))
						)
					)
			})
		),
		Option.getOrElse(() =>
			screen.section === 'usage'
				? {
						content: () =>
							Option.getOrUndefined(
								Option.map(screen.usage, usage =>
									usage.empty
										? unavailable<never>(system, {symbol: SECTION_SYMBOLS.usage, title: noCallsWithin(screen.range)})
										: list<never>(system, {grouped: true, key: 'breakdown', rows: usageSections(theme, usage)})
								)
							),
						place: `gateway:${screen.accountGeneration}:spend`,
						read: screen.home.breakdownRead,
						subtitle: Option.match(screen.usage, {
							onNone: () => rangeLabel(screen.range),
							onSome: usage => `${usage.total.tokens} tokens · ${rangeLabel(screen.range)}`
						}),
						title: 'Breakdown'
					}
				: {
						content: () =>
							unavailable<never>(system, {
								symbol: SECTION_SYMBOLS[screen.section],
								title: screen.section === 'people' ? NO_PEOPLE : NO_SESSIONS
							}),
						place: `gateway:${screen.accountGeneration}:empty`,
						read: screen.home.sectionReads[screen.section],
						title: SECTION_TITLES[screen.section]
					}
		)
	)
}
