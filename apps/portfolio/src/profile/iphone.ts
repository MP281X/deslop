import {Array, Option, Record, Struct, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import type {SFSymbol} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction} from '@deslop/components/native/hero'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import type {ColumnOptions} from '@deslop/components/native/split'
import {splitPane} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY, shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {PortfolioScreen} from '#app'

import {ProfileScreen} from './shared.ts'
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

// The person's contacts, but the CV, which Print opens.
const CONTACTS = Array.filter(ProfileScreen.contactRows, contact => contact.href !== ProfileScreen.cvPath)

// The list's sections, each with its entries.
const SECTIONS = Record.toEntries(Array.groupBy(ProfileScreen.items, Struct.get('section')))

// Portfolio's one screen: the person, jobs, projects and skill areas in a list, each by its name, its role and, where it has one, its period, beside the one chosen, the person until another is. A detail names itself in its content, so its bar carries no title.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, theme => {
		const detail = pipe(
			screen.picked,
			Option.filter(id => id !== PROFILE),
			Option.map(id => Array.findFirst(ProfileScreen.items, item => item.id === id)),
			Option.match({
				onNone: () =>
					({
						// The person: who and where, the quick contacts, the summary, every contact with its address, the study and the languages.
						content: () =>
							list<never>(system, {
								key: PROFILE,
								rows: [
									head({
										actions: pipe(
											CONTACTS,
											Array.take(3),
											Array.map(contact =>
												glassAction<never>(
													system,
													{
														key: `hero:${contact.label}`,
														label: contact.label,
														symbol: SYMBOLS[contact.icon],
														tint: ACCENTS[theme.scheme]
													},
													el => screen.open(el, 'buttonPress', contact.label, contact.href)
												)
											)
										),
										line: ProfileScreen.profile.title,
										location: ProfileScreen.profile.location,
										name: ProfileScreen.name
									}),
									section<never>(system, 'about', '', [
										row<never>(system, theme, {id: 'summary', name: ProfileScreen.summary, wrap: true})
									]),
									// Every contact with its address in view, the whole row opening it; the glass buttons above are the quick way.
									section<never>(
										system,
										'contact',
										'Contact',
										Array.map(CONTACTS, contact =>
											linkRow<never>(
												system,
												theme,
												{
													id: contact.label,
													mark: LogoTile<never>(system, {
														scheme: theme.scheme,
														symbol: SYMBOLS[contact.icon],
														tint: iphonePalettes[theme.scheme].ink2
													}),
													name: contact.label,
													opens: 'outside',
													subtitle: contact.value
												},
												el => screen.open(el, 'buttonPress', contact.label, contact.href)
											)
										)
									),
									// A study is its degree, school, grade and years: all of it fits its row, so it opens nothing.
									section<never>(
										system,
										'education',
										'Education',
										Array.map(ProfileScreen.education, study =>
											row<never>(system, theme, {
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
											row<never>(system, theme, {id: entry.language, name: entry.language, value: entry.level})
										)
									)
								]
							}),
						read: READY,
						title: ''
					}) satisfies ColumnOptions<never>,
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
														theme,
														{
															id: 'link',
															mark: LogoTile<never>(system, {
																scheme: theme.scheme,
																symbol: SYMBOLS.github,
																tint: iphonePalettes[theme.scheme].ink2
															}),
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
		return h.view.style(frame(theme.scheme)).children(
			splitPane<never>(h, system, {
				detail,
				list: {
					content: layout =>
						list<never>(system, {
							key: 'home',
							rows: [
								section<never>(system, 'profile', '', [profileRow(theme.scheme)]),
								...Array.map(SECTIONS, group =>
									section<never>(
										system,
										group[0],
										group[0],
										Array.map(group[1], entry =>
											row<never>(system, theme, {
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
				presentation: overlay(h, system, {
					sheet: Option.getOrUndefined(
						Option.map(screen.openProblem, problem =>
							failureAlert({
								cause: problem.cause,
								dismiss: screen.dismissProblem,
								retry: screen.retryOpen,
								title: problem.title
							})
						)
					)
				}),
				retry: screen.back,
				// A link the system refused plays the error haptic as its alert opens.
				writes: {count: screen.failures, feedback: 'error'}
			})
		)
	})
}
