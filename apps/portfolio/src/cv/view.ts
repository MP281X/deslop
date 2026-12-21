import {Array, Function, Schema, pipe} from 'effect'
import type {Effect, Stream} from 'effect'

import {AtomRegistry} from 'effect/reactivity'
import {Command, Component, Head, Subscription} from 'effect/ui'

import type {WebHost, WebVocabulary} from '@deslop/components/web/page'
import {
	CvBar,
	CvBreak,
	CvBullets,
	CvEntries,
	CvEntry,
	CvHead,
	CvLabelled,
	CvLink,
	CvNumber,
	CvPage,
	CvPrint,
	CvSection,
	CvSheet,
	CvSkills,
	CvText
} from '@deslop/components/web/portfolio'

import {CvScreen} from './screen.ts'

import {SECTION_TITLES} from '#profile/shared.ts'

// One A4 page whose text ATS parsers read in order.
function Sheet<M>(h: WebHost<M>) {
	return CvSheet(h).children(
		CvHead(h, {
			address: [
				`${CvScreen.profile.location} · `,
				CvNumber(h, CvLink(h, CvScreen.contacts.phone)),
				CvBreak(h),
				CvLink(h, CvScreen.contacts.email),
				' · ',
				CvLink(h, CvScreen.contacts.github),
				CvBreak(h),
				'PEC ',
				CvLink(h, CvScreen.contacts.pec),
				CvBreak(h),
				CvLink(h, CvScreen.website),
				' · VAT ',
				CvNumber(h, CvScreen.profile.vat)
			],
			firstName: CvScreen.profile.firstName,
			lastName: CvScreen.profile.lastName,
			role: CvScreen.profile.title,
			summary: CvScreen.summary
		}),
		CvSection(h, SECTION_TITLES.skills, CvSkills(h, CvScreen.skills)),
		CvSection(
			h,
			SECTION_TITLES.experience,
			CvEntries(h).children(
				Array.map(CvScreen.experience, job => CvEntry(h, {...job, body: CvBullets(h, job.highlights), period: true}))
			)
		),
		CvSection(
			h,
			SECTION_TITLES.projects,
			CvEntries(h).children(
				Array.map(CvScreen.projects, project =>
					CvEntry(h, {
						aside: CvLink(h, project.repository),
						body: CvText(h, project.description),
						details: project.details,
						title: project.title
					})
				)
			)
		),
		// The languages close the education, so the page keeps its one A4 sheet.
		CvSection(h, SECTION_TITLES.education, [
			...Array.map(CvScreen.education, entry => CvEntry(h, {...entry, period: true})),
			CvLabelled(h, SECTION_TITLES.languages, CvScreen.languages)
		])
	)
}

// The sheet the profile carries for paper alone, so printing either page prints the CV.
export function PrintedCv<M>(h: WebHost<M>) {
	return CvPrint(h).children(Sheet(h))
}

// The printable CV under a bar that only the screen shows. The sheet never waits for `beacon`, which counts its reader.
export function CvDocument(
	elements: WebVocabulary,
	host: {readonly beacon: Stream.Stream<never, never, AtomRegistry.AtomRegistry>; readonly print: Effect.Effect<void>}
) {
	const Print = Command.make('Portfolio/Print', {args: {}}, () => host.print)
	return pipe(
		Component.withElements(elements)({message: Schema.Literal('Print'), model: Schema.Void, name: 'PortfolioCV'}).make({
			head: () => [Head.title(CvScreen.title)],
			init: Function.constUndefined,
			subscriptions: () => [Subscription.make('beacon', host.beacon)],
			update: $ => $.run(Command.asNoop(Print.make({}))),
			view: h =>
				CvPage(h).children(CvBar(h, {back: 'Portfolio', home: CvScreen.homePath, print: 'Print'}), h.lazy(Sheet))
		}),
		Component.provide(AtomRegistry.layer)
	)
}
