import {Array, Effect, Function, Schema} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appOnly, appView} from '@deslop/runtime/server/mcp-app'

import {PROFILE} from './mcp-app.ts'
import {ProfileScreen} from './screen.ts'

import {CvScreen} from '#cv/screen.ts'

type Link = typeof Link.Type
const Link = Schema.Struct({href: Schema.String, label: Schema.String})

// The public profile only: who, what they build, where they worked and how to reach them. The room's visitors never appear.
type Summary = typeof Summary.Type
const Summary = Schema.Struct({
	current: Schema.String,
	cv: Schema.String,
	name: Schema.String,
	projects: Schema.Array(Schema.String),
	summary: Schema.String,
	title: Schema.String
})

type Details = typeof Details.Type
const Details = Schema.Struct({
	education: Schema.Array(Schema.Struct({details: Schema.String, period: Schema.String, title: Schema.String})),
	experience: Schema.Array(
		Schema.Struct({
			company: Schema.String,
			details: Schema.String,
			highlights: Schema.Array(Schema.String),
			period: Schema.String
		})
	),
	languages: Schema.String,
	links: Schema.Array(Link),
	location: Schema.String,
	projects: Schema.Array(
		Schema.Struct({
			description: Schema.String,
			href: Schema.String,
			name: Schema.String,
			role: Schema.String,
			stack: Schema.String
		})
	),
	skills: Schema.Array(Schema.Struct({area: Schema.String, items: Schema.String}))
})

export const profileTools = Toolkit.make(
	Tool.make('show_profile', {
		description:
			'The public portfolio in short: name, title, summary, current role, project names and the CV link; the user sees the whole profile, experience, projects and CV inline.',
		parameters: Tool.EmptyParams,
		success: Summary
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(PROFILE)),
	Tool.make('profile_details', {
		description: 'The whole public profile, for the profile page.',
		parameters: Tool.EmptyParams,
		success: Details
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PROFILE))
)

const site = `https://${ProfileScreen.profile.portfolio}`

export const profileSummary = {
	current: Array.match(ProfileScreen.experience, {
		onEmpty: Function.constant(''),
		onNonEmpty: jobs => `${jobs[0].role}, ${jobs[0].company} (${jobs[0].period})`
	}),
	cv: `${site}${ProfileScreen.cvPath}`,
	name: ProfileScreen.name,
	projects: Array.map(ProfileScreen.projects, project => project.name),
	summary: ProfileScreen.summary,
	title: ProfileScreen.profile.title
} satisfies Summary

export const profileDetails = {
	education: Array.map(ProfileScreen.education, entry => ({
		details: Array.join(entry.details, ' · '),
		period: entry.period,
		title: entry.title
	})),
	experience: Array.map(ProfileScreen.experience, job => ({
		company: job.company,
		details: Array.join(job.details, ' · '),
		highlights: job.highlights,
		period: job.period
	})),
	languages: CvScreen.languages,
	links: [
		{href: site, label: 'Website'},
		{href: `${site}${ProfileScreen.cvPath}`, label: 'CV'},
		{href: ProfileScreen.contacts.github.href, label: 'GitHub'},
		{href: ProfileScreen.contacts.email.href, label: 'Email'}
	],
	location: ProfileScreen.profile.location,
	projects: ProfileScreen.projects,
	skills: Array.map(ProfileScreen.skills, skill => ({area: skill.area, items: skill.items}))
} satisfies Details

export const profileToolHandlers = profileTools.toLayer(
	Effect.succeed(
		profileTools.of({
			profile_details: () => Effect.succeed(profileDetails),
			show_profile: () => Effect.succeed(profileSummary)
		})
	)
)
