import {Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {figureValue} from '@deslop/components/native/figures'
import {MirrorChart, boardAxis} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {chartCell, section} from '@deslop/components/native/pane'
import type {Content, Leaf} from '@deslop/components/native/pane'
import {rangeMenu} from '@deslop/components/native/range'
import {unavailable} from '@deslop/components/native/states'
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

// The home's bars beside its spend.
const SUMMARY_CHART = 52
// The palette colour each flag's tone draws in.
const TONES = {error: 'error', quiet: 'secondary', warning: 'warning'} as const

// A page's chart sits over its rows.
export const PAGE_CHART = 110
// A spend as long as the one that lands, which the redaction draws as grey bars while it loads.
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

// One usage read's figure and chart, in the place they keep through every state: redacted while its first read loads, the failure with Retry when it failed with nothing held, else drawn, with a failed refresh said under the figure it left stale.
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
		readonly height: number
		readonly pick: View.Part<string, []>
		// The range sits with the figure it scopes; beside the open detail the home leaves it to the detail.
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
				onNone: () =>
					chartCell<never>(system, {
						detail: Option.getOrUndefined(Option.map(options.reserved.detail, quiet)),
						height: options.height,
						pick: options.pick,
						range,
						total: Option.some(options.reserved)
					}),
				onSome: problem =>
					section<never>(
						system,
						'chart',
						'',
						system
							.Column<never>()
							.key('chart')
							// The height of the figure and the chart it stands for.
							.prop('modifiers', [
								Modifier.cases.frame.make({
									height: Option.some(options.height + (Option.isSome(options.reserved.detail) ? 62 : 40))
								})
							])
							.children(
								unavailable<never>(system, {
									retry: options.read.retry ? screen.retry : undefined,
									symbol: 'exclamationmark.triangle',
									title: options.read.retry ? options.failed : problem
								})
							)
					)
			}),
		onSome: found =>
			chartCell<never>(system, {
				// Bars over the board's slots: time along the foot, and a finger across them names each slot.
				chart: {...found.axis, down: [], up: found.up},
				detail: pipe(
					options.read.problem,
					Option.map(text => ({color: palettes[scheme].error, text})),
					Option.orElse(() => Option.map(found.figure.detail, quiet)),
					Option.getOrUndefined
				),
				height: options.height,
				pick: options.pick,
				range,
				total: Option.some(found.figure)
			})
	})
}

// The home's spend beside its bars, as the web draws it: the figure and its tokens leading, the chart filling the rest. At accessibility sizes the chart goes under the figure, and a read that failed with nothing held says so with Retry in the same place.
export function summaryCell(
	screen: GatewayScreen,
	scheme: Scheme,
	options: {
		readonly drawn: Option.Option<{
			readonly axis: Drawing['axis']
			readonly figure: Figure
			readonly up: readonly MirrorBar[]
		}>
		readonly pick: View.Part<string, []>
		// The range sits over the figure it scopes, at the trailing edge as the web's header has it; beside the open detail the home leaves it to the detail.
		readonly ranged: boolean
		readonly read: PaneRead
	}
) {
	if (Option.isNone(options.drawn) && Option.isSome(options.read.problem)) {
		return usageCell(screen, scheme, {
			drawn: options.drawn,
			failed: 'Couldn’t Load Spend',
			height: SUMMARY_CHART,
			pick: options.pick,
			ranged: options.ranged,
			read: options.read,
			reserved: RESERVED_SPEND
		})
	}
	const held = Option.isNone(options.drawn)
	const figure = pipe(
		options.drawn,
		Option.map(found => found.figure),
		Option.getOrElse(() => RESERVED_SPEND)
	)
	const detail = pipe(
		options.read.problem,
		Option.map(text => ({color: palettes[scheme].error, text})),
		Option.orElse(() => Option.map(figure.detail, text => ({color: palettes[scheme].secondary, text})))
	)
	const lead = system
		.Column<never>()
		.key('figure')
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.children(
			figureValue<never>(system, figure.value, {held}),
			...Option.toArray(
				Option.map(detail, found =>
					system
						.Text<never>()
						.prop('text', found.text)
						.prop('modifiers', [
							Modifier.cases.font.make({textStyle: Option.some('subheadline')}),
							Modifier.cases.monospacedDigit.make({}),
							Modifier.cases.foregroundStyle.make({style: found.color}),
							...(held ? [Modifier.cases.redacted.make({reasons: ['placeholder']})] : [])
						])
				)
			)
		)
	const chart = system
		.Column<never>()
		.key('bars')
		.prop('modifiers', [
			Modifier.cases.frame.make({height: Option.some(SUMMARY_CHART), maxWidth: Option.some(Infinity)})
		])
		.children(
			Option.match(options.drawn, {
				onNone: () => system.Spacer<never>(),
				onSome: found =>
					options.pick(MirrorChart<never>({...found.axis, down: [], label: 'AI spend', ticks: [], up: found.up}))
			})
		)
	const body = largeText()
		? system.Column<never>().key('summary').prop('alignment', 'leading').prop('spacing', 12).children(lead, chart)
		: system.Stack<never>().key('summary').prop('alignment', 'bottom').prop('spacing', 14).children(lead, chart)
	return system
		.Section<never>()
		.key('chart')
		.children(
			options.ranged &&
				system
					.Slot<never>()
					.prop('name', 'header')
					.children(
						system
							.Stack<never>()
							.children(
								system.Spacer<never>(),
								rangeMenu<never>(system, {
									choose: screen.toolbar.choose,
									ranges: TimeFrame.literals,
									selected: screen.directory.period,
									tint: palettes[scheme].accent.gateway
								})
							)
					),
			system.Slot<never>().prop('name', 'content').children(body)
		)
}

// A list's title with what its rows' numbers count at the trailing edge, as the system draws a section header.
export function countedSection(key: string, title: string, unit: string, rows: Content<never>) {
	return system
		.Section<never>()
		.key(key)
		.children(
			system
				.Slot<never>()
				.prop('name', 'header')
				.children(
					system
						.Stack<never>()
						.prop('alignment', 'firstTextBaseline')
						.children(
							system.Text<never>().prop('text', title),
							system.Spacer<never>(),
							system
								.Text<never>()
								.prop('text', unit)
								.prop('modifiers', [Modifier.cases.font.make({textStyle: Option.some('footnote')}), SECONDARY])
						)
				),
			system.Slot<never>().prop('name', 'content').children(rows)
		)
}

// A key or server as one line: its name, then its tail or why it needs him, then its number or the one action that answers it. At accessibility sizes the parts stack so each keeps its whole text.
export function compactRow(
	scheme: Scheme,
	options: {
		readonly action: Option.Option<Leaf<never>>
		readonly flag: Option.Option<Flag>
		readonly id: string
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
			.children(name, Option.getOrUndefined(aside), trailing)
	}
	return system
		.Stack<never>()
		.key(options.id)
		.prop('spacing', 10)
		.prop('modifiers', modifiers)
		.children(name, Option.getOrUndefined(aside), system.Spacer<never>().prop('minLength', 0), trailing)
}
