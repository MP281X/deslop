import {Array, Option} from 'effect'

import {list, section} from '@deslop/components/native/pane'
import type {ColumnOptions, TabsOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import {NO_SESSIONS, PEOPLE_GROUPS, SECTION_SYMBOLS, SECTION_TITLES, sections} from './screen.ts'

import {keyRows} from '#ai-proxy/iphone.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {personEntry} from '#people/iphone.ts'
import {sessionRows} from '#sessions/iphone.ts'
import {usageList} from '#usage/iphone.ts'
import {USAGE_WORDS} from '#usage/screen.ts'

// Gateway's pages in the tab bar, folded or open: People, an admin's only, counts the sign-ins waiting for an answer.
export function sectionTabs(screen: ListedScreen) {
	return {
		choose: screen.directory.tab,
		items: Array.map(sections({admin: screen.kind === 'directory'}), id => ({
			badge: id === 'people' ? screen.waiting.length : 0,
			id,
			label: SECTION_TITLES[id],
			symbol: SECTION_SYMBOLS[id]
		})),
		selected: screen.section
	} satisfies TabsOptions
}

function people(screen: ListedScreen, theme: Theme) {
	return [
		// The sign-ins waiting lead People, each answered in place with one tap.
		Array.isReadonlyArrayNonEmpty(screen.waiting) &&
			section<never>(
				system,
				'waiting',
				PEOPLE_GROUPS.waiting,
				Array.map(screen.waiting, person => personEntry(screen, theme, person)),
				{count: screen.waiting.length}
			),
		Array.isReadonlyArrayNonEmpty(screen.members) &&
			section<never>(
				system,
				'members',
				PEOPLE_GROUPS.members,
				Array.map(screen.members, person => personEntry(screen, theme, person)),
				{count: screen.members.length}
			)
	]
}

// The page its tab shows, under its large title.
export function page(screen: ListedScreen, theme: Theme) {
	const id = screen.section
	return {
		content: () => {
			if (id === 'usage') return usageList(screen, theme)
			// With no browser signed in, the page says so in the system's empty state rather than a row.
			if (id === 'sessions' && !Option.exists(screen.home.board, board => Array.isReadonlyArrayNonEmpty(board.rows))) {
				return unavailable<never>(system, {symbol: SECTION_SYMBOLS.sessions, title: NO_SESSIONS})
			}
			return list<never>(system, {
				key: id,
				rows: {
					keys: () => section<never>(system, id, '', keyRows(screen, theme)),
					people: () => people(screen, theme),
					sessions: () => sessionRows(screen, theme)
				}[id](),
				// Selecting a session shows its last day under it.
				selection: id === 'sessions' ? {id: screen.expanded, select: screen.toggleChosen} : undefined
			})
		},
		// A failed refresh keeps its notice; nothing else belongs above the title.
		notice: Option.getOrUndefined(screen.home.stale),
		place: `gateway:${screen.accountGeneration}:${id}`,
		read: screen.home.sectionReads[id],
		subtitle: id === 'usage' ? USAGE_WORDS.range : undefined,
		title: SECTION_TITLES[id],
		toolbar: screen.toolbar
	} satisfies ColumnOptions<never>
}
