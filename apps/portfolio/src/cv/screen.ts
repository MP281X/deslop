import {Component} from '@effect/ui'

import {Array, Function, Match, Predicate, Schema, String, pipe} from 'effect'

import type {ToolbarOptions} from '@deslop/components/model'

import {Message, PortfolioRoute} from '#app'

import {ProfileScreen} from '#profile/screen.ts'

const homePath = PortfolioRoute.print(PortfolioRoute.Home())
const website = {href: `https://${ProfileScreen.profile.portfolio}`, value: ProfileScreen.profile.portfolio}

export const CvScreen = {
	contacts: ProfileScreen.contacts,
	education: Array.map(ProfileScreen.education, entry => ({
		aside: entry.period,
		details: Array.filter([entry.school, entry.grade], Predicate.isNotUndefined),
		title: entry.degree
	})),
	experience: Array.map(ProfileScreen.experience, job => ({
		aside: job.period,
		details: Array.filter([job.role, job.note, job.location], Predicate.isNotUndefined),
		highlights: job.highlights,
		title: job.company
	})),
	homePath,
	languages: pipe(
		ProfileScreen.languages,
		Array.map(entry => `${entry.language} (${entry.level})`),
		Array.join(' · ')
	),
	profile: ProfileScreen.profile,
	projects: Array.map(ProfileScreen.projects, project => ({
		aside: String.replace('https://', '')(project.href),
		description: project.description,
		details: [project.role],
		title: project.name
	})),
	skills: ProfileScreen.skills,
	summary: ProfileScreen.summary,
	title: `${ProfileScreen.name} CV`,
	website
}

export const CvActions = Component.define({
	events: Message,
	message: Message,
	model: Schema.Void,
	name: 'CvActions',
	props: Schema.Struct({printUrl: Schema.String})
}).make({
	init: Function.constUndefined,
	parts: p => ({
		choose: p.part((el, event: string, identify: Parameters<ToolbarOptions['choose']>[2]) =>
			el.on(event, payload =>
				pipe(
					Match.value(identify(payload)),
					Match.when('home', () => Message.ShowProfile()),
					Match.when('print', () => Message.OpenedLink({url: p.props.printUrl})),
					Match.orElse(Function.constUndefined)
				)
			)
		)
	}),
	update: ($, message) => $.set(undefined).emit(message)
})
