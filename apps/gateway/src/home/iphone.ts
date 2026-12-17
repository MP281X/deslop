import {Array, Option} from 'effect'

import {list, opensMark, row, section, shownRow} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'

import {NO_SESSIONS, PEOPLE_GROUPS, SECTION_TITLES, sectionTitle, sections} from './screen.ts'

import {keyRows} from '#ai-proxy/iphone.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {personEntry} from '#people/iphone.ts'
import {sessionRows} from '#sessions/iphone.ts'

const SYMBOLS = {keys: 'key', people: 'person.2', sessions: 'macbook.and.iphone'} as const

// The home leads with the sign-ins waiting for an admin, each answered in place with one tap, then the sections.
export function home(screen: ListedScreen, theme: Theme, layout: ColumnLayout) {
	const shownOnly = layout.beside && Option.isNone(screen.directory.selected)
	return list<never>(system, {
		key: 'home',
		rows: [
			Array.isReadonlyArrayNonEmpty(screen.waiting) &&
				section<never>(
					system,
					'requests',
					PEOPLE_GROUPS.waiting,
					Array.map(screen.waiting, person => personEntry(screen, theme, person)),
					{count: screen.waiting.length}
				),
			section<never>(
				system,
				'sections',
				'',
				Array.map(sections({admin: screen.kind === 'directory'}), id => {
					const entry = row<never>(system, theme, {
						action: !layout.beside && opensMark<never>(system, 'inside'),
						id,
						mark: LogoTile<never>(system, {scheme: theme.scheme, symbol: SYMBOLS[id]}),
						name: SECTION_TITLES[id]
					})
					// The section the open Duo shows before any tap: a tap on it chooses it, so it holds across a fold.
					return shownRow<never>(system, entry, {
						id,
						press: (el, event) => screen.directory.open(el, event, id),
						shown: shownOnly && id === screen.section
					})
				})
			)
		],
		selection: {
			id: shownItem({beside: layout.beside, chosen: screen.directory.selected, opensOn: Option.some(screen.section)}),
			select: screen.directory.chosen
		}
	})
}

export function detail(screen: ListedScreen, theme: Theme) {
	const id = screen.section
	const draw = {
		keys: () => section<never>(system, id, '', keyRows(screen, theme)),
		people: () => [
			Array.isReadonlyArrayNonEmpty(screen.waiting) &&
				section<never>(
					system,
					'requests',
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
		],
		sessions: () => sessionRows(screen, theme)
	}
	return {
		content: () => {
			// With no browser signed in, the pane says so in the system's empty state rather than a row.
			if (id === 'sessions' && !Option.exists(screen.home.board, board => Array.isReadonlyArrayNonEmpty(board.rows))) {
				return unavailable<never>(system, {symbol: 'macbook.and.iphone', title: NO_SESSIONS})
			}
			return list<never>(system, {
				key: id,
				rows: draw[id](),
				// Selecting a session shows its last day under it.
				selection: id === 'sessions' ? {id: screen.expanded, select: screen.toggleChosen} : undefined
			})
		},
		large: id !== 'keys',
		place: `gateway:${screen.accountGeneration}:${id}`,
		read: screen.home.sectionReads[id],
		title: sectionTitle(id)
	}
}
