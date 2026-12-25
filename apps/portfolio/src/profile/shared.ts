import {Array, pipe} from 'effect'

import {Route} from 'effect/ui'

// The single source for the home page and the CV, cut to what fits one printed A4 page.
const CV_PATH = '/cv'

const LANGUAGES = [
	{language: 'Italian', level: 'Native'},
	{language: 'English', level: 'C1'},
	{language: 'Spanish', level: 'Basic'}
]

const PROFILE = {
	firstName: 'Matteo',
	lastName: 'Paludgnach',
	location: 'Moimacco (UD), Italy',
	portfolio: 'portfolio.mp281x.xyz',
	title: 'Full-Stack TypeScript Developer',
	vat: 'IT03224930309'
}

const CONTACTS = {
	email: {href: 'mailto:matteo@mp281x.xyz', value: 'matteo@mp281x.xyz'},
	github: {href: 'https://github.com/MP281X', value: 'github.com/MP281X'},
	pec: {href: 'mailto:matteo.paludgnach@pec.it', value: 'matteo.paludgnach@pec.it'},
	phone: {href: 'tel:+393518853376', value: '+39 351 885 3376'}
}

const name = `${PROFILE.firstName} ${PROFILE.lastName}`

export type PortfolioRoute = typeof PortfolioRoute.Type
export const PortfolioRoute = Route.union({Cv: Route.make(CV_PATH), Home: Route.make('/')})

export const ProfileScreen = {
	contacts: CONTACTS,
	cvPath: CV_PATH,
	cvTitle: `${name} CV`,
	documentTitle: `${name} – ${PROFILE.title}`,
	// The degree heads each study, then its school and grade, on every page.
	education: [{details: ['ITS Alto Adriatico', '95/100'], period: '2022 – 2024', title: 'Cloud Developer Diploma'}],
	experience: [
		{
			company: 'Datapizza',
			details: ['Full-Stack Developer', 'Freelance'],
			highlights: [
				'Building Dual, Datapizza’s platform for AI agents and workflow automation',
				'Reworked the frontend architecture and the monorepo’s build, lint and CI tooling'
			],
			period: 'Sep 2026 – Present'
		},
		{
			company: 'Humans.Tech',
			details: ['Frontend Developer', 'Frosinone, Italy'],
			highlights: [
				'Set up the shared frontend architecture and tooling for new products',
				'Built chat interfaces for conversations between people and with AI agents',
				'Built UI primitives such as tables and virtualized lists for large datasets'
			],
			period: 'Apr 2026 – Jul 2026'
		},
		{
			company: 'Tinexta Cyber',
			details: ['Full-Stack Developer', 'Udine, Italy'],
			highlights: [
				'Built a real-time inventory of devices and cabling for a major telecom company',
				'Used ElectricSQL in the React frontend to sync every change live to all connected users',
				'Generated a typed API client from the backend’s OpenAPI schema',
				'Containerized and deployed services with Docker'
			],
			period: 'Oct 2024 – Mar 2026'
		},
		{
			company: 'Altitudo',
			details: ['Frontend Developer', 'Erasmus Internship', 'Salzburg, Austria'],
			highlights: [
				'Migrated the build system from Create React App to Vite',
				'Improved rendering performance with targeted memoization'
			],
			period: 'Jan 2024 – Mar 2024'
		},
		{
			company: 'BizAway',
			details: ['Backend Developer', 'Internship', 'Spilimbergo, Italy'],
			highlights: [
				'Built a type-safe end-to-end API testing framework on the OpenAPI schema',
				'Built a type-safe email template framework from TSX components'
			],
			period: 'Jun 2023 – Aug 2023'
		}
	],
	languageSummary: pipe(
		LANGUAGES,
		Array.map(entry => `${entry.language} (${entry.level})`),
		Array.join(' · ')
	),
	languages: LANGUAGES,
	name,
	profile: PROFILE,
	projects: [
		{
			description:
				'A template monorepo built for coding agents: generators, shared patterns, lint rules and skills keep the Effect web and iOS apps they write consistent and high quality.',
			href: 'https://github.com/MP281X/deslop',
			name: 'deslop',
			role: 'Monorepo Template for Coding Agents',
			stack: 'Effect · React · TypeScript · Expo · Vite+ · MCP'
		},
		{
			description: 'An open-source video platform with FFmpeg/HLS processing and real-time upload progress.',
			href: 'https://github.com/MP281X/blixter_video',
			name: 'blixter',
			role: 'Video Streaming Platform',
			stack: 'TypeScript · FFmpeg · PostgreSQL · Redis'
		}
	],
	// The ways to reach the person in one tap, once each, and the CV, under the name.
	reach: [
		{...CONTACTS.email, label: 'Email', symbol: 'envelope'},
		{...CONTACTS.phone, label: 'Call', symbol: 'phone'},
		{...CONTACTS.github, label: 'GitHub', symbol: 'github'},
		{href: CV_PATH, label: 'CV', symbol: 'doc.text'}
	],
	skills: [
		{
			area: 'Frontend',
			items: 'TypeScript, React, TanStack (Router, Query, Form, Table), Vite+ (Vite, Vitest, Oxlint)',
			symbol: 'display'
		},
		{area: 'Backend & Data', items: 'Effect, Node.js, Bun, PostgreSQL, Drizzle, OpenAPI, SSE', symbol: 'server.rack'},
		{area: 'AI', items: 'AI agents, MCP servers, Claude Code, Codex, OpenCode', symbol: 'sparkles'},
		{
			area: 'Cloud & DevOps',
			items: 'Docker, AWS, CI/CD (GitHub Actions, GitLab CI), OpenTelemetry, Git, Linux',
			symbol: 'square.stack.3d.up'
		}
	],
	summary: 'Building AI agents and web apps end to end with Effect and React.'
} as const
