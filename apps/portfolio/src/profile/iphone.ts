import {Array, Function, Number, Option, Schema, String} from 'effect'

import {Component, UiSchema} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction} from '@deslop/components/native/hero'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {anchoredPage, jumpBar} from '@deslop/components/native/page'
import type {Leaf} from '@deslop/components/native/pane'
import {MONO_LINE, chipFlow, turningChevron} from '@deslop/components/native/pane'
import {sectionsOf, splitPane} from '@deslop/components/native/split'
import type {ColumnOptions} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {Part, PortfolioScreen} from '#app'

import {ProfileScreen, SECTION_TITLES, SECTIONS} from './shared.ts'
import type {ReachMark} from './shared.ts'

// Portfolio's own accent, the web's primary in each appearance: it marks the current job alone.
const ACCENTS = {dark: '#fd7357', light: '#bd4630'} satisfies Record<Scheme, string>

// The jump bar's parts, the same in both poses, so a fold neither moves the page nor changes the bar.
const JUMPS = ['experience', 'projects', 'skills', 'education'] as const satisfies readonly Part[]

// The part the jump bar marks for the part at the top: itself, else the first, which the top leads into.
const MARKED = {
	education: 'education',
	experience: 'experience',
	projects: 'projects',
	skills: 'skills',
	top: 'experience'
} as const satisfies Record<Part, Part>

// GitHub has no SF Symbol, so the iPhone names its code with brackets where the web draws GitHub's mark.
function sfSymbol(symbol: ReachMark) {
	return symbol === 'github' ? 'chevron.left.forwardslash.chevron.right' : symbol
}

const FILL = Modifier.cases.frame.make({alignment: Option.some('leading'), maxWidth: Option.some(Infinity)})
const GUTTER = Modifier.cases.padding.make({leading: Option.some(16), trailing: Option.some(16)})
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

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

// Breathing room above the floating jump bar once its actual height is measured.
const JUMP_BAR_GAP = 12

export type JumpBarMessage = typeof JumpBarMessage.Type
export const JumpBarMessage = UiSchema.TaggedEnum({Measured: {height: Schema.Finite}})

// Measures the floating jump bar's rendered height so the last section clears it cleanly without a hardcoded guess or remounting the scroll view.
const JumpBarClearance = Component.define({
	message: JumpBarMessage,
	model: Schema.Finite,
	name: 'PortfolioJumpBarClearance',
	restore: false
}).make({
	init: Function.constant(0),
	parts: (p, height) => ({
		clearance: height > 0 ? height + JUMP_BAR_GAP : 0,
		measure: p.part((el, event: string) =>
			el.on(event, (payload: unknown) =>
				Option.getOrUndefined(
					Option.map(
						Schema.decodeUnknownOption(Schema.Struct({onGeometryChange: Schema.Struct({height: Schema.Finite})}))(
							payload
						),
						found => JumpBarMessage.Measured({height: Math.ceil(found.onGeometryChange.height)})
					)
				)
			)
		)
	}),
	update: {Measured: ($, event) => (event.height > 0 && event.height !== $.model ? $.set(event.height) : $.model)}
})

// Who is looking now, the first thing on the page and always there, so nothing under it moves when someone comes or goes: the count over their names, a tap opening each name and where they are, a second closing them. Signed out, a tap signs the owner in; unreachable, it reads again.
function lookingRow(screen: PortfolioScreen) {
	const toggles = screen.looking.tap === 'toggle'
	const lines = system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [FILL])
		.children(
			text(screen.looking.title, [HEADLINE]),
			// The line keeps its height while it has nothing to say.
			text(String.isEmpty(screen.looking.subtitle) ? ' ' : screen.looking.subtitle, [SUBHEADLINE, SECONDARY])
		)
	const row = system
		.Stack<never>()
		.prop('alignment', 'center')
		.prop('spacing', 8)
		.prop('modifiers', [FILL, Modifier.cases.contentShape.make({shape: 'rectangle'})])
		.children(lines, toggles && turningChevron<never>(system, {expanded: screen.looking.open, modifiers: [HIDDEN]}))
	const turn = screen.looking.open ? 'Collapse' : 'Expand'
	const spoken = Array.join([screen.looking.title, screen.looking.subtitle, ...(toggles ? [turn] : [])], ', ')
	const head =
		screen.looking.tap === 'none'
			? row
			: system
					.Button<never>()
					.key('looking')
					.prop('modifiers', [
						Modifier.cases.buttonStyle.make({style: 'plain'}),
						Modifier.cases.accessibilityLabel.make({label: spoken})
					])
					.children(row)
	const pressed = {
		none: head,
		retry: screen.retry(head, 'buttonPress'),
		signIn: screen.authenticate(head, 'buttonPress'),
		toggle: screen.toggleLooking(head, 'buttonPress')
	}[screen.looking.tap]
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 6)
		.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({bottom: Option.some(12), top: Option.some(4)})])
		.children(
			pressed,
			...(toggles && screen.looking.open
				? Array.map(screen.looking.people, person =>
						system
							.Stack<never>()
							.key(`looking:${person.id}`)
							.prop('alignment', 'firstTextBaseline')
							.prop('spacing', 8)
							.prop('modifiers', [FILL])
							.children(
								text(person.name, [MONO_LINE, Modifier.cases.layoutPriority.make({priority: 1})]),
								system.Spacer<never>(),
								text(person.where, [SUBHEADLINE, SECONDARY])
							)
					)
				: [])
		)
}

// Portfolio's one screen, the same page folded and open: who is looking, then the CV read straight down, Print in the bar. The line under the name says how current it is and how many look now. Every job's lines stand in view on a timeline, the current one marked in the accent; a glass jump bar at the thumb reaches each part.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, theme => {
		const palette = iphonePalettes[theme.scheme]
		const parts: readonly {readonly id: Part; readonly lines: readonly Leaf<never>[]}[] = [
			{
				id: 'top',
				lines: [
					lookingRow(screen),
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 10)
						.prop('modifiers', [FILL, GUTTER])
						.children(
							text(ProfileScreen.profile.title, [
								Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')}),
								Modifier.cases.foregroundStyle.make({style: ACCENTS[theme.scheme]})
							]),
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
							// Flow layout keeps all three capsules on one row where width allows and wraps cleanly on narrow widths without squishing.
							chipFlow<never>(
								Array.map(ProfileScreen.reach, contact =>
									glassAction<never>(
										system,
										{
											key: `reach:${contact.label}`,
											label: contact.label,
											symbol: sfSymbol(contact.symbol),
											tint: palette.ink
										},
										el => screen.open(el, 'buttonPress', contact.label, contact.href)
									)
								)
							).prop('modifiers', [Modifier.cases.padding.make({top: Option.some(2)})])
						)
				]
			},
			{
				id: 'experience',
				lines: [
					heading(SECTION_TITLES.experience),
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
					heading(SECTION_TITLES.projects),
					...Array.map(ProfileScreen.projects, (project, index) =>
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 4)
							.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({top: Option.some(index === 0 ? 0 : 16)})])
							.children(
								text(project.name, [HEADLINE]),
								text(project.role, [MONO_LINE, SECONDARY]),
								text(project.description, [SUBHEADLINE, FILL]),
								text(project.stack, [MONO_LINE, SECONDARY]),
								screen.open(
									system
										.Button<never>()
										.key(`source:${project.name}`)
										.prop('label', ProfileScreen.sourceLabel)
										.prop('systemImage', 'arrow.up.right')
										.prop('modifiers', [
											Modifier.cases.font.make({textStyle: Option.some('subheadline'), weight: Option.some('medium')}),
											Modifier.cases.buttonStyle.make({style: 'plain'}),
											Modifier.cases.foregroundStyle.make({style: {hierarchical: 'primary'}}),
											Modifier.cases.accessibilityLabel.make({label: `${ProfileScreen.sourceLabel}: ${project.name}`}),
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
			{
				id: 'skills',
				lines: [
					heading(SECTION_TITLES.skills),
					...Array.map(ProfileScreen.skills, (skill, index) =>
						system
							.Column<never>()
							.prop('alignment', 'leading')
							.prop('spacing', 2)
							.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({top: Option.some(index === 0 ? 0 : 12)})])
							.children(text(skill.area, [HEADLINE]), text(skill.items, [SUBHEADLINE, SECONDARY, FILL]))
					)
				]
			},
			{
				id: 'education',
				lines: [
					heading(SECTION_TITLES.education),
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
					heading(SECTION_TITLES.languages),
					...Array.map(ProfileScreen.languages, language =>
						system
							.Stack<never>()
							.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({bottom: Option.some(4)})])
							.children(
								text(language.language, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
								system.Spacer<never>(),
								text(language.level, [SUBHEADLINE, SECONDARY])
							)
					)
				]
			}
		]
		const page = {
			content: () =>
				// The jump bar floats over the page rather than in a bar of its own: a bar's safe area rebuilds the page's scroll view when a fold is reversed mid-gesture, losing its line.
				JumpBarClearance(h, {
					key: 'jump-clearance',
					view: footer =>
						system
							.Overlay<never>()
							.prop('alignment', 'bottom')
							.children(
								anchoredPage<never>(h, system, {
									// The same page in both poses: a fold keeps it and its line.
									key: 'cv',
									moved: screen.moved,
									parts: Array.map(parts, part =>
										part.id === 'education'
											? {
													...part,
													lines: [
														...part.lines,
														system
															.Spacer<never>()
															.prop('modifiers', [Modifier.cases.frame.make({height: Option.some(footer.clearance)})])
													]
												}
											: part
									),
									place: `${screen.place.part}:${screen.place.line}`
								}),
								footer.measure(
									system
										.Stack<never>()
										.prop('modifiers', [Modifier.cases.onGeometryChange.make({})])
										.children(
											jumpBar<never, Part>(system, {
												choose: screen.jump,
												parts: Array.map(JUMPS, part => ({id: part, label: SECTION_TITLES[part]})),
												selected: MARKED[screen.place.part]
											})
										),
									'globalEvent'
								)
							)
				}),
			read: READY,
			subtitle: screen.looking.line,
			// Who is looking lands after the page shows, so its line is held from the first frame.
			subtitled: true,
			title: ProfileScreen.name,
			toolbar: screen.toolbar
		} satisfies ColumnOptions<never>
		return h.view.style(frame(theme)).children(
			splitPane<never>(h, system, {
				account: screen.accountSignOut,
				// Nothing opens beside the page: it fills the window in both poses.
				detail: {content: () => system.Spacer<never>(), read: READY, title: ProfileScreen.name},
				list: page,
				presentation:
					overlay(h, system, {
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
					}) ?? accountAlert<never>(system, screen.accountSignOut),
				// The profile ships inside the app, so nothing it reads can fail and ask to be tried again; who is looking reads again from its own row.
				retry: screen.retryOpen,
				// Portfolio's one section draws no tab bar or menu; who is looking stays in the row at the top of the page.
				sections: sectionsOf(SECTIONS, {
					choose: screen.toolbar.choose,
					line: () => ({figure: Option.none(), summary: screen.looking.summary}),
					selected: 'cv'
				}),
				single: true,
				// A link the system refused plays the error haptic as its alert opens.
				writes: {count: screen.failures, feedback: 'error'}
			})
		)
	})
}
