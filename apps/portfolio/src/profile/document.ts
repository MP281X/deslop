import {Array, Option, Predicate, Record, String, pipe} from 'effect'

import type {Plugin} from 'vite-plus'

import {CvScreen, escaped} from '#cv/screen.ts'
import {ProfileScreen} from '#profile/shared.ts'

const description = `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`
const cvDescription = `${CvScreen.title}: ${CvScreen.profile.title}. ${CvScreen.summary}`
const cvUrl = `https://${CvScreen.profile.portfolio}${ProfileScreen.cvPath}`

export const profilePlugins = [
	{
		// Vite builds one HTML entry: the CV route gets a copy whose head names the CV.
		generateBundle: {
			handler(_options, bundle) {
				const index = bundle['index.html']
				if (index?.type !== 'asset' || !Predicate.isString(index.source)) return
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
						String.replace(/<meta content="[^"]*" property="og:url">/u, `<meta content="${cvUrl}" property="og:url">`)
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
			}
		]
	}
] satisfies Plugin[]
