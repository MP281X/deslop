import {Array, Predicate, Schema, pipe} from 'effect'

import {SymbolName} from '@deslop/components/model'
import {sections} from '@deslop/components/sections'

const CV_PATH = '/cv'
// The single source for the home page and the CV, cut to what fits one printed A4 page.

const PROFILE = {
	firstName: 'Matteo',
	lastName: 'Paludgnach',
	location: 'Moimacco (UD), Italy',
	portfolio: 'portfolio.mp281x.xyz',
	title: 'Full-Stack TypeScript Developer',
	vat: 'IT03224930309'
}

const CONTACTS = {
	email: {href: 'mailto:matteo@mp281x.xyz', label: 'Email', value: 'matteo@mp281x.xyz'},
	github: {href: 'https://github.com/MP281X', label: 'GitHub', value: 'github.com/MP281X'},
	pec: {href: 'mailto:matteo.paludgnach@pec.it', label: 'PEC', value: 'matteo.paludgnach@pec.it'},
	phone: {href: 'tel:+393518853376', label: 'Phone', value: '+39 351 885 3376'}
}

const SKILLS = [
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
] as const satisfies readonly {readonly area: string; readonly items: string; readonly symbol: SymbolName}[]

const PROJECTS = [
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
]

const EXPERIENCE = [
	{
		company: 'Datapizza',
		highlights: [
			'Building Dual, Datapizza’s platform for AI agents and workflow automation',
			'Reworked the frontend architecture and the monorepo’s build, lint and CI tooling'
		],
		note: 'Freelance',
		period: 'Sep 2026 – Present',
		role: 'Full-Stack Developer'
	},
	{
		company: 'Humans.Tech',
		highlights: [
			'Set up the shared frontend architecture and tooling for new products',
			'Built chat interfaces for conversations between people and with AI agents',
			'Built UI primitives such as tables and virtualized lists for large datasets'
		],
		location: 'Frosinone, Italy',
		period: 'Apr 2026 – Jul 2026',
		role: 'Frontend Developer'
	},
	{
		company: 'Tinexta Cyber',
		highlights: [
			'Built a real-time inventory of devices and cabling for a major telecom company',
			'Used ElectricSQL in the React frontend to sync every change live to all connected users',
			'Generated a typed API client from the backend’s OpenAPI schema',
			'Containerized and deployed services with Docker'
		],
		location: 'Udine, Italy',
		period: 'Oct 2024 – Mar 2026',
		role: 'Full-Stack Developer'
	},
	{
		company: 'Altitudo',
		highlights: [
			'Migrated the build system from Create React App to Vite',
			'Improved rendering performance with targeted memoization'
		],
		location: 'Salzburg, Austria',
		note: 'Erasmus Internship',
		period: 'Jan 2024 – Mar 2024',
		role: 'Frontend Developer'
	},
	{
		company: 'BizAway',
		highlights: [
			'Built a type-safe end-to-end API testing framework on the OpenAPI schema',
			'Built a type-safe email template framework from TSX components'
		],
		location: 'Spilimbergo, Italy',
		note: 'Internship',
		period: 'Jun 2023 – Aug 2023',
		role: 'Backend Developer'
	}
]

// The degree heads each study, then its school and grade, on every page.
const EDUCATION = [{details: ['ITS Alto Adriatico', '95/100'], period: '2022 – 2024', title: 'Cloud Developer Diploma'}]

const LANGUAGES = [
	{language: 'Italian', level: 'Native'},
	{language: 'English', level: 'C1'},
	{language: 'Spanish', level: 'Basic'}
]

// The profile's head, then each section under its heading; the visit's reading time counts each by this name.
export type SectionName = typeof SectionName.Type
export const SectionName = Schema.Literals(['profile', 'experience', 'projects', 'skills', 'education', 'languages'])

// A job's role, note and place, as every view names them under its company.
const JOBS = Array.map(EXPERIENCE, job => ({
	...job,
	details: Array.filter([job.role, job.note, job.location], Predicate.isNotUndefined)
}))

const name = `${PROFILE.firstName} ${PROFILE.lastName}`

// Each section's heading, the same words on the web, the iPhone and the MCP view.
export const SECTION_TITLES = {
	education: 'Education',
	experience: 'Experience',
	languages: 'Languages',
	projects: 'Projects',
	skills: 'Skills'
} as const satisfies Record<Exclude<SectionName, 'profile'>, string>

// A contact's mark: a shared symbol, or GitHub's own mark where the web draws it.
export type ReachMark = typeof ReachMark.Type
export const ReachMark = Schema.Union([SymbolName, Schema.Literal('github')])

// One way to reach the person: what it is called, where it goes and its mark.
export type Reach = {readonly href: string; readonly label: string; readonly symbol: ReachMark; readonly value: string}

// Portfolio's one section on the iPhone, declared once.
export const SECTIONS = sections([{id: 'cv', key: 'c', label: 'CV', symbol: 'doc.text'}] as const)

export const ProfileScreen = {
	contacts: CONTACTS,
	// The CV as the web's head offers it, after the ways to reach the person; the iPhone prints it from its bar instead.
	cv: {href: CV_PATH, label: 'CV', symbol: 'doc.text', value: `${PROFILE.portfolio}${CV_PATH}`} satisfies Reach,
	cvPath: CV_PATH,
	documentTitle: `${PROFILE.firstName} ${PROFILE.lastName} – ${PROFILE.title}`,
	education: EDUCATION,
	experience: JOBS,
	languageSummary: pipe(
		LANGUAGES,
		Array.map(entry => `${entry.language} (${entry.level})`),
		Array.join(' · ')
	),
	languages: LANGUAGES,
	name,
	profile: PROFILE,
	projects: PROJECTS,
	// The ways to reach the person in one tap, once each, under the name on every surface.
	reach: [
		{...CONTACTS.email, symbol: 'envelope'},
		{...CONTACTS.phone, label: 'Call', symbol: 'phone'},
		{...CONTACTS.github, symbol: 'github'}
	] satisfies readonly Reach[],
	skills: SKILLS,
	// A project's source, in the same words on every surface.
	sourceLabel: 'Source on GitHub',
	summary: 'Building AI agents and web apps end to end with Effect and React.'
} as const
