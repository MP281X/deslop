import {Array, Predicate, String, pipe} from 'effect'

import {PortfolioRoute} from '#app'

import {ProfileScreen} from '#profile/screen.ts'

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
		details: Array.filter([job.role, job.note, job.location], Predicate.isNotUndefined),
		highlights: job.highlights,
		title: job.company
	})),
	homePath,
	languages: pipe(
		ProfileScreen.languages,
		Array.map(entry => `${entry.language} (${entry.level})`),
		Array.join(' · ')
	),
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
