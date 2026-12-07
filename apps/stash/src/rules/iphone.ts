import {Array, Option, pipe} from 'effect'

import {font, frame, monospacedDigit} from '@expo/ui/swift-ui/modifiers'

import type {RowOptions} from '@deslop/components/model'
import {systemRow} from '@deslop/components/native/expo-ui'
import {SECONDARY, page, section, system, text} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {loading, unavailable} from '@deslop/components/native/navigation'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import {noteRows} from '#home/iphone.ts'

// A tag's living page, titled by the tag alone, as the open Duo's narrow item bar has room for: its rules under their headings, each with how many notes it cites, then the notes it was distilled from, headed by their count; one spinner until the page is read. A row of the feed opens it at the rule it names.
export function TagDetail(
	h: PhoneHost,
	screen: StashScreen,
	scheme: Scheme,
	detail: Option.Option.Value<StashScreen['detail']>
) {
	if (detail.failed) {
		return unavailable(
			system,
			'Couldn’t load rules',
			Option.some({label: 'Retry', press: screen.retry}),
			'exclamationmark.triangle'
		)
	}
	if (!detail.written) return loading(system)
	// Where the rule a row of the feed opened the page at stands: its heading's section, and its row among the rules and the notes listed under them.
	const at = pipe(
		detail.headings,
		Array.flatMap(
			(heading, place) =>
				Array.mapAccum(heading.rules, 0, (item, rule) => [
					item + 1 + (rule.open ? rule.cited.length : 0),
					{focused: rule.focused, item, section: place}
				])[1]
		),
		Array.findFirst(row => row.focused)
	)
	return page(
		`tag:${detail.tag}`,
		[
			Array.isReadonlyArrayEmpty(detail.headings) &&
				section('unwritten', '', text('No rules yet', [SECONDARY]).key('unwritten')),
			...Array.map(detail.headings, heading =>
				section(
					`heading:${heading.heading}`,
					heading.heading,
					Array.flatMap(heading.rules, rule => [
						// A citation of one note opens its original post; of several, it lists them under the rule.
						systemRow(
							h,
							system,
							system
								.Stack<never>()
								.prop('alignment', 'firstTextBaseline')
								.prop('spacing', 8)
								.children(
									text(rule.rule, [font({textStyle: 'body'}), frame({alignment: 'leading', maxWidth: Infinity})]),
									text(`${rule.cited.length}`, [font({textStyle: 'footnote'}), monospacedDigit(), SECONDARY])
								),
							{
								active: false,
								item: {
									id: rule.key,
									line: '',
									overline: Option.none(),
									problem: Option.none(),
									summary: Option.none(),
									title: rule.rule,
									trailing: Option.none()
								},
								...Option.match(rule.post, {
									onNone: () => (rule.cited.length > 1 ? {select: screen.cite} : {}),
									onSome: post =>
										({select: (el, event) => screen.openNote(el, event, post.id)}) satisfies Partial<RowOptions<never>>
								})
							},
							{inList: true}
						),
						...(rule.open ? noteRows(h, screen, scheme, rule.cited) : Array.empty())
					])
				)
			),
			section('notes', detail.counted, noteRows(h, screen, scheme, detail.notes))
		],
		at
	)
}
