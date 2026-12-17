import {Array} from 'effect'

import type {View} from 'effect/ui'

import '@deslop/components/web/portfolio-cv.css'
import type {WebHost} from '@deslop/components/web/page'

import {CvScreen} from './screen.ts'

import {ProfileIcon} from '#profile/view.ts'

function WebLink(h: WebHost<'Print'>, contact: {href: string; value: string}) {
	// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
	return h.a.attr('href', contact.href).children(contact.value)
}

function WebSection(h: WebHost<'Print'>, title: string, body: View.Input<'Print'>) {
	// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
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
	return (
		// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
		h.div
			.key(input.title)
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('cv-entry')
			.children(
				// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
				h.div.children(
					// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
					h.h3.children(
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.strong.children(input.title),
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						Array.map(input.details, detail => h.span.key(detail).children(` · ${detail}`))
					),
					// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
					h.span
						// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
						.class(input.period === true && 'cv-number')
						.children(input.aside)
				),
				input.body
			)
	)
}

export function WebCv(h: WebHost<'Print'>) {
	return (
		// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
		h.main
			.attrs({tabindex: '0'})
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('portfolio-cv')
			.children(
				// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
				h.header
					// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
					.class('portfolio-cv-bar')
					.children(
						// The whole bar's height is the link's target.
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.a.attr('href', CvScreen.homePath).children('← Portfolio'),
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.button
							.attrs({'aria-label': 'Print or save as PDF', type: 'button'})
							.on('click', 'Print')
							.children(ProfileIcon(h, 'printer'), 'Print')
					),
				// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
				h.article.attr('lang', 'en').children(
					// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
					h.header.children(
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h
							// Draw the grid as lines so PDF viewers cannot drop background tiles.
							.el('svg')
							// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
							.attrs({'aria-hidden': 'true', class: 'cv-grid'})
							.children(
								Array.makeBy(31, column =>
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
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
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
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
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.h1.children(`${CvScreen.profile.firstName} `, h.span.children(CvScreen.profile.lastName)),
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.div
							// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
							.class('cv-intro')
							.children(
								// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
								h.div.children(
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.p
										// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
										.class('cv-role')
										.children(CvScreen.profile.title),
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.p.children(CvScreen.summary)
								),
								// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
								h.address.children(
									`${CvScreen.profile.location} · `,
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.span
										// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
										.class('cv-number')
										.children(WebLink(h, CvScreen.contacts.phone)),
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.br,
									WebLink(h, CvScreen.contacts.email),
									' · ',
									WebLink(h, CvScreen.contacts.github),
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.br,
									'PEC ',
									WebLink(h, CvScreen.contacts.pec),
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.br,
									WebLink(h, CvScreen.website),
									' · VAT ',
									// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
									h.span
										// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
										.class('cv-number')
										.children(CvScreen.profile.vat)
								)
							)
					),
					WebSection(
						h,
						'Technical Skills',
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.dl.children(
							Array.map(CvScreen.skills, skill =>
								// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
								h.div.key(skill.area).children(h.dt.children(`${skill.area}:`), h.dd.children(skill.items))
							)
						)
					),
					WebSection(
						h,
						'Work Experience',
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.div
							// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
							.class('cv-entries')
							.children(
								Array.map(CvScreen.experience, job =>
									Entry(h, {
										...job,
										// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
										body: h.ul.children(Array.map(job.highlights, item => h.li.key(item).children(item))),
										period: true
									})
								)
							)
					),
					WebSection(
						h,
						'Projects',
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.div
							// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
							.class('cv-entries')
							.children(
								Array.map(CvScreen.projects, project =>
									Entry(h, {
										aside: WebLink(h, project.repository),
										// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
										body: h.p.children(project.description),
										details: project.details,
										title: project.title
									})
								)
							)
					),
					WebSection(h, 'Education & Languages', [
						...Array.map(CvScreen.education, entry => Entry(h, {...entry, period: true})),
						// oxlint-disable-next-line @deslop/lint/components-first -- the printable CV lays out its own text so ATS parsers read it in order
						h.p.children(h.strong.children('Languages:'), ' ', CvScreen.languages)
					])
				)
			)
	)
}
