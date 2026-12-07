import type {Native} from '@effect/ui-native'

import {Array, DateTime, Function, Number, Option, Order, pipe} from 'effect'

import {
	font,
	foregroundStyle,
	frame,
	lineLimit,
	listRowBackground,
	listRowInsets,
	monospacedDigit
} from '@expo/ui/swift-ui/modifiers'

import {bars, timeFormat} from '@deslop/components/board'
import type {RowOptions} from '@deslop/components/model'
import {KEPT_ROW, systemRow} from '@deslop/components/native/expo-ui'
import {SECONDARY, page, section, system, text, titled} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {Modifier} from '@deslop/components/native/host'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {loading, rangePicker, unavailable, withState} from '@deslop/components/native/navigation'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountFormat, usdOf} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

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

const TERTIARY = foregroundStyle({style: 'tertiary', type: 'hierarchical'})

// One element of a native list's rows, never a list of them.
export type Leaf = Exclude<Native.NoTextInput<never>, readonly unknown[]>

// A figure beside a name: monospaced digits, in the colour it is given.
export function figure(value: string, style: Modifier) {
	return text(value, [font({textStyle: 'subheadline'}), monospacedDigit(), style, lineLimit(1)])
}

// The mark of a row that opens a page.
export function chevron() {
	return system
		.Image<never>()
		.prop('systemName', 'chevron.right')
		.prop('modifiers', [font({textStyle: 'footnote', weight: 'semibold'}), TERTIARY])
}

// What a row of the list says: its logo, the name with its figures, how it stands; a tap opens its page.
export function entryRow(
	h: PhoneHost,
	scheme: Scheme,
	options: {
		readonly action?: Leaf | undefined
		// A pushed page shows its chevron; the open Duo's sidebar has no room for one.
		readonly chevron: boolean
		// The colour its chart draws it in, as a dot before its name; a server has none.
		readonly color?: string | undefined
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
								options.color !== undefined &&
									system
										.Image<never>()
										.prop('systemName', 'circle.fill')
										.prop('modifiers', [font({size: 8}), foregroundStyle(options.color)]),
								text(options.title, [font({textStyle: 'body'}), lineLimit(1)])
							),
						options.line !== '' &&
							text(options.line, [
								font({design: options.mono === true ? 'monospaced' : 'default', textStyle: 'footnote'}),
								foregroundStyle(options.problem ? palette.error : palette.secondary),
								lineLimit(2)
							]),
						options.action
					),
				options.chevron && chevron()
			),
		{
			active: false,
			item: {
				id: options.id,
				line: options.line,
				overline: Option.none(),
				problem: Option.none(),
				summary: Option.none(),
				title: options.title,
				trailing: Option.none()
			},
			select: options.select
		},
		{inList: true}
	)
}

// A provider's logo on the neutral tile.
export function keyTile(scheme: Scheme, provider: AiProvider) {
	return LogoTile<never>(system, {
		scheme,
		source: scheme === 'light' ? LIGHT_MARKS[provider] : DARK_MARKS[provider],
		tint: palettes[scheme].secondary
	})
}

// What a page leads with under its title: the logo and how it stands, in the error colour when it does not.
export function heading(
	scheme: Scheme,
	options: {readonly cover: Leaf; readonly line?: string | undefined; readonly problem: boolean}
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
							foregroundStyle(options.problem ? palette.error : palette.secondary),
							lineLimit(2)
						])
				)
		)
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
		props: {first: 0, span: Option.none()},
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

// The range under the title, as the home has it.
function rangeSection(screen: GatewayScreen) {
	return section(
		'range',
		'',
		system
			.Group<never>()
			.prop('modifiers', [
				listRowBackground('#00000000'),
				listRowInsets({bottom: 0, leading: 0, top: 0, trailing: 0}),
				KEPT_ROW
			])
			.children(
				rangePicker<never>(system, {
					choose: screen.toolbar(false).choose,
					ranges: TimeFrame.literals,
					selected: screen.directory.period
				})
			)
	)
}

// A key's page: its provider and whether its key stands, then the two histories. Nothing is drawn as a figure before its read arrives.
export function keyDetail(
	h: PhoneHost,
	screen: GatewayScreen,
	scheme: Scheme,
	pane: {readonly color: string; readonly provider: AiProvider; readonly range: boolean}
) {
	const row = pipe(
		screen.keys.rows,
		Option.getOrElse(Array.empty<KeyRow>),
		Array.findFirst(item => item.provider === pane.provider)
	)
	const head = section(
		'heading',
		'',
		heading(scheme, {
			cover: keyTile(scheme, pane.provider),
			line: Option.getOrUndefined(
				Option.map(row, found =>
					found.refused
						? Option.match(found.item.problem, {onNone: () => found.masked, onSome: problem => problem.reason})
						: found.masked
				)
			),
			problem: Option.exists(row, found => found.refused)
		})
	)
	return Option.match(screen.directory.key.report, {
		onNone: () => {
			const state = Option.match(screen.directory.key.problem, {
				onNone: () => loading(system),
				onSome: problem =>
					unavailable(
						system,
						problem,
						Option.liftPredicate({label: 'Retry', press: screen.retry}, () => screen.directory.key.retry),
						'exclamationmark.triangle'
					)
			})
			// A new range reads again under the range it was chosen from.
			if (!pane.range) return state
			return withState(system, page(`key:${pane.provider}`, [rangeSection(screen)], Option.none()), Option.some(state))
		},
		onSome: report =>
			page(
				`key:${pane.provider}`,
				[
					pane.range && rangeSection(screen),
					head,
					...Option.toArray(
						Option.map(screen.directory.key.problem, problem => section('stale', '', titled(problem, '')))
					),
					Option.isNone(report.key) &&
						section('empty', '', text('No key saved. Paste one below.', [SECONDARY]).key('empty')),
					Option.isSome(report.key) &&
						!report.hasCalls &&
						section('empty', '', text('No calls for this key in this range.', [SECONDARY]).key('empty')),
					Option.isSome(report.key) &&
						report.hasCalls &&
						section(
							`tokens:${screen.directory.period}`,
							`Tokens · ${report.tokens.summary}`,
							history(h, {
								color: pane.color,
								format: value => compactCountFormat.format(value),
								history: report.tokens,
								key: `${pane.provider}:tokens:${screen.directory.period}`,
								range: screen.directory.period
							})
						),
					Option.isSome(report.key) &&
						report.hasCalls &&
						section(
							`cost:${screen.directory.period}`,
							`Cost · ${report.cost.summary}`,
							history(h, {
								color: pane.color,
								format: usdOf,
								history: report.cost,
								key: `${pane.provider}:cost:${screen.directory.period}`,
								range: screen.directory.period
							})
						)
				],
				Option.none()
			)
	})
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
		line: Option.match(row.item.problem, {
			onNone: () => `${row.masked} · ${options.more}`,
			onSome: problem => problem.reason
		}),
		mono: Option.isNone(row.item.problem),
		problem: Option.isSome(row.item.problem),
		select: options.select,
		tile: keyTile(scheme, row.provider),
		title: row.item.title
	})
}
