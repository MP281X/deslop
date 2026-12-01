import {Renderer} from '@effect/ui'
import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import type {Pressable} from '@effect/ui-native/kit'
import type {Html} from '@effect/ui/html'

import {Array, Boolean, Function, Predicate, Record, Schema, String, pipe} from 'effect'

import type {Layout, Measured} from '@deslop/components/native'
import type {NativeImage} from '@deslop/components/native/host'

import {Message} from '#app'

import {ProfileScreen, SectionName, nativeIcons, webIconPaths} from './screen.ts'
import type {NativeIconName} from './screen.ts'

const BORDER = '#262523'
const CORAL = '#fd7357'
// The web's 26px grid, drawn as far as the widest posture needs.
const CELL = 26
const GRID_LINES = 38

export const INK = '#e3e1db'
export const MUTED = '#a19e96'
export const MONO = 'Menlo'

export type NativeDrawing = {
	readonly image: typeof NativeImage
	readonly layout: typeof Layout
	readonly measured: typeof Measured
	readonly pressable: typeof Pressable
}

export type H = Native.H<Message>
export type Body = Native.NoTextInput<Message>
export type NativeChild = Exclude<Body, readonly unknown[]>

export const paperStyles = {
	// The web's foreground at 90% over the paper.
	body: {color: '#e3e1dbe6', fontSize: 14, lineHeight: 20},
	// The web's frosted panel: two-thirds paper over the grid.
	card: {backgroundColor: '#0d0c0ca8', borderColor: BORDER, borderWidth: 1, padding: 16},
	meta: {color: MUTED, fontFamily: MONO, fontSize: 12, lineHeight: 18}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

export function nativeLink(h: H, ui: NativeDrawing, label: string, message: Message, body: Body) {
	return ui
		.pressable(h, {onPress: message, props: {pressedStyle: {backgroundColor: BORDER}}})
		.on('accessibilityTap', message)
		.prop('accessible', true)
		.prop('accessibilityRole', 'link')
		.prop('accessibilityLabel', label)
		.style({justifyContent: 'center', minHeight: 44})
		.children(body)
}

export function BulletList(h: H, items: readonly string[]) {
	return h.view.style({gap: 4}).children(
		Array.map(items, item =>
			h.view
				.key(item)
				.style({alignItems: 'flex-start', flexDirection: 'row', gap: 8})
				.children(
					h.view.style({backgroundColor: MUTED, borderRadius: 2, height: 4, marginTop: 8, width: 4}),
					h.text.style({...paperStyles.body, flex: 1}).children(item)
				)
		)
	)
}

function PageGrid(h: H) {
	const line = {backgroundColor: '#ffffff', position: 'absolute'} as const
	return h.view
		.style({
			bottom: 0,
			left: 0,
			opacity: 0.04,
			overflow: 'hidden',
			pointerEvents: 'none',
			position: 'absolute',
			right: 0,
			top: 0
		})
		.children(
			Array.makeBy(GRID_LINES, column =>
				h.view.key(`column-${column}`).style({...line, bottom: 0, left: column * CELL, top: 0, width: 1})
			),
			Array.makeBy(GRID_LINES, row =>
				h.view.key(`row-${row}`).style({...line, height: 1, left: 0, right: 0, top: row * CELL})
			)
		)
}

export function Column(h: H, id: string, grid: boolean, ...body: Body[]) {
	return h.view
		.key(id)
		.style({backgroundColor: '#0d0c0c', flex: 1})
		.children(
			grid && PageGrid(h),
			h.scroll
				.prop('contentInsetAdjustmentBehavior', 'automatic')
				.style({flex: 1})
				.contentContainerStyle({paddingBottom: 32, paddingLeft: 16, paddingRight: 76, paddingTop: 20})
				.children(h.view.style({alignSelf: 'center', gap: 24, maxWidth: 768, width: '100%'}).children(...body))
		)
}
// The sections read in the same order on both platforms and from the web shortcuts.
function profileSections<Host, C>(host: Host, draw: Readonly<Record<SectionName, (host: Host) => C>>) {
	return Array.map(SectionName.literals, name => draw[name](host))
}

const profileStyles = {
	...paperStyles,
	aside: {color: MUTED, fontWeight: '400'},
	row: {gap: 4, paddingVertical: 12},
	title: {color: INK, fontSize: 14, fontWeight: '500', lineHeight: 20}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

function Glyph(ui: NativeDrawing, name: NativeIconName, color: string) {
	return ui
		.image<Message>()
		.style({height: 16, width: 16})
		.prop('resizeMode', 'contain')
		.prop('tintColor', color)
		.prop('source', [{height: 16, scale: 1, uri: nativeIcons[name], width: 16}])
}

// A folded Duo's column is under 480 wide: a row's date sits under its title there, beside it otherwise, as on the web.
function Rows(h: H, ui: NativeDrawing, view: (wide: boolean) => Body) {
	return ui.measured(h, {view: rows => rows.measure(h.view, 'layout').children(view(rows.width >= 480))})
}

function Split(h: H, wide: boolean, title: Body, date: string) {
	if (!wide) return h.view.style({gap: 2}).children(title, h.text.style(profileStyles.meta).children(date))
	return h.view
		.style({alignItems: 'baseline', flexDirection: 'row', gap: 16, justifyContent: 'space-between'})
		.children(
			h.view.style({flex: 1}).children(title),
			h.text.style({...profileStyles.meta, flexShrink: 0, textAlign: 'right'}).children(date)
		)
}

function Panel(h: H, ...body: Body[]) {
	return h.view.style(profileStyles.card).children(...body)
}

function ProfileHeading(h: H) {
	return h.view
		.style({...profileStyles.card, gap: 12, marginTop: 16, paddingVertical: 24})
		.children(
			h.text
				.prop('accessibilityRole', 'header')
				.style({color: INK, fontSize: 36, fontWeight: '600', letterSpacing: -1.2, lineHeight: 40})
				.children(ProfileScreen.name),
			h.text
				.style({...profileStyles.meta, color: CORAL, fontSize: 14, lineHeight: 20})
				.children(ProfileScreen.profile.title),
			h.text.style({...profileStyles.body, fontSize: 16, lineHeight: 24}).children(ProfileScreen.summary),
			h.text.style(profileStyles.meta).children(ProfileScreen.profile.location)
		)
}

function ProfileSkills(h: H, ui: NativeDrawing) {
	return Panel(
		h,
		Array.map(ProfileScreen.skills, skill =>
			h.view
				.key(skill.area)
				.style({...profileStyles.row, columnGap: 24, flexDirection: 'row', flexWrap: 'wrap'})
				.children(
					h.view
						.style({alignItems: 'center', flexDirection: 'row', gap: 8, width: 160})
						.children(
							Glyph(ui, skill.icon, CORAL),
							h.text.style({...profileStyles.title, flexShrink: 1}).children(skill.area)
						),
					h.text.style({...profileStyles.body, color: MUTED, flex: 1, flexBasis: 180}).children(skill.items)
				)
		)
	)
}

function ProfileExperience(h: H, ui: NativeDrawing) {
	return Rows(h, ui, wide =>
		Panel(
			h,
			Array.map(ProfileScreen.experience, job =>
				h.view
					.key(job.company)
					.style({...profileStyles.row, gap: 8})
					.children(
						Split(
							h,
							wide,
							h.text
								.style(profileStyles.title)
								.children(
									job.company,
									h.text
										.style(profileStyles.aside)
										.children(
											` ${pipe([job.role, job.note], Array.filter(Predicate.isNotUndefined), Array.join(' · '))}`
										)
								),
							pipe([job.period, job.location], Array.filter(Predicate.isNotUndefined), Array.join(' · '))
						),
						BulletList(h, job.highlights)
					)
			)
		)
	)
}

function ProfileProjects(h: H, ui: NativeDrawing) {
	return Panel(
		h,
		Array.map(ProfileScreen.projects, project =>
			h.view
				.key(project.name)
				.style({...profileStyles.row, gap: 4})
				.children(
					nativeLink(
						h,
						ui,
						`View ${project.name} on GitHub`,
						Message.OpenedLink({url: project.href}),
						h.view
							.style({alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between'})
							.children(
								h.text
									.style({...profileStyles.title, flex: 1})
									.children(project.name, h.text.style(profileStyles.aside).children(` ${project.role}`)),
								Glyph(ui, 'arrowUpRight', CORAL)
							)
					),
					h.text.style(profileStyles.body).children(project.description),
					h.text.style(profileStyles.meta).children(project.stack)
				)
		)
	)
}

function ProfileEducation(h: H, ui: NativeDrawing) {
	return Rows(h, ui, wide =>
		Panel(
			h,
			Array.map(ProfileScreen.education, entry =>
				h.view
					.key(entry.school)
					.style(profileStyles.row)
					.children(
						Split(
							h,
							wide,
							h.text
								.style(profileStyles.title)
								.children(
									entry.school,
									h.text.style(profileStyles.aside).children(` ${entry.degree} (${entry.grade})`)
								),
							entry.period
						)
					)
			),
			h.view.style({columnGap: 24, flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 12, rowGap: 4}).children(
				Array.map(ProfileScreen.languages, entry =>
					h.text
						.key(entry.language)
						.style(profileStyles.title)
						.children(
							entry.language,
							h.text.style({...profileStyles.meta, fontWeight: '400'}).children(` ${entry.level}`)
						)
				)
			)
		)
	)
}

function ProfileContacts(h: H, ui: NativeDrawing) {
	return Panel(
		h,
		Array.map(ProfileScreen.contactRows, item =>
			h.view
				.key(item.label)
				.children(
					nativeLink(
						h,
						ui,
						`${item.label}, ${item.value}`,
						Boolean.match(item.href === ProfileScreen.cvPath, {
							onFalse: () => Message.OpenedLink({url: item.href}),
							onTrue: () => Message.ShowCv()
						}),
						h.view
							.style({alignItems: 'center', flexDirection: 'row', gap: 8})
							.children(
								Glyph(ui, item.icon, CORAL),
								h.text.style({...profileStyles.body, color: MUTED}).children(item.label),
								h.text.style({...profileStyles.meta, flex: 1, textAlign: 'right'}).children(item.value)
							)
					)
				)
		)
	)
}

export function NativeProfile(h: H, ui: NativeDrawing) {
	return ui.layout(
		h,
		{
			content: Column(
				h,
				'profile',
				true,
				...profileSections<H, NativeChild>(h, {
					contact: host => ProfileContacts(host, ui),
					education: host => ProfileEducation(host, ui),
					experience: host => ProfileExperience(host, ui),
					profile: ProfileHeading,
					projects: host => ProfileProjects(host, ui),
					skills: host => ProfileSkills(host, ui)
				}),
				h.text.style(profileStyles.meta).children(`© 2026 ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`)
			),
			portfolio: true
		},
		'dark'
	)
}
export type IconName = typeof IconName.Type
const IconName = Schema.Literals(Record.keys(webIconPaths))

export function Icon<M>(h: Html.H<M>, name: IconName, className: string) {
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', class: className, fill: 'currentColor', viewBox: '0 0 256 256'})
		.children(h.el('path').attr('d', webIconPaths[name]))
}

export const sectionTargets = {
	contact: Renderer.ref<HTMLElement>('contact'),
	education: Renderer.ref<HTMLElement>('education'),
	experience: Renderer.ref<HTMLElement>('experience'),
	profile: Renderer.ref<HTMLElement>('profile'),
	projects: Renderer.ref<HTMLElement>('projects'),
	skills: Renderer.ref<HTMLElement>('skills')
}

// The page's content over the trail grid: one opaque column, rows split by hairlines; its words select like a document's.
function WebPanel<M>(h: Html.H<M>, className: string, ...body: View.Input<M>[]) {
	return h.div.class('panel-frosted border-border border select-text', className).children(...body)
}

function Section<M>(h: Html.H<M>, name: SectionName, body: View.Input<M>, bottomPadding = 'pb-4 sm:pb-6') {
	return h.section
		.ref(sectionTargets[name])
		.class('relative z-10 flex flex-col items-center overflow-hidden px-3 pt-4 sm:px-6 sm:pt-6', bottomPadding)
		.children(body)
}

// A section of the column; its name stays for assistive technology, not on the card.
function SectionBody<M>(h: Html.H<M>, title: string, body: View.Input<M>) {
	return WebPanel(h, 'flex w-full max-w-3xl flex-col p-4 sm:p-6', h.h2.class('sr-only').children(title), body)
}

// The masthead is the first panel: role and place set the stage, the name is the one display statement.
function ProfileSection<M>(h: Html.H<M>) {
	return Section(
		h,
		'profile',
		WebPanel(
			h,
			'mt-6 flex w-full max-w-3xl flex-col gap-3 px-4 py-6 sm:mt-14 sm:px-6',
			h.h1.class('text-foreground text-4xl font-semibold tracking-tight sm:text-5xl').children(ProfileScreen.name),
			h.p.class('text-primary font-mono text-sm').children(ProfileScreen.profile.title),
			h.p.class('text-foreground/90 text-base').children(ProfileScreen.summary),
			h.p.class('text-muted-foreground font-mono text-xs').children(ProfileScreen.profile.location)
		)
	)
}

function SkillsSection<M>(h: Html.H<M>) {
	return Section(
		h,
		'skills',
		SectionBody(
			h,
			'skills',
			Array.map(ProfileScreen.skills, skill =>
				h.div
					.key(skill.area)
					.class('flex flex-col gap-1 py-3 sm:flex-row sm:gap-6')
					.children(
						h.h3
							.class('flex w-40 shrink-0 items-center gap-2 text-sm font-medium sm:self-start')
							.children(Icon(h, skill.icon, 'text-primary size-4'), skill.area),
						h.p.class('text-muted-foreground text-sm').children(skill.items)
					)
			)
		)
	)
}

function ProjectRow<M>(
	h: Html.H<M>,
	project: {description: string; href: string; name: string; role: string; stack: string}
) {
	return h.div
		.key(project.name)
		.class('flex flex-col gap-1 py-3')
		.children(
			h.div.class('flex items-center justify-between gap-3').children(
				h.h3
					.class('text-sm font-medium')
					.children(project.name, h.span.class('text-muted-foreground ml-2 font-normal').children(project.role)),
				// The arrow keeps a 44px phone target without making its line taller than the title.
				h.a
					.attrs({
						'aria-label': `View ${project.name} on GitHub`,
						href: project.href,
						rel: 'noopener noreferrer',
						target: '_blank'
					})
					.class(
						'text-primary hover:text-primary/80 max-sm:relative max-sm:inline-flex max-sm:size-5 max-sm:items-center max-sm:justify-center max-sm:after:absolute max-sm:after:-inset-3'
					)
					.children(Icon(h, 'arrowUpRight', 'size-4'))
			),
			h.p.class('text-foreground/90 text-sm').children(project.description),
			h.p.class('text-muted-foreground font-mono text-xs').children(project.stack)
		)
}

function ExperienceSection<M>(h: Html.H<M>) {
	return Section(
		h,
		'experience',
		SectionBody(
			h,
			'experience',
			Array.map(ProfileScreen.experience, job =>
				h.div
					.key(job.company)
					.class('flex flex-col gap-2 py-3')
					.children(
						h.div
							.class('flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between')
							.children(
								h.h3
									.class('text-sm font-medium')
									.children(
										job.company,
										h.span
											.class('text-muted-foreground ml-2 font-normal')
											.children(job.role, Predicate.isNotUndefined(job.note) && ` · ${job.note}`)
									),
								h.p
									.class('text-muted-foreground font-mono text-xs sm:text-right')
									.children(pipe([job.period, job.location], Array.filter(Predicate.isNotUndefined), Array.join(' · ')))
							),
						h.ul
							.class('flex flex-col gap-1')
							.children(
								Array.map(job.highlights, highlight =>
									h.li
										.key(highlight)
										.class('text-foreground/90 flex items-start gap-2 text-sm')
										.children(
											h.span.attr('aria-hidden', 'true').class('bg-muted-foreground mt-2 size-1 shrink-0 rounded-full'),
											h.span.children(highlight)
										)
								)
							)
					)
			)
		)
	)
}

function EducationSection<M>(h: Html.H<M>) {
	return Section(
		h,
		'education',
		SectionBody(h, 'education and languages', [
			...Array.map(ProfileScreen.education, entry =>
				h.div
					.key(entry.school)
					.class('flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3')
					.children(
						h.h3
							.class('text-sm font-medium')
							.children(
								entry.school,
								h.span
									.class('text-muted-foreground ml-2 font-normal')
									.children(entry.degree, Predicate.isNotUndefined(entry.grade) && ` (${entry.grade})`)
							),
						h.span.class('text-muted-foreground font-mono text-xs').children(entry.period)
					)
			),
			h.div
				.class('flex flex-wrap gap-x-6 gap-y-1 py-3')
				.children(
					Array.map(ProfileScreen.languages, lang =>
						h.span
							.key(lang.language)
							.class('text-sm')
							.children(
								h.span.class('font-medium').children(lang.language),
								h.span.class('text-muted-foreground ml-2 font-mono text-xs').children(lang.level)
							)
					)
				)
		])
	)
}

function ContactSection<M>(h: Html.H<M>) {
	return Section(
		h,
		'contact',
		SectionBody(
			h,
			'contact',
			Array.map(ProfileScreen.contactRows, item =>
				h.a
					.key(item.label)
					.attrs({
						href: item.href,
						...Boolean.match(String.startsWith('/')(item.href), {
							onFalse: () => ({rel: 'noopener noreferrer', target: '_blank'}),
							onTrue: Function.constant({})
						})
					})
					.class('hover:text-primary flex h-7 items-center gap-2 text-sm')
					.children(
						Icon(h, item.icon, 'text-primary size-4 shrink-0'),
						h.span.class('text-muted-foreground').children(item.label),
						h.span.class('ml-auto text-right font-mono text-xs break-all').children(item.value)
					)
			)
		),
		'pb-20'
	)
}

function ProjectsSection<M>(h: Html.H<M>) {
	return Section(
		h,
		'projects',
		SectionBody(
			h,
			'projects',
			Array.map(ProfileScreen.projects, project => ProjectRow(h, project))
		)
	)
}

export function ReadingSections<M>(h: Html.H<M>) {
	return h.div
		.class('contents')
		.children(
			profileSections(h, {
				contact: ContactSection,
				education: EducationSection,
				experience: ExperienceSection,
				profile: ProfileSection,
				projects: ProjectsSection,
				skills: SkillsSection
			})
		)
}
