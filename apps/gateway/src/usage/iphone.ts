import {Array, Function, Number, Option, pipe} from 'effect'

import {HEADROOM, bars} from '@deslop/components/board'
import {figureText, rangeLabel} from '@deslop/components/format'
import {text} from '@deslop/components/native/grouped'
import {MirrorChart, historyTicks} from '@deslop/components/native/mirror'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import {fact, section} from '@deslop/components/native/pane'
import {NO_SEPARATOR, system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import type {Range} from '@deslop/components/range'
import {iphonePalettes} from '@deslop/components/tokens'

import {USAGE_WORDS, spendContext} from './screen.ts'
import type {Usage} from './screen.ts'

// The chart's height, which it keeps while the span is read, so nothing under it moves when it lands.
const SPEND_HEIGHT = 64

// The span's spend as one figure and its bars, slot by slot; until the span is read the same rows stand redacted.
export function spendSection(theme: Theme, usage: Option.Option<Usage>, range: Range) {
	const palette = iphonePalettes[theme.scheme]
	const label = `${USAGE_WORDS.spend} · ${rangeLabel(range)}`
	const points = Option.match(usage, {onNone: Array.empty<number>, onSome: found => found.points})
	const flat = Option.exists(usage, found => !found.empty && Option.isNone(found.peak))
	const top = pipe(points, Array.reduce(0, Number.max), Number.max(1e-9)) * HEADROOM
	return section<never>(system, 'spend', '', [
		system
			.Column<never>()
			.key('spend:chart')
			.prop('alignment', 'leading')
			.prop('spacing', 6)
			.prop('modifiers', [
				NO_SEPARATOR,
				Modifier.cases.accessibilityElement.make({children: 'combine'}),
				...(Option.isNone(usage) ? [Modifier.cases.redacted.make({reasons: ['placeholder']})] : [])
			])
			.children(
				text(label, [Modifier.cases.font.make({textStyle: Option.some('subheadline')}), SECONDARY]),
				text(Option.match(usage, {onNone: Function.constant('—'), onSome: found => figureText(found.total.spend)}), [
					Modifier.cases.font.make({textStyle: Option.some('largeTitle'), weight: Option.some('semibold')}),
					Modifier.cases.monospacedDigit.make({})
				]),
				MirrorChart<never>({
					down: [],
					label,
					line: flat,
					readouts: [],
					slots: Number.max(1, points.length),
					span: range,
					ticks: [],
					unit: 'usd',
					up: flat
						? Array.map(points, (value, x) => ({color: palette.ink2, value, x, y: 0}))
						: Array.flatMap(points, (value, at) => bars(at, [{color: palette.ink2, value}], top))
				}).prop('modifiers', [
					Modifier.cases.frame.make({height: Option.some(SPEND_HEIGHT)}),
					Modifier.cases.frame.make({maxWidth: Option.some(Infinity)})
				]),
				historyTicks([`−${rangeLabel(range)}`, 'Now']),
				text(Option.match(usage, {onNone: Function.constant('—'), onSome: found => spendContext(found, range)}), [
					Modifier.cases.font.make({textStyle: Option.some('footnote')}),
					SECONDARY
				])
			)
	])
}

// The span's spend by app, by model and, for an admin, by person, the most spent first; with no calls nothing, since the spend above already says so.
export function usageSections(theme: Theme, usage: Usage) {
	if (usage.empty) return []
	return pipe(
		[
			{id: 'apps', lines: usage.apps, title: USAGE_WORDS.apps},
			{id: 'models', lines: usage.models, title: USAGE_WORDS.models},
			{id: 'people', lines: usage.people, title: USAGE_WORDS.people}
		],
		Array.filter(group => Array.isReadonlyArrayNonEmpty(group.lines)),
		Array.map(group =>
			section<never>(
				system,
				group.id,
				group.title,
				Array.map(group.lines, found =>
					fact<never>(system, theme, {
						id: `${group.id}:${found.id}`,
						label: `${found.name}, ${figureText(found.spend)}, ${found.tokens} ${USAGE_WORDS.tokens}`,
						name: found.name,
						subtitle: `${found.tokens} ${USAGE_WORDS.tokens}`,
						value: figureText(found.spend)
					})
				),
				{count: group.lines.length}
			)
		)
	)
}
