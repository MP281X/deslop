import {Array, Number, Option, Predicate, pipe} from 'effect'

import {PAGE_TURNS} from '@deslop/components/components'
import type {SFSymbol} from '@deslop/components/model'
import {Modifier} from '@deslop/components/native/modifiers'
import {fact, rowAction} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {NO_SEPARATOR, packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {TRACE_WORDS} from './screen.ts'
import type {Disclosures} from './screen.ts'

import {SpanLocator, type TraceSpan} from '#telemetry/contract.ts'

type WaterfallRowEncoded = {
	depth?: number
	fraction?: number
	left?: number
	name: string
	ticks?: readonly string[]
	tint?: string
	value: string
}
const waterfallRow = packageView<WaterfallRowEncoded>('WaterfallRowView', {}, 'ScopeWaterfall')

// The trace's ruler and spans; a tap expands a span in place, its details on the tile's fill under its row.
export function spanRows(
	screen: ScopeScreen,
	ready: Extract<ScopeScreen['detail'], {state: 'ready'}>,
	theme: Theme,
	details: (span: TraceSpan, page: NonNullable<ReturnType<Disclosures['page']>>) => readonly Leaf<never>[]
) {
	const palette = iphonePalettes[theme.scheme]
	function turn(page: {readonly index: number; readonly label: string; readonly symbol: SFSymbol}) {
		return rowAction<never>(system, {disabled: false, label: page.label, secondary: true, symbol: page.symbol}, el =>
			screen.turnTrace(el, 'buttonPress', page.index)
		)
	}
	return [
		// A long trace reads a page of spans at a time: where this page is, and the pages either side.
		ready.pages > 1 &&
			fact<never>(system, theme, {
				action: system
					.Stack<never>()
					.prop('spacing', 8)
					.children(
						ready.page > 0 && turn({...PAGE_TURNS.previous, index: Number.decrement(ready.page)}),
						Number.increment(ready.page) < ready.pages &&
							turn({...PAGE_TURNS.next, index: Number.increment(ready.page)})
					),
				id: 'pages',
				name: `Page ${Number.increment(ready.page)} of ${ready.pages}`
			}),
		Option.exists(
			screen.route.search.span,
			locator => !Array.some(ready.chart.rows, row => SpanLocator.same(row.span, locator))
		) && fact<never>(system, theme, {color: palette.ink2, id: 'missing', name: TRACE_WORDS.spanMissing}),
		waterfallRow<never>()
			.key('scale')
			.prop('name', ready.chart.start)
			.prop('ticks', ready.chart.ticks)
			.prop('value', ready.chart.unit)
			.prop('modifiers', [
				NO_SEPARATOR,
				Modifier.cases.accessibilityLabel.make({label: `${ready.chart.start}, elapsed time in ${ready.chart.unit}`})
			]),
		...Array.flatMap(ready.chart.rows, row => {
			const read = screen.disclosures.page(row.id)
			const denied = row.state === 'denied' ? palette.warning : undefined
			const open = Predicate.isNotUndefined(read)
			const action = screen.disclosures.pending(row.id) ? 'loading' : 'collapsed'
			const button = system
				.Button<never>()
				.key(row.id)
				.prop('modifiers', [
					NO_SEPARATOR,
					Modifier.cases.buttonStyle.make({style: 'plain'}),
					Modifier.cases.rowAnchor.make({key: row.id}),
					Modifier.cases.accessibilityLabel.make({label: `${row.label}, ${open ? 'expanded' : action}`})
				])
				.children(
					waterfallRow<never>()
						.prop('name', row.span.name)
						.prop('value', row.value)
						.prop('depth', row.depth)
						.prop('left', row.left)
						.prop('fraction', row.fraction)
						.prop('tint', row.state === 'failed' ? palette.error : denied)
						// Use the list's vertical inset for the button's hit area without spacing the bars farther apart.
						.prop('modifiers', [
							Modifier.cases.frame.make({minHeight: Option.some(44)}),
							Modifier.cases.contentShape.make({shape: 'rectangle'}),
							Modifier.cases.padding.make({bottom: Option.some(-12), top: Option.some(-12)})
						])
				)
			return [
				screen.disclosures.toggle(button, 'buttonPress', SpanLocator.of(row.span)),
				// Its error, attributes and logs in place under its row, together on the tile's fill.
				...(open
					? pipe(
							details(row.span, read),
							Array.filter(Predicate.isTruthy),
							Array.map((leaf, index) =>
								system
									.Group<never>()
									.key(`details:${row.id}:${index}`)
									.prop('modifiers', [Modifier.cases.listRowBackground.make({color: palette.tile})])
									.children(leaf)
							)
						)
					: [])
			]
		})
	]
}
