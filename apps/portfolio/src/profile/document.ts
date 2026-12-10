import {Array, Predicate, Record, String, pipe} from 'effect'

import tailwindcss from '@tailwindcss/vite'
import type {Plugin} from 'vite-plus'

import {CvScreen} from '#cv/screen.ts'
import {ProfileScreen} from '#profile/screen.ts'

const description = `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`
const cvDescription = `${CvScreen.title}: ${CvScreen.profile.title}. ${CvScreen.summary}`
const cvUrl = `https://${CvScreen.profile.portfolio}${ProfileScreen.cvPath}`

function escaped(text: string) {
	return pipe(
		text,
		String.replaceAll('&', '&amp;'),
		String.replaceAll('<', '&lt;'),
		String.replaceAll('>', '&gt;'),
		String.replaceAll('"', '&quot;')
	)
}

function link(target: {href: string; value: string}) {
	return `<a href="${escaped(target.href)}">${escaped(target.value)}</a>`
}

// Link previews and readers that run no script read the HTML alone: it names the person on both routes and carries the profile as plain text, which the app replaces once it runs.
const profileDocument = {
	name: 'portfolio-document',
	transformIndexHtml: () => [
		{children: escaped(`${ProfileScreen.name} – ${ProfileScreen.profile.title}`), injectTo: 'head', tag: 'title'},
		{attrs: {content: ProfileScreen.name, name: 'author'}, injectTo: 'head', tag: 'meta'},
		{attrs: {content: description, name: 'description'}, injectTo: 'head', tag: 'meta'},
		{attrs: {content: 'profile', property: 'og:type'}, injectTo: 'head', tag: 'meta'},
		{attrs: {content: ProfileScreen.name, property: 'og:title'}, injectTo: 'head', tag: 'meta'},
		{attrs: {content: description, property: 'og:description'}, injectTo: 'head', tag: 'meta'},
		{
			attrs: {content: `https://${ProfileScreen.profile.portfolio}/`, property: 'og:url'},
			injectTo: 'head',
			tag: 'meta'
		},
		{
			children: Array.join(
				[
					`<h1>${escaped(ProfileScreen.name)}</h1>`,
					`<p>${escaped(description)}</p>`,
					`<p>${escaped(ProfileScreen.profile.location)}</p>`,
					'<h2>Experience</h2><ul>',
					...Array.map(
						ProfileScreen.experience,
						job => `<li>${escaped(`${job.role}, ${job.company} (${job.period})`)}</li>`
					),
					'</ul><h2>Projects</h2><ul>',
					...Array.map(
						ProfileScreen.projects,
						project => `<li>${link({href: project.href, value: project.name})}: ${escaped(project.description)}</li>`
					),
					'</ul><h2>Contact</h2><ul>',
					...Array.map(
						Record.values(ProfileScreen.contacts),
						contact => `<li>${escaped(contact.label)}: ${link(contact)}</li>`
					),
					`<li>${link({href: ProfileScreen.cvPath, value: 'CV'})}</li></ul>`,
					// Italian law asks a VAT holder's website to show the number on its home page.
					`<p>VAT ${escaped(ProfileScreen.profile.vat)}</p>`
				],
				''
			),
			injectTo: 'body-prepend',
			tag: 'noscript'
		}
	]
} satisfies Plugin

// Vite builds one HTML entry: the CV route gets a copy whose head and no-script body read the CV.
const cvDocument = {
	generateBundle: {
		handler(_options, bundle) {
			const index = bundle['index.html']
			if (index?.type !== 'asset' || !Predicate.isString(index.source)) return
			const noScript = Array.join(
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
					'<h2>Technical Skills</h2><ul>',
					...Array.map(CvScreen.skills, skill => `<li>${escaped(`${skill.area}: ${skill.items}`)}</li>`),
					'</ul><h2>Work Experience</h2><ul>',
					...Array.flatMap(CvScreen.experience, job => [
						`<li>${escaped(`${job.title}, ${Array.join(job.details, ', ')} (${job.aside})`)}<ul>`,
						...Array.map(job.highlights, highlight => `<li>${escaped(highlight)}</li>`),
						'</ul></li>'
					]),
					'</ul><h2>Projects</h2><ul>',
					...Array.map(
						CvScreen.projects,
						project =>
							`<li>${escaped(`${project.title}, ${Array.join(project.details, ', ')}`)} (${link(project.repository)}): ${escaped(project.description)}</li>`
					),
					'</ul><h2>Education & Languages</h2><ul>',
					...Array.map(
						CvScreen.education,
						entry => `<li>${escaped(`${entry.title}, ${Array.join(entry.details, ', ')} (${entry.aside})`)}</li>`
					),
					`<li>${escaped(CvScreen.languages)}</li></ul>`
				],
				''
			)
			this.emitFile({
				fileName: 'cv.html',
				source: pipe(
					index.source,
					String.replace(/<title>[^<]*<\/title>/u, `<title>${escaped(CvScreen.title)}</title>`),
					String.replace(
						/<meta content="[^"]*" name="description">/u,
						`<meta content="${escaped(cvDescription)}" name="description">`
					),
					String.replace(
						/<meta content="[^"]*" property="og:title">/u,
						`<meta content="${escaped(CvScreen.title)}" property="og:title">`
					),
					String.replace(
						/<meta content="[^"]*" property="og:description">/u,
						`<meta content="${escaped(cvDescription)}" property="og:description">`
					),
					String.replace(/<meta content="[^"]*" property="og:url">/u, `<meta content="${cvUrl}" property="og:url">`),
					String.replace(/<noscript>[\s\S]*?<\/noscript>/u, `<noscript>${noScript}</noscript>`)
				),
				type: 'asset'
			})
		},
		order: 'post'
	},
	name: 'portfolio-cv-document'
} satisfies Plugin

export const profilePlugins = [tailwindcss({optimize: true}), profileDocument, cvDocument]
