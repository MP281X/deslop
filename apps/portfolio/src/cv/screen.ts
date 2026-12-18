import {Array, String, pipe} from 'effect'

import {PortfolioRoute} from '#app'

import {ProfileScreen, SECTION_TITLES} from '#profile/shared.ts'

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

export function link(target: {href: string; value: string}) {
	return `<a href="${escaped(target.href)}">${escaped(target.value)}</a>`
}

// The CV as plain HTML, from the same data as its page: the web's fallback for readers without script, and what the iPhone prints with no connection.
export function cvBody() {
	return Array.join(
		[
			`<h1>${escaped(CvScreen.title)}</h1>`,
			`<p>${escaped(`${CvScreen.profile.title}. ${CvScreen.summary}`)}</p>`,
			`<p>${escaped(CvScreen.profile.location)}</p>`,
			'<h2>Contact</h2><ul>',
			...Array.map(
				[
					CvScreen.contacts.phone,
					CvScreen.contacts.email,
					CvScreen.contacts.github,
					CvScreen.contacts.pec,
					CvScreen.website
				],
				contact => `<li>${escaped(contact.value)}: ${link(contact)}</li>`
			),
			`<li>${escaped(`VAT ${CvScreen.profile.vat}`)}</li></ul>`,
			`<h2>${SECTION_TITLES.skills}</h2><ul>`,
			...Array.map(CvScreen.skills, skill => `<li>${escaped(`${skill.area}: ${skill.items}`)}</li>`),
			`</ul><h2>${SECTION_TITLES.experience}</h2><ul>`,
			...Array.flatMap(CvScreen.experience, job => [
				`<li>${escaped(`${job.title}, ${Array.join(job.details, ', ')} (${job.aside})`)}<ul>`,
				...Array.map(job.highlights, highlight => `<li>${escaped(highlight)}</li>`),
				'</ul></li>'
			]),
			`</ul><h2>${SECTION_TITLES.projects}</h2><ul>`,
			...Array.map(
				CvScreen.projects,
				project =>
					`<li>${escaped(`${project.title}, ${Array.join(project.details, ', ')}`)} (${link(project.repository)}): ${escaped(project.description)}</li>`
			),
			`</ul><h2>${SECTION_TITLES.education}</h2><ul>`,
			...Array.map(
				CvScreen.education,
				entry => `<li>${escaped(`${entry.title}, ${Array.join(entry.details, ', ')} (${entry.aside})`)}</li>`
			),
			`<li>${escaped(`${SECTION_TITLES.languages}: ${CvScreen.languages}`)}</li></ul>`
		],
		''
	)
}

// The whole printable CV as one document, styled inline for A4 paper since the iPhone has no stylesheet to load.
export function cvDocument() {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escaped(CvScreen.title)}</title><style>@page{margin:14mm}body{color:#0a0a0a;font:10pt/1.4 -apple-system,system-ui,sans-serif;margin:0}h1{font-size:18pt;margin:0 0 2pt}h2{border-bottom:0.5pt solid #64625d;font-size:11pt;margin:10pt 0 4pt;padding-bottom:2pt}p{margin:0 0 3pt}ul{margin:0;padding-left:12pt}li{break-inside:avoid;margin:0 0 2pt}a{color:inherit;text-decoration:none}</style></head><body>${cvBody()}</body></html>`
}
