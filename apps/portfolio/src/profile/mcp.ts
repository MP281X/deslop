import {Array, Effect, Function, Schema, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {PROFILE} from './mcp-app.ts'
import {ProfileScreen} from './shared.ts'
import {ReadingSections} from './view.ts'

// The public profile only: who, what they build, where they worked and how to reach them. The room's visitors never appear.
export class Summary extends Schema.Class<Summary, {readonly brand: unique symbol}>('portfolio/Summary')({
	current: Schema.String,
	cv: Schema.String,
	name: Schema.String,
	projects: Schema.Array(Schema.Struct({href: Schema.String, name: Schema.String})),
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
		projects: Array.map(ProfileScreen.projects, Struct.pick(['href', 'name'])),
		summary: ProfileScreen.summary,
		title: ProfileScreen.profile.title
	})
}

const showProfile = Tool.make('show_profile', {
	description:
		'The public portfolio in short: name, title, summary, current role, public project links and the CV link.',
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
			// The view is the public page's own reading column, which draws the same profile the summary names.
			show_profile_view: () => renderMcp(ReadingSections)
		})
	)
)
