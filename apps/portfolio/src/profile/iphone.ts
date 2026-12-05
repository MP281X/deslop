import {Array, Boolean, Function, Predicate, pipe} from 'effect'

import {documentSystem} from '@deslop/components/native/document'

import {Message} from '#app'

import {ProfileScreen} from './screen.ts'
import {profileSections} from './view.ts'
import type {IconName} from './view.ts'

import {block, column, line, link, pick, row, run, runs, symbol} from '#paper/iphone.ts'
import type {Body, Kit} from '#paper/iphone.ts'

const SYMBOLS = {
	arrowUpRight: 'arrow.up.right',
	close: 'xmark',
	cursor: 'cursorarrow',
	envelope: 'envelope',
	fileText: 'doc.text',
	github: 'chevron.left.forwardslash.chevron.right',
	hardDrives: 'server.rack',
	monitor: 'display',
	phone: 'phone',
	printer: 'printer',
	sealCheck: 'checkmark.seal',
	sparkle: 'sparkles',
	stack: 'square.stack.3d.up'
} satisfies Record<IconName, string>

// A name with its muted companion on the same wrapping line, as the web's heading draws them.
function titled(kit: Kit, title: string, companion: string) {
	return runs(kit, [title, 'heading', 'foreground'], [`  ${companion}`, 'heading', 'muted'])
}

// Where the web's `sm:` rows sit side by side, the phone's stack.
function pair(kit: Kit, leading: Body, trailing: Body) {
	if (kit.wide) return line(16, 'firstTextBaseline', leading, documentSystem.Spacer<Message>(), trailing)
	return column(2, leading, trailing)
}

export function NativeProfile(kit: Kit) {
	return profileSections<Body>({
		contact: () =>
			block(
				kit,
				pick(kit, 16, 24),
				...Array.map(ProfileScreen.contactRows, item =>
					link(
						`${item.label} ${item.value}`,
						Boolean.match(item.href === ProfileScreen.cvPath, {
							onFalse: () => Message.OpenedLink({url: item.href}),
							onTrue: () => Message.ShowCv()
						}),
						documentSystem
							.Stack<Message>()
							.prop('alignment', 'center')
							.prop('spacing', 8)
							.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minHeight: 28}])
							.children(
								symbol(kit, SYMBOLS[item.icon]),
								run(kit, item.label, 'body', 'muted'),
								documentSystem.Spacer<Message>(),
								run(kit, item.value, 'small', 'foreground', {$type: 'multilineTextAlignment', alignment: 'trailing'})
							)
					)
				)
			),
		education: () =>
			block(
				kit,
				pick(kit, 16, 24),
				...Array.map(ProfileScreen.education, entry =>
					row(
						4,
						pair(
							kit,
							titled(
								kit,
								entry.school,
								`${entry.degree}${Boolean.match(Predicate.isNotUndefined(entry.grade), {onFalse: Function.constant(''), onTrue: () => ` (${entry.grade})`})}`
							),
							run(kit, entry.period, 'date', 'muted')
						)
					)
				),
				row(
					4,
					runs(
						kit,
						...Array.flatMap(ProfileScreen.languages, (entry, index) => [
							[
								`${Boolean.match(index === 0, {onFalse: Function.constant('  '), onTrue: Function.constant('')})}${entry.language}`,
								'heading',
								'foreground'
							] as const,
							[`  ${entry.level}`, 'small', 'muted'] as const
						])
					)
				)
			),
		experience: () =>
			block(
				kit,
				pick(kit, 16, 24),
				...Array.map(ProfileScreen.experience, job =>
					row(
						8,
						pair(
							kit,
							titled(
								kit,
								job.company,
								pipe([job.role, job.note, job.location], Array.filter(Predicate.isNotUndefined), Array.join(' · '))
							),
							run(kit, job.period, 'date', 'muted')
						),
						column(
							4,
							...Array.map(job.highlights, highlight =>
								line(
									8,
									'top',
									documentSystem
										.Image<Message>()
										.prop('systemName', 'circle.fill')
										.prop('accessibilityElementsHidden', true)
										.prop('modifiers', [
											{$type: 'font', size: 4},
											{$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}},
											{$type: 'frame', width: 4},
											{$type: 'padding', top: 9}
										]),
									run(kit, highlight, 'body', 'body')
								)
							)
						)
					)
				)
			),
		profile: () =>
			block(
				kit,
				24,
				column(
					12,
					run(kit, ProfileScreen.name, 'name', 'foreground'),
					run(kit, ProfileScreen.profile.title, 'role', 'primary'),
					run(kit, ProfileScreen.summary, 'summary', 'body'),
					run(kit, ProfileScreen.profile.location, 'small', 'muted')
				)
			),
		projects: () =>
			block(
				kit,
				pick(kit, 16, 24),
				...Array.map(ProfileScreen.projects, project =>
					row(
						4,
						link(
							`View ${project.name} on GitHub`,
							Message.OpenedLink({url: project.href}),
							line(
								12,
								'center',
								titled(kit, project.name, project.role),
								documentSystem.Spacer<Message>(),
								symbol(kit, SYMBOLS.arrowUpRight)
							).prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000, minHeight: 28}])
						),
						run(kit, project.description, 'body', 'body'),
						run(kit, project.stack, 'small', 'muted')
					)
				)
			),
		skills: () =>
			block(
				kit,
				pick(kit, 16, 24),
				...Array.map(ProfileScreen.skills, skill => {
					const heading = line(
						8,
						'firstTextBaseline',
						symbol(kit, SYMBOLS[skill.icon]),
						run(kit, skill.area, 'heading', 'foreground')
					)
					const items = run(kit, skill.items, 'body', 'muted')
					if (kit.wide) {
						return row(
							4,
							line(24, 'top', heading.prop('modifiers', [{$type: 'frame', alignment: 'leading', width: 160}]), items)
						)
					}
					return row(4, column(4, heading, items))
				})
			)
	})
}
