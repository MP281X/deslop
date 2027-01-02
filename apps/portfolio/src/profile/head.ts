import {ProfileScreen} from './shared.ts'

const ORIGIN = `https://${ProfileScreen.profile.portfolio}`
const SUMMARY = `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`

// What a page's head says of it, to a search engine and wherever its address is shared.
function headOf(page: {
	readonly image: string
	readonly imageAlt: string
	readonly path: string
	readonly shared: string
	readonly summary: string
	readonly title: string
}) {
	const url = `${ORIGIN}${page.path}`
	const imageUrl = `${ORIGIN}${page.image}`
	return `<title>${page.title}</title>
		<link rel="canonical" href="${url}" />
		<meta name="author" content="${ProfileScreen.name}" />
		<meta name="description" content="${page.summary}" />
		<meta property="og:type" content="profile" />
		<meta property="og:title" content="${page.shared}" />
		<meta property="og:description" content="${page.summary}" />
		<meta property="og:url" content="${url}" />
		<meta property="og:image" content="${imageUrl}" />
		<meta property="og:image:type" content="image/png" />
		<meta property="og:image:width" content="1200" />
		<meta property="og:image:height" content="630" />
		<meta property="og:image:alt" content="${page.imageAlt}" />
		<meta name="twitter:card" content="summary_large_image" />
		<meta name="twitter:title" content="${page.shared}" />
		<meta name="twitter:description" content="${page.summary}" />
		<meta name="twitter:image" content="${imageUrl}" />
		<meta name="twitter:image:alt" content="${page.imageAlt}" />`
}

export const PROFILE_HEAD = headOf({
	image: '/og.png',
	imageAlt: ProfileScreen.documentTitle,
	path: '/',
	shared: ProfileScreen.name,
	summary: SUMMARY,
	title: ProfileScreen.documentTitle
})
export const CV_HEAD = headOf({
	image: '/og-cv.png',
	imageAlt: `${ProfileScreen.cvTitle} – ${ProfileScreen.profile.title}`,
	path: ProfileScreen.cvPath,
	shared: ProfileScreen.cvTitle,
	summary: `${ProfileScreen.cvTitle}: ${SUMMARY}`,
	title: ProfileScreen.cvTitle
})
