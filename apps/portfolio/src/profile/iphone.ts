import {Array, Function, HashSet, Option, Record, Struct} from 'effect'

import {failureAlert} from '@deslop/components/components'
import type {SFSymbol} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction} from '@deslop/components/native/hero'
import {linkRow, list, row, section} from '@deslop/components/native/pane'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {PortfolioScreen} from '#app'

import {ProfileScreen} from './shared.ts'
import type {IconName} from './view.ts'

import {ACCENTS, entry, intro, prose} from '#cells/iphone.ts'

const SYMBOLS = {
	arrowUpRight: 'arrow.up.right',
	caretDown: 'chevron.down',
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

// The person's contacts, but the CV, which Print opens.
const CONTACTS = Array.filter(ProfileScreen.contactRows, contact => contact.href !== ProfileScreen.cvPath)

// The jobs, projects and skill areas, each in its group.
const SECTIONS = Record.toEntries(Array.groupBy(ProfileScreen.items, Struct.get('section')))

// A contact or a project's source as a row: its mark, its name over its address, the whole row opening it outside the app.
function link(
	screen: PortfolioScreen,
	theme: Theme,
	options: {readonly href: string; readonly icon: IconName; readonly label: string; readonly value: string}
) {
	return linkRow<never>(
		system,
		theme,
		{
			id: `${options.label}:${options.href}`,
			mark: LogoTile<never>(system, {
				scheme: theme.scheme,
				symbol: SYMBOLS[options.icon],
				tint: iphonePalettes[theme.scheme].ink2
			}),
			name: options.label,
			opens: 'outside',
			subtitle: options.value
		},
		el => screen.open(el, 'buttonPress', options.label, options.href)
	)
}

// A job or project, and what it holds while open: its period, text and source; a skill area's one line fits its row.
function itemRow(
	screen: PortfolioScreen,
	theme: Theme,
	item: Parameters<typeof prose>[0] & {
		readonly caption: Option.Option<string>
		readonly id: string
		readonly link: Option.Option<{readonly href: string; readonly label: string; readonly value: string}>
		readonly name: string
		readonly opens: boolean
	}
) {
	if (!item.opens) {
		return row<never>(system, theme, {
			id: item.id,
			name: item.name,
			subtitle: Option.getOrUndefined(item.caption),
			wrap: true
		})
	}
	const disclosure = entry(
		{
			id: item.id,
			line: Option.getOrElse(item.caption, Function.constant('')),
			name: item.name,
			open: HashSet.has(screen.opened, item.id)
		},
		[
			prose(item).key(`${item.id}:text`),
			...Option.toArray(Option.map(item.link, found => link(screen, theme, {...found, icon: 'github'})))
		]
	)
	return screen.toggle(disclosure, 'isExpandedChange', item.id)
}

// Portfolio's one screen: the person's name, large, over their role, then one grouped list: the summary and quick contacts, each job and project opening in place, the skill areas, the study, the languages and every contact. Print, in the bar beside the name, prints the CV.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, theme => {
		const profile = {
			content: () =>
				list<never>(system, {
					key: 'profile',
					rows: [
						intro({
							actions: Array.map(ProfileScreen.quickContacts, contact =>
								glassAction<never>(
									system,
									{
										key: `quick:${contact.label}`,
										label: contact.label,
										symbol: SYMBOLS[contact.icon],
										tint: ACCENTS[theme.scheme]
									},
									el => screen.open(el, 'buttonPress', contact.label, contact.href)
								)
							),
							location: ProfileScreen.profile.location,
							summary: ProfileScreen.summary
						}),
						...Array.map(SECTIONS, group =>
							section<never>(
								system,
								group[0],
								group[0],
								Array.map(group[1], item => itemRow(screen, theme, item))
							)
						),
						// A study is its degree, school, grade and years: all of it fits its row.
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
							Array.map(ProfileScreen.languages, language =>
								row<never>(system, theme, {id: language.language, name: language.language, value: language.level})
							)
						),
						// Every contact with its address in view, the whole row opening it; the glass buttons above are the quick way.
						section<never>(
							system,
							'contact',
							'Contact',
							Array.map(CONTACTS, contact => link(screen, theme, contact))
						)
					]
				}),
			read: READY,
			subtitle: ProfileScreen.profile.title,
			title: ProfileScreen.name,
			toolbar: screen.toolbar
		}
		return h.view.style(frame(theme.scheme)).children(
			splitPane<never>(h, system, {
				// One column at every width: the profile reads straight down, and nothing opens beside it.
				detail: profile,
				list: profile,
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
				// The profile ships inside the app, so nothing it reads can fail and ask to be tried again.
				retry: screen.retryOpen,
				single: true,
				// A link the system refused plays the error haptic as its alert opens.
				writes: {count: screen.failures, feedback: 'error'}
			})
		)
	})
}
