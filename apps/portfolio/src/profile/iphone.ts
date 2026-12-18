import {Array, Number, Option, Schema} from 'effect'

import {failureAlert} from '@deslop/components/components'
import type {SFSymbol} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction} from '@deslop/components/native/hero'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {anchoredPage, jumpBar} from '@deslop/components/native/page'
import type {Leaf} from '@deslop/components/native/pane'
import {MONO_LINE, linkRow, list, row, section} from '@deslop/components/native/pane'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {Part, PortfolioScreen} from '#app'

import {ProfileScreen, SECTIONS} from './shared.ts'
import type {IconName} from './view.ts'

// The jump bar's parts: folded, every part of the page; open, the CV's own, its rail holding the skills and contacts.
const JUMPS = {
	beside: ['experience', 'projects', 'education'],
	folded: ['experience', 'projects', 'skills', 'contact']
} as const satisfies Record<Pose, readonly Part[]>
const LABELS = {
	contact: 'Contact',
	education: 'Education',
	experience: 'Experience',
	projects: 'Projects',
	skills: 'Skills',
	top: 'Top'
} as const satisfies Record<Part, string>
// The part the jump bar marks for the part at the top: itself, else the last one before it that the bar names. Open, the skills and contacts stand in the rail and the page stands at the education instead, so the bar marks it.
const MARKED = {
	beside: {
		contact: 'education',
		education: 'education',
		experience: 'experience',
		projects: 'projects',
		skills: 'education',
		top: 'experience'
	},
	folded: {
		contact: 'contact',
		education: 'skills',
		experience: 'experience',
		projects: 'projects',
		skills: 'skills',
		top: 'experience'
	}
} as const satisfies Record<Pose, Record<Part, Part>>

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

// Portfolio's own accent, the web's primary in each appearance: it marks the current job alone.
const ACCENTS = {dark: '#fd7357', light: '#bd4630'} satisfies Record<Scheme, string>

// The person's contacts, but the CV, which Print opens.
const CONTACTS = Array.filter(ProfileScreen.contactRows, contact => contact.href !== ProfileScreen.cvPath)

const FILL = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const GUTTER = Modifier.cases.padding.make({leading: Option.some(16), trailing: Option.some(16)})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// The two ways the page stands: alone, folded, or beside the rail, open.
export type Pose = typeof Pose.Type
export const Pose = Schema.Literals(['beside', 'folded'])

// What stands at a timeline line's leading edge: the current job's mark, a past job's, or neither.
export type Mark = typeof Mark.Type
export const Mark = Schema.Literals(['current', 'none', 'past'])

// A job's line on the timeline: its mark, or the rule running down to the next job, beside the line.
function timeline(options: {
	readonly line: Leaf<never>
	readonly mark: Mark
	readonly rule: boolean
	readonly scheme: Scheme
}) {
	return system
		.Stack<never>()
		.prop('alignment', 'top')
		.prop('spacing', 12)
		.prop('modifiers', [FILL, GUTTER])
		.children(
			system
				.Column<never>()
				.prop('spacing', 4)
				.prop('modifiers', [HIDDEN, Modifier.cases.frame.make({width: Option.some(12)})])
				.children(
					options.mark !== 'none' &&
						system
							.Image<never>()
							.prop('systemName', 'square.fill')
							.prop('modifiers', [
								Modifier.cases.font.make({textStyle: Option.some('caption2'), weight: Option.some('bold')}),
								Modifier.cases.foregroundStyle.make({
									style: options.mark === 'current' ? ACCENTS[options.scheme] : iphonePalettes[options.scheme].ink3
								}),
								Modifier.cases.padding.make({top: Option.some(5)})
							]),
					options.rule &&
						system
							.Spacer<never>()
							.prop('modifiers', [
								Modifier.cases.frame.make({width: Option.some(1)}),
								Modifier.cases.frame.make({maxHeight: Option.some(Infinity)}),
								Modifier.cases.background.make({style: iphonePalettes[options.scheme].hairline})
							])
				),
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 4)
				.prop('modifiers', [FILL, Modifier.cases.fixedSize.make({horizontal: false, vertical: Option.some(true)})])
				.children(options.line)
		)
}

function text(value: string, modifiers: readonly Modifier[]) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

const SUBHEADLINE = Modifier.cases.font.make({textStyle: Option.some('subheadline')})
const HEADLINE = Modifier.cases.font.make({textStyle: Option.some('headline')})

// A part's heading, as the web heads its sections: secondary footnote semibold over the part.
function heading(title: string) {
	return text(title, [
		Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')}),
		SECONDARY,
		Modifier.cases.accessibilityAddTraits.make({traits: ['isHeader']}),
		Modifier.cases.padding.make({bottom: Option.some(8), leading: Option.some(16), top: Option.some(28)})
	])
}

// An entry's first line: its name, and its years in mono at the trailing edge, as the web sets periods.
function titleLine(name: string, period: string) {
	return system
		.Stack<never>()
		.prop('alignment', 'firstTextBaseline')
		.prop('spacing', 8)
		.children(
			text(name, [HEADLINE, Modifier.cases.layoutPriority.make({priority: 1})]),
			system.Spacer<never>(),
			text(period, [MONO_LINE, SECONDARY])
		)
}

// Room under a page's last part for the jump bar floating over it.
const FOOT = system.Spacer<never>().prop('modifiers', [Modifier.cases.frame.make({height: Option.some(88)})])

// A contact as a row: its mark, its name over its address, the whole row opening it outside the app.
function contactRow(
	screen: PortfolioScreen,
	theme: Theme,
	contact: {readonly href: string; readonly icon: IconName; readonly label: string; readonly value: string}
) {
	return linkRow<never>(
		system,
		theme,
		{
			id: `${contact.label}:${contact.href}`,
			mark: LogoTile<never>(system, {
				scheme: theme.scheme,
				symbol: SYMBOLS[contact.icon],
				tint: iphonePalettes[theme.scheme].ink2
			}),
			name: contact.label,
			opens: 'outside',
			subtitle: contact.value,
			subtitleMono: true
		},
		el => screen.open(el, 'buttonPress', contact.label, contact.href)
	)
}

// Portfolio's one screen: the CV as one page under the person's name, read straight down, Print in the bar. Every job's lines stand in view on a timeline, the current one marked in the accent. Folded, a glass jump bar at the thumb reaches each part; open, the contacts and skills stand in a rail beside the CV.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, theme => {
		const palette = iphonePalettes[theme.scheme]
		return h.view.style(frame(theme)).children(
			splitPane<never>(h, system, {
				// Folded, the CV alone; open, the rail of contacts and skills beside it.
				compactDetail: true,
				detail: {
					content: layout => {
						const pose: Pose = layout.beside ? 'beside' : 'folded'
						const parts: readonly {readonly id: Part; readonly lines: readonly Leaf<never>[]}[] = [
							{
								id: 'top',
								lines: [
									system
										.Column<never>()
										.prop('alignment', 'leading')
										.prop('spacing', 10)
										.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({top: Option.some(4)})])
										.children(
											text(ProfileScreen.summary, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
											system
												.Stack<never>()
												.prop('spacing', 4)
												.prop('modifiers', [
													// The place alone: combining would read the pin's symbol name too.
													Modifier.cases.accessibilityElement.make({children: 'ignore'}),
													Modifier.cases.accessibilityLabel.make({label: ProfileScreen.profile.location})
												])
												.children(
													system
														.Image<never>()
														.prop('systemName', 'mappin.and.ellipse')
														.prop('modifiers', [
															Modifier.cases.font.make({textStyle: Option.some('footnote')}),
															SECONDARY,
															HIDDEN
														]),
													text(ProfileScreen.profile.location, [
														Modifier.cases.font.make({textStyle: Option.some('footnote')}),
														SECONDARY
													])
												),
											system
												.Stack<never>()
												.prop('spacing', 8)
												// Three capsules share the width: past the largest standard text size their labels scale down rather than push the page sideways.
												.prop('modifiers', [
													Modifier.cases.padding.make({top: Option.some(2)}),
													Modifier.cases.dynamicTypeSize.make({max: 'xxxLarge'}),
													Modifier.cases.minimumScaleFactor.make({factor: 0.7}),
													Modifier.cases.lineLimit.make({limit: 1})
												])
												.children(
													Array.map(ProfileScreen.quickContacts, contact =>
														glassAction<never>(
															system,
															{
																key: `quick:${contact.label}`,
																label: contact.label,
																symbol: SYMBOLS[contact.icon],
																tint: palette.ink
															},
															el => screen.open(el, 'buttonPress', contact.label, contact.href)
														)
													)
												)
										)
								]
							},
							{
								id: 'experience',
								lines: [
									heading('Experience'),
									...Array.flatMap(ProfileScreen.experience, (job, index) => {
										const rule = index !== Number.decrement(ProfileScreen.experience.length)
										const end = Number.decrement(job.highlights.length)
										return [
											timeline({
												line: system
													.Column<never>()
													.prop('alignment', 'leading')
													.prop('spacing', 4)
													.prop('modifiers', [FILL])
													.children(
														titleLine(job.company, job.period),
														text(Array.join(job.details, ' · '), [SUBHEADLINE, SECONDARY])
													),
												mark: index === 0 ? 'current' : 'past',
												rule,
												scheme: theme.scheme
											}),
											...Array.map(job.highlights, (line, at) =>
												timeline({
													line: system
														.Stack<never>()
														.prop('alignment', 'firstTextBaseline')
														.prop('spacing', 8)
														.prop('modifiers', [
															Modifier.cases.padding.make({
																bottom: Option.some(at === end && rule ? 20 : 0),
																top: Option.some(at === 0 ? 8 : 4)
															})
														])
														.children(text('–', [SUBHEADLINE, SECONDARY, HIDDEN]), text(line, [SUBHEADLINE, FILL])),
													mark: 'none',
													rule,
													scheme: theme.scheme
												})
											)
										]
									})
								]
							},
							{
								id: 'projects',
								lines: [
									heading('Projects'),
									...Array.map(ProfileScreen.projects, (project, index) =>
										system
											.Column<never>()
											.prop('alignment', 'leading')
											.prop('spacing', 4)
											.prop('modifiers', [
												FILL,
												GUTTER,
												Modifier.cases.padding.make({top: Option.some(index === 0 ? 0 : 16)})
											])
											.children(
												text(project.name, [HEADLINE]),
												text(project.role, [MONO_LINE, SECONDARY]),
												text(project.description, [SUBHEADLINE, FILL]),
												text(project.stack, [MONO_LINE, SECONDARY]),
												screen.open(
													system
														.Button<never>()
														.key(`source:${project.name}`)
														.prop('label', 'Source on GitHub')
														.prop('systemImage', 'arrow.up.right')
														.prop('modifiers', [
															Modifier.cases.font.make({
																textStyle: Option.some('subheadline'),
																weight: Option.some('medium')
															}),
															Modifier.cases.buttonStyle.make({style: 'plain'}),
															Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
															Modifier.cases.padding.make({top: Option.some(2)})
														]),
													'buttonPress',
													`${project.name} source`,
													project.href
												)
											)
									)
								]
							},
							...(layout.beside
								? []
								: [
										{
											id: 'skills' as const,
											lines: [
												heading('Skills'),
												...Array.map(ProfileScreen.skills, (skill, index) =>
													system
														.Column<never>()
														.prop('alignment', 'leading')
														.prop('spacing', 2)
														.prop('modifiers', [
															FILL,
															GUTTER,
															Modifier.cases.padding.make({top: Option.some(index === 0 ? 0 : 12)})
														])
														.children(text(skill.area, [HEADLINE]), text(skill.items, [SUBHEADLINE, SECONDARY, FILL]))
												)
											]
										}
									]),
							{
								id: 'education',
								lines: [
									heading('Education'),
									...Array.map(ProfileScreen.education, study =>
										system
											.Column<never>()
											.prop('alignment', 'leading')
											.prop('spacing', 2)
											.prop('modifiers', [FILL, GUTTER])
											.children(
												titleLine(study.title, study.period),
												text(Array.join(study.details, ' · '), [SUBHEADLINE, SECONDARY, FILL])
											)
									),
									heading('Languages'),
									...Array.map(ProfileScreen.languages, language =>
										system
											.Stack<never>()
											.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({bottom: Option.some(4)})])
											.children(
												text(language.language, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
												system.Spacer<never>(),
												text(language.level, [SUBHEADLINE, SECONDARY])
											)
									),
									...(layout.beside ? [FOOT] : [])
								]
							},
							...(layout.beside
								? []
								: [
										{
											id: 'contact' as const,
											lines: [
												heading('Contact'),
												...Array.map(CONTACTS, found =>
													system
														.Column<never>()
														.prop('modifiers', [
															FILL,
															GUTTER,
															Modifier.cases.padding.make({bottom: Option.some(6), top: Option.some(6)})
														])
														.children(contactRow(screen, theme, found))
												),
												FOOT
											]
										}
									])
						]
						// Open, the skills and contacts stand in the rail, so a page left on them opens at the education that follows the projects.
						const place = Array.some(parts, part => part.id === screen.place.part)
							? screen.place
							: {line: 0, part: 'education' as const}
						// The jump bar floats over the page rather than in a bar of its own: a bar's safe area rebuilds the page's scroll view when a fold is reversed mid-gesture, losing its line.
						return system
							.Overlay<never>()
							.prop('alignment', 'bottom')
							.children(
								anchoredPage<never>(h, system, {
									// A fold rebuilds the page, which opens again at its line.
									key: `cv:${pose}`,
									moved: screen.moved,
									parts,
									place: `${place.part}:${place.line}`
								}),
								jumpBar<never, Part>(system, {
									choose: screen.jump,
									parts: Array.map(JUMPS[pose], part => ({id: part, label: LABELS[part]})),
									selected: MARKED[pose][screen.place.part]
								})
							)
					},
					read: READY,
					subtitle: ProfileScreen.profile.title,
					title: ProfileScreen.name,
					toolbar: screen.toolbar
				},
				list: {
					content: () =>
						list<never>(system, {
							key: 'rail',
							rows: [
								section<never>(
									system,
									'contact',
									'Contact',
									Array.map(CONTACTS, found => contactRow(screen, theme, found))
								),
								section<never>(
									system,
									'skills',
									'Skills',
									Array.map(ProfileScreen.skills, skill =>
										row<never>(system, theme, {id: skill.area, name: skill.area, subtitle: skill.items, wrap: true})
									)
								)
							]
						}),
					read: READY,
					// The rail's sections name themselves, and the CV beside it carries the name as its large title.
					title: ''
				},
				listWidth: 260,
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
				// Portfolio's one section still has its Menu, so the bar stands where every app's does; nobody signs in to it.
				sections: sectionsOf(SECTIONS, {choose: screen.toolbar.choose, selected: 'cv'}),
				// A link the system refused plays the error haptic as its alert opens.
				writes: {count: screen.failures, feedback: 'error'}
			})
		)
	})
}
