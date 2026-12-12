import {Array, Option, Record, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import type {SFSymbol} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction} from '@deslop/components/native/hero'
import {linkRow, list, row, rowAction, section} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY, shownItem} from '@deslop/components/panes'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {PortfolioScreen} from '#app'

import {ProfileScreen} from './screen.ts'
import type {IconName} from './view.ts'

import {ACCENTS, PROFILE, head, profileRow, prose} from '#cells/iphone.ts'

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

// The person: who and where, the quick contacts, the summary, the remaining contacts, the study and the languages.
function personPage(screen: PortfolioScreen, scheme: Scheme) {
	const contacts = Array.filter(ProfileScreen.contactRows, contact => contact.href !== ProfileScreen.cvPath)
	const extraContacts = Array.drop(contacts, 3)
	return list<never>(system, {
		key: PROFILE,
		rows: [
			head({
				actions: pipe(
					contacts,
					Array.take(3),
					Array.map(contact =>
						glassAction<never>(
							system,
							{hue: ACCENTS[scheme], key: `hero:${contact.label}`, label: contact.label, symbol: SYMBOLS[contact.icon]},
							el => screen.open(el, 'buttonPress', contact.label, contact.href)
						)
					)
				),
				line: ProfileScreen.profile.title,
				location: ProfileScreen.profile.location,
				name: ProfileScreen.name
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
							action: rowAction<never>(system, {disabled: false, hue: ACCENTS[scheme], label: 'Open'}, el =>
								screen.open(el, 'buttonPress', contact.label, contact.href)
							),
							id: contact.label,
							mark: tile(scheme, SYMBOLS[contact.icon]),
							name: contact.value
						})
					)
				),
			// A study is its degree, school, grade and years: all of it fits its row, so it opens nothing.
			section<never>(
				system,
				'education',
				'Education',
				Array.map(ProfileScreen.education, study =>
					row<never>(system, {
						id: study.title,
						name: study.title,
						subtitle: Array.join(study.details, ' · '),
						value: study.period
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
	})
}

const NOT_FOUND = {
	content: () =>
		unavailable<never>(system, {
			cause: 'The profile has no such entry.',
			symbol: 'questionmark.folder',
			title: 'Not Found'
		}),
	read: READY,
	title: ''
} satisfies ColumnOptions<never>

// Portfolio's one screen: the person, jobs, projects and skill areas in a list, each by its name, its role and, where it has one, its period, beside the one chosen, the person until another is. A detail names itself in its content, so its bar carries no title.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, scheme => {
		const detail = pipe(
			screen.picked,
			Option.filter(id => id !== PROFILE),
			Option.map(id => Array.findFirst(ProfileScreen.items, item => item.id === id)),
			Option.match({
				onNone: () =>
					({content: () => personPage(screen, scheme), read: READY, title: ''}) satisfies ColumnOptions<never>,
				onSome: Option.match({
					onNone: () => NOT_FOUND,
					// A job, project or skill area: its name and line, its text, and the link a project has, the whole row opening it.
					onSome: found =>
						({
							content: () =>
								list<never>(system, {
									key: found.id,
									rows: [
										head({line: Option.getOrUndefined(found.line), name: found.name}),
										prose(found),
										Option.getOrUndefined(
											Option.map(found.link, link =>
												section<never>(system, 'link', '', [
													linkRow<never>(
														system,
														{
															id: 'link',
															mark: tile(scheme, SYMBOLS.github),
															name: link.label,
															opens: 'outside',
															subtitle: link.value
														},
														el => screen.open(el, 'buttonPress', link.label, link.href)
													)
												])
											)
										)
									]
								}),
							read: READY,
							title: ''
						}) satisfies ColumnOptions<never>
				})
			})
		)
		return h.view.style(NATIVE_STYLES[scheme].frame).children(
			splitPane<never>(h, system, {
				detail,
				list: {
					content: layout =>
						list<never>(system, {
							key: 'home',
							rows: [
								section<never>(system, 'profile', '', [profileRow(scheme)]),
								...Array.map(Record.toEntries(Array.groupBy(ProfileScreen.items, entry => entry.section)), group =>
									section<never>(
										system,
										group[0],
										group[0],
										Array.map(group[1], entry =>
											row<never>(system, {
												id: entry.id,
												name: entry.name,
												subtitle: Option.getOrUndefined(entry.caption),
												value: Option.getOrUndefined(entry.value)
											})
										)
									)
								)
							],
							// Beside the list, the person shown on open is the row selected.
							selection: {
								id: shownItem<string>({beside: layout.beside, chosen: screen.picked, opensOn: Option.some(PROFILE)}),
								select: screen.chosen
							}
						}),
					read: READY,
					title: 'Portfolio',
					toolbar: screen.toolbar
				},
				retry: screen.back,
				// A link the system refused plays the error haptic as its alert opens.
				writes: {count: screen.failures, feedback: 'error'}
			}),
			overlay(h, system, {
				sheet: Option.getOrUndefined(
					Option.map(screen.openProblem, problem =>
						failureAlert<Leaf<never>>({
							cause: problem.cause,
							dismiss: screen.dismissProblem,
							retry: screen.retryOpen,
							title: problem.title
						})
					)
				)
			})
		)
	})
}
