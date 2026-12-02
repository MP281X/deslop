import {Array, Boolean, Function, Predicate, Record, Schema, String, pipe} from 'effect'

import {Renderer} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {ReadStatus} from '@deslop/components/web'

import {ProfileScreen, SectionName, webIconPaths} from './screen.ts'

// The sections read in the same order on both platforms and from the web shortcuts.
export function profileSections<C>(draw: Readonly<Record<SectionName, () => C>>) {
	return Array.map(SectionName.literals, name => draw[name]())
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
		.class(
			'relative z-10 flex flex-col items-center overflow-hidden px-3 sm:px-6',
			Boolean.match(name === 'skills', {onFalse: Function.constant('pt-4 sm:pt-6'), onTrue: Function.constant('pt-3')}),
			bottomPadding
		)
		.children(body)
}

// A section of the column; its name stays for assistive technology, not on the card.
function SectionBody<M>(h: Html.H<M>, title: string, body: View.Input<M>) {
	return WebPanel(h, 'flex w-full max-w-3xl flex-col p-4 sm:p-6', h.h2.class('sr-only').children(title), body)
}

// The masthead is the first panel: role and place set the stage, the name is the one display statement.

export function ReadingSections<M>(h: Html.H<M>, stale: boolean) {
	return h.div.class('contents').children(
		profileSections({
			contact: () =>
				Section(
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
									...pipe(
										item.href,
										String.startsWith('/'),
										Boolean.match({
											onFalse: () => ({rel: 'noopener noreferrer', target: '_blank'}),
											onTrue: Function.constant({})
										})
									)
								})
								.class('hover:text-primary flex h-7 items-center gap-2 text-sm')
								.children(
									Icon(h, item.icon, 'text-primary size-4 shrink-0'),
									h.span.class('text-muted-foreground').children(item.label),
									h.span.class('ml-auto text-right text-xs break-all').children(item.value)
								)
						)
					),
					'pb-20'
				),
			education: () =>
				Section(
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
									h.span.class('text-muted-foreground font-mono text-xs tabular-nums').children(entry.period)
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
											h.span.class('text-muted-foreground ml-2 text-xs').children(lang.level)
										)
								)
							)
					])
				),
			experience: () =>
				Section(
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
														.children(
															pipe(
																[job.role, job.note, job.location],
																Array.filter(Predicate.isNotUndefined),
																Array.join(' · ')
															)
														)
												),
											h.p
												.class('text-muted-foreground font-mono text-xs tabular-nums sm:text-right')
												.children(job.period)
										),
									h.ul
										.class('flex flex-col gap-1')
										.children(
											Array.map(job.highlights, highlight =>
												h.li
													.key(highlight)
													.class('text-foreground/90 flex items-start gap-2 text-sm')
													.children(
														h.span
															.attr('aria-hidden', 'true')
															.class('bg-muted-foreground mt-2 size-1 shrink-0 rounded-full'),
														h.span.children(highlight)
													)
											)
										)
								)
						)
					)
				),
			profile: () =>
				Section(
					h,
					'profile',
					WebPanel(
						h,
						'flex w-full max-w-3xl flex-col gap-3 px-4 py-6 sm:mt-3 sm:px-6',
						h.h1
							.class('text-foreground text-4xl font-semibold tracking-tight sm:text-5xl')
							.children(ProfileScreen.name, ReadStatus(h, {props: {stale}})),
						h.p.class('text-primary text-sm').children(ProfileScreen.profile.title),
						h.p.class('text-foreground/90 text-base').children(ProfileScreen.summary),
						h.p.class('text-muted-foreground text-xs').children(ProfileScreen.profile.location)
					),
					'pb-0'
				),
			projects: () =>
				Section(
					h,
					'projects',
					SectionBody(
						h,
						'projects',
						Array.map(ProfileScreen.projects, project =>
							h.div
								.key(project.name)
								.class('flex flex-col gap-1 py-3')
								.children(
									h.div.class('flex items-center justify-between gap-3').children(
										h.h3
											.class('text-sm font-medium')
											.children(
												project.name,
												h.span.class('text-muted-foreground ml-2 font-normal').children(project.role)
											),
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
									h.p.class('text-muted-foreground text-xs').children(project.stack)
								)
						)
					)
				),
			skills: () =>
				Section(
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
		})
	)
}
