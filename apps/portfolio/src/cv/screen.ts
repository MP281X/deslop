import {Array, String, pipe} from 'effect'

import {PortfolioRoute, ProfileScreen} from '#profile/shared.ts'

const homePath = PortfolioRoute.print(PortfolioRoute.Home())
const website = {href: `https://${ProfileScreen.profile.portfolio}`, value: ProfileScreen.profile.portfolio}

export const CvScreen = {
	contacts: ProfileScreen.contacts,
	education: Array.map(ProfileScreen.education, entry => ({
		aside: entry.period,
		details: entry.details,
		title: entry.title
	})),
	experience: Array.map(ProfileScreen.experience, job => ({
		aside: job.period,
		details: job.details,
		highlights: job.highlights,
		title: job.company
	})),
	homePath,
	languages: ProfileScreen.languageSummary,
	profile: ProfileScreen.profile,
	projects: Array.map(ProfileScreen.projects, project => ({
		description: project.description,
		details: [project.role],
		repository: {href: project.href, value: String.replace(project.href, 'https://', '')},
		title: project.name
	})),
	skills: ProfileScreen.skills,
	summary: ProfileScreen.summary,
	title: `${ProfileScreen.name} CV`,
	website
}

export function escaped(text: string) {
	return pipe(
		text,
		String.replaceAll('&', '&amp;'),
		String.replaceAll('<', '&lt;'),
		String.replaceAll('>', '&gt;'),
		String.replaceAll('"', '&quot;')
	)
}
