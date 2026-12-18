import {Array, Option, Predicate, Record, String, pipe} from 'effect'

import type {Plugin} from 'vite-plus'

import {CvScreen, cvBody, escaped, link} from '#cv/screen.ts'
import {ProfileScreen, SECTION_TITLES} from '#profile/shared.ts'

const description = `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`
const cvDescription = `${CvScreen.title}: ${CvScreen.profile.title}. ${CvScreen.summary}`
const cvUrl = `https://${CvScreen.profile.portfolio}${ProfileScreen.cvPath}`

// The page as plain HTML, for readers that run no script and for a page whose script fails or never arrives: shown at once without script, after a moment while the app is still empty, and hidden once the app draws. Its look is inline, since the stylesheet arrives with the script.
const FALLBACK_STYLE = `/* design-scale: off -- the page without script, in the reader's own system type */#portfolio-fallback{animation:portfolio-fallback 0s 2s both;box-sizing:border-box;color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;margin:0 auto;max-width:44rem;padding:max(1.5rem,env(safe-area-inset-top)) max(1rem,env(safe-area-inset-right)) max(1.5rem,env(safe-area-inset-bottom)) max(1rem,env(safe-area-inset-left))}#portfolio-fallback a{display:inline-block;min-height:24px;padding-block:2px}#portfolio-fallback :focus-visible{outline:2px solid;outline-offset:2px}#root:not(:empty)~#portfolio-fallback{display:none}@keyframes portfolio-fallback{from{visibility:hidden}}`

export const profilePlugins = [
	{
		// Vite builds one HTML entry: the CV route gets a copy whose head and fallback body read the CV.
		generateBundle: {
			handler(_options, bundle) {
				const index = bundle['index.html']
				if (index?.type !== 'asset' || !Predicate.isString(index.source)) return
				const noScript = cvBody()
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
						String.replace(
							/<div id="portfolio-fallback">[\s\S]*?<\/div>/u,
							`<div id="portfolio-fallback">${noScript}</div>`
						)
					),
					type: 'asset'
				})
			},
			order: 'post'
		},
		name: 'portfolio-document',
		transformIndexHtml: (_html, context) => [
			// The Latin faces the page draws in, fetched alongside the script so the first drawing already has them.
			...pipe(
				Record.keys({...context.bundle}),
				Array.filter(name =>
					Option.isSome(String.match(name, /^assets\/geist(?:-mono)?-latin-wght-normal-[\w-]+\.woff2$/u))
				),
				Array.map(name => ({
					attrs: {as: 'font', crossorigin: '', href: `/${name}`, rel: 'preload', type: 'font/woff2'},
					injectTo: 'head' as const,
					tag: 'link'
				}))
			),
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
			{children: FALLBACK_STYLE, injectTo: 'head', tag: 'style'},
			{children: [{children: '#portfolio-fallback{animation:none}', tag: 'style'}], injectTo: 'head', tag: 'noscript'},
			{
				attrs: {id: 'portfolio-fallback'},
				children: Array.join(
					[
						`<h1>${escaped(ProfileScreen.name)}</h1>`,
						`<p>${escaped(description)}</p>`,
						`<p>${escaped(ProfileScreen.profile.location)}</p>`,
						`<h2>${SECTION_TITLES.experience}</h2><ul>`,
						...Array.map(
							ProfileScreen.experience,
							job => `<li>${escaped(`${job.role}, ${job.company} (${job.period})`)}</li>`
						),
						`</ul><h2>${SECTION_TITLES.projects}</h2><ul>`,
						...Array.map(
							ProfileScreen.projects,
							project => `<li>${link({href: project.href, value: project.name})}: ${escaped(project.description)}</li>`
						),
						`</ul><h2>${SECTION_TITLES.skills}</h2><ul>`,
						...Array.map(ProfileScreen.skills, skill => `<li>${escaped(`${skill.area}: ${skill.items}`)}</li>`),
						`</ul><h2>${SECTION_TITLES.education}</h2><ul>`,
						...Array.map(
							ProfileScreen.education,
							study => `<li>${escaped(`${study.title}, ${Array.join(study.details, ', ')} (${study.period})`)}</li>`
						),
						`</ul><h2>${SECTION_TITLES.languages}</h2><p>${escaped(ProfileScreen.languageSummary)}</p>`,
						'<h2>Contact</h2><ul>',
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
				// After the app's root, so the root's first drawing hides it.
				injectTo: 'body',
				tag: 'div'
			}
		]
	}
] satisfies Plugin[]
