import {Array, HashSet, Option, Struct, pipe} from 'effect'

import {AnswerLead, AnswerRows} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'

import {chartTone, machineLine, troubleAnswer} from './screen.ts'
import type {Overview} from './screen.ts'

import {RowSpark} from '#home/web.ts'
import type {ItemId} from '#inventory/contract.ts'
import {cover} from '#inventory/web.ts'
import {LoadBlock, LoadPlot} from '#load/web.ts'

// One app's answer: how it is, over its CPU this hour with each restart, or over its memory where running out of it is what restarted the app.
function appAnswer(h: WebHost, page: Option.Option.Value<Overview['app']>) {
	const tone = Option.liftPredicate(page.entry.tone, () => page.entry.needs)
	const said = page.entry.needs ? troubleAnswer(page.entry, page) : page.entry.line
	return [
		AnswerLead(h, {
			named: true,
			note: {text: Option.getOrElse(said, () => page.entry.app.status.text), tone},
			value: {text: page.entry.title, tone: Option.none()}
		}),
		pipe(
			page.outOfMemory,
			Option.orElse(() => Array.head(page.charts)),
			// Only memory says what it is.
			Option.map(chart =>
				(chart.metric === 'cpu' ? LoadPlot : LoadBlock)(h, chart, {height: '160px', tone: chartTone(page, chart)})
			),
			Option.getOrUndefined
		)
	]
}

// What list_apps answered: one app as its state over its CPU, or several a line each, what needs the person first, each with why, its address and its hour.
export function appsAnswer(h: WebHost, overview: Overview, named: HashSet.HashSet<ItemId>) {
	return Option.match(overview.app, {
		onNone: () => {
			const entries = Array.filter(overview.apps, entry => HashSet.has(named, entry.id))
			return [
				AnswerLead(h, {
					named: true,
					note: Option.match(machineLine(entries), {
						onNone: () => ({text: `${Array.countBy(entries, Struct.get('running'))} running`, tone: Option.none()}),
						onSome: text => ({text, tone: Option.some('error')})
					}),
					value: {text: overview.title, tone: Option.none()}
				}),
				AnswerRows(
					h,
					Array.map(entries, entry => ({
						end: Option.match(entry.spark, {
							onNone: () => Option.getOrUndefined(entry.next),
							onSome: () => RowSpark(h, {...entry, tone: Option.liftPredicate(entry.tone, () => entry.needs)})
						}),
						key: entry.id,
						lead: cover(h, entry),
						line: entry.needs ? Option.getOrUndefined(entry.line) : undefined,
						note: pipe(Array.head(entry.app.sites), Option.map(Struct.get('label')), Option.getOrUndefined),
						title: entry.title
					}))
				)
			]
		},
		onSome: page => appAnswer(h, page)
	})
}
