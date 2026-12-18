import {Array, Function, Number, Option, pipe} from 'effect'

import {figureText, rangeLabel} from '@deslop/components/format'
import {Axis, Spark} from '@deslop/components/web/chart'
import {Block, BlockLabel, Readout} from '@deslop/components/web/detail'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {quantity} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableGroup, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {SpendRange} from '#reads'

import {USAGE_WORDS, noCallsWithin} from './screen.ts'
import type {Usage, UsageLine} from './screen.ts'

import {SECTION_SYMBOLS} from '#home/screen.ts'

// A line's name with its tokens under it, then its spend with its share of the whole as a bar.
const COLUMNS = {
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	spend: {end: true, label: USAGE_WORDS.spend, width: 'minmax(104px, 168px)'}
} satisfies Record<string, ColumnOptions>

function group(h: WebHost, key: string, title: string, lines: readonly UsageLine[]) {
	return (
		Array.isReadonlyArrayNonEmpty(lines) &&
		TableGroup(h, {
			count: lines.length,
			key,
			rows: Array.map(lines, found =>
				TableRow(h, {key: `${key}:${found.id}`}).children(
					Cell(h, COLUMNS.name, {name: true}).children(
						Text(h, {text: found.name}),
						Meta(h, `${found.tokens} ${USAGE_WORDS.tokens}`)
					),
					Cell(h, COLUMNS.spend).children(
						quantity(h, found.share, found.spend, {label: `${found.name}, ${figureText(found.spend)}`})
					)
				)
			),
			title
		})
	)
}

// The span's spend by app, by model and, for an admin, by person, the most spent first in each; or, with no calls, the empty state in their place. The page and the MCP view draw the same.
export function usageTable(h: WebHost, usage: Usage, range: SpendRange) {
	if (usage.empty) return Empty(h, {symbol: SECTION_SYMBOLS.usage, title: noCallsWithin(range)})
	return Table(h, {
		columns: [COLUMNS.name, COLUMNS.spend],
		groups: [
			group(h, 'apps', USAGE_WORDS.apps, usage.apps),
			group(h, 'models', USAGE_WORDS.models, usage.models),
			group(h, 'people', USAGE_WORDS.people, usage.people)
		],
		headless: true,
		key: 'usage',
		label: USAGE_WORDS.spend
	})
}

// The span's spend as one figure over its bars, slot by slot, on the span's axis; until the span is read the same block stands with a dashed baseline, so nothing under it moves when it lands.
export function spendBlock(h: WebHost, usage: Option.Option<Usage>, range: SpendRange) {
	const label = `${USAGE_WORDS.spend} · ${rangeLabel(range)}`
	return Block(h, {key: 'spend', label}).children(
		BlockLabel(h, {label}),
		Option.match(usage, {
			onNone: () => [
				Readout(h, {context: 'reading the span', value: '—'}),
				Spark(h, {label: `${label}, reading the span`, max: 1, pending: true, points: [], tall: true})
			],
			onSome: found => [
				Readout(h, {
					context: Option.getOrElse(found.peak, () => noCallsWithin(range)),
					value: figureText(found.total.spend)
				}),
				Spark(h, {
					bars: true,
					label: `${label}, ${figureText(found.total.spend)}${Option.match(found.peak, {onNone: Function.constant(''), onSome: peak => `, ${peak}`})}`,
					max: pipe(found.points, Array.reduce(0, Number.max), Number.max(1e-9)),
					points: Array.map(found.points, Option.some),
					tall: true
				})
			]
		}),
		Axis(h, [`−${rangeLabel(range)}`, '', 'Now'])
	)
}
