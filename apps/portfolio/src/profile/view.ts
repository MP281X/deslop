import {Array, Record, Schema, String} from 'effect'

import type {View} from 'effect/ui'

import type {SymbolName} from '@deslop/components/model'
import {Icon, type LogoName} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {ReadStatus} from '@deslop/components/web/status'

import {ProfileScreen, SectionName} from './shared.ts'

// The profile's icons by the names its data uses, drawn with the shared symbols and GitHub's own mark; the iPhone maps the same names to SF Symbols.
const WEB_SYMBOLS = {
	arrowUpRight: 'arrow.up.right',
	caretDown: 'chevron.down',
	cursor: 'cursorarrow',
	envelope: 'envelope',
	fileText: 'doc.text',
	github: 'github',
	hardDrives: 'server.rack',
	monitor: 'display',
	phone: 'phone',
	printer: 'printer',
	sealCheck: 'checkmark.seal',
	sparkle: 'sparkles',
	stack: 'square.stack.3d.up'
} as const satisfies Record<string, SymbolName | LogoName>

export type IconName = typeof IconName.Type
export const IconName = Schema.Literals(Record.keys(WEB_SYMBOLS))

// One of the profile's icons at the text's size, or another a caller gives it.
export function ProfileIcon<M>(h: WebHost<M>, name: IconName, size = 16) {
	return Icon(h, WEB_SYMBOLS[name], size)
}

function Section<M>(h: WebHost<M>, title: string, body: View.Input<M>) {
	// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
	return h.section.children(h.h2.children(title), body)
}

// A heading's details follow its title after a space, so assistive technology reads them apart.
function Heading<M>(h: WebHost<M>, title: string, details: string) {
	// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
	return h.h3.children(title, ' ', h.span.children(details))
}

// A grouped row that opens in place: its name over its line and the system's disclosure, then what it holds.
function Entry<M>(
	h: WebHost<M>,
	options: {readonly body: View.Input<M>; readonly key: string; readonly line: string; readonly name: string}
) {
	// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
	return h.details.key(options.key).children(
		// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
		h.summary.children(
			Heading(h, options.name, options.line),
			// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
			h.span
				// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
				.class('portfolio-caret')
				.children(ProfileIcon(h, 'caretDown'))
		),
		// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
		h.div.children(options.body)
	)
}

export function ReadingSections<M>(h: WebHost<M>) {
	const sections = {
		contact: () =>
			Section(
				h,
				'contact',
				Array.map(ProfileScreen.contactRows, item =>
					// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
					h.a
						.key(item.label)
						.attrs({
							...(item.href === ProfileScreen.cvPath ? {id: 'contact-cv'} : {}),
							href: item.href,
							// Mail, phone and the CV open in place; only web pages get a new tab.
							...(String.startsWith(item.href, 'https://') ? {rel: 'noopener noreferrer', target: '_blank'} : {})
						})
						// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
						.class('portfolio-contact')
						// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
						.children(ProfileIcon(h, item.icon), h.span.children(item.label), h.span.children(item.value))
				)
			),
		education: () =>
			Section(h, 'education and languages', [
				...Array.map(ProfileScreen.education, entry =>
					// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
					h.div
						.key(entry.title)
						// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
						.class('portfolio-education')
						.children(
							Heading(h, entry.title, Array.join(entry.details, ' · ')),
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.span
								// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
								.class('portfolio-period')
								.children(entry.period)
						)
				),
				// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
				h.div
					// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
					.class('portfolio-languages')
					.children(
						Array.map(ProfileScreen.languages, lang =>
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.span.key(lang.language).children(h.span.children(lang.language), h.span.children(lang.level))
						)
					)
			]),
		// Each job is a row naming the company and role; it opens in place to its period and what was done there.
		experience: () =>
			Section(
				h,
				'experience',
				Array.map(ProfileScreen.experience, job =>
					Entry(h, {
						body: [
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.p
								// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
								.class('portfolio-period')
								.children(job.period),
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.ul.children(Array.map(job.highlights, highlight => h.li.key(highlight).children(highlight)))
						],
						key: job.company,
						line: Array.join(job.details, ' · '),
						name: job.company
					})
						// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
						.class('portfolio-job')
				)
			),
		profile: () =>
			// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
			h.header.children(
				// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
				h.h1.children(ProfileScreen.name, ReadStatus(h, {})),
				// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
				h.span
					// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
					.class('portfolio-title')
					.children(ProfileScreen.profile.title),
				// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
				h.p.children(ProfileScreen.summary),
				// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
				h.p.children(ProfileScreen.profile.location),
				// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
				h.nav
					// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
					.class('portfolio-quick')
					.attr('aria-label', 'Contact')
					.children(
						Array.map(
							[...ProfileScreen.quickContacts, {href: ProfileScreen.cvPath, icon: 'fileText', label: 'CV'} as const],
							contact =>
								// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
								h.a
									.key(contact.label)
									.attrs({
										href: contact.href,
										...(String.startsWith(contact.href, 'https://')
											? {rel: 'noopener noreferrer', target: '_blank'}
											: {})
									})
									.children(ProfileIcon(h, contact.icon), contact.label)
						)
					)
			),
		// Each project is a row naming it and what it is; it opens in place to its description, its stack and its source.
		projects: () =>
			Section(
				h,
				'projects',
				Array.map(ProfileScreen.projects, project =>
					Entry(h, {
						body: [
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.p.children(project.description),
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.p
								// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
								.class('portfolio-period')
								.children(project.stack),
							// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
							h.a
								// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
								.class('portfolio-source')
								.attrs({href: project.href, rel: 'noopener noreferrer', target: '_blank'})
								.children(ProfileIcon(h, 'github'), `View ${project.name} on GitHub`, ProfileIcon(h, 'arrowUpRight'))
						],
						key: project.name,
						line: project.role,
						name: project.name
					})
						// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
						.class('portfolio-project')
				)
			),
		skills: () =>
			Section(
				h,
				'skills',
				Array.map(ProfileScreen.skills, skill =>
					// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
					h.div
						.key(skill.area)
						// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
						.class('portfolio-skill')
						// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
						.children(h.h3.children(ProfileIcon(h, skill.icon), skill.area), h.p.children(skill.items))
				)
			)
	} satisfies Record<SectionName, () => View.Input<M>>
	return (
		// oxlint-disable-next-line @deslop/lint/components-first -- the public profile is a document of its own, outside the app shell
		h.div
			// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
			.class('portfolio-column')
			.children(Array.map(SectionName.literals, name => sections[name]()))
	)
}
