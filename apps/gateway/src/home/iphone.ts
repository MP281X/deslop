import {Array, Option} from 'effect'

import {countFormat} from '@deslop/components/format'
import {list, section} from '@deslop/components/native/pane'
import {sectionsOf} from '@deslop/components/native/split'
import type {ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import {NO_SESSIONS, PEOPLE_GROUPS, SECTION_SYMBOLS, SECTION_TITLES, paneNotice, shownSections} from './screen.ts'

import {keyRows} from '#ai-proxy/iphone.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {personEntry} from '#people/iphone.ts'
import {sessionRows} from '#sessions/iphone.ts'
import {usageList} from '#usage/iphone.ts'
import {USAGE_WORDS} from '#usage/screen.ts'

// Gateway's sections in the Menu, folded or open: People, an admin's only, says how many sign-ins wait for an answer.
export function sectionMenu(screen: ListedScreen) {
	return sectionsOf(shownSections({admin: screen.kind === 'directory'}), {
		choose: screen.directory.tab,
		line: id => ({
			figure: Option.none(),
			summary: Option.liftPredicate(
				`${countFormat.format(screen.waiting.length)} waiting`,
				() => id === 'people' && Array.isReadonlyArrayNonEmpty(screen.waiting)
			)
		}),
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
		// A failed refresh or read keeps its notice; nothing else belongs above the title.
		notice: paneNotice(screen),
		place: `gateway:${screen.accountGeneration}:${id}`,
		read: screen.home.sectionReads[id],
		subtitle: id === 'usage' ? USAGE_WORDS.range : undefined,
		title: SECTION_TITLES[id],
		toolbar: screen.toolbar
	} satisfies ColumnOptions<never>
}
