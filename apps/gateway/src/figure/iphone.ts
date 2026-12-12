import {Array, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {momentLabel, ticksOf} from '@deslop/components/board'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, section} from '@deslop/components/native/pane'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import type {PaneRead} from '@deslop/components/panes'
import type {MirrorBar} from '@deslop/components/slots'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {indexOf, spanOf, spendLabel, tokensLabel} from '#usage/screen.ts'
import type {Board, KeyUse} from '#usage/screen.ts'

// The home's chart is the screen's main one; a page's chart sits over its rows.
export const HOME_CHART = 150
export const PAGE_CHART = 110
// A spend as long as the one that lands, which the redaction draws as grey bars while it loads.
export const RESERVED_SPEND = {detail: Option.some('0.0M tokens'), unit: '', value: '$00.00'}

// What both columns draw from: the board over the range, the app's hue, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly hue: string
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

// A chart's figure: the number, its unit beside it, and one more fact under it.
export type Figure = {readonly detail: Option.Option<string>; readonly unit: string; readonly value: string}

// The slots every figure spans: the one a finger is on, else the whole range.
export function spanned(board: Option.Option<Board>, slot: Option.Option<number>) {
	return Option.map(board, found => ({
		board: found,
		slots: spanOf(
			found,
			Option.flatMap(slot, at => indexOf(found, at))
		)
	}))
}

// What was spent, with the tokens it bought under it.
export function spendFigure(use: KeyUse) {
	return {detail: Option.some(`${tokensLabel(use)} tokens`), unit: '', value: spendLabel(use)} satisfies Figure
}

// One usage read's figure and chart, in the place they keep through every state: redacted while its first read loads, the failure with Retry when it failed with nothing held, else drawn, with a failed refresh said under the figure it left stale.
export function usageCell(
	screen: GatewayScreen,
	scheme: Scheme,
	options: {
		readonly drawn: Option.Option<{readonly board: Board; readonly figure: Figure; readonly up: readonly MirrorBar[]}>
		// What a read that failed with nothing held is titled, such as “Couldn’t Load Spend”.
		readonly failed: string
		readonly height: number
		readonly hue: string
		readonly pick: View.Part<string, [event: string]>
		// The range sits with the figure it scopes; beside the open detail the home leaves it to the detail.
		readonly ranged: boolean
		readonly read: PaneRead
		readonly reserved: Figure
	}
) {
	const period = screen.directory.usagePeriod
	const range = options.ranged
		? {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.directory.period}
		: undefined
	function quiet(text: string) {
		return {color: palettes[scheme].secondary, text}
	}
	return Option.match(options.drawn, {
		onNone: () =>
			Option.match(options.read.problem, {
				onNone: () => {
					// A chart that holds its place and draws nothing: three bars too short to see keep its height.
					const reserved = chartCell<never>(system, {
						chart: {
							down: [],
							readouts: [],
							slots: 24,
							span: period,
							ticks: [],
							up: Array.makeBy(3, x => ({color: options.hue, value: 0, x, y: 0.001}))
						},
						detail: Option.getOrUndefined(Option.map(options.reserved.detail, quiet)),
						height: options.height,
						pick: options.pick,
						range,
						total: Option.some(options.reserved)
					})
					return (
						reserved !== false &&
						reserved.prop('modifiers', [
							Modifier.cases.redacted.make({reasons: ['placeholder']}),
							Modifier.cases.disabled.make({disabled: true}),
							Modifier.cases.accessibilityLabel.make({label: 'Loading'})
						])
					)
				},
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
				chart: {
					down: [],
					readouts: Array.makeBy(found.board.length, index => momentLabel(found.board, period, index)),
					slots: found.board.length,
					span: period,
					ticks: Array.filter(ticksOf(found.board, period), (_tick, index) => index % 2 === 0),
					up: found.up
				},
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
