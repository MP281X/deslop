import {Array, Function, Number, Option, Record, String, Struct, pipe} from 'effect'

import {noneYetOf} from '@deslop/components/format'

import type {Rule} from '#notes/contract.ts'

// The rules under the headings their numbers were put under, the first where one was put twice. None is lost: those left out stand last, where they stood before.
export function placed(
	rules: readonly Rule[],
	headings: readonly {readonly heading: string; readonly rules: readonly number[]}[]
) {
	const places = Array.flatMap(headings, topic =>
		Array.map(topic.rules, number => ({heading: topic.heading, index: Number.decrement(number)}))
	)
	const left = Array.makeBy(rules.length, index => ({
		heading: pipe(
			Array.get(rules, index),
			Option.map(Struct.get('heading')),
			Option.filter(String.isNonEmpty),
			Option.getOrElse(Function.constant('More'))
		),
		index
	}))
	return pipe(
		[...places, ...left],
		Array.dedupeWith((one, other) => one.index === other.index),
		Array.flatMap(place =>
			pipe(
				Array.get(rules, place.index),
				Option.map(rule => ({heading: place.heading, key: rule.key})),
				Option.toArray
			)
		)
	)
}

// A page as an agent reads it: its rules by heading, each citing the notes it came from.
export function pageMarkdown(
	page: {readonly definition: string; readonly rules: readonly Rule[]; readonly tag: string},
	titles: Record.ReadonlyRecord<string, string>
) {
	return Array.join(
		[
			`# ${page.tag}`,
			page.definition,
			...pipe(
				Array.groupBy(page.rules, Struct.get('heading')),
				Record.toEntries,
				Array.map(entry =>
					Array.join(
						[
							// Read since the page was last put in order.
							`## ${String.isEmpty(entry[0]) ? 'Latest' : entry[0]}`,
							...Array.map(
								entry[1],
								rule =>
									`- ${rule.rule} (${pipe(
										rule.notes,
										Array.map(
											id => `${pipe(titles, Record.get(id), Option.getOrElse(Function.constant('a note')))} [${id}]`
										),
										Array.join('; ')
									)})`
							)
						],
						'\n'
					)
				)
			),
			...Array.match(page.rules, {onEmpty: () => [`${noneYetOf('rules')}.`], onNonEmpty: () => []})
		],
		'\n\n'
	)
}
