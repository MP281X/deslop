import type {Native} from '@effect/ui-native'

import {Array, Boolean, DateTime, Function, Number, Option, Order, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {
	buttonStyle,
	font,
	foregroundStyle,
	frame,
	lineLimit,
	listStyle,
	minimumScaleFactor,
	monospacedDigit
} from '@expo/ui/swift-ui/modifiers'

import {bars, timeFormat} from '@deslop/components/board'
import type {Absent, RowOptions} from '@deslop/components/model'
import {defaultSystem, neutralTint, systemRow} from '@deslop/components/native/expo-ui'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {failed, loading, unavailable} from '@deslop/components/native/navigation'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountOf, usdOf} from '@deslop/runtime/shared/format'

import type {GatewayScreen} from '#app'

import type {AiProvider} from './contract.ts'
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

const LIGHT_MARKS = {
	...DARK_MARKS,
	anthropic:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAAXFxsz6EFAAAAAAXRSTlMAQObYZgAAAIdJREFUSMft1EEOwCAIRFH+/S/dTZNWHQdc2HZRdiAvkWCM+OODwRkqc/1nD5mARTGA7FLbAQzCDoEAVmDFGwCkmA5xHRTFrVy71L28BaCAGcJeW4mulI/tX5ADxW2DFcMQsChSEE+D/lTUmlS0+81oYJan+82bXQSQASYgpqARlX+nSeOPQhyJgAN2i4FPjAAAAABJRU5ErkJggg==',
	openai:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAMAAABg3Am1AAAABlBMVEUAAAAXFxsz6EFAAAAAAXRSTlMAQObYZgAAALlJREFUSMftlEsOhEAIROH+l3YShanqBpp2YVzIZqJTj7+IfPZa059tyjcQk7Yp12gvEukb5djfoCsJyH92khfsCvvRXH4B/2cEo3pPwDNhD1F/HMBxrAEaQDYLc+jeNWhxCgz97AIYpAayRodFY8bKjsIQ0gdmQpcAIZR+CuCwFEcpIUBBsIZyN4Azbb7fnFnQ6LBNQptR3YHxw9TpZU5ovXgjQTdDZEFQlZ3bB8Tmhb1xwzfknz1sB7lgAXbWDSmJAAAAAElFTkSuQmCC'
}

// A chart's height in a section.
const CHART_HEIGHT = 150

export const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})
const TERTIARY = foregroundStyle({style: 'tertiary', type: 'hierarchical'})

export const system = defaultSystem(expoUiPackage)
export type PhoneHost = Native.H<never>
// One element of a native list's rows, never a list of them.
export type Leaf = Exclude<Native.NoTextInput<never>, readonly unknown[]>

export function text(value: string, modifiers: readonly object[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// A titled section of the grouped list; its rows go in the section's content slot.
export function section(key: string, title: string, rows: Native.NoTextInput<never>, footer?: string) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(
			system.Slot<never>().prop('name', 'content').children(rows),
			footer !== undefined && system.Slot<never>().prop('name', 'footer').children(text(footer))
		)
}

// A title over its secondary line, leading in the row.
export function titled(title: string, line: string, lines = 2) {
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
		.children(
			text(title, [font({textStyle: 'body'}), lineLimit(lines), minimumScaleFactor(0.7)]),
			line !== '' && text(line, [font({textStyle: 'footnote'}), SECONDARY, lineLimit(1)])
		)
}

// The system's bordered button, in the neutral tint.
export function bordered(label: string) {
	return system
		.Button<never>()
		.prop('label', label)
		.prop('modifiers', [buttonStyle('bordered'), neutralTint])
}

// A figure beside a name: monospaced digits, in the colour it is given.
export function figure(value: string, style: object) {
	return text(value, [font({textStyle: 'subheadline'}), monospacedDigit(), style, lineLimit(1)])
}

// What a row of the list says: its logo, the name with its figures, how it stands; a tap opens its page.
export function entryRow(
	h: PhoneHost,
	scheme: Scheme,
	options: {
		readonly action?: Leaf | Absent
		// A pushed page shows its chevron; the open Duo's sidebar has no room for one.
		readonly chevron: boolean
		// The colour its chart draws it in, as a dot before its name.
		readonly color: string
		readonly id: string
		readonly line: string
		readonly mono?: boolean
		readonly problem: boolean
		readonly select: NonNullable<RowOptions<never>['select']>
		readonly tile: Leaf
		readonly title: string
	}
) {
	const palette = palettes[scheme]
	return systemRow(
		h,
		system,
		system
			.Stack<never>()
			.prop('spacing', 12)
			.children(
				options.tile,
				system
					.Column<never>()
					.prop('alignment', 'leading')
					.prop('spacing', 3)
					.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
					.children(
						system
							.Stack<never>()
							.prop('spacing', 6)
							.children(
								system
									.Image<never>()
									.prop('systemName', 'circle.fill')
									.prop('modifiers', [font({size: 8}), foregroundStyle(options.color)]),
								text(options.title, [font({textStyle: 'body'}), lineLimit(1)])
							),
						options.line !== '' &&
							text(options.line, [
								font({
									design: Boolean.match(options.mono === true, {
										onFalse: Function.constant('default'),
										onTrue: Function.constant('monospaced')
									}),
									textStyle: 'footnote'
								}),
								foregroundStyle(
									Boolean.match(options.problem, {onFalse: () => palette.secondary, onTrue: () => palette.error})
								),
								lineLimit(2)
							]),
						options.action
					),
				options.chevron &&
					system
						.Image<never>()
						.prop('systemName', 'chevron.right')
						.prop('modifiers', [font({textStyle: 'footnote', weight: 'semibold'}), TERTIARY])
			),
		{active: false, item: {id: options.id, line: options.line, title: options.title}, select: options.select},
		true
	)
}

// A provider's logo on the neutral tile.
export function keyTile(scheme: Scheme, provider: AiProvider) {
	return LogoTile<never>(system, {
		scheme,
		source: Boolean.match(scheme === 'light', {
			onFalse: () => DARK_MARKS[provider],
			onTrue: () => LIGHT_MARKS[provider]
		}),
		tint: palettes[scheme].secondary
	})
}

// What a page leads with under its title: the logo and how it stands, in the error colour when it does not.
export function heading(
	scheme: Scheme,
	options: {readonly cover: Leaf; readonly line?: string | Absent; readonly problem: boolean}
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
				.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
				.children(
					options.line !== undefined &&
						text(options.line, [
							font({textStyle: 'body'}),
							foregroundStyle(
								Boolean.match(options.problem, {onFalse: () => palette.secondary, onTrue: () => palette.error})
							),
							lineLimit(2)
						])
				)
		)
}

// A page's own list: its sections, in the grouped style of Settings.
export function page(key: string, sections: Native.NoTextInput<never>) {
	return system
		.List<never>()
		.key(key)
		.prop('modifiers', [listStyle('insetGrouped')])
		.children(sections)
}

type History = {
	readonly readings: readonly {readonly from: DateTime.Utc; readonly value: Option.Option<number>}[]
	readonly ruler: readonly string[]
	readonly summary: string
	readonly title: string
}

// One history as bars of one colour over its time axis; a finger across it names each moment.
function history(
	h: PhoneHost,
	options: {
		readonly color: string
		readonly format: (value: number) => string
		readonly history: History
		readonly key: string
		readonly range: string
	}
) {
	const readings = options.history.readings
	const most = pipe(
		readings,
		Array.map(reading => Option.getOrElse(reading.value, Function.constant(0))),
		Array.prepend(1e-6),
		Array.max(Order.Number)
	)
	const slots = readings.length
	const clock = timeFormat(options.range)
	return BoardState(h, {
		key: options.key,
		props: {first: 0},
		view: board =>
			system
				.Column<never>()
				.prop('modifiers', [frame({height: CHART_HEIGHT})])
				.children(
					MirrorChart<never>(
						{
							down: [],
							readouts: Array.map(
								readings,
								reading =>
									`${clock.format(DateTime.toEpochMillis(reading.from))} · ${Option.match(reading.value, {onNone: Function.constant('—'), onSome: options.format})}`
							),
							slots,
							ticks: Array.map(options.history.ruler, (label, index) => ({
								label,
								x: Number.round(((slots - 1) * index) / Number.max(options.history.ruler.length - 1, 1), 0)
							})),
							up: Array.flatMap(readings, (reading, x) => {
								const value = Option.getOrElse(reading.value, Function.constant(0))
								return bars(x, [{color: options.color, value}], most, value / most)
							}),
							whole: true
						},
						board.pick
					)
				)
	})
}

// A key's page: its provider and whether its key stands, then the two histories. Nothing is drawn as a figure before its read arrives.
export function keyDetail(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	pane: {readonly color: string; readonly provider: AiProvider}
) {
	const row = Array.findFirst(screen.keys.rows ?? [], item => item.provider === pane.provider)
	const head = section(
		'heading',
		'',
		heading(scheme, {
			cover: keyTile(scheme, pane.provider),
			line: Option.getOrUndefined(
				Option.map(row, found =>
					Boolean.match(found.refused, {
						onFalse: () => found.masked,
						onTrue: () => found.item.problem?.reason ?? found.masked
					})
				)
			),
			problem: Option.exists(row, found => found.refused)
		})
	)
	if (screen.directory.key.report === undefined) {
		if (screen.directory.key.problem !== undefined) {
			if (screen.directory.key.retry) return failed(system, screen.directory.key.problem, screen.retry)
			return unavailable(system, screen.directory.key.problem, undefined, undefined, 'exclamationmark.triangle')
		}
		return loading(system)
	}
	return page(`key:${pane.provider}`, [
		head,
		screen.directory.key.problem !== undefined && section('stale', '', titled(screen.directory.key.problem, '')),
		Option.isNone(screen.directory.key.report.key) &&
			section('empty', '', text('No key saved. Paste one below.', [SECONDARY]).key('empty')),
		Option.isSome(screen.directory.key.report.key) &&
			!screen.directory.key.report.hasCalls &&
			section('empty', '', text('No calls for this key in this range.', [SECONDARY]).key('empty')),
		Option.isSome(screen.directory.key.report.key) &&
			screen.directory.key.report.hasCalls &&
			section(
				`tokens:${screen.directory.period}`,
				`Tokens · ${screen.directory.key.report.tokens.summary}`,
				history(h, {
					color: pane.color,
					format: compactCountOf,
					history: screen.directory.key.report.tokens,
					key: `${pane.provider}:tokens:${screen.directory.period}`,
					range: screen.directory.period
				})
			),
		Option.isSome(screen.directory.key.report.key) &&
			screen.directory.key.report.hasCalls &&
			section(
				`cost:${screen.directory.period}`,
				`Cost · ${screen.directory.key.report.cost.summary}`,
				history(h, {
					color: pane.color,
					format: usdOf,
					history: screen.directory.key.report.cost,
					key: `${pane.provider}:cost:${screen.directory.period}`,
					range: screen.directory.period
				})
			)
	])
}

// A key's row: its logo, name, how it stands and, once read, what it spent and counted in the range.
export function keyRow(
	h: PhoneHost,
	scheme: Scheme,
	row: KeyRow,
	options: {
		readonly chevron: boolean
		readonly color: string
		readonly id: string
		// What it spent and counted in words, after the key.
		readonly more: string
		readonly select: NonNullable<RowOptions<never>['select']>
	}
) {
	return entryRow(h, scheme, {
		chevron: options.chevron,
		color: options.color,
		id: options.id,
		line: row.item.problem?.reason ?? `${row.masked} · ${options.more}`,
		mono: row.item.problem === undefined,
		problem: row.item.problem !== undefined,
		select: options.select,
		tile: keyTile(scheme, row.provider),
		title: row.item.title
	})
}
