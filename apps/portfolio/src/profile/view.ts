import {Array, String} from 'effect'

import type {View} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'

import {ProfileScreen, SECTION_TITLES} from './shared.ts'

// A link out of the page opens in a new tab; mail, phone and the CV open in place.
function outward(href: string) {
	return String.startsWith(href, 'https://') ? {rel: 'noopener noreferrer', target: '_blank'} : {}
}

function section<M>(h: WebHost<M>, title: string, body: View.Input<M>) {
	const heading = `portfolio-${String.toLowerCase(title)}`
	return h.section.key(title).attr('aria-labelledby', heading).children(h.h2.id(heading).children(title), body)
}

// A job or a project, always whole: its name and line as one third-level heading, then what it holds.
function entry<M>(
	h: WebHost<M>,
	options: {readonly body: View.Input<M>; readonly kind: string; readonly line: string; readonly name: string}
) {
	return h.article
		.key(options.name)
		.class(`portfolio-${options.kind}`)
		.children(h.h3.children(options.name, ' ', h.span.children(options.line)), h.div.children(options.body))
}

// The profile as the page reads it: the head with each way to reach the person once, then each section under its heading.
export function ReadingSections<M>(h: WebHost<M>) {
	return h.div.class('portfolio-column').children(
		h.header.children(
			h.h1.children(ProfileScreen.name),
			h.p.class('portfolio-title').children(ProfileScreen.profile.title),
			h.p.children(ProfileScreen.summary),
			h.p.children(ProfileScreen.profile.location),
			h.nav
				.class('portfolio-quick')
				.attr('aria-label', 'Contact and CV')
				.children(
					Array.map([...ProfileScreen.reach, ProfileScreen.cv], action =>
						h.a
							.key(action.label)
							.attrs({href: action.href, ...outward(action.href)})
							.children(Icon(h, action.symbol), action.label)
					)
				)
		),
		// Each job names the company and role over its period and what was done there.
		section(
			h,
			SECTION_TITLES.experience,
			Array.map(ProfileScreen.experience, job =>
				entry(h, {
					body: [
						h.p.class('portfolio-period').children(job.period),
						h.ul.children(Array.map(job.highlights, line => h.li.key(line).children(line)))
					],
					kind: 'job',
					line: Array.join(job.details, ' · '),
					name: job.company
				})
			)
		),
		// Each project names itself and what it is over its description, its stack and its source, whose label says whose it is to assistive technology.
		section(
			h,
			SECTION_TITLES.projects,
			Array.map(ProfileScreen.projects, project =>
				entry(h, {
					body: [
						h.p.children(project.description),
						h.p.class('portfolio-period').children(project.stack),
						h.a
							.class('portfolio-source')
							.attrs({
								'aria-label': `${ProfileScreen.sourceLabel}: ${project.name}`,
								href: project.href,
								...outward(project.href)
							})
							.children(Icon(h, 'github'), ProfileScreen.sourceLabel, Icon(h, 'arrow.up.right'))
					],
					kind: 'project',
					line: project.role,
					name: project.name
				})
			)
		),
		section(
			h,
			SECTION_TITLES.skills,
			Array.map(ProfileScreen.skills, skill =>
				h.div
					.key(skill.area)
					.class('portfolio-skill')
					.children(h.h3.children(Icon(h, skill.symbol), skill.area), h.p.children(skill.items))
			)
		),
		section(
			h,
			SECTION_TITLES.education,
			Array.map(ProfileScreen.education, study =>
				h.div
					.key(study.title)
					.class('portfolio-education')
					.children(
						h.h3.children(study.title, ' ', h.span.children(Array.join(study.details, ' · '))),
						h.span.class('portfolio-period').children(study.period)
					)
			)
		),
		section(
			h,
			SECTION_TITLES.languages,
			h.ul
				.class('portfolio-languages')
				.children(
					Array.map(ProfileScreen.languages, spoken =>
						h.li.key(spoken.language).children(h.span.children(spoken.language), h.span.children(spoken.level))
					)
				)
		)
	)
}
