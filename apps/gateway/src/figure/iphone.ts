import {Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {chartCell, row, rowAction, section} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {largeText} from '@deslop/components/native/theme'
import type {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import type {Flag} from '#gateway/shared.ts'
import {barsOf, indexOf, spanOf, spendDetail, spendLabel} from '#usage/screen.ts'
import type {Board, KeyUse} from '#usage/screen.ts'

// A chart with nothing to draw: a read that failed keeps only its range.
const EMPTY_AXIS = {down: [], readouts: [], slots: 0, ticks: [], up: []} as const
// The palette colour each flag's tone draws in.
const TONES = {error: 'error', quiet: 'secondary', warning: 'warning'} as const

// Reserve the height of the spend and its caption while they load.
export const RESERVED_SPEND = {detail: Option.some('0.0M tokens'), unit: '', value: '$00.00'}

// What every scrub frame reuses: the time axis and the bars, drawn once from the board, not on every slot a finger crosses.
export type Drawing = {readonly axis: ReturnType<typeof boardAxis>; readonly bars: ReturnType<typeof barsOf>}

// What both columns draw from: the board over the range with its drawing, the app's hue, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly drawing: Option.Option<Drawing>
	readonly hue: string
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

// A chart's figure: the number, its unit beside it, and one more fact under it.
export type Figure = {readonly detail: Option.Option<string>; readonly unit: string; readonly value: string}

// The board's axis and bars, once per read.
export function drawingOf(board: Board, period: TimeFrame, hue: string) {
	return {axis: boardAxis(board, period), bars: barsOf(board, hue)} satisfies Drawing
}

// The slots every figure spans: the one a finger is on, else the whole range; with the drawing they are drawn on.
export function spanned(directory: Directory, slot: Option.Option<number>) {
	return Option.map(Option.all({board: directory.board, drawing: directory.drawing}), found => ({
		...found,
		slots: spanOf(
			found.board,
			Option.flatMap(slot, at => indexOf(found.board, at))
		)
	}))
}

// What was spent, with the tokens it bought under it.
export function spendFigure(use: KeyUse) {
	return {detail: Option.some(spendDetail(use)), unit: '', value: spendLabel(use)} satisfies Figure
}

// Keep the chart and its range in place through loading, failed refreshes and retries.
export function usageCell(
	screen: GatewayScreen,
	scheme: Scheme,
	options: {
		readonly drawn: Option.Option<{
			readonly axis: Drawing['axis']
			readonly figure: Figure
			readonly up: readonly MirrorBar[]
		}>
		// What a read that failed with nothing held is titled, such as “Couldn’t Load Spend”.
		readonly failed: string
		readonly pick: View.Part<string, []>
		// The range sits in the header of the chart it scopes; beside the open detail the home leaves it to the detail.
		readonly ranged: boolean
		readonly read: PaneRead
		readonly reserved: Figure
	}
) {
	const range = options.ranged
		? {
				choose: screen.toolbar.choose,
				ranges: TimeFrame.literals,
				selected: screen.directory.period,
				tint: palettes[scheme].accent.gateway
			}
		: undefined
	function quiet(text: string) {
		return {color: palettes[scheme].secondary, text}
	}
	return Option.match(options.drawn, {
		onNone: () =>
			Option.match(options.read.problem, {
				onNone: () => [
					chartCell<never>(system, {
						detail: Option.getOrUndefined(Option.map(options.reserved.detail, quiet)),
						pick: options.pick,
						range,
						total: Option.some(options.reserved)
					})
				],
				onSome: problem => [
					section<never>(
						system,
						'chart-failure',
						'',
						row<never>(system, {
							action: options.read.retry
								? rowAction<never>(
										system,
										{disabled: false, hue: palettes[scheme].accent.gateway, label: 'Retry'},
										el => screen.retry(el, 'buttonPress')
									)
								: undefined,
							color: palettes[scheme].error,
							id: 'chart-failure',
							name: options.read.retry ? options.failed : problem,
							wrap: true
						})
					),
					chartCell<never>(system, {
						chart: {...EMPTY_AXIS, span: screen.directory.usagePeriod},
						pick: options.pick,
						range,
						total: Option.none()
					})
				]
			}),
		onSome: found => [
			chartCell<never>(system, {
				// Bars over the board's slots: time along the foot, and a finger across them names each slot.
				chart: {...found.axis, down: [], up: found.up},
				detail: pipe(
					options.read.problem,
					Option.map(text => ({color: palettes[scheme].error, text})),
					Option.orElse(() => Option.map(found.figure.detail, quiet)),
					Option.getOrUndefined
				),
				pick: options.pick,
				range,
				total: Option.some(found.figure)
			})
		]
	})
}

// A key or server as one line: its mark, its name, then its tail or why it needs him, then its number or the one action that answers it. At accessibility sizes the parts stack so each keeps its whole text.
export function compactRow(
	scheme: Scheme,
	options: {
		readonly action: Option.Option<Leaf<never>>
		readonly flag: Option.Option<Flag>
		readonly id: string
		// Its provider's or server's logo on the shared tile.
		readonly mark: Leaf<never>
		readonly name: string
		readonly note: Option.Option<string>
		readonly pending: boolean
		readonly problem: Option.Option<string>
		readonly value: string
	}
) {
	const name = system
		.Text<never>()
		.key('name')
		.prop('text', options.name)
		.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('body'), weight: Option.some('medium')})])
	const font = Modifier.cases.font.make({textStyle: Option.some('footnote'), weight: Option.some('semibold')})
	const aside = Option.match(options.flag, {
		onNone: () =>
			Option.map(options.note, note =>
				system
					.Text<never>()
					.key('note')
					.prop('text', note)
					.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
			),
		// Why it needs him, in a word with its glyph, in the colour of how much; VoiceOver reads the whole reason.
		onSome: flag =>
			Option.some(
				system
					.Stack<never>()
					.key('flag')
					.prop('spacing', 4)
					.prop('modifiers', [
						Modifier.cases.foregroundStyle.make({style: palettes[scheme][TONES[flag.tone]]}),
						...Option.toArray(
							Option.map(options.problem, problem =>
								Modifier.cases.accessibilityLabel.make({label: `${flag.label}, ${problem}`})
							)
						)
					])
					.children(
						...Option.toArray(
							Option.map(flag.symbol, symbol =>
								system
									.Image<never>()
									.prop('systemName', symbol)
									.prop('modifiers', [font, Modifier.cases.accessibilityHidden.make({hidden: true})])
							)
						),
						system.Text<never>().prop('text', flag.label).prop('modifiers', [font])
					)
			)
	})
	const settled = Option.getOrElse(options.action, () =>
		system
			.Text<never>()
			.key('value')
			.prop('text', options.value)
			.prop('modifiers', [Modifier.cases.monospacedDigit.make({})])
	)
	const trailing = options.pending ? system.Progress<never>().key('pending') : settled
	const modifiers = [
		Modifier.cases.tag.make({tag: options.id}),
		Modifier.cases.contentShape.make({shape: 'rectangle'}),
		Modifier.cases.alignmentGuide.make({guide: 'listRowSeparatorLeading', value: 0}),
		...(options.pending
			? [Modifier.cases.opacity.make({value: 0.45}), Modifier.cases.disabled.make({disabled: true})]
			: [])
	]
	if (largeText()) {
		return system
			.Column<never>()
			.key(options.id)
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', modifiers)
			.children(options.mark, name, Option.getOrUndefined(aside), trailing)
	}
	return system
		.Stack<never>()
		.key(options.id)
		.prop('spacing', 10)
		.prop('modifiers', modifiers)
		.children(
			system.Stack<never>().prop('spacing', 12).children(options.mark, name),
			Option.getOrUndefined(aside),
			system.Spacer<never>().prop('minLength', 0),
			trailing
		)
}
