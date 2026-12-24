import {Array, Function, Schema, pipe} from 'effect'
import type {Stream} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {Component, Head, Subscription} from 'effect/ui'
import type {View} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import type {WebHost, WebVocabulary} from '@deslop/components/web/page'

import {CvScreen} from './screen.ts'

import {SECTION_TITLES} from '#profile/shared.ts'

// A link the CV prints as its text.
function link<M>(h: WebHost<M>, target: {readonly href: string; readonly value: string}) {
	return h.a.attr('href', target.href).children(target.value)
}

function section<M>(h: WebHost<M>, title: string, body: View.Input<M>) {
	return h.section.children(h.h2.children(title), body)
}

// ATS parsers read the PDF's text, not its layout: the title and details share a heading split by visible dots, never by a gap alone; the aside is a separate, right-aligned span.
function entry<M>(
	h: WebHost<M>,
	input: {
		readonly aside: View.Input<M>
		readonly body?: View.Input<M>
		readonly details: readonly string[]
		readonly period?: boolean
		readonly title: string
	}
) {
	return h.div
		.key(input.title)
		.class('cv-entry')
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

// One A4 page whose text ATS parsers read in order, in English.
function Sheet<M>(h: WebHost<M>) {
	return h.article.attr('lang', 'en').children(
		h.header.children(
			// The head's grid is drawn as lines, so PDF viewers cannot drop background tiles.
			h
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
							.attrs({stroke: 'currentColor', x1: '0', x2: '100%', y1: `${line * 26 + 0.5}`, y2: `${line * 26 + 0.5}`})
					)
				),
			h.h1.children(`${CvScreen.profile.firstName} `, h.span.children(CvScreen.profile.lastName)),
			h.div
				.class('cv-intro')
				.children(
					h.div.children(h.p.class('cv-role').children(CvScreen.profile.title), h.p.children(CvScreen.summary)),
					h.address.children(
						`${CvScreen.profile.location} · `,
						h.span.class('cv-number').children(link(h, CvScreen.contacts.phone)),
						h.br,
						link(h, CvScreen.contacts.email),
						' · ',
						link(h, CvScreen.contacts.github),
						h.br,
						'PEC ',
						link(h, CvScreen.contacts.pec),
						h.br,
						link(h, CvScreen.website),
						' · VAT ',
						h.span.class('cv-number').children(CvScreen.profile.vat)
					)
				)
		),
		section(
			h,
			SECTION_TITLES.skills,
			h.dl.children(
				Array.map(CvScreen.skills, skill =>
					h.div.key(skill.area).children(h.dt.children(`${skill.area}:`), h.dd.children(skill.items))
				)
			)
		),
		section(
			h,
			SECTION_TITLES.experience,
			h.div
				.class('cv-entries')
				.children(
					Array.map(CvScreen.experience, job =>
						entry(h, {
							...job,
							body: h.ul.children(Array.map(job.highlights, item => h.li.key(item).children(item))),
							period: true
						})
					)
				)
		),
		section(
			h,
			SECTION_TITLES.projects,
			h.div
				.class('cv-entries')
				.children(
					Array.map(CvScreen.projects, project =>
						entry(h, {
							aside: link(h, project.repository),
							body: h.p.children(project.description),
							details: project.details,
							title: project.title
						})
					)
				)
		),
		// The languages close the education, so the page keeps its one A4 sheet.
		section(h, SECTION_TITLES.education, [
			...Array.map(CvScreen.education, study => entry(h, {...study, period: true})),
			h.p.children(h.strong.children(`${SECTION_TITLES.languages}:`), ' ', CvScreen.languages)
		])
	)
}

// The sheet the profile carries for paper alone, so printing either page prints the CV.
export function PrintedCv<M>(h: WebHost<M>) {
	return h.div.class('portfolio-print').children(Sheet(h))
}

// The printable CV under a bar that only the screen shows. The sheet never waits for `beacon`, which joins the room.
export function CvDocument(
	elements: WebVocabulary,
	host: {readonly beacon: Stream.Stream<never, never, AtomRegistry.AtomRegistry>}
) {
	return pipe(
		Component.withElements(elements)({message: Schema.Never, model: Schema.Void, name: 'PortfolioCV'}).make({
			head: () => [Head.title(CvScreen.title)],
			init: Function.constUndefined,
			subscriptions: () => [Subscription.make('beacon', host.beacon)],
			update: Function.constUndefined,
			view: h =>
				h.main
					.class('portfolio-cv')
					.attrs({tabindex: '0'})
					.children(
						h.header.class('portfolio-cv-bar').children(
							// The whole bar's height is the link's target.
							h.a.attr('href', CvScreen.homePath).children('← Portfolio'),
							// Print also saves a PDF. The button's own markup prints, so it works from the first paint and without the app's code.
							h.button
								.attrs({'aria-label': 'Print or save as PDF', onclick: 'print()', type: 'button'})
								.children(Icon(h, 'printer'))
						),
						h.lazy(Sheet)
					)
		}),
		Component.provide(AtomRegistry.layer)
	)
}
