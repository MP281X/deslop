import {Array} from 'effect'

import '@deslop/components/web/portfolio-cv.css'
import type {WebHost} from '@deslop/components/web/page'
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
	CvSection,
	CvSheet,
	CvSkills,
	CvText
} from '@deslop/components/web/portfolio'

import {CvScreen} from './screen.ts'

import {SECTION_TITLES} from '#profile/shared.ts'

// The printable CV: one A4 page whose text ATS parsers read in order, under a bar that only the screen shows.
export function WebCv(h: WebHost<'Print'>) {
	return CvPage(h).children(
		CvBar(h, {back: 'Portfolio', home: CvScreen.homePath, print: 'Print'}),
		CvSheet(h).children(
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
	)
}
