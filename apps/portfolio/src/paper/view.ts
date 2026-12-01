import type {Native} from '@effect/ui-native'
import type {Pressable} from '@effect/ui-native/kit'

import type {Record} from 'effect'
import {Array, Boolean, Predicate, pipe} from 'effect'

import type {Layout, Measured} from '@deslop/components/native'
import type {NativeImage} from '@deslop/components/native/host'

import {Message} from '#app'

import {ProfileScreen, nativeIcons} from '#profile/screen.ts'
import type {NativeIconName} from '#profile/screen.ts'
import {profileSections} from '#profile/view.ts'

const BORDER = '#262523'
const CORAL = '#fd7357'
// The web's 26px grid, drawn as far as the widest posture needs.
const CELL = 26
const GRID_LINES = 38

export const INK = '#e3e1db'
export const MUTED = '#a19e96'
export const MONO = 'Menlo'

export type NativeDrawing = {
	readonly image: typeof NativeImage
	readonly layout: typeof Layout
	readonly measured: typeof Measured
	readonly pressable: typeof Pressable
}

export type H = Native.H<Message>
export type Body = Native.NoTextInput<Message>
export type NativeChild = Exclude<Body, readonly unknown[]>

export const paperStyles = {
	// The web's foreground at 90% over the paper.
	body: {color: '#e3e1dbe6', fontSize: 14, lineHeight: 20},
	// The web's frosted panel: two-thirds paper over the grid.
	card: {backgroundColor: '#0d0c0ca8', borderColor: BORDER, borderWidth: 1, padding: 16},
	meta: {color: MUTED, fontFamily: MONO, fontSize: 12, lineHeight: 18}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

export function nativeLink(h: H, ui: NativeDrawing, label: string, message: Message, body: Body) {
	return ui
		.pressable(h, {onPress: message, props: {pressedStyle: {backgroundColor: BORDER}}})
		.on('accessibilityTap', message)
		.prop('accessible', true)
		.prop('accessibilityRole', 'link')
		.prop('accessibilityLabel', label)
		.style({justifyContent: 'center', minHeight: 44})
		.children(body)
}

export function BulletList(h: H, items: readonly string[]) {
	return h.view.style({gap: 4}).children(
		Array.map(items, item =>
			h.view
				.key(item)
				.style({alignItems: 'flex-start', flexDirection: 'row', gap: 8})
				.children(
					h.view.style({backgroundColor: MUTED, borderRadius: 2, height: 4, marginTop: 8, width: 4}),
					h.text.style({...paperStyles.body, flex: 1}).children(item)
				)
		)
	)
}

export function PaperGrid(h: H, columns: number, rows: number, opacity: number) {
	const line = {backgroundColor: '#ffffff', position: 'absolute'} as const
	return h.view
		.style({
			bottom: 0,
			left: 0,
			opacity,
			overflow: 'hidden',
			pointerEvents: 'none',
			position: 'absolute',
			right: 0,
			top: 0
		})
		.children(
			Array.makeBy(columns, column =>
				h.view.key(`column-${column}`).style({...line, bottom: 0, left: column * CELL, top: 0, width: 1})
			),
			Array.makeBy(rows, row =>
				h.view.key(`row-${row}`).style({...line, height: 1, left: 0, right: 0, top: row * CELL})
			)
		)
}

export function Column(h: H, id: string, grid: boolean, ...body: Body[]) {
	return h.view
		.key(id)
		.style({backgroundColor: '#0d0c0c', flex: 1})
		.children(
			grid && PaperGrid(h, GRID_LINES, GRID_LINES, 0.04),
			h.scroll
				.prop('contentInsetAdjustmentBehavior', 'automatic')
				.style({flex: 1})
				.contentContainerStyle({paddingBottom: 32, paddingLeft: 16, paddingRight: 76, paddingTop: 20})
				.children(h.view.style({alignSelf: 'center', gap: 24, maxWidth: 768, width: '100%'}).children(...body))
		)
}

const profileStyles = {
	...paperStyles,
	aside: {color: MUTED, fontWeight: '400'},
	row: {gap: 4, paddingVertical: 12},
	title: {color: INK, fontSize: 14, fontWeight: '500', lineHeight: 20}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

function Glyph(ui: NativeDrawing, name: NativeIconName, color: string) {
	return ui
		.image<Message>()
		.style({height: 16, width: 16})
		.prop('resizeMode', 'contain')
		.prop('tintColor', color)
		.prop('source', [{height: 16, scale: 1, uri: nativeIcons[name], width: 16}])
}

// A folded Duo's column is under 480 wide: a row's date sits under its title there, beside it otherwise, as on the web.
function Rows(h: H, ui: NativeDrawing, view: (wide: boolean) => Body) {
	return ui.measured(h, {view: rows => rows.measure(h.view, 'layout').children(view(rows.width >= 480))})
}

function Split(h: H, wide: boolean, title: Body, date: string) {
	if (!wide) return h.view.style({gap: 2}).children(title, h.text.style(profileStyles.meta).children(date))
	return h.view
		.style({alignItems: 'baseline', flexDirection: 'row', gap: 16, justifyContent: 'space-between'})
		.children(
			h.view.style({flex: 1}).children(title),
			h.text.style({...profileStyles.meta, flexShrink: 0, textAlign: 'right'}).children(date)
		)
}

function Panel(h: H, ...body: Body[]) {
	return h.view.style(profileStyles.card).children(...body)
}

export function NativeProfile(h: H, ui: NativeDrawing) {
	return ui.layout(
		h,
		{
			content: Column(
				h,
				'profile',
				true,
				...profileSections<NativeChild>({
					contact: () =>
						Panel(
							h,
							Array.map(ProfileScreen.contactRows, item =>
								h.view
									.key(item.label)
									.children(
										nativeLink(
											h,
											ui,
											`${item.label}, ${item.value}`,
											Boolean.match(item.href === ProfileScreen.cvPath, {
												onFalse: () => Message.OpenedLink({url: item.href}),
												onTrue: () => Message.ShowCv()
											}),
											h.view
												.style({alignItems: 'center', flexDirection: 'row', gap: 8})
												.children(
													Glyph(ui, item.icon, CORAL),
													h.text.style({...profileStyles.body, color: MUTED}).children(item.label),
													h.text.style({...profileStyles.meta, flex: 1, textAlign: 'right'}).children(item.value)
												)
										)
									)
							)
						),
					education: () =>
						Rows(h, ui, wide =>
							Panel(
								h,
								Array.map(ProfileScreen.education, entry =>
									h.view
										.key(entry.school)
										.style(profileStyles.row)
										.children(
											Split(
												h,
												wide,
												h.text
													.style(profileStyles.title)
													.children(
														entry.school,
														h.text.style(profileStyles.aside).children(` ${entry.degree} (${entry.grade})`)
													),
												entry.period
											)
										)
								),
								h.view
									.style({columnGap: 24, flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 12, rowGap: 4})
									.children(
										Array.map(ProfileScreen.languages, entry =>
											h.text
												.key(entry.language)
												.style(profileStyles.title)
												.children(
													entry.language,
													h.text.style({...profileStyles.meta, fontWeight: '400'}).children(` ${entry.level}`)
												)
										)
									)
							)
						),
					experience: () =>
						Rows(h, ui, wide =>
							Panel(
								h,
								Array.map(ProfileScreen.experience, job =>
									h.view
										.key(job.company)
										.style({...profileStyles.row, gap: 8})
										.children(
											Split(
												h,
												wide,
												h.text
													.style(profileStyles.title)
													.children(
														job.company,
														h.text
															.style(profileStyles.aside)
															.children(
																` ${pipe([job.role, job.note], Array.filter(Predicate.isNotUndefined), Array.join(' · '))}`
															)
													),
												pipe([job.period, job.location], Array.filter(Predicate.isNotUndefined), Array.join(' · '))
											),
											BulletList(h, job.highlights)
										)
								)
							)
						),
					profile: () =>
						h.view
							.style({...profileStyles.card, gap: 12, marginTop: 16, paddingVertical: 24})
							.children(
								h.text
									.prop('accessibilityRole', 'header')
									.style({color: INK, fontSize: 36, fontWeight: '600', letterSpacing: -1.2, lineHeight: 40})
									.children(ProfileScreen.name),
								h.text
									.style({...profileStyles.meta, color: CORAL, fontSize: 14, lineHeight: 20})
									.children(ProfileScreen.profile.title),
								h.text.style({...profileStyles.body, fontSize: 16, lineHeight: 24}).children(ProfileScreen.summary),
								h.text.style(profileStyles.meta).children(ProfileScreen.profile.location)
							),
					projects: () =>
						Panel(
							h,
							Array.map(ProfileScreen.projects, project =>
								h.view
									.key(project.name)
									.style({...profileStyles.row, gap: 4})
									.children(
										nativeLink(
											h,
											ui,
											`View ${project.name} on GitHub`,
											Message.OpenedLink({url: project.href}),
											h.view
												.style({alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between'})
												.children(
													h.text
														.style({...profileStyles.title, flex: 1})
														.children(project.name, h.text.style(profileStyles.aside).children(` ${project.role}`)),
													Glyph(ui, 'arrowUpRight', CORAL)
												)
										),
										h.text.style(profileStyles.body).children(project.description),
										h.text.style(profileStyles.meta).children(project.stack)
									)
							)
						),
					skills: () =>
						Panel(
							h,
							Array.map(ProfileScreen.skills, skill =>
								h.view
									.key(skill.area)
									.style({...profileStyles.row, columnGap: 24, flexDirection: 'row', flexWrap: 'wrap'})
									.children(
										h.view
											.style({alignItems: 'center', flexDirection: 'row', gap: 8, width: 160})
											.children(
												Glyph(ui, skill.icon, CORAL),
												h.text.style({...profileStyles.title, flexShrink: 1}).children(skill.area)
											),
										h.text.style({...profileStyles.body, color: MUTED, flex: 1, flexBasis: 180}).children(skill.items)
									)
							)
						)
				}),
				h.text.style(profileStyles.meta).children(`© 2026 ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`)
			),
			portfolio: true
		},
		'dark'
	)
}
