import {Array, Option} from 'effect'

import {NEEDS_LOOK} from '@deslop/components/format'
import {PaneRead, READY} from '@deslop/components/panes'
import {RangeMenu} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {navSections} from '@deslop/components/web/shell'
import type {PaneOptions} from '@deslop/components/web/shell'
import {Table, VerdictRow} from '@deslop/components/web/table'

import {GatewayRoute, SPEND_RANGE, SpendRange} from '#reads'

import {HOME, SECTION_TITLES, shownSections} from './screen.ts'

import {keyRow, keysTable} from '#ai-proxy/web.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {PERSON_COLUMNS, peopleTable, waitingRow} from '#people/web.ts'
import {sessionsTable} from '#sessions/web.ts'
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

// The spend over the span chosen, the home: the verdict, the span's figure over its bars, then by app, by model and by person.
function usagePage(h: WebHost, screen: ListedScreen) {
	return {
		content: () => [
			// The verdict, always in its place: Everything ok, or how many need a look, opening each request with Deny and Approve and each refused key with Replace.
			Table(h, {
				columns: [PERSON_COLUMNS.name, PERSON_COLUMNS.action],
				groups: [
					VerdictRow(h, {
						expanded: screen.lookOpen,
						rows: [
							...Array.map(screen.look.waiting, person => waitingRow(h, person, {screen})),
							...Array.map(screen.look.keys, key => keyRow(h, key, {screen}))
						],
						toggle: button => screen.toggleLook(button, 'click'),
						verdict: screen.look.verdict
					})
				],
				headless: true,
				key: 'verdict',
				label: NEEDS_LOOK
			}),
			spendBlock(h, screen.usage, screen.range),
			...Option.toArray(Option.map(screen.usage, usage => usageTable(h, usage, screen.range)))
		],
		controls: RangeMenu(h, {choose: screen.pickRange, ranges: SpendRange.literals, selected: screen.range}),
		// The page draws its own wait, as an empty band under the verdict; only a failure with nothing kept takes its place.
		read: PaneRead.is('Failed')(screen.home.sectionReads.usage) ? screen.home.sectionReads.usage : READY,
		subtitle: screen.heads.usage,
		title: SECTION_TITLES.usage
	} satisfies PaneOptions<never>
}

// The page its sidebar item shows, under its title and the line saying how current it is.
export function page(h: WebHost, screen: ListedScreen) {
	const section = screen.section
	if (section === 'usage') return usagePage(h, screen)
	return {
		content: () => {
			if (section === 'keys') return keysTable(h, screen.keys.rows, {screen})
			if (section === 'people') return peopleTable(h, screen, {screen})
			return sessionsTable(h, screen)
		},
		read: screen.home.sectionReads[section],
		subtitle: screen.heads[section],
		title: SECTION_TITLES[section]
	} satisfies PaneOptions<never>
}
