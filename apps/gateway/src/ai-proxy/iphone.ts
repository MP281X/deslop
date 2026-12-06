import type {Native} from '@effect/ui-native'

import {Array, Boolean, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import type {View} from 'effect/ui'

import type {Absent, PaletteAction, PaneLeaf, RowOptions} from '@deslop/components/model'
import {defaultSystem, hosted, systemRow} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen, GatewayUi} from '#app'

import type {AiProvider} from './contract.ts'
import {providerName} from './screen.ts'
import type {KeyRow} from './screen.ts'

// The provider marks rasterized for Fabric’s image host.
const DARK_MARKS = {
	anthropic:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAD///+l2Z/dAAAAAXRSTlMAQObYZgAAAIdJREFUSMft1EEOwCAIRFH+/S/dTZNWHQdc2HZRdiAvkWCM+OODwRkqc/1nD5mARTGA7FLbAQzCDoEAVmDFGwCkmA5xHRTFrVy71L28BaCAGcJeW4mulI/tX5ADxW2DFcMQsChSEE+D/lTUmlS0+81oYJan+82bXQSQASYgpqARlX+nSeOPQhyJgAN2i4FPjAAAAABJRU5ErkJggg==',
	openai:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAD///+l2Z/dAAAAAXRSTlMAQObYZgAAALlJREFUSMftlEsOhEAIROH+l3YShanqBpp2YVzIZqJTj7+IfPZa059tyjcQk7Yp12gvEukb5djfoCsJyH92khfsCvvRXH4B/2cEo3pPwDNhD1F/HMBxrAEaQDYLc+jeNWhxCgz97AIYpAayRodFY8bKjsIQ0gdmQpcAIZR+CuCwFEcpIUBBsIZyN4Azbb7fnFnQ6LBNQptR3YHxw9TpZU5ovXgjQTdDZEFQlZ3bB8Tmhb1xwzfknz1sB7lgAXbWDSmJAAAAAElFTkSuQmCC',
	opencode:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAAzFBMVEUTEBASDw8RDg4WExMrKSkvLCwtKioXFRXJyMjk4+Pi4uLj4+PT0tI3NDQQDQ3////t7e08OTn9/f3w8PDt7Ozv7+/8/PxeXFw6Nzc6ODhTUVHn5+cNCgoOCwvi4eE7OTkPDAwuLCxDQUEYFhYbGBgZFhY2NDTx8fFvbm5PTU1RT09QTU1mZGTq6eny8vJ3dXVYVlZaWFhZV1dubGzr6up2dXVtbGx1dHRWVFRXVVVsamr08/OHhYV/fX3u7u7q6urc3Nw5NjY8OjoaFxdQhDe6AAAAx0lEQVRIx+3V2Q7BQBSAYS1t6WZKUfu+b0UVRSnv/05uDpGYSY6kgqTf5cz5L89MLBb5MI5n4Bjz8YRAJUr0gk8kUzKFomo6PRDkNBUx/i3IZE0CzFweEWQLlgGKpTIiMK2KDqpiDRE8Xb+ehBPUGxzQm6ig1e6Abk9BBP3BcATGkykimM3tBViuHEywfgS2GwXfCzZbG+w8TLA/eC7wjgSzov7JuSOYFf3BZ+aNQFR9QuGfA3rASdrFoLgEV9YHoTMw5iPhuQFhXEtWW3wiVgAAAABJRU5ErkJggg=='
}

const GRAPHS = {display: 'flex', flexDirection: 'column', gap: 16} as const

const LIGHT_MARKS = {
	...DARK_MARKS,
	anthropic:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAAXFxsz6EFAAAAAAXRSTlMAQObYZgAAAIdJREFUSMft1EEOwCAIRFH+/S/dTZNWHQdc2HZRdiAvkWCM+OODwRkqc/1nD5mARTGA7FLbAQzCDoEAVmDFGwCkmA5xHRTFrVy71L28BaCAGcJeW4mulI/tX5ADxW2DFcMQsChSEE+D/lTUmlS0+81oYJan+82bXQSQASYgpqARlX+nSeOPQhyJgAN2i4FPjAAAAABJRU5ErkJggg==',
	openai:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAAXFxsz6EFAAAAAAXRSTlMAQObYZgAAALlJREFUSMftlEsOhEAIROH+l3YShanqBpp2YVzIZqJTj7+IfPZa059tyjcQk7Yp12gvEukb5djfoCsJyH92khfsCvvRXH4B/2cEo3pPwDNhD1F/HMBxrAEaQDYLc+jeNWhxCgz97AIYpAayRodFY8bKjsIQ0gdmQpcAIZR+CuCwFEcpIUBBsIZyN4Azbb7fnFnQ6LBNQptR3YHxw9TpZU5ovXgjQTdDZEFQlZ3bB8Tmhb1xwzfknz1sB7lgAXbWDSmJAAAAAElFTkSuQmCC'
}

export const system = defaultSystem(expoUiPackage)

// One element of a native list's rows, never a list of them.
export type Leaf = Exclude<Native.NoTextInput<never>, readonly unknown[]>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = GatewayUi<Native.H<never>, PhoneLeaf, View.Content<never>>

export function marks(scheme: Scheme) {
	if (scheme === 'light') return LIGHT_MARKS
	return DARK_MARKS
}

// A row of the list as the system draws one, tagged by its entry so the list shows it selected: the logo, the name and how it stands, with the action that mends it below.
export function listRow(
	host: Native.H<never>,
	scheme: Scheme,
	options: RowOptions<Native.NoTextInput<never>>,
	action?: Leaf
) {
	const palette = palettes[scheme]
	const item = options.item
	return systemRow(
		host,
		system,
		system
			.Stack<never>()
			.prop('alignment', 'center')
			.prop('spacing', 10)
			.prop('modifiers', [{$type: 'padding', bottom: 5, top: 5}])
			.children(
				options.cover !== undefined && hosted(host, system, options.cover),
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 3)
					.children(
						system
							.Stack<never>()
							.prop('spacing', 6)
							.children(
								item.problem !== undefined &&
									system
										.Image<never>()
										.prop('systemName', 'circle.fill')
										.prop('modifiers', [
											{$type: 'font', size: 7},
											{$type: 'foregroundStyle', style: {color: palette[item.problem.status], type: 'color'}}
										]),
								system
									.Text<never>()
									.prop('text', item.title)
									.prop('modifiers', [
										{$type: 'font', textStyle: 'headline'},
										{$type: 'lineLimit', limit: 1, reservesSpace: false}
									])
							),
						(item.problem !== undefined || item.line !== '') &&
							system
								.Text<never>()
								.prop('text', item.problem?.reason ?? item.line)
								.prop('modifiers', [
									{
										$type: 'font',
										textStyle: 'subheadline',
										...Boolean.match(options.mono === true, {
											onFalse: () => ({}),
											onTrue: () => ({design: 'monospaced'})
										})
									},
									{$type: 'lineLimit', limit: 2, reservesSpace: false},
									{
										$type: 'foregroundStyle',
										style: {
											color: Boolean.match(item.problem === undefined, {
												onFalse: () => palette.error,
												onTrue: () => palette.secondary
											}),
											type: 'color'
										}
									}
								]),
						action
					),
				system.Spacer<never>(),
				Option.match(Option.fromUndefinedOr(options.trailing), {
					onNone: () =>
						item.trailing !== undefined &&
						system
							.Text<never>()
							.prop('text', item.trailing)
							.prop('modifiers', [
								{$type: 'font', textStyle: 'subheadline'},
								{$type: 'lineLimit', limit: 1, reservesSpace: false},
								{$type: 'foregroundStyle', style: {color: palette.secondary, type: 'color'}}
							]),
					onSome: child => hosted(host, system, child)
				}),
				options.select !== undefined &&
					system
						.Image<never>()
						.prop('systemName', 'chevron.right')
						.prop('modifiers', [
							{$type: 'font', textStyle: 'footnote', weight: 'semibold'},
							{$type: 'foregroundStyle', style: {color: palette.quiet, type: 'color'}}
						])
			),
		options,
		true
	)
}

// A provider's logo on the neutral tile.
export function keyTile(scheme: Scheme, provider: AiProvider) {
	return LogoTile<never>(system, {scheme, source: marks(scheme)[provider], tint: palettes[scheme].secondary})
}

// A titled section of the list, in the system's grouping.
export function listSection(key: string, title: string, rows: readonly Leaf[], footer?: string) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(
			system.Slot<never>().prop('name', 'content').children(rows),
			footer !== undefined &&
				system.Slot<never>().prop('name', 'footer').children(system.Text<never>().prop('text', footer))
		)
}

export function keyRow(host: Native.H<never>, scheme: Scheme, row: KeyRow, entry: PaletteAction) {
	return listRow(host, scheme, {
		active: false,
		cover: keyTile(scheme, row.provider),
		item: {
			id: entry.id,
			line: row.masked,
			title: row.item.title,
			...(row.item.problem !== undefined && {problem: row.item.problem})
		},
		mono: true,
		select: (el, event) => entry.press(el, event)
	})
}

// What a page leads with: the logo, the name and how it stands, in the error colour when it does not.
export function detailHeading(
	scheme: Scheme,
	options: {
		readonly cover: Native.NoTextInput<never>
		readonly line?: string | Absent
		readonly problem: boolean
		readonly title: string
	}
) {
	const palette = palettes[scheme]
	return system
		.Stack<never>()
		.key('heading')
		.prop('spacing', 12)
		.children(
			options.cover,
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 2)
				.children(
					systemText<never>(system, options.title, 'title2'),
					options.line !== undefined &&
						system
							.Text<never>()
							.prop('text', options.line)
							.prop('modifiers', [
								{$type: 'font', textStyle: 'subheadline'},
								{
									$type: 'foregroundStyle',
									style: {
										color: Boolean.match(options.problem, {
											onFalse: () => palette.secondary,
											onTrue: () => palette.error
										}),
										type: 'color'
									}
								}
							])
				),
			system.Spacer<never>()
		)
}

// A key's page: its provider and whether its key stands, then the two histories. Nothing is drawn as a figure before its read arrives.
export function keyDetail(
	host: Native.H<never>,
	ui: PhoneUi,
	screen: GatewayScreen,
	scheme: Scheme,
	pane: {readonly provider: AiProvider}
) {
	const row = Array.findFirst(screen.keys.rows ?? [], item => item.provider === pane.provider)
	const heading = detailHeading(scheme, {
		cover: keyTile(scheme, pane.provider),
		line: Option.getOrUndefined(
			Option.map(row, found =>
				Boolean.match(found.refused, {
					onFalse: () => found.masked,
					onTrue: () => found.item.problem?.reason ?? found.masked
				})
			)
		),
		problem: Option.exists(row, found => found.refused),
		title: providerName(pane.provider)
	})
	if (screen.directory.key.loading) return [heading, system.Progress<never>()]
	const notices = pipe(
		Option.fromUndefinedOr(screen.directory.key.problem),
		Option.map(text =>
			ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => screen.directory.key.retry)))
		),
		Option.toArray
	)
	if (screen.directory.key.report === undefined) return [heading, ...notices]
	if (Option.isNone(screen.directory.key.report.key)) {
		return [heading, ...notices, ui.paragraph(host, 'No key saved. Paste one below.')]
	}
	if (!screen.directory.key.report.hasCalls) {
		return [heading, ...notices, ui.paragraph(host, 'No calls for this key in this range.')]
	}
	const id = `key:${pane.provider}`
	return [
		heading,
		ui.view(host, {key: id, style: GRAPHS}, [
			...notices,
			ui.history(host, {
				...screen.directory.key.report.tokens,
				pointKey: `${id}:${screen.directory.key.report.tokens.pointKey}`
			}),
			ui.history(host, {
				...screen.directory.key.report.cost,
				pointKey: `${id}:${screen.directory.key.report.cost.pointKey}`
			})
		])
	]
}
