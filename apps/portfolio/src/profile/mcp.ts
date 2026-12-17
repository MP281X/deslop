import {Array, Effect, Function, Schema, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {Icon} from '@deslop/components/web'
import {LinkButton} from '@deslop/components/web/controls'
import {Prose, Section, Wrap} from '@deslop/components/web/detail'
import type {WebHost} from '@deslop/components/web/page'
import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'

import {PROFILE} from './mcp-app.ts'
import {ProfileScreen} from './shared.ts'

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

export const profileTools = Toolkit.make(
	Tool.make('show_profile', {
		description:
			'The public portfolio in short: name, title, summary, current role, public project links and the CV link.',
		parameters: Tool.EmptyParams,
		success: Summary
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(PROFILE)),
	Tool.make('profile_view', {
		description: 'show_profile drawn for the profile view.',
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(PROFILE))
)

// A link out of the view, which the host opens.
function external(h: WebHost, link: {readonly href: string; readonly name: string}) {
	return LinkButton(h, {external: true, href: link.href, variant: 'ghost'})
		.key(link.href)
		.children(link.name, Icon(h, 'arrow.up.right', 14))
}

// The summary the model received: who, what they build and where they work now, then the public links.
export function profileView(h: WebHost, profile: Summary) {
	return [
		Section(h, {
			body: Prose(h).children(h.p.children(profile.summary), h.p.children(profile.current)),
			key: 'profile',
			label: `${profile.name} · ${profile.title}`,
			trailing: Wrap(h).children(
				external(h, {href: new URL('/', profile.cv).href, name: 'Portfolio'}),
				external(h, {href: profile.cv, name: 'CV'})
			)
		}),
		Section(h, {
			body: Wrap(h).children(Array.map(profile.projects, project => external(h, project))),
			key: 'projects',
			label: 'Projects'
		})
	]
}

export const profileToolHandlers = profileTools.toLayer(
	Effect.succeed(
		profileTools.of({
			profile_view: () => renderMcp(h => profileView(h, Summary.profile)),
			show_profile: () => Effect.succeed(Summary.profile)
		})
	)
)
