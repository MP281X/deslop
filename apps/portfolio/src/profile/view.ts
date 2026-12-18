import {Array} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from '@deslop/components/web/page'
import {
	ProfileColumn,
	ProfileEntry,
	ProfileHead,
	ProfileHighlights,
	ProfileLanguages,
	ProfileMeta,
	ProfileSection,
	ProfileSkill,
	ProfileSource,
	ProfileStudy,
	ProfileText
} from '@deslop/components/web/portfolio'

import {ProfileScreen, SECTION_TITLES, SectionName} from './shared.ts'

// Where a link points from a page that is not the profile's own, such as the MCP view inside a host's frame: the public site's address, never a path.
export type Linked = (href: string) => string

// The profile as the page reads it: the head with each way to reach the person once, then each section under its heading. `linked` turns the CV's path into an address where a page needs one.
export function ReadingSections<M>(h: WebHost<M>, linked: Linked = href => href) {
	const sections = {
		education: () =>
			ProfileSection(h, {
				body: Array.map(ProfileScreen.education, entry =>
					ProfileStudy(h, {details: Array.join(entry.details, ' · '), period: entry.period, title: entry.title})
				),
				name: 'education',
				title: SECTION_TITLES.education
			}),
		// Each job names the company and role over its period and what was done there.
		experience: () =>
			ProfileSection(h, {
				body: Array.map(ProfileScreen.experience, job =>
					ProfileEntry(h, {
						body: [ProfileMeta(h, job.period), ProfileHighlights(h, job.highlights)],
						kind: 'job',
						line: Array.join(job.details, ' · '),
						name: job.company
					})
				),
				name: 'experience',
				title: SECTION_TITLES.experience
			}),
		languages: () =>
			ProfileSection(h, {
				body: ProfileLanguages(h, ProfileScreen.languages),
				name: 'languages',
				title: SECTION_TITLES.languages
			}),
		profile: () =>
			ProfileHead(h, {
				actions: [...ProfileScreen.reach, {...ProfileScreen.cv, href: linked(ProfileScreen.cv.href)}],
				actionsLabel: 'Contact and CV',
				location: ProfileScreen.profile.location,
				name: ProfileScreen.name,
				role: ProfileScreen.profile.title,
				section: 'profile',
				summary: ProfileScreen.summary
			}),
		// Each project names itself and what it is over its description, its stack and its source.
		projects: () =>
			ProfileSection(h, {
				body: Array.map(ProfileScreen.projects, project =>
					ProfileEntry(h, {
						body: [
							ProfileText(h, project.description),
							ProfileMeta(h, project.stack),
							ProfileSource(h, {href: project.href, label: ProfileScreen.sourceLabel, name: project.name})
						],
						kind: 'project',
						line: project.role,
						name: project.name
					})
				),
				name: 'projects',
				title: SECTION_TITLES.projects
			}),
		skills: () =>
			ProfileSection(h, {
				body: Array.map(ProfileScreen.skills, skill => ProfileSkill(h, skill)),
				name: 'skills',
				title: SECTION_TITLES.skills
			})
	} satisfies Record<SectionName, () => View.Input<M>>
	return ProfileColumn(h).children(Array.map(SectionName.literals, name => sections[name]()))
}
