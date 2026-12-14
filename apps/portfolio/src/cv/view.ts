import {Array} from 'effect'

import type {View} from 'effect/ui'

import '@deslop/components/web/portfolio-cv.css'
import type {WebHost} from '@deslop/components/web/page'
import {row} from '@deslop/components/web/styles'

import {CvScreen} from './screen.ts'

import {Icon} from '#profile/view.ts'

function WebLink(h: WebHost<'Print'>, contact: {href: string; value: string}) {
	return h.a.attr('href', contact.href).children(contact.value)
}

function WebSection(h: WebHost<'Print'>, title: string, body: View.Input<'Print'>) {
	return h.section.children(h.h2.children(title), body)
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
		.class('cv-entry')
		.style({breakInside: 'avoid'})
		.children(
			h.div.children(
				h.h3.children(
					h.strong.children(input.title),
					Array.map(input.details, detail => h.span.key(detail).children(` · ${detail}`))
				),
				h.span.class(input.period === true && 'cv-number').children(input.aside)
			),
			input.body
		)
}

export function WebCv(h: WebHost<'Print'>) {
	return h.main
		.attrs({tabindex: '0'})
		.class('portfolio-cv')
		.style({userSelect: 'text'})
		.children(
			h.header
				.class('portfolio-cv-bar')
				.style({zIndex: '30'})
				.children(
					// The whole bar's height is the link's target.
					h.a.attr('href', CvScreen.homePath).children('← Portfolio'),
					h.button
						.attrs({'aria-label': 'Print or save as PDF', type: 'button'})
						.on('click', 'Print')
						.children(Icon(h, 'printer'), 'Print')
				),
			h.article.attr('lang', 'en').children(
				h.header.children(
					h
						// Draw the grid as lines so PDF viewers cannot drop background tiles.
						.el('svg')
						.attrs({'aria-hidden': 'true', class: 'cv-grid'})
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
							Array.makeBy(11, line =>
								h
									.el('line')
									.key(`row-${line}`)
									.attrs({
										stroke: 'currentColor',
										x1: '0',
										x2: '100%',
										y1: `${line * 26 + 0.5}`,
										y2: `${line * 26 + 0.5}`
									})
							)
						),
					h.h1.children(`${CvScreen.profile.firstName} `, h.span.children(CvScreen.profile.lastName)),
					h.div.class('cv-intro').children(
						h.div.children(
							h.p
								.class('cv-role')
								.style({...row, gap: '0.5rem', whiteSpace: 'nowrap'})
								.children(CvScreen.profile.title),
							h.p.children(CvScreen.summary)
						),
						h.address.children(
							`${CvScreen.profile.location} · `,
							h.span.class('cv-number').children(WebLink(h, CvScreen.contacts.phone)),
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
							h.span.class('cv-number').children(CvScreen.profile.vat)
						)
					)
				),
				WebSection(
					h,
					'Technical Skills',
					h.dl.children(
						Array.map(CvScreen.skills, skill =>
							h.div.key(skill.area).children(h.dt.children(`${skill.area}:`), h.dd.children(skill.items))
						)
					)
				),
				WebSection(
					h,
					'Work Experience',
					h.div
						.class('cv-entries')
						.children(
							Array.map(CvScreen.experience, job =>
								Entry(h, {
									...job,
									body: h.ul.children(Array.map(job.highlights, item => h.li.key(item).children(item))),
									period: true
								})
							)
						)
				),
				WebSection(
					h,
					'Projects',
					h.div
						.class('cv-entries')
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
					h.p.children(h.strong.children('Languages:'), ' ', CvScreen.languages)
				])
			)
		)
}
