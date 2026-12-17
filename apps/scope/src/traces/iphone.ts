import {Array, Number, Option, Predicate} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {fact, rowAction} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {NO_SEPARATOR, packageView, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {iphonePalettes} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

import {TRACE_WORDS} from './screen.ts'
import type {Disclosures, SpanState} from './screen.ts'

import {SpanLocator, type TraceSpan} from '#telemetry/contract.ts'

type WaterfallRowEncoded = {
	depth?: number
	fraction?: number
	left?: number
	name: string
	state?: SpanState
	ticks?: readonly string[]
	value: string
}
const waterfallRow = packageView<WaterfallRowEncoded>('WaterfallRowView', {}, 'ScopeWaterfall')

export function spanRows(
	screen: ScopeScreen,
	ready: Extract<ScopeScreen['detail'], {state: 'ready'}>,
	theme: Theme,
	details: (span: TraceSpan, page: NonNullable<ReturnType<Disclosures['page']>>) => readonly Leaf<never>[]
) {
	const palette = iphonePalettes[theme.scheme]
	function turn(label: string, index: number) {
		return rowAction<never>(system, {disabled: false, label, secondary: true}, el =>
			screen.turnTrace(el, 'buttonPress', index)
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
						ready.page > 0 && turn('Previous', Number.decrement(ready.page)),
						Number.increment(ready.page) < ready.pages && turn('Next', Number.increment(ready.page))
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
			const open = Predicate.isNotUndefined(read)
			const button = system
				.Button<never>()
				.key(row.id)
				.prop('modifiers', [
					NO_SEPARATOR,
					Modifier.cases.buttonStyle.make({style: 'plain'}),
					Modifier.cases.rowAnchor.make({key: row.id}),
					...(open ? [Modifier.cases.listRowBackground.make({color: palette.tile})] : []),
					Modifier.cases.accessibilityLabel.make({label: `${row.label}, ${open ? 'expanded' : 'collapsed'}`})
				])
				.children(
					waterfallRow<never>()
						.prop('name', row.span.name)
						.prop('value', row.value)
						.prop('depth', row.depth)
						.prop('left', row.left)
						.prop('fraction', row.fraction)
						.prop('state', row.state)
						.prop('modifiers', [Modifier.cases.contentShape.make({shape: 'rectangle'})])
				)
			return [
				screen.disclosures.toggle(button, 'buttonPress', SpanLocator.of(row.span)),
				...(open ? details(row.span, read) : [])
			]
		})
	]
}
