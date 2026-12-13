import {Array, Record, Schema, String} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {ReadStatus} from '@deslop/components/web/status'

import {ProfileScreen, SectionName} from './shared.ts'

const WEB_ICON_PATHS = {
	arrowUpRight:
		'M200,64V168a8,8,0,0,1-16,0V83.31L69.66,197.66a8,8,0,0,1-11.32-11.32L172.69,72H88a8,8,0,0,1,0-16H192A8,8,0,0,1,200,64Z',
	cursor:
		'M168,132.69,214.08,115l.33-.13A16,16,0,0,0,213,85.07L52.92,32.8A15.95,15.95,0,0,0,32.8,52.92L85.07,213a15.82,15.82,0,0,0,14.41,11l.78,0a15.84,15.84,0,0,0,14.61-9.59l.13-.33L132.69,168,184,219.31a16,16,0,0,0,22.63,0l12.68-12.68a16,16,0,0,0,0-22.63ZM195.31,208,144,156.69a16,16,0,0,0-26,4.93c0,.11-.09.22-.13.32l-17.65,46L48,48l159.85,52.2-45.95,17.64-.32.13a16,16,0,0,0-4.93,26h0L208,195.31Z',
	envelope:
		'M224,48H32a8,8,0,0,0-8,8V192a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A8,8,0,0,0,224,48Zm-96,85.15L52.57,64H203.43ZM98.71,128,40,181.81V74.19Zm11.84,10.85,12,11.05a8,8,0,0,0,10.82,0l12-11.05,58,53.15H52.57ZM157.29,128,216,74.18V181.82Z',
	fileText:
		'M213.66,82.34l-56-56A8,8,0,0,0,152,24H56A16,16,0,0,0,40,40V216a16,16,0,0,0,16,16H200a16,16,0,0,0,16-16V88A8,8,0,0,0,213.66,82.34ZM160,51.31,188.69,80H160ZM200,216H56V40h88V88a8,8,0,0,0,8,8h48V216Zm-32-80a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,136Zm0,32a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,168Z',
	github:
		'M208.31,75.68A59.78,59.78,0,0,0,202.93,28,8,8,0,0,0,196,24a59.75,59.75,0,0,0-48,24H124A59.75,59.75,0,0,0,76,24a8,8,0,0,0-6.93,4,59.78,59.78,0,0,0-5.38,47.68A58.14,58.14,0,0,0,56,104v8a56.06,56.06,0,0,0,48.44,55.47A39.8,39.8,0,0,0,96,192v8H72a24,24,0,0,1-24-24A40,40,0,0,0,8,136a8,8,0,0,0,0,16,24,24,0,0,1,24,24,40,40,0,0,0,40,40H96v16a8,8,0,0,0,16,0V192a24,24,0,0,1,48,0v40a8,8,0,0,0,16,0V192a39.8,39.8,0,0,0-8.44-24.53A56.06,56.06,0,0,0,216,112v-8A58.14,58.14,0,0,0,208.31,75.68ZM200,112a40,40,0,0,1-40,40H112a40,40,0,0,1-40-40v-8a41.74,41.74,0,0,1,6.9-22.48A8,8,0,0,0,80,73.83a43.81,43.81,0,0,1,.79-33.58,43.88,43.88,0,0,1,32.32,20.06A8,8,0,0,0,119.82,64h32.35a8,8,0,0,0,6.74-3.69,43.87,43.87,0,0,1,32.32-20.06A43.81,43.81,0,0,1,192,73.83a8.09,8.09,0,0,0,1,7.65A41.72,41.72,0,0,1,200,104Z',
	hardDrives:
		'M208,136H48a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V152A16,16,0,0,0,208,136Zm0,64H48V152H208v48Zm0-160H48A16,16,0,0,0,32,56v48a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V56A16,16,0,0,0,208,40Zm0,64H48V56H208v48ZM192,80a12,12,0,1,1-12-12A12,12,0,0,1,192,80Zm0,96a12,12,0,1,1-12-12A12,12,0,0,1,192,176Z',
	monitor:
		'M208,40H48A24,24,0,0,0,24,64V176a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V64A24,24,0,0,0,208,40Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V64a8,8,0,0,1,8-8H208a8,8,0,0,1,8,8Zm-48,48a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,224Z',
	phone:
		'M222.37,158.46l-47.11-21.11-.13-.06a16,16,0,0,0-15.17,1.4,8.12,8.12,0,0,0-.75.56L134.87,160c-15.42-7.49-31.34-23.29-38.83-38.51l20.78-24.71c.2-.25.39-.5.57-.77a16,16,0,0,0,1.32-15.06l0-.12L97.54,33.64a16,16,0,0,0-16.62-9.52A56.26,56.26,0,0,0,32,80c0,79.4,64.6,144,144,144a56.26,56.26,0,0,0,55.88-48.92A16,16,0,0,0,222.37,158.46ZM176,208A128.14,128.14,0,0,1,48,80,40.2,40.2,0,0,1,82.87,40a.61.61,0,0,0,0,.12l21,47L83.2,111.86a6.13,6.13,0,0,0-.57.77,16,16,0,0,0-1,15.7c9.06,18.53,27.73,37.06,46.46,46.11a16,16,0,0,0,15.75-1.14,8.44,8.44,0,0,0,.74-.56L168.89,152l47,21.05h0s.08,0,.11,0A40.21,40.21,0,0,1,176,208Z',
	printer:
		'M214.67,72H200V40a8,8,0,0,0-8-8H64a8,8,0,0,0-8,8V72H41.33C27.36,72,16,82.77,16,96v80a8,8,0,0,0,8,8H56v32a8,8,0,0,0,8,8H192a8,8,0,0,0,8-8V184h32a8,8,0,0,0,8-8V96C240,82.77,228.64,72,214.67,72ZM72,48H184V72H72ZM184,208H72V160H184Zm40-40H200V152a8,8,0,0,0-8-8H64a8,8,0,0,0-8,8v16H32V96c0-4.41,4.19-8,9.33-8H214.67c5.14,0,9.33,3.59,9.33,8Zm-24-52a12,12,0,1,1-12-12A12,12,0,0,1,200,116Z',
	sealCheck:
		'M225.86,102.82c-3.77-3.94-7.67-8-9.14-11.57-1.36-3.27-1.44-8.69-1.52-13.94-.15-9.76-.31-20.82-8-28.51s-18.75-7.85-28.51-8c-5.25-.08-10.67-.16-13.94-1.52-3.56-1.47-7.63-5.37-11.57-9.14C146.28,23.51,138.44,16,128,16s-18.27,7.51-25.18,14.14c-3.94,3.77-8,7.67-11.57,9.14C88,40.64,82.56,40.72,77.31,40.8c-9.76.15-20.82.31-28.51,8S41,67.55,40.8,77.31c-.08,5.25-.16,10.67-1.52,13.94-1.47,3.56-5.37,7.63-9.14,11.57C23.51,109.72,16,117.56,16,128s7.51,18.27,14.14,25.18c3.77,3.94,7.67,8,9.14,11.57,1.36,3.27,1.44,8.69,1.52,13.94.15,9.76.31,20.82,8,28.51s18.75,7.85,28.51,8c5.25.08,10.67.16,13.94,1.52,3.56,1.47,7.63,5.37,11.57,9.14C109.72,232.49,117.56,240,128,240s18.27-7.51,25.18-14.14c3.94-3.77,8-7.67,11.57-9.14,3.27-1.36,8.69-1.44,13.94-1.52,9.76-.15,20.82-.31,28.51-8s7.85-18.75,8-28.51c.08-5.25.16-10.67,1.52-13.94,1.47-3.56,5.37-7.63,9.14-11.57C232.49,146.28,240,138.44,240,128S232.49,109.73,225.86,102.82Zm-11.55,39.29c-4.79,5-9.75,10.17-12.38,16.52-2.52,6.1-2.63,13.07-2.73,19.82-.1,7-.21,14.33-3.32,17.43s-10.39,3.22-17.43,3.32c-6.75.1-13.72.21-19.82,2.73-6.35,2.63-11.52,7.59-16.52,12.38S132,224,128,224s-9.15-4.92-14.11-9.69-10.17-9.75-16.52-12.38c-6.1-2.52-13.07-2.63-19.82-2.73-7-.1-14.33-.21-17.43-3.32s-3.22-10.39-3.32-17.43c-.1-6.75-.21-13.72-2.73-19.82-2.63-6.35-7.59-11.52-12.38-16.52S32,132,32,128s4.92-9.15,9.69-14.11,9.75-10.17,12.38-16.52c2.52-6.1,2.63-13.07,2.73-19.82.1-7,.21-14.33,3.32-17.43S70.51,56.9,77.55,56.8c6.75-.1,13.72-.21,19.82-2.73,6.35-2.63,11.52-7.59,16.52-12.38S124,32,128,32s9.15,4.92,14.11,9.69,10.17,9.75,16.52,12.38c6.1,2.52,13.07,2.63,19.82,2.73,7,.1,14.33.21,17.43,3.32s3.22,10.39,3.32,17.43c.1,6.75.21,13.72,2.73,19.82,2.63,6.35,7.59,11.52,12.38,16.52S224,124,224,128,219.08,137.15,214.31,142.11ZM173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34Z',
	sparkle:
		'M197.58,129.06,146,110l-19-51.62a15.92,15.92,0,0,0-29.88,0L78,110l-51.62,19a15.92,15.92,0,0,0,0,29.88L78,178l19,51.62a15.92,15.92,0,0,0,29.88,0L146,178l51.62-19a15.92,15.92,0,0,0,0-29.88ZM137,164.22a8,8,0,0,0-4.74,4.74L112,223.85,91.78,169A8,8,0,0,0,87,164.22L32.15,144,87,123.78A8,8,0,0,0,91.78,119L112,64.15,132.22,119a8,8,0,0,0,4.74,4.74L191.85,144ZM144,40a8,8,0,0,1,8-8h16V16a8,8,0,0,1,16,0V32h16a8,8,0,0,1,0,16H184V64a8,8,0,0,1-16,0V48H152A8,8,0,0,1,144,40ZM248,88a8,8,0,0,1-8,8h-8v8a8,8,0,0,1-16,0V96h-8a8,8,0,0,1,0-16h8V72a8,8,0,0,1,16,0v8h8A8,8,0,0,1,248,88Z',
	stack:
		'M230.91,172A8,8,0,0,1,228,182.91l-96,56a8,8,0,0,1-8.06,0l-96-56A8,8,0,0,1,36,169.09l92,53.65,92-53.65A8,8,0,0,1,230.91,172ZM220,121.09l-92,53.65L36,121.09A8,8,0,0,0,28,134.91l96,56a8,8,0,0,0,8.06,0l96-56A8,8,0,1,0,220,121.09ZM24,80a8,8,0,0,1,4-6.91l96-56a8,8,0,0,1,8.06,0l96,56a8,8,0,0,1,0,13.82l-96,56a8,8,0,0,1-8.06,0l-96-56A8,8,0,0,1,24,80Zm23.88,0L128,126.74,208.12,80,128,33.26Z'
}

export type IconName = typeof IconName.Type
const IconName = Schema.Literals(Record.keys(WEB_ICON_PATHS))

export function Icon<M>(h: WebHost<M>, name: IconName, className: string) {
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', class: className, fill: 'currentColor', viewBox: '0 0 256 256'})
		.children(h.el('path').attr('d', WEB_ICON_PATHS[name]))
}

// The page's content over the trail grid: one opaque column, rows split by hairlines; its words select like a document's.
function WebPanel<M>(h: WebHost<M>, className: string, ...body: View.Input<M>[]) {
	return h.div.class('panel-frosted border-border border select-text', className).children(...body)
}

function Section<M>(h: WebHost<M>, body: View.Input<M>) {
	return h.section.class('flex flex-col items-center').children(body)
}

// A section of the column; its name stays for assistive technology, not on the card.
function SectionBody<M>(h: WebHost<M>, title: string, body: View.Input<M>) {
	return WebPanel(h, 'flex w-full max-w-3xl flex-col p-4 sm:p-6', h.h2.class('sr-only').children(title), body)
}

// A heading's details follow its title after a space, so assistive technology reads them apart.
function Heading<M>(h: WebHost<M>, title: string, details: string) {
	return h.h3
		.class('text-sm font-medium')
		.children(title, ' ', h.span.class('text-muted-foreground ml-1 font-normal').children(details))
}

export function ReadingSections<M>(h: WebHost<M>, options: {sections?: readonly SectionName[]} = {}) {
	const sections = {
		contact: () =>
			Section(
				h,
				SectionBody(
					h,
					'contact',
					Array.map(ProfileScreen.contactRows, item =>
						h.a
							.key(item.label)
							.attrs({
								...(item.href === ProfileScreen.cvPath ? {id: 'contact-cv'} : {}),
								href: item.href,
								// Mail, phone and the CV open in place; only web pages get a new tab.
								...(String.startsWith(item.href, 'https://') ? {rel: 'noopener noreferrer', target: '_blank'} : {})
							})
							.class('hover:text-primary pointer-coarse:h-11 flex h-7 items-center gap-2 text-sm')
							.children(
								Icon(h, item.icon, 'text-primary size-4 shrink-0'),
								h.span.class('text-muted-foreground').children(item.label),
								h.span.class('ml-auto text-right text-xs break-all').children(item.value)
							)
					)
				)
			),
		education: () =>
			Section(
				h,
				SectionBody(h, 'education and languages', [
					...Array.map(ProfileScreen.education, entry =>
						h.div
							.key(entry.title)
							.class('flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3')
							.children(
								Heading(h, entry.title, Array.join(entry.details, ' · ')),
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
										Heading(h, job.company, Array.join(job.details, ' · ')),
										h.p
											.class('text-muted-foreground font-mono text-xs tabular-nums whitespace-nowrap sm:text-right')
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
		// The masthead is the first panel: role and place set the stage, the name is the one display statement.
		profile: () =>
			Section(
				h,
				WebPanel(
					h,
					'flex w-full max-w-3xl flex-col gap-3 px-4 py-6 sm:px-6',
					h.h1
						.class('text-foreground text-4xl font-semibold tracking-tight sm:text-5xl')
						.children(ProfileScreen.name, options.sections === undefined && ReadStatus(h, {})),
					h.div.class('text-primary flex flex-wrap items-center justify-between gap-x-3 text-sm').children(
						h.p.children(ProfileScreen.profile.title),
						h.a
							.attr('href', ProfileScreen.cvPath)
							.class(
								'hover:text-primary/80 relative inline-flex min-h-6 items-center gap-1 font-medium underline underline-offset-4 max-sm:after:absolute max-sm:after:-inset-2.5 print:hidden'
							)
							.children(Icon(h, 'fileText', 'size-4'), 'CV')
					),
					h.p.class('text-foreground/90 text-base').children(ProfileScreen.summary),
					h.p.class('text-muted-foreground text-xs').children(ProfileScreen.profile.location)
				)
			),
		projects: () =>
			Section(
				h,
				SectionBody(
					h,
					'projects',
					Array.map(ProfileScreen.projects, project =>
						h.div
							.key(project.name)
							.class('flex flex-col gap-1 py-3')
							.children(
								h.div.class('flex items-center justify-between gap-3').children(
									Heading(h, project.name, project.role),
									// The arrow is a 24px target, widened to 44px on phones, without making its line taller than the title.
									h.a
										.attrs({
											'aria-label': `View ${project.name} on GitHub`,
											href: project.href,
											rel: 'noopener noreferrer',
											target: '_blank'
										})
										.class(
											'text-primary hover:text-primary/80 relative inline-flex size-6 shrink-0 items-center justify-center max-sm:after:absolute max-sm:after:-inset-2.5'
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
	} satisfies Record<SectionName, () => View.Input<M>>
	return h.div
		.class('portfolio-column relative z-10')
		.children(Array.map(options.sections ?? SectionName.literals, name => sections[name]()))
}
