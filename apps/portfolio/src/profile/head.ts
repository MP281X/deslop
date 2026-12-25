import {ProfileScreen} from './shared.ts'

const SUMMARY = `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`

// What a page's head says of it, to a search engine and wherever its address is shared.
function headOf(page: {
	readonly path: string
	readonly shared: string
	readonly summary: string
	readonly title: string
}) {
	return `<title>${page.title}</title>
		<meta name="author" content="${ProfileScreen.name}" />
		<meta name="description" content="${page.summary}" />
		<meta property="og:type" content="profile" />
		<meta property="og:title" content="${page.shared}" />
		<meta property="og:description" content="${page.summary}" />
		<meta property="og:url" content="https://${ProfileScreen.profile.portfolio}${page.path}" />`
}

export const PROFILE_HEAD = headOf({
	path: '/',
	shared: ProfileScreen.name,
	summary: SUMMARY,
	title: ProfileScreen.documentTitle
})
export const CV_HEAD = headOf({
	path: ProfileScreen.cvPath,
	shared: ProfileScreen.cvTitle,
	summary: `${ProfileScreen.cvTitle}: ${SUMMARY}`,
	title: ProfileScreen.cvTitle
})
