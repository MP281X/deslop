import type {Native} from '@effect/ui-native'

import {Array} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Message} from '#app'

import {CvActions, CvScreen} from './screen.ts'

import type {Body, NativeDrawing} from '#paper/view.ts'
import {Icon} from '#profile/view.ts'

type CvRows = typeof CvScreen

function cvSections<C>(draw: {
	skill: (row: CvRows['skills'][number]) => C
	experience: (row: CvRows['experience'][number]) => C
	project: (row: CvRows['projects'][number]) => C
	education: (row: CvRows['education'][number]) => C
	languages: (text: string) => C
	skills: (label: string, rows: readonly C[]) => C
	work: (label: string, rows: readonly C[]) => C
	projects: (label: string, rows: readonly C[]) => C
	studies: (label: string, rows: readonly C[]) => C
}) {
	return [
		draw.skills('Technical Skills', Array.map(CvScreen.skills, draw.skill)),
		draw.work('Work Experience', Array.map(CvScreen.experience, draw.experience)),
		draw.projects('Projects', Array.map(CvScreen.projects, draw.project)),
		draw.studies('Education & Languages', [
			...Array.map(CvScreen.education, draw.education),
			draw.languages(CvScreen.languages)
		])
	]
}

export function NativeCv(h: Native.H<Message>, ui: NativeDrawing, printUrl: string) {
	function entry(input: {aside: string; details: readonly string[]; title: string}, ...body: Body[]) {
		return ui.row(input.title, ui.text(Array.join(input.details, ' · ')), ui.text(input.aside, 'caption'), ...body)
	}
	return CvActions(h, {
		onEmit: message => message,
		props: {printUrl},
		view: actions =>
			ui.page(
				h,
				CvScreen.title,
				[
					ui.row(CvScreen.profile.title, ui.text(CvScreen.summary), ui.text(CvScreen.profile.location, 'subheadline')),
					ui.section('Contact', [
						...Array.map(
							[
								CvScreen.contacts.phone,
								CvScreen.contacts.email,
								CvScreen.contacts.github,
								{...CvScreen.contacts.pec, value: `PEC ${CvScreen.contacts.pec.value}`},
								CvScreen.website
							],
							link => ui.link(link.value, Message.OpenedLink({url: link.href}))
						),
						ui.text(`VAT ${CvScreen.profile.vat}`)
					]),
					...cvSections<Body>({
						education: study => entry(study),
						experience: job => entry(job, ...Array.map(job.highlights, line => ui.text(line))),
						languages: languages => ui.row('Languages', ui.text(languages)),
						project: project => entry(project, ui.text(project.description)),
						projects: ui.section,
						skill: skill => ui.row(skill.area, ui.text(skill.items)),
						skills: ui.section,
						studies: ui.section,
						work: ui.section
					})
				],
				{
					actions: [
						{id: 'home', label: 'Portfolio', symbol: 'chevron.left'},
						{id: 'print', label: 'Open printable CV', symbol: 'doc.text'}
					],
					choose: actions.choose
				}
			)
	})
}

function WebLink(h: Html.H<'Print'>, contact: {href: string; value: string}) {
	return h.a.class('hover:underline').attr('href', contact.href).children(contact.value)
}

function WebSection(h: Html.H<'Print'>, title: string, body: View.Input<'Print'>) {
	return h.section
		.class('flex flex-col gap-1')
		.children(h.h2.class('text-foreground text-label tracking-label font-bold uppercase').children(title), body)
}

// ATS parsers read the PDF's text, not its layout: the title and details share a heading split by visible dots, never by a gap alone; the aside is a separate, right-aligned span.
function Entry(
	h: Html.H<'Print'>,
	input: {title: string; details: string[]; aside: string; period?: boolean; body?: View.Input<'Print'>}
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

export function WebCv(h: Html.H<'Print'>) {
	return h.main
		.attrs({tabindex: '0'})
		.class(
			'focus-visible:ring-border focus-visible:ring-1 focus-visible:ring-inset pb-[calc(1.5rem_+_env(safe-area-inset-bottom))] min-h-0 flex-1 overflow-y-auto px-6 pt-20 select-text sm:pt-16 print:overflow-visible print:p-0'
		)
		.children(
			h.header.class('portfolio-cv-bar print:hidden').children(
				h.a.attr('href', CvScreen.homePath).children('← Portfolio'),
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
								.class('tracking-name text-2xl leading-none font-extrabold uppercase')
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
					cvSections<View.Content<'Print'>>({
						education: entry => Entry(h, {...entry, period: true}),
						experience: job =>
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
							}),
						languages: languages =>
							h.p.children(h.strong.class('font-semibold').children('Languages:'), ' ', languages),
						project: project => Entry(h, {...project, body: h.p.children(project.description)}),
						projects: (label, rows) => WebSection(h, label, h.div.class('flex flex-col gap-1.5').children(rows)),
						skill: skill =>
							h.div
								.key(skill.area)
								.class('flex')
								.children(
									h.dt.class('w-32 shrink-0 font-semibold').children(`${skill.area}:`),
									h.dd.children(skill.items)
								),
						skills: (label, rows) => WebSection(h, label, h.dl.class('flex flex-col gap-0.5').children(rows)),
						studies: (label, rows) => WebSection(h, label, rows),
						work: (label, rows) => WebSection(h, label, h.div.class('flex flex-col gap-1.5').children(rows))
					})
				)
		)
}
