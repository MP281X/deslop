import {Array, Effect, Function, Schema} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'

import {PROFILE} from './mcp-app.ts'
import {ProfileScreen} from './shared.ts'
import {ReadingSections} from './view.ts'

// The public profile only: who, what they build, where they worked and how to reach them. The room's visitors never appear.
class Summary extends Schema.Class<Summary, {readonly brand: unique symbol}>('portfolio/Summary')({
	current: Schema.String,
	cv: Schema.String,
	name: Schema.String,
	projects: Schema.Array(Schema.String),
	summary: Schema.String,
	title: Schema.String
}) {
	static readonly profile = Summary.make({
		current: Array.match(ProfileScreen.experience, {
			onEmpty: Function.constant(''),
			onNonEmpty: jobs => `${jobs[0].role}, ${jobs[0].company} (${jobs[0].period})`
		}),
		cv: `https://${ProfileScreen.profile.portfolio}${ProfileScreen.cvPath}`,
		name: ProfileScreen.name,
		projects: Array.map(ProfileScreen.projects, project => project.name),
		summary: ProfileScreen.summary,
		title: ProfileScreen.profile.title
	})
}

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
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PROFILE))
)

export const profileToolHandlers = profileTools.toLayer(
	Effect.succeed(
		profileTools.of({
			profile_details: () =>
				renderMcp(h =>
					ReadingSections(h, {sections: ['profile', 'projects', 'experience', 'skills', 'education', 'contact']})
				),
			show_profile: () => Effect.succeed(Summary.profile)
		})
	)
)
