import {Array, Option} from 'effect'

import {countOf} from '@deslop/components/format'
import {rowList} from '@deslop/components/native/rows'
import type {Theme} from '@deslop/components/native/theme'
import {APP_TINTS, iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

import {noticeSection} from '#home/iphone.ts'
import {LoadChart} from '#load/iphone.ts'
import {bytesLabel} from '#metrics/screen.ts'
import {chartTone} from '#overview/screen.ts'
import type {Overview} from '#overview/screen.ts'
import {programLabel} from '#processes/shared.ts'

// One app: why it needs the person, its CPU with each restart, its memory, what it runs by program with the memory held now, then where it is reached. It is the machine's own list with other sections, so a move along the sidebar redraws the lines and shifts nothing.
export function appPage(screen: DeployScreen, theme: Theme, page: Option.Option.Value<Overview['app']>) {
	const palette = iphonePalettes[theme.scheme]
	const tint = APP_TINTS.deploy[theme.scheme]
	return rowList<never>({
		accent: tint,
		choose: screen.rowAct,
		key: 'item',
		lead: {
			line: Option.getOrUndefined(page.entry.line),
			lineTone: page.entry.needs ? page.entry.tone : undefined,
			title: page.entry.title
		},
		open: screen.chosen,
		place: page.entry.id,
		refresh: screen.retry,
		sections: [
			...noticeSection(screen),
			...Array.map(page.charts, (chart, index) => ({
				content: LoadChart(chart, {
					color: Option.match(chartTone(page, chart), {
						onNone: () => (chart.metric === 'cpu' ? tint : undefined),
						onSome: tone => palette[tone]
					}),
					height: index === 0 ? 210 : 104,
					restartColor: page.entry.needs ? palette[page.entry.tone] : palette.ink2
				}),
				id: chart.title
			})),
			{
				id: 'next',
				rows: Array.map(Option.toArray(page.next), next => ({id: 'next', still: true, title: 'Next run', value: next}))
			},
			{
				id: 'programs',
				rows: Array.map(page.programs, program => ({
					id: `program:${program.name}`,
					still: true,
					title: programLabel(program),
					value: bytesLabel(program.memory)
				}))
			},
			{
				id: 'reach',
				rows: [
					...Array.map(page.reach.addresses, site => ({
						id: site.url,
						leaves: true,
						line: site.line,
						lineTone: Option.getOrUndefined(site.tone),
						title: site.title
					})),
					...Option.toArray(
						Option.map(page.scope, scope => ({
							id: `scope://${scope.path}`,
							leaves: true,
							title: 'Scope',
							value: Option.getOrUndefined(Option.map(scope.failures, count => countOf(count, 'failure', 'failures'))),
							valueTone: Option.isSome(scope.failures) ? ('error' as const) : undefined
						}))
					),
					...Array.map(page.reach.ports, found => ({
						id: `port:${found.port}`,
						still: true,
						title: `Port ${found.port}`,
						value: found.line
					}))
				]
			}
		],
		theme
	})
}
