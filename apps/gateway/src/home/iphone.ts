import {Array, Option, String} from 'effect'

import {RESULTS, noneFor} from '@deslop/components/format'
import {list, section, verdictRow} from '@deslop/components/native/pane'
import {sectionsOf} from '@deslop/components/native/split'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {Range} from '@deslop/components/range'
import {STATE_SYMBOLS} from '@deslop/components/sections'

import {
	NO_PEOPLE,
	NO_SESSIONS,
	PEOPLE_GROUPS,
	SECTION_SYMBOLS,
	SECTION_TITLES,
	paneNotice,
	shownSections
} from './screen.ts'
import type {Found} from './screen.ts'

import {keyEntry, keyRows} from '#ai-proxy/iphone.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {memberEntries, waitingEntry} from '#people/iphone.ts'
import {standingOf} from '#people/screen.ts'
import {sessionRows} from '#sessions/iphone.ts'
import {spendSection, usageSections} from '#usage/iphone.ts'

// Gateway's sections in the Menu, folded or open, each with what holds for it now, such as People's waiting count.
export function sectionMenu(screen: ListedScreen) {
	return sectionsOf(shownSections({admin: screen.kind === 'directory'}), {
		choose: screen.directory.tab,
		line: screen.lines,
		selected: screen.section
	})
}

function people(screen: ListedScreen, theme: Theme) {
	return [
		// The sign-ins waiting lead People, each answered in place with one tap.
		Array.isReadonlyArrayNonEmpty(screen.waiting) &&
			section<never>(
				system,
				'waiting',
				PEOPLE_GROUPS.waiting,
				Array.map(screen.waiting, person => waitingEntry(screen, theme, person)),
				{count: standingOf(screen).waiting.length}
			),
		Array.isReadonlyArrayNonEmpty(screen.members) &&
			section<never>(
				system,
				'members',
				PEOPLE_GROUPS.members,
				Array.flatMap(screen.members, person => memberEntries(screen, theme, person)),
				{count: standingOf(screen).members}
			)
	]
}

// The spend, the home: the verdict, always in its place and open while something needs a look, then the span's figure and bars, then by app, by model and by person.
function usage(screen: ListedScreen, theme: Theme) {
	return [
		section<never>(system, 'verdict', '', [
			verdictRow<never>(system, theme, {
				expanded: screen.lookOpen,
				kept: screen.look.kept,
				toggle: el => screen.toggleLook(el, 'buttonPress'),
				verdict: screen.look.verdict
			}),
			...(screen.lookOpen && (!screen.look.verdict.ok || screen.look.kept)
				? [
						...Array.map(screen.look.waiting, person => waitingEntry(screen, theme, person)),
						...Array.map(screen.look.keys, key => keyEntry(screen, theme, key))
					]
				: [])
		]),
		spendSection(theme, screen.usage, screen.range),
		...Option.match(screen.usage, {onNone: Array.empty, onSome: found => usageSections(theme, found)})
	]
}

// What the bar's query finds, each kind in its own section as its page lists it: people, sessions, keys, then the span's spend.
function results(screen: ListedScreen, theme: Theme, found: Found) {
	const shown = {...screen, home: {...screen.home, board: found.board}, members: found.members, waiting: found.waiting}
	return {
		content: found.none
			? () =>
					unavailable<never>(system, {
						symbol: STATE_SYMBOLS.search,
						title: noneFor('matches', String.trim(screen.query))
					})
			: () =>
					list<never>(system, {
						key: 'found',
						rows: [
							...people(shown, theme),
							...(Option.exists(found.board, board => Array.isReadonlyArrayNonEmpty(board.rows))
								? sessionRows(shown, theme, {title: SECTION_TITLES.sessions})
								: []),
							Array.isReadonlyArrayNonEmpty(found.keys) &&
								section<never>(
									system,
									'keys',
									SECTION_TITLES.keys,
									Array.map(found.keys, key => keyEntry(screen, theme, key)),
									{count: found.keys.length}
								),
							...Option.match(found.usage, {onNone: Array.empty, onSome: spend => usageSections(theme, spend)})
						]
					}),
		notice: paneNotice(screen),
		place: `gateway:${screen.accountGeneration}:found`,
		read: READY,
		subtitle: screen.heads[screen.section],
		title: RESULTS
	} satisfies ColumnOptions<never>
}

function sectionPage(screen: ListedScreen, theme: Theme) {
	const id = screen.section
	const read = screen.home.sectionReads[id]
	return {
		content: () => {
			// With no browser signed in, the page says so in the system's empty state rather than a row.
			if (id === 'sessions' && !Option.exists(screen.home.board, board => Array.isReadonlyArrayNonEmpty(board.rows))) {
				return unavailable<never>(system, {symbol: SECTION_SYMBOLS.sessions, title: NO_SESSIONS})
			}
			if (id === 'people' && Array.isReadonlyArrayEmpty(screen.waiting) && Array.isReadonlyArrayEmpty(screen.members)) {
				return unavailable<never>(system, {symbol: SECTION_SYMBOLS.people, title: NO_PEOPLE})
			}
			return list<never>(system, {
				key: id,
				rows: {
					keys: () => section<never>(system, id, '', keyRows(screen, theme)),
					people: () => people(screen, theme),
					sessions: () => sessionRows(screen, theme),
					usage: () => usage(screen, theme)
				}[id]()
			})
		},
		// A failed refresh or read keeps its notice; nothing else belongs above the title.
		notice: paneNotice(screen),
		place: `gateway:${screen.accountGeneration}:${id}`,
		range: id === 'usage' ? {choose: screen.pickRange, ranges: Range.literals, selected: screen.range} : undefined,
		// The spend draws its own wait, as redacted rows under the verdict, once the verdict has read; only a failure with nothing kept takes its place.
		read,
		subtitle: screen.heads[id],
		title: SECTION_TITLES[id]
	} satisfies ColumnOptions<never>
}

// The section its menu item shows, under its large title and the line saying how current it is; rows open in place. While the search holds a query, what it finds across every section.
export function page(screen: ListedScreen, theme: Theme) {
	return Option.match(screen.found, {
		onNone: () => sectionPage(screen, theme),
		onSome: found => results(screen, theme, found)
	})
}
