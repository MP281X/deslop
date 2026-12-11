import {Array, Option, Predicate, Record, pipe} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction, profileHero} from '@deslop/components/native/hero'
import {list, row, rowAction, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {PortfolioScreen} from '#app'

import {ProfileScreen} from './screen.ts'
import type {IconName} from './view.ts'

// Portfolio's own accent, the web's primary in each appearance.
const ACCENTS = {dark: '#fd7357', light: '#bd4630'} satisfies Record<Scheme, string>

const PROFILE = 'profile'

const SYMBOLS = {
	arrowUpRight: 'arrow.up.right',
	cursor: 'cursorarrow',
	envelope: 'envelope',
	fileText: 'doc.text',
	github: 'chevron.left.forwardslash.chevron.right',
	hardDrives: 'server.rack',
	monitor: 'display',
	phone: 'phone',
	printer: 'printer',
	sealCheck: 'checkmark.seal',
	sparkle: 'sparkles',
	stack: 'square.stack.3d.up'
} satisfies Record<IconName, SFSymbol>

function tile(scheme: Scheme, symbol: SFSymbol) {
	return LogoTile<never>(system, {scheme, symbol, tint: palettes[scheme].secondary})
}

function open(screen: PortfolioScreen, scheme: Scheme, href: string) {
	return rowAction<never>(system, {disabled: false, hue: ACCENTS[scheme], label: 'Open'}, el =>
		screen.open(el, 'buttonPress', href)
	)
}

// Portfolio's one screen: the person, jobs, projects, studies and skills in a list, each by its name and, where it has one, its period, beside the one chosen, the person until another is.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, scheme => {
		const home = list<never>(system, {
			key: 'home',
			rows: [
				section<never>(system, 'profile', '', [row<never>(system, {id: PROFILE, name: ProfileScreen.name})]),
				...Array.map(Record.toEntries(Array.groupBy(ProfileScreen.items, entry => entry.section)), group =>
					section<never>(
						system,
						group[0],
						group[0],
						Array.map(group[1], entry => row<never>(system, {id: entry.id, name: entry.name, value: entry.value}))
					)
				)
			],
			selection: {id: screen.picked, select: screen.chosen}
		})
		const contacts = Array.filter(ProfileScreen.contactRows, contact => contact.href !== ProfileScreen.cvPath)
		const extraContacts = Array.drop(contacts, 3)
		const person = {
			content: () =>
				list<never>(system, {
					key: PROFILE,
					rows: [
						profileHero<never>(system, {
							actions: pipe(
								contacts,
								Array.take(3),
								Array.map(contact =>
									glassAction<never>(
										system,
										{
											hue: ACCENTS[scheme],
											key: `hero:${contact.label}`,
											label: contact.label,
											symbol: SYMBOLS[contact.icon]
										},
										el => screen.open(el, 'buttonPress', contact.href)
									)
								)
							),
							location: ProfileScreen.profile.location,
							name: ProfileScreen.name,
							role: ProfileScreen.profile.title
						}),
						section<never>(system, 'about', '', [
							row<never>(system, {id: 'summary', name: ProfileScreen.summary, wrap: true})
						]),
						Array.isReadonlyArrayNonEmpty(extraContacts) &&
							section<never>(
								system,
								'contact',
								'Contact',
								Array.map(extraContacts, contact =>
									row<never>(system, {
										action: open(screen, scheme, contact.href),
										id: contact.label,
										mark: tile(scheme, SYMBOLS[contact.icon]),
										name: contact.value
									})
								)
							),
						section<never>(
							system,
							'languages',
							'Languages',
							Array.map(ProfileScreen.languages, entry =>
								row<never>(system, {id: entry.language, name: entry.language, value: entry.level})
							)
						)
					]
				}),
			read: READY,
			subtitle: ProfileScreen.profile.title,
			title: ProfileScreen.name
		} satisfies ColumnOptions<never>
		// A job, project, study or skill area: its lines, and the link a project has.
		const detail = pipe(
			screen.picked,
			Option.filter(id => id !== PROFILE),
			Option.match({
				onNone: () => person,
				onSome: id =>
					pipe(
						ProfileScreen.items,
						Array.findFirst(entry => entry.id === id),
						Option.match({
							onNone: () =>
								({
									content: () =>
										unavailable<never>(system, {
											cause: 'The profile has no such entry.',
											symbol: 'questionmark.folder',
											title: 'Not Found'
										}),
									read: READY,
									title: ''
								}) satisfies ColumnOptions<never>,
							onSome: found =>
								({
									content: () =>
										list<never>(system, {
											key: found.id,
											rows: [
												section<never>(system, 'lines', '', [
													// The period the list row shows stays in the detail.
													Predicate.isNotUndefined(found.value) &&
														row<never>(system, {id: 'period', mono: true, name: found.value}),
													...Array.map(found.lines, (line, index) =>
														row<never>(system, {id: `line:${index}`, name: line, wrap: true})
													)
												]),
												Predicate.isNotUndefined(found.link) &&
													section<never>(system, 'link', '', [
														row<never>(system, {
															action: open(screen, scheme, found.link.href),
															id: 'link',
															mark: tile(scheme, SYMBOLS.github),
															name: found.link.label
														})
													])
											]
										}),
									read: READY,
									subtitle: found.subtitle === '' ? undefined : found.subtitle,
									title: found.name
								}) satisfies ColumnOptions<never>
						})
					)
			})
		)
		return h.view
			.style(NATIVE_STYLES[scheme].frame)
			.children(
				splitPane<never>(h, system, {
					detail,
					list: {content: () => home, read: READY, title: 'Portfolio', toolbar: screen.toolbar},
					retry: screen.back
				})
			)
	})
}
