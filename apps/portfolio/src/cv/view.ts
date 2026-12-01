import type {View} from '@effect/ui'
import type {Native} from '@effect/ui-native'
import type {Html} from '@effect/ui/html'

import {Array, String} from 'effect'

import {Message} from '#app'

import {CvActions, CvScreen} from './screen.ts'

import {BulletList, Column, INK, Icon, MONO, MUTED, nativeLink, paperStyles} from '#profile/view.ts'
import type {Body, H, NativeChild, NativeDrawing} from '#profile/view.ts'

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

const styles = {
	...paperStyles,
	cvBody: {color: INK, fontSize: 14, lineHeight: 20},
	cvHeading: {color: INK, fontFamily: MONO, fontSize: 13, fontWeight: '700', letterSpacing: 1.8}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

function CvGrid(h: H) {
	const line = {backgroundColor: '#ffffff', position: 'absolute'} as const
	return h.view
		.style({
			bottom: 0,
			left: 0,
			opacity: 0.07,
			overflow: 'hidden',
			pointerEvents: 'none',
			position: 'absolute',
			right: 0,
			top: 0
		})
		.children(
			Array.makeBy(31, column =>
				h.view.key(`column-${column}`).style({...line, bottom: 0, left: column * 26, top: 0, width: 1})
			),
			Array.makeBy(20, row => h.view.key(`row-${row}`).style({...line, height: 1, left: 0, right: 0, top: row * 26}))
		)
}

function CvHeading(h: H, ui: NativeDrawing) {
	return h.view.style({borderBottomColor: INK, borderBottomWidth: 2, gap: 12, paddingBottom: 12}).children(
		CvGrid(h),
		h.text
			.prop('accessibilityRole', 'header')
			.style({...styles.cvHeading, fontSize: 26, letterSpacing: 3, textTransform: 'uppercase'})
			.children(CvScreen.profile.firstName),
		h.text
			.style({...styles.cvHeading, color: MUTED, fontSize: 20, textTransform: 'uppercase'})
			.children(CvScreen.profile.lastName),
		h.text.style({...styles.cvHeading, textTransform: 'uppercase'}).children(CvScreen.profile.title),
		h.text.style(styles.cvBody).children(CvScreen.summary),
		h.view.style({columnGap: 14, flexDirection: 'row', flexWrap: 'wrap'}).children(
			h.text.style({...styles.meta, alignSelf: 'center'}).children(CvScreen.profile.location),
			Array.map(
				[
					CvScreen.contacts.phone,
					CvScreen.contacts.email,
					CvScreen.contacts.github,
					{...CvScreen.contacts.pec, value: `PEC ${CvScreen.contacts.pec.value}`},
					CvScreen.website
				],
				link =>
					h.view
						.key(link.href)
						.children(
							nativeLink(
								h,
								ui,
								link.value,
								Message.OpenedLink({url: link.href}),
								h.text.style(styles.meta).children(link.value)
							)
						)
			),
			h.text.style({...styles.meta, alignSelf: 'center'}).children(`VAT ${CvScreen.profile.vat}`)
		)
	)
}

function CvSection(h: H, name: string, body: Body) {
	return h.view
		.style({gap: 8})
		.children(h.text.prop('accessibilityRole', 'header').style(styles.cvHeading).children(name), body)
}

function CvEntry(h: H, input: {aside: string; details: readonly string[]; title: string}, body?: Body) {
	return h.view
		.key(input.title)
		.style({gap: 4, paddingBottom: 8})
		.children(
			h.text
				.style(styles.cvBody)
				.children(
					h.text.style({fontWeight: '600'}).children(input.title),
					h.text.style({color: MUTED}).children(` · ${Array.join(input.details, ' · ')}`)
				),
			h.text.style(styles.meta).children(input.aside),
			body
		)
}

export function NativeCv(h: H, ui: NativeDrawing, printUrl: string) {
	function section(label: string, rows: readonly NativeChild[]) {
		return CvSection(h, String.toUpperCase(label), rows)
	}
	return CvActions(h, {
		onEmit: message => message,
		props: {printUrl},
		view: actions =>
			ui.layout(
				h,
				{
					content: Column(
						h,
						'cv',
						false,
						CvHeading(h, ui),
						...cvSections<NativeChild>({
							education: entry => CvEntry(h, entry),
							experience: job => CvEntry(h, job, BulletList(h, job.highlights)),
							languages: languages => h.text.style(styles.cvBody).children(`Languages: ${languages}`),
							project: project => CvEntry(h, project, h.text.style(styles.cvBody).children(project.description)),
							projects: section,
							skill: skill =>
								h.text
									.key(skill.area)
									.style(styles.cvBody)
									.children(h.text.style({fontWeight: '600'}).children(`${skill.area}: `), skill.items),
							skills: section,
							studies: section,
							work: section
						})
					),
					portfolio: true,
					toolbar: {
						actions: [
							{id: 'home', label: 'Portfolio', symbol: 'chevron.left'},
							{id: 'print', label: 'Open printable CV', symbol: 'doc.text'}
						],
						choose: actions.choose
					}
				},
				'dark'
			)
	})
}

function WebLink(h: Html.H<'Print'>, contact: {href: string; value: string}) {
	return h.a.class('hover:underline').attr('href', contact.href).children(contact.value)
}

function WebSection(h: Html.H<'Print'>, title: string, body: View.Input<'Print'>) {
	return h.section
		.class('flex flex-col gap-1')
		.children(
			h.h2.class('text-foreground text-label tracking-label font-mono font-bold uppercase').children(title),
			body
		)
}

// ATS parsers read the PDF's text, not its layout: the title and details share a heading split by visible dots, never by a gap alone; the aside is a separate, right-aligned span.
function Entry(
	h: Html.H<'Print'>,
	input: {title: string; details: string[]; aside: string; body?: View.Input<'Print'>}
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
				h.span.class('text-foreground/70 text-label font-mono whitespace-nowrap').children(input.aside)
			),
			input.body
		)
}

function Bullets(h: Html.H<'Print'>, items: string[]) {
	return h.ul
		.class('flex flex-col gap-0.5')
		.children(
			Array.map(items, item =>
				h.li
					.key(item)
					.class('flex gap-2.5')
					.children(
						h.span.attr('aria-hidden', 'true').class('border-foreground/75 mt-1.75 size-1 shrink-0 border-2'),
						h.span.children(item)
					)
			)
		)
}

// Drawn line by line: PDF viewers render a tiled background unevenly and drop some of its lines.
function HeaderGrid(h: Html.H<'Print'>) {
	return h
		.el('svg')
		.attrs({
			'aria-hidden': 'true',
			class: 'text-foreground pointer-events-none absolute inset-0 -z-1 size-full border-r border-current opacity-7'
		})
		.children(
			Array.makeBy(31, column =>
				h
					.el('line')
					.key(`column-${column}`)
					.attrs({stroke: 'currentColor', x1: `${column * 26 + 0.5}`, x2: `${column * 26 + 0.5}`, y1: '0', y2: '100%'})
			),
			Array.makeBy(11, row =>
				h
					.el('line')
					.key(`row-${row}`)
					.attrs({stroke: 'currentColor', x1: '0', x2: '100%', y1: `${row * 26 + 0.5}`, y2: `${row * 26 + 0.5}`})
			)
		)
}

function Header(h: Html.H<'Print'>) {
	return h.header
		.class(
			'border-foreground relative isolate flex h-65.5 flex-col justify-between border-b-2 pt-4 pb-3 font-mono sm:h-46'
		)
		.children(
			HeaderGrid(h),
			h.h1
				.class('tracking-name text-2xl leading-none font-extrabold uppercase')
				.children(
					`${CvScreen.profile.firstName} `,
					h.span
						.class('text-foreground/55 tracking-label mt-0.5 block text-xl font-medium')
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
							WebLink(h, CvScreen.contacts.phone),
							h.br,
							WebLink(h, CvScreen.contacts.email),
							' · ',
							WebLink(h, CvScreen.contacts.github),
							h.br,
							'PEC ',
							WebLink(h, CvScreen.contacts.pec),
							h.br,
							WebLink(h, CvScreen.website),
							` · VAT ${CvScreen.profile.vat}`
						)
				)
		)
}

export function WebCv(h: Html.H<'Print'>) {
	return h.main
		.class(
			'pb-safe-bottom min-h-0 flex-1 overflow-y-auto px-6 pt-20 select-text sm:pt-16 print:overflow-visible print:p-0'
		)
		.children(
			h.a
				.attr('href', CvScreen.homePath)
				.class(
					'text-muted-foreground hover:text-foreground mt-safe-top ml-safe-left fixed top-3 left-3 z-20 inline-flex h-11 items-center gap-1.5 font-mono text-xs sm:h-9 print:hidden'
				)
				.children(h.span.attr('aria-hidden', 'true').children('←'), 'Portfolio'),
			h.div.class('mt-safe-top mr-safe-right fixed top-3 right-3 flex print:hidden').children(
				h.button
					.class('portfolio-button cv-print size-9')
					.attrs({'aria-label': 'Print or save as PDF', type: 'button'})
					.on('click', 'Print')
					.children(Icon(h, 'printer', 'size-4'))
			),
			h.article
				.attr('lang', 'en')
				.class(
					'font-document text-document print:min-h-printed-page trail-grid-width mx-auto flex flex-col gap-3 print:justify-between'
				)
				.children(
					Header(h),
					cvSections<View.Content<'Print'>>({
						education: entry => Entry(h, entry),
						experience: job => Entry(h, {...job, body: Bullets(h, job.highlights)}),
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
