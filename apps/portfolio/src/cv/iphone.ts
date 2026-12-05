import {Array, Boolean, Function} from 'effect'

import {documentSystem} from '@deslop/components/native/document'

import {Message} from '#app'

import {CvScreen} from './screen.ts'
import {cvSections} from './view.ts'

import {column, fill, grid, ink, line, link, pick, run, runs} from '#paper/iphone.ts'
import type {Body, Face, Kit, Tone} from '#paper/iphone.ts'

function label(kit: Kit, value: string, tone: Tone = 'foreground') {
	return run(kit, value, 'documentLabel', tone, {$type: 'textCase', value: 'uppercase'}, {$type: 'kerning', value: 1.9})
}

function contact(kit: Kit, value: string, href: string, face: Face = 'documentNote') {
	return link(value, Message.OpenedLink({url: href}), run(kit, value, face, 'soft'))
}

function section(kit: Kit, title: string, rows: readonly Body[]) {
	return column(4, label(kit, title), column(6, ...rows))
}

// Title and details share one wrapping heading; the aside stays at the end.
function entry(
	kit: Kit,
	input: {aside: string; details: readonly string[]; period?: boolean; title: string},
	...body: Body[]
) {
	return column(
		2,
		line(
			16,
			'firstTextBaseline',
			runs(
				kit,
				[input.title, 'documentBold', 'foreground'],
				...Array.map(input.details, detail => [` · ${detail}`, 'document', 'soft'] as const)
			),
			documentSystem.Spacer<Message>(),
			run(
				kit,
				input.aside,
				Boolean.match(input.period === true, {
					onFalse: Function.constant('document'),
					onTrue: Function.constant('documentDate')
				}),
				'soft'
			)
		),
		...body
	)
}

export function NativeCv(kit: Kit) {
	const rows = cvSections<Body>({
		education: study => entry(kit, {...study, period: true}),
		experience: job =>
			entry(
				kit,
				{...job, period: true},
				column(
					2,
					...Array.map(job.highlights, highlight =>
						line(
							10,
							'top',
							column(0, fill(kit, 'strong', {height: 4, width: 4})).prop('modifiers', [{$type: 'padding', top: 7}]),
							run(kit, highlight, 'document', 'foreground')
						)
					)
				)
			),
		languages: languages =>
			runs(kit, ['Languages:', 'documentBold', 'foreground'], [` ${languages}`, 'document', 'foreground']),
		project: project => entry(kit, project, run(kit, project.description, 'document', 'foreground')),
		projects: (title, items) => section(kit, title, items),
		skill: skill =>
			line(
				0,
				'top',
				run(kit, `${skill.area}:`, 'documentBold', 'foreground', {$type: 'frame', alignment: 'leading', width: 128}),
				run(kit, skill.items, 'document', 'foreground')
			),
		skills: (title, items) => section(kit, title, items),
		studies: (title, items) => section(kit, title, items),
		work: (title, items) => section(kit, title, items)
	})
	const role = column(
		4,
		line(8, 'center', fill(kit, 'foreground', {height: 8, width: 8}), label(kit, CvScreen.profile.title)),
		run(kit, CvScreen.summary, 'document', 'foreground')
	)
	const address = column(
		0,
		line(
			0,
			'firstTextBaseline',
			run(kit, `${CvScreen.profile.location} · `, 'documentNote', 'soft'),
			contact(kit, CvScreen.contacts.phone.value, CvScreen.contacts.phone.href, 'documentDate')
		),
		line(
			0,
			'firstTextBaseline',
			contact(kit, CvScreen.contacts.email.value, CvScreen.contacts.email.href),
			run(kit, ' · ', 'documentNote', 'soft'),
			contact(kit, CvScreen.contacts.github.value, CvScreen.contacts.github.href)
		),
		line(
			0,
			'firstTextBaseline',
			run(kit, 'PEC ', 'documentNote', 'soft'),
			contact(kit, CvScreen.contacts.pec.value, CvScreen.contacts.pec.href)
		),
		line(
			0,
			'firstTextBaseline',
			contact(kit, CvScreen.website.value, CvScreen.website.href),
			run(kit, ' · VAT ', 'documentNote', 'soft'),
			run(kit, CvScreen.profile.vat, 'documentDate', 'soft')
		)
	)
	const content = column(
		0,
		column(
			2,
			run(
				kit,
				CvScreen.profile.firstName,
				'documentName',
				'foreground',
				{$type: 'textCase', value: 'uppercase'},
				{$type: 'kerning', value: 3.4}
			),
			run(
				kit,
				CvScreen.profile.lastName,
				'documentSurname',
				'faint',
				{$type: 'textCase', value: 'uppercase'},
				{$type: 'kerning', value: 3.6}
			)
		),
		documentSystem.Spacer<Message>(),
		pick<Body>(kit, column(8, role, address), line(24, 'bottom', role, documentSystem.Spacer<Message>(), address))
	).prop('modifiers', [
		{$type: 'padding', bottom: 12, top: 16},
		{$type: 'frame', alignment: 'topLeading', maxWidth: 10_000, minHeight: pick(kit, 262, 184)}
	])
	return documentSystem
		.Scroll<Message>()
		.prop('modifiers', [
			{$type: 'textSelection', value: true},
			{$type: 'background', style: {color: ink(kit, 'background'), type: 'color'}},
			{$type: 'navigationBarTitleDisplayMode', displayMode: 'inline'},
			{$type: 'navigationTitle', title: ''}
		])
		.children(
			documentSystem
				.Column<Message>()
				.prop('modifiers', [
					{$type: 'padding', bottom: 24, top: pick(kit, 36, 20)},
					{$type: 'frame', alignment: 'center', maxWidth: 10_000}
				])
				.children(
					column(
						12,
						column(
							0,
							documentSystem
								.Underlay<Message>()
								.prop('alignment', 'topLeading')
								.prop('modifiers', [{$type: 'clipped'}])
								.children(
									content,
									documentSystem
										.Slot<Message>()
										.prop('name', 'content')
										.children(grid(kit, 31, 11, 'hairline'))
								),
							fill(kit, 'foreground', {maxHeight: 2, maxWidth: 10_000, minHeight: 2})
						),
						...rows
					).prop('modifiers', [
						{$type: 'padding', horizontal: 24},
						{$type: 'frame', maxWidth: 768}
					])
				)
		)
}
