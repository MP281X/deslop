import type {Native} from '@effect/ui-native'

import {Array, Boolean, Predicate, pipe} from 'effect'

import type {systemDocument} from '@deslop/components/native/document'

import {Message} from '#app'

import {ProfileScreen} from '#profile/screen.ts'
import {profileSections} from '#profile/view.ts'

export type Body = Exclude<Native.NoTextInput<Message>, readonly unknown[]>

export type NativeDrawing = ReturnType<typeof systemDocument<Message>>

export function NativeProfile(h: Native.H<Message>, ui: NativeDrawing) {
	return ui.page(h, ProfileScreen.name, [
		...profileSections<Body>({
			contact: () =>
				ui.section(
					'Contact',
					Array.map(ProfileScreen.contactRows, item =>
						ui.link(
							`${item.label} · ${item.value}`,
							Boolean.match(item.href === ProfileScreen.cvPath, {
								onFalse: () => Message.OpenedLink({url: item.href}),
								onTrue: () => Message.ShowCv()
							})
						)
					)
				),
			education: () =>
				ui.section('Education & Languages', [
					...Array.map(ProfileScreen.education, entry =>
						ui.row(entry.school, ui.text(`${entry.degree} · ${entry.grade} · ${entry.period}`))
					),
					...Array.map(ProfileScreen.languages, entry => ui.row(entry.language, ui.text(entry.level)))
				]),
			experience: () =>
				ui.section(
					'Experience',
					Array.map(ProfileScreen.experience, job =>
						ui.row(
							job.company,
							ui.text(
								pipe(
									[job.role, job.note, job.location, job.period],
									Array.filter(Predicate.isNotUndefined),
									Array.join(' · ')
								),
								'subheadline'
							),
							...Array.map(job.highlights, line => ui.text(line))
						)
					)
				),
			profile: () =>
				ui.row(
					ProfileScreen.profile.title,
					ui.text(ProfileScreen.summary),
					ui.text(ProfileScreen.profile.location, 'subheadline')
				),
			projects: () =>
				ui.section(
					'Projects',
					Array.map(ProfileScreen.projects, project =>
						ui.row(
							project.name,
							ui.text(project.role, 'subheadline'),
							ui.text(project.description),
							ui.text(project.stack, 'caption'),
							ui.link(`View ${project.name} on GitHub`, Message.OpenedLink({url: project.href}))
						)
					)
				),
			skills: () =>
				ui.section(
					'Skills',
					Array.map(ProfileScreen.skills, skill => ui.row(skill.area, ui.text(skill.items)))
				)
		}),
		ui.text(`© 2026 ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`, 'footnote')
	])
}
