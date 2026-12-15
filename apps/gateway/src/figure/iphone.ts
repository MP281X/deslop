import {Array, Number, Option, pipe} from 'effect'

import type {View} from 'effect/ui'

import {slotIndex} from '@deslop/components/board'
import type {MirrorUnit} from '@deslop/components/native/mirror'
import {boardAxis} from '@deslop/components/native/mirror'
import {Modifier} from '@deslop/components/native/modifiers'
import {chartCell, fact, row, rowAction, section, stateMark} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import type {MirrorBar} from '@deslop/components/slots'
import type {Scheme} from '@deslop/components/tokens'
import {brandInks, iphonePalettes} from '@deslop/components/tokens'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {problemOf, barsOf, spanOf} from '#usage/screen.ts'
import type {Board, ListRead} from '#usage/screen.ts'

// What every scrub frame reuses: the time axis and the bars, drawn once from the board, not on every slot a finger crosses.
export type Drawing = {readonly axis: ReturnType<typeof boardAxis>; readonly bars: ReturnType<typeof barsOf>}

// What both columns draw from: the board over the range with its drawing, and the keys and servers as rows.
export type Directory = {
	readonly board: Option.Option<Board>
	readonly drawing: Option.Option<Drawing>
	readonly keys: readonly KeyRow[]
	readonly servers: readonly ServerRow[]
}

// The board's axis and bars, once per read.
export function drawingOf(board: Board, period: TimeFrame, scheme: Scheme) {
	return {
		axis: boardAxis(board, period),
		bars: barsOf(board, iphonePalettes[scheme].ink2, provider => brandInks[provider][scheme])
	} satisfies Drawing
}

// The slots every figure spans: the one a finger is on, else the whole range; with the drawing they are drawn on.
export function spanned(directory: Directory, slot: Option.Option<number>) {
	return Option.map(Option.all({board: directory.board, drawing: directory.drawing}), found => ({
		...found,
		slots: spanOf(
			found.board,
			Option.flatMap(slot, at => slotIndex(found.board, at))
		)
	}))
}

// A row's bar across the row under its name, so keys, servers, apps and models line up at the text's edge; in its provider's colour where it has one. VoiceOver reads its figure.
export function rowBar(
	theme: Theme,
	options: {readonly fraction: number; readonly tint?: string | undefined; readonly value: string}
) {
	return system
		.Progress<never>()
		.prop('value', Number.clamp(options.fraction, {maximum: 1, minimum: 0}))
		.prop('modifiers', [
			Modifier.cases.tint.make({tint: options.tint ?? iphonePalettes[theme.scheme].ink2}),
			Modifier.cases.accessibilityLabel.make({label: options.value})
		])
}

// Keep the chart and its range in place through loading, failed refreshes and retries.
export function usageCell(
	screen: GatewayScreen,
	theme: Theme,
	options: {
		readonly drawn: Option.Option<{
			readonly axis: Drawing['axis']
			readonly incomplete: boolean
			readonly unit: MirrorUnit
			readonly up: readonly MirrorBar[]
		}>
		// What a read that failed with nothing held is titled, such as “Couldn’t Load Spend”.
		readonly failed: string
		readonly pick: View.Part<string, []>
		readonly read: ListRead<unknown>
	}
) {
	return Option.match(options.drawn, {
		onNone: () =>
			Option.match(problemOf(options.read), {
				onNone: () => [chartCell<never>(system, theme, {pick: options.pick, total: Option.none()})],
				onSome: problem => [
					section<never>(
						system,
						'chart-failure',
						'',
						row<never>(system, theme, {
							action: problem.retry
								? rowAction<never>(system, {disabled: false, label: 'Retry'}, el => screen.retry(el, 'buttonPress'))
								: undefined,
							color: iphonePalettes[theme.scheme].error,
							id: 'chart-failure',
							mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
							name: problem.retry ? options.failed : problem.text,
							wrap: true
						})
					)
				]
			}),
		onSome: found => [
			chartCell<never>(system, theme, {
				// Bars over the board's slots: time along the foot, and a finger across them names each slot.
				chart: {
					...found.axis,
					down: [],
					label: found.unit === 'usd' ? 'Spend' : 'Calls',
					unit: found.unit,
					up: found.up
				},
				detail: pipe(
					problemOf(options.read),
					Option.map(problem => ({color: iphonePalettes[theme.scheme].error, text: problem.text})),
					Option.orElse(() =>
						found.incomplete
							? Option.some({color: iphonePalettes[theme.scheme].warning, text: 'Incomplete spend'})
							: Option.none()
					),
					Option.getOrUndefined
				),
				held: screen.directory.usagePeriod !== screen.directory.period,
				pick: options.pick,
				total: Option.some({unit: '', value: found.unit === 'usd' ? 'Spend' : 'Calls'})
			})
		]
	})
}

export function failures(screen: GatewayScreen, theme: Theme, reads: readonly ListRead<unknown>[]) {
	const rows = Array.getSomes(
		Array.map(reads, read =>
			Option.map(problemOf(read), problem =>
				fact<never>(system, theme, {
					action: problem.retry
						? rowAction<never>(system, {disabled: false, label: 'Retry'}, el => screen.retry(el, 'buttonPress'))
						: undefined,
					color: iphonePalettes[theme.scheme].error,
					id: problem.text,
					mark: stateMark<never>(system, theme.scheme, 'error', 'Failed'),
					name: problem.text,
					wrap: true
				})
			)
		)
	)
	return Array.isReadonlyArrayNonEmpty(rows) && section<never>(system, 'failures', '', rows)
}
