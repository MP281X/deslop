import {Array} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'

import {CvScreen} from './screen.ts'

import {Icon} from '#profile/view.ts'

function WebLink(h: WebHost<'Print'>, contact: {href: string; value: string}) {
	return h.a.class('hover:underline').attr('href', contact.href).children(contact.value)
}

function WebSection(h: WebHost<'Print'>, title: string, body: View.Input<'Print'>) {
	return h.section
		.class('flex flex-col gap-1')
		.children(h.h2.class('text-foreground text-label tracking-label font-bold uppercase').children(title), body)
}

// ATS parsers read the PDF's text, not its layout: the title and details share a heading split by visible dots, never by a gap alone; the aside is a separate, right-aligned span.
function Entry(
	h: WebHost<'Print'>,
	input: {
		aside: View.Input<'Print'>
		body?: View.Input<'Print'>
		details: readonly string[]
		period?: boolean
		title: string
	}
) {
	return h.div
		.key(input.title)
		.class('flex break-inside-avoid flex-col gap-0.5')
		.children(
			h.div.class('flex flex-wrap items-baseline justify-between gap-x-4').children(
				h.h3.children(
					h.strong.class('font-semibold').children(input.title),
					Array.map(input.details, detail => h.span.key(detail).class('text-foreground/70').children(` · ${detail}`))
				),
				h.span
					.class(
						'text-foreground/70 text-label ml-auto whitespace-nowrap',
						input.period === true && 'font-mono tabular-nums'
					)
					.children(input.aside)
			),
			input.body
		)
}

// Drawn line by line: PDF viewers render a tiled background unevenly and drop some of its lines.

export function WebCv(h: WebHost<'Print'>) {
	return h.main
		.attrs({tabindex: '0'})
		.class(
			'focus-visible:ring-border focus-visible:ring-1 focus-visible:ring-inset pb-[calc(1.5rem_+_env(safe-area-inset-bottom))] min-h-0 flex-1 overflow-y-auto px-6 pt-20 select-text sm:pt-16 print:overflow-visible print:p-0'
		)
		.children(
			h.header.class('portfolio-cv-bar print:hidden').children(
				// The whole bar's height is the link's target.
				h.a.attr('href', CvScreen.homePath).class('flex h-full items-center').children('← Portfolio'),
				h.button
					.class('portfolio-button cv-print')
					.attrs({'aria-label': 'Print or save as PDF', type: 'button'})
					.on('click', 'Print')
					.children(Icon(h, 'printer', 'size-4'), 'Print')
			),
			h.article
				.attr('lang', 'en')
				.class(
					'font-document text-document print:min-h-printed-page trail-grid-width mx-auto flex flex-col gap-3 print:justify-between'
				)
				.children(
					h.header
						.class(
							'border-foreground relative isolate flex h-65.5 flex-col justify-between border-b-2 pt-4 pb-3 sm:h-46'
						)
						.children(
							h
								.el('svg')
								.attrs({
									'aria-hidden': 'true',
									class:
										'text-foreground pointer-events-none absolute inset-0 -z-1 size-full border-r border-current opacity-7'
								})
								.children(
									Array.makeBy(31, column =>
										h
											.el('line')
											.key(`column-${column}`)
											.attrs({
												stroke: 'currentColor',
												x1: `${column * 26 + 0.5}`,
												x2: `${column * 26 + 0.5}`,
												y1: '0',
												y2: '100%'
											})
									),
									Array.makeBy(11, row =>
										h
											.el('line')
											.key(`row-${row}`)
											.attrs({
												stroke: 'currentColor',
												x1: '0',
												x2: '100%',
												y1: `${row * 26 + 0.5}`,
												y2: `${row * 26 + 0.5}`
											})
									)
								),
							h.h1
								.class('tracking-name text-2xl leading-none font-bold uppercase')
								.children(
									`${CvScreen.profile.firstName} `,
									h.span
										.class('text-foreground/60 tracking-label mt-0.5 block text-xl font-medium')
										.children(CvScreen.profile.lastName)
								),
							h.div
								.class('flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between sm:gap-6')
								.children(
									h.div
										.class('flex flex-col gap-1')
										.children(
											h.p
												.class('text-label tracking-label flex items-center gap-2 whitespace-nowrap uppercase')
												.children(
													h.span.attr('aria-hidden', 'true').class('border-foreground size-2 border-4'),
													CvScreen.profile.title
												),
											h.p.class('font-document text-document').children(CvScreen.summary)
										),
									h.address
										.class('text-foreground/70 text-label whitespace-nowrap not-italic sm:text-right')
										.children(
											`${CvScreen.profile.location} · `,
											h.span.class('font-mono tabular-nums').children(WebLink(h, CvScreen.contacts.phone)),
											h.br,
											WebLink(h, CvScreen.contacts.email),
											' · ',
											WebLink(h, CvScreen.contacts.github),
											h.br,
											'PEC ',
											WebLink(h, CvScreen.contacts.pec),
											h.br,
											WebLink(h, CvScreen.website),
											' · VAT ',
											h.span.class('font-mono tabular-nums').children(CvScreen.profile.vat)
										)
								)
						),
					WebSection(
						h,
						'Technical Skills',
						h.dl.class('flex flex-col gap-0.5').children(
							Array.map(CvScreen.skills, skill =>
								h.div
									.key(skill.area)
									.class('flex')
									.children(
										h.dt.class('w-32 shrink-0 font-semibold').children(`${skill.area}:`),
										h.dd.children(skill.items)
									)
							)
						)
					),
					WebSection(
						h,
						'Work Experience',
						h.div
							.class('flex flex-col gap-1.5')
							.children(
								Array.map(CvScreen.experience, job =>
									Entry(h, {
										...job,
										body: h.ul
											.class('flex flex-col gap-0.5')
											.children(
												Array.map(job.highlights, item =>
													h.li
														.key(item)
														.class('flex gap-2.5')
														.children(
															h.span
																.attr('aria-hidden', 'true')
																.class('border-foreground/75 mt-1.75 size-1 shrink-0 border-2'),
															h.span.children(item)
														)
												)
											),
										period: true
									})
								)
							)
					),
					WebSection(
						h,
						'Projects',
						h.div
							.class('flex flex-col gap-1.5')
							.children(
								Array.map(CvScreen.projects, project =>
									Entry(h, {
										aside: WebLink(h, project.repository),
										body: h.p.children(project.description),
										details: project.details,
										title: project.title
									})
								)
							)
					),
					WebSection(h, 'Education & Languages', [
						...Array.map(CvScreen.education, entry => Entry(h, {...entry, period: true})),
						h.p.children(h.strong.class('font-semibold').children('Languages:'), ' ', CvScreen.languages)
					])
				)
		)
}
