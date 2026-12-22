import {Array, Number, Option, Schema, String} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {overlay} from '@deslop/components/native'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {glassAction} from '@deslop/components/native/hero'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {anchoredPage} from '@deslop/components/native/page'
import type {Leaf} from '@deslop/components/native/pane'
import {MONO_LINE, chipFlow, turningChevron} from '@deslop/components/native/pane'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import type {PortfolioScreen} from '#app'

import {ProfileScreen, SECTION_TITLES} from './shared.ts'
import type {ReachMark} from './shared.ts'

// Portfolio's own accent, the web's primary in each appearance: it marks the current job alone.
const ACCENTS = {dark: '#fd7357', light: '#bd4630'} satisfies Record<Scheme, string>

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

// A name with its detail at the trailing edge, or under it at the accessibility text sizes, where both on one line would break inside words.
function sideBySide(theme: Theme, name: Leaf<never>, detail: Leaf<never>, modifiers: readonly Modifier[] = []) {
	if (theme.large) {
		return system
			.Column<never>()
			.prop('alignment', 'leading')
			.prop('modifiers', [...modifiers, FILL])
			.children(name, detail)
	}
	return system
		.Stack<never>()
		.prop('alignment', 'firstTextBaseline')
		.prop('spacing', 8)
		.prop('modifiers', modifiers)
		.children(name, system.Spacer<never>(), detail)
}

// An entry's first line: its name, and its years in mono, as the web sets periods.
function titleLine(theme: Theme, name: string, period: string) {
	return sideBySide(
		theme,
		text(name, [HEADLINE, Modifier.cases.layoutPriority.make({priority: 1})]),
		text(period, [MONO_LINE, SECONDARY])
	)
}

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

// The name over the page, as large as every app's first words, and under it how current the page is and how many look now, whose line keeps its room while there is nothing to say.
function nameLines(screen: PortfolioScreen) {
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({bottom: Option.some(12)})])
		.children(
			text(ProfileScreen.name, [
				Modifier.cases.font.make({textStyle: Option.some('largeTitle'), weight: Option.some('bold')}),
				Modifier.cases.accessibilityAddTraits.make({traits: ['isHeader']})
			]),
			text(String.isEmpty(screen.looking.line) ? ' ' : screen.looking.line, [
				SUBHEADLINE,
				SECONDARY,
				Modifier.cases.lineLimit.make({limit: 1})
			])
		)
}

// Portfolio's one screen, the same page folded and open: the name, who is looking, then the CV read straight down, with the account and Print in the Duo's sidebar. Every job's lines stand in view on a timeline, the current one marked in the accent.
export function Directory(h: PhoneHost, screen: PortfolioScreen) {
	return NativeTheme(h, theme => {
		const palette = iphonePalettes[theme.scheme]
		const lines: readonly Leaf<never>[] = [
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 0)
				.prop('modifiers', [FILL])
				.children(nameLines(screen), lookingRow(screen)),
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
								.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY, HIDDEN]),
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
				),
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
								titleLine(theme, job.company, job.period),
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
			}),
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
			),
			heading(SECTION_TITLES.skills),
			...Array.map(ProfileScreen.skills, (skill, index) =>
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [FILL, GUTTER, Modifier.cases.padding.make({top: Option.some(index === 0 ? 0 : 12)})])
					.children(text(skill.area, [HEADLINE]), text(skill.items, [SUBHEADLINE, SECONDARY, FILL]))
			),
			heading(SECTION_TITLES.education),
			...Array.map(ProfileScreen.education, study =>
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 2)
					.prop('modifiers', [FILL, GUTTER])
					.children(
						titleLine(theme, study.title, study.period),
						text(Array.join(study.details, ' · '), [SUBHEADLINE, SECONDARY, FILL])
					)
			),
			heading(SECTION_TITLES.languages),
			...Array.map(ProfileScreen.languages, language =>
				sideBySide(
					theme,
					text(language.language, [Modifier.cases.font.make({textStyle: Option.some('body')})]),
					text(language.level, [SUBHEADLINE, SECONDARY]),
					[FILL, GUTTER, Modifier.cases.padding.make({bottom: Option.some(4)})]
				)
			)
		]
		return h.view.style(frame(theme)).children(
			sidebarPage<never>(h, system, {
				accent: palette.ink,
				account: screen.accountSignOut,
				controls: screen.toolbar,
				// One page has nothing to move between.
				items: [],
				main: () =>
					anchoredPage<never>(h, system, {key: 'cv', lines, moved: screen.moved, place: `cv:${screen.place}`}),
				over:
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
				theme,
				// A link the system refused plays the error haptic as its alert opens.
				writes: {count: screen.failures, feedback: 'error'}
			})
		)
	})
}
