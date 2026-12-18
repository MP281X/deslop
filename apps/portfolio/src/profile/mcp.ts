import {Array, Effect, Function, Schema, String, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {PROFILE} from './mcp-app.ts'
import {ProfileScreen} from './shared.ts'
import {ReadingSections} from './view.ts'

// The public site's address for a path of the profile, such as the CV's: the view inside a host's frame has no origin of its own to resolve a path against.
function addressOf(path: string) {
	return String.startsWith(path, '/') ? `https://${ProfileScreen.profile.portfolio}${path}` : path
}

// The public profile only: who, what they build, where they worked, what they know, what they studied and how to reach the CV. The room's visitors never appear.
export class Summary extends Schema.Class<Summary, {readonly brand: unique symbol}>('portfolio/Summary')({
	current: Schema.String,
	cv: Schema.String,
	education: Schema.Array(Schema.String),
	experience: Schema.Array(
		Schema.Struct({
			company: Schema.String,
			highlights: Schema.Array(Schema.String),
			period: Schema.String,
			role: Schema.String
		})
	),
	languages: Schema.String,
	name: Schema.String,
	projects: Schema.Array(Schema.Struct({href: Schema.String, name: Schema.String})),
	skills: Schema.Array(Schema.Struct({area: Schema.String, items: Schema.String})),
	summary: Schema.String,
	title: Schema.String
}) {
	static readonly profile = Summary.make({
		current: Array.match(ProfileScreen.experience, {
			onEmpty: Function.constant(''),
			onNonEmpty: jobs => `${jobs[0].role}, ${jobs[0].company} (${jobs[0].period})`
		}),
		cv: addressOf(ProfileScreen.cvPath),
		education: Array.map(
			ProfileScreen.education,
			study => `${study.title}, ${Array.join(study.details, ', ')} (${study.period})`
		),
		experience: Array.map(ProfileScreen.experience, job => ({
			company: job.company,
			highlights: job.highlights,
			period: job.period,
			role: Array.join(job.details, ' · ')
		})),
		languages: ProfileScreen.languageSummary,
		name: ProfileScreen.name,
		projects: Array.map(ProfileScreen.projects, Struct.pick(['href', 'name'])),
		skills: Array.map(ProfileScreen.skills, Struct.pick(['area', 'items'])),
		summary: ProfileScreen.summary,
		title: ProfileScreen.profile.title
	})
}

const showProfile = Tool.make('show_profile', {
	description:
		'The public portfolio: name, title, summary, current role, every job with its highlights, projects with links, skills, education, languages and the CV link.',
	parameters: Tool.EmptyParams,
	success: Summary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(PROFILE))

export const profileTools = Toolkit.make(showProfile, resultView(showProfile, PROFILE))

export const profileToolHandlers = profileTools.toLayer(
	Effect.succeed(
		profileTools.of({
			show_profile: () => Effect.succeed(Summary.profile),
			// The view is the public page's own reading column, which draws the same profile the summary names; the CV's link is the public address, which opens through the host.
			show_profile_view: () => renderMcp(h => ReadingSections(h, addressOf))
		})
	)
)
