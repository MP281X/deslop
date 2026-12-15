import {Array, Option, Predicate, Schema, String, pipe} from 'effect'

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
		icon: 'monitor',
		items: 'TypeScript, React, TanStack (Router, Query, Form, Table), Vite+ (Vite, Vitest, Oxlint)'
	},
	{area: 'Backend & Data', icon: 'hardDrives', items: 'Effect, Node.js, Bun, PostgreSQL, Drizzle, OpenAPI, SSE'},
	{area: 'AI', icon: 'sparkle', items: 'AI agents, MCP servers, Claude Code, Codex, OpenCode'},
	{
		area: 'Cloud & DevOps',
		icon: 'stack',
		items: 'Docker, AWS, CI/CD (GitHub Actions, GitLab CI), OpenTelemetry, Git, Linux'
	}
] as const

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

export type SectionName = typeof SectionName.Type
export const SectionName = Schema.Literals(['profile', 'experience', 'projects', 'skills', 'education', 'contact'])

// A job's role, note and place, as every view names them under its company.
const JOBS = Array.map(EXPERIENCE, job => ({
	...job,
	details: Array.filter([job.role, job.note, job.location], Predicate.isNotUndefined)
}))

const name = `${PROFILE.firstName} ${PROFILE.lastName}`

// What the iPhone list names and its detail reads: one row per job, project and skill area. `caption` is the row's line under the name and `line` the detail's under its title; a job's lines are a bulleted list, the others paragraphs.
const ITEMS = [
	...Array.map(JOBS, job => ({
		bulleted: true,
		caption: Option.some(job.role),
		footnote: Option.none<string>(),
		id: `experience:${job.company}`,
		line: Option.some(Array.join([...job.details, job.period], ' · ')),
		lines: job.highlights,
		link: Option.none<{href: string; label: string; value: string}>(),
		name: job.company,
		// A job and a project open in place to what they hold; a skill area's one line fits its row.
		opens: true,
		section: 'Experience',
		value: Option.some(job.period)
	})),
	...Array.map(PROJECTS, project => ({
		bulleted: false,
		caption: Option.some(project.role),
		footnote: Option.some(project.stack),
		id: `project:${project.name}`,
		line: Option.some(project.role),
		lines: [project.description],
		link: Option.some({href: project.href, label: 'GitHub', value: String.replace(project.href, 'https://', '')}),
		name: project.name,
		opens: true,
		section: 'Projects',
		value: Option.none<string>()
	})),
	...Array.map(SKILLS, skill => ({
		bulleted: false,
		caption: Option.some<string>(skill.items),
		footnote: Option.none<string>(),
		id: `skills:${skill.area}`,
		line: Option.none<string>(),
		lines: [skill.items],
		link: Option.none<{href: string; label: string; value: string}>(),
		name: skill.area,
		opens: false,
		section: 'Skills',
		value: Option.none<string>()
	}))
]

export const ProfileScreen = {
	contactRows: [
		{...CONTACTS.email, icon: 'envelope'},
		{...CONTACTS.pec, icon: 'sealCheck'},
		{...CONTACTS.phone, icon: 'phone'},
		{...CONTACTS.github, icon: 'github'},
		{href: CV_PATH, icon: 'fileText', label: 'CV', value: `${PROFILE.portfolio}${CV_PATH}`}
	],
	contacts: CONTACTS,
	cvPath: CV_PATH,
	education: EDUCATION,
	experience: JOBS,
	// The two letters the iPhone's profile row draws in its circle.
	initials: `${String.slice(PROFILE.firstName, 0, 1)}${String.slice(PROFILE.lastName, 0, 1)}`,
	items: ITEMS,
	languageSummary: pipe(
		LANGUAGES,
		Array.map(entry => `${entry.language} (${entry.level})`),
		Array.join(' · ')
	),
	languages: LANGUAGES,
	name,
	profile: PROFILE,
	projects: PROJECTS,
	// The ways to reach the person in one tap, under the name on every surface.
	quickContacts: [
		{...CONTACTS.email, icon: 'envelope'},
		{...CONTACTS.phone, icon: 'phone', label: 'Call'},
		{...CONTACTS.github, icon: 'github'}
	],
	skills: SKILLS,
	summary: 'Building AI agents and web apps end to end with Effect and React.'
} as const
