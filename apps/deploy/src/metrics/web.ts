import {Array, Function, Option, Struct, pipe} from 'effect'

import {percentOf} from '@deslop/components/format'
import {AnswerLead, AnswerRows} from '@deslop/components/web/answer'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import type {AppResourceUsage, ResourceSort} from './contract.ts'
import {bytesLabel} from './screen.ts'

import {workloadName} from '#inventory/shared.ts'
import {cover} from '#inventory/web.ts'
import {LoadPlot} from '#load/web.ts'
import type {Overview} from '#overview/screen.ts'

const MEASURES = {cpu: 'CPU', disk: 'Disk', memory: 'Memory'} as const satisfies Record<ResourceSort, string>

function mebibytes(value: number) {
	return bytesLabel(value * 1024 ** 2)
}

// What an app used on average over the window, and its peak, in the measure asked for; disk space is what it holds now.
function usageOf(app: AppResourceUsage, sort: ResourceSort) {
	if (sort === 'cpu') {
		return {mean: Option.map(app.cpu, percentOf), peak: Option.map(app.cpuMax, percentOf)}
	}
	if (sort === 'disk') return {mean: Option.map(app.diskMib, mebibytes), peak: Option.none<string>()}
	return {mean: Option.some(mebibytes(app.mib)), peak: Option.some(mebibytes(app.mibMax))}
}

function said(sort: ResourceSort, use: ReturnType<typeof usageOf>) {
	return Option.match(use.mean, {
		onNone: () => `${MEASURES[sort]} not read`,
		onSome: mean =>
			Option.match(use.peak, {
				onNone: () => `${MEASURES[sort]} ${mean}`,
				onSome: peak => `${MEASURES[sort]} ${mean} on average, peak ${peak}`
			})
	})
}

// What read_resource_history answered: one app's use of the measure asked for, or the machine's with the apps that used the most of it, over the window's chart where Deploy draws that window.
export function resourcesAnswer(
	h: WebHost,
	overview: Overview,
	answer: {
		readonly apps: readonly AppResourceUsage[]
		readonly charted: boolean
		// Asked about one app rather than the machine.
		readonly focused: boolean
		readonly sort: ResourceSort
		// The machine's own share of its capacity over the window.
		readonly whole: {readonly mean: Option.Option<number>; readonly peak: Option.Option<number>}
	}
) {
	const measure = MEASURES[answer.sort]

	const chart = pipe(
		// An app no longer on the machine has its figures but no chart: the machine's is not its own.
		Option.match(overview.app, {onNone: () => (answer.focused ? [] : overview.machine), onSome: page => page.charts}),
		Array.findFirst(found => found.title === measure),
		Option.filter(() => answer.charted),
		Option.map(found => LoadPlot(h, found, {height: '160px', tone: Option.none()})),
		Option.getOrUndefined
	)
	return pipe(
		Array.head(answer.apps),
		Option.filter(() => answer.focused && answer.apps.length === 1),
		Option.match({
			onNone: () => [
				AnswerLead(h, {
					named: true,
					note: {
						text: said(answer.sort, {
							mean: Option.map(answer.whole.mean, percentOf),
							peak: Option.map(answer.whole.peak, percentOf)
						}),
						tone: Option.none()
					},
					value: {text: overview.title, tone: Option.none()}
				}),
				chart,
				AnswerRows(
					h,
					Array.map(answer.apps, app => {
						const entry = Array.findFirst(overview.apps, found => workloadName(found.app.item) === app.name)
						return {
							end: Option.getOrElse(usageOf(app, answer.sort).mean, Function.constant('—')),
							key: app.name,
							lead: Option.match(entry, {
								onNone: () => Mark(h, {symbol: 'terminal'}),
								onSome: found => cover(h, found)
							}),
							title: Option.match(entry, {onNone: () => app.name, onSome: Struct.get('title')})
						}
					})
				)
			],
			onSome: app => [
				AnswerLead(h, {
					named: true,
					note: {text: said(answer.sort, usageOf(app, answer.sort)), tone: Option.none()},
					value: {
						text: Option.match(overview.app, {onNone: () => app.name, onSome: page => page.entry.title}),
						tone: Option.none()
					}
				}),
				chart
			]
		})
	)
}
