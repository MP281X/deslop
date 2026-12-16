import {Array, Number, Option, Predicate} from 'effect'

import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {Leaf} from '@deslop/components/native/pane'
import {NO_SEPARATOR, packageView, system} from '@deslop/components/native/swift-ui'
import {iphonePalettes, type Scheme} from '@deslop/components/tokens'

import type {ScopeScreen} from '#app'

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
	scheme: Scheme,
	details: (span: TraceSpan, page: NonNullable<ReturnType<Disclosures['page']>>) => readonly Leaf<never>[]
) {
	const palette = iphonePalettes[scheme]
	function turn(label: string, index: number) {
		return screen.turnTrace(
			system
				.Button<never>()
				.prop('label', label)
				.prop('modifiers', [Modifier.cases.buttonStyle.make({style: 'bordered'})]),
			'buttonPress',
			index
		)
	}
	return [
		ready.pages > 1 &&
			system
				.Stack<never>()
				.key('pages')
				.children(
					ready.page > 0 && turn('Previous', Number.decrement(ready.page)),
					system.Spacer<never>(),
					system
						.Text<never>()
						.prop('text', `Page ${Number.increment(ready.page)} of ${ready.pages}`)
						.prop('modifiers', [SECONDARY]),
					system.Spacer<never>(),
					Number.increment(ready.page) < ready.pages && turn('Next', Number.increment(ready.page))
				),
		Option.exists(
			screen.route.search.span,
			locator => !Array.some(ready.chart.rows, row => SpanLocator.same(row.span, locator))
		) &&
			system
				.Text<never>()
				.key('missing')
				.prop('text', 'This span is no longer available')
				.prop('modifiers', [SECONDARY]),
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
