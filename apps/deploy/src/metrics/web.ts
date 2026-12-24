import {Array, DateTime, Duration, Function, Number, Option, Record, Struct, pipe} from 'effect'

import {SLOTS, momentOf} from '@deslop/components/board'
import {percentOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {AnswerLead, AnswerRows} from '@deslop/components/web/answer'
import {Plot} from '@deslop/components/web/chart'
import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import type {AppResourceUsage, HistoryRead, ResourceSort, Sample} from './contract.ts'
import {bytesLabel} from './shared.ts'

import type {AppId} from '#inventory/contract.ts'

const MEASURES = {cpu: 'CPU', disk: 'Disk', memory: 'Memory'} as const satisfies Record<ResourceSort, string>

// The chart names three moments and its end.
const TICKS = [0, SLOTS / 3, (SLOTS * 2) / 3, Number.decrement(SLOTS)]

export type Percents = {
	readonly last: Option.Option<number>
	readonly max: Option.Option<number>
	readonly mean: Option.Option<number>
}

// What read_resource_history answered, as far as its card reads it.
export type ResourceAnswer = {
	readonly app: Option.Option<string>
	readonly apps: readonly AppResourceUsage[]
	readonly cpuPct: Percents
	readonly diskPct: Percents
	readonly host: string
	readonly memoryPct: Percents
	readonly minutes: Duration.Duration
	readonly sort: ResourceSort
}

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

// What an app used in a slot, which used nothing in one that read apps without it.
function usedBy(id: AppId, sample: Sample, sort: ResourceSort) {
	if (sort === 'disk') {
		return pipe(
			sample.appStorage,
			Option.flatMap(Array.findFirst(found => found.id === id)),
			Option.map(Struct.get('used'))
		)
	}
	return Option.flatMap(sample.apps, apps =>
		pipe(
			apps,
			Array.findFirst(found => found.id === id),
			Option.match({
				onNone: () => Option.some(0),
				onSome: found => (sort === 'cpu' ? found.cpu : Option.some(found.memory))
			})
		)
	)
}

// The measure over the window, its scale from nothing to the machine's whole or, for an app's bytes, a round step above its peak.
function chartOf(h: WebHost, history: HistoryRead, answer: ResourceAnswer, id: Option.Option<AppId>) {
	const points = Array.map(
		history.slots,
		Option.flatMap(sample =>
			Option.match(id, {
				onNone: () =>
					({cpu: sample.cpu, disk: sample.storageUsed, memory: Option.some(sample.memoryUsed)})[answer.sort],
				onSome: app => usedBy(app, sample, answer.sort)
			})
		)
	)
	const highest = Array.reduce(Array.getSomes(points), 0, Number.max)
	const power = 10 ** Math.floor(Math.log10(Number.max(highest, 1)))
	const step = pipe(
		[power, 2 * power, 5 * power],
		Array.findFirst(size => size > highest),
		Option.getOrElse(() => 10 * power)
	)
	const label = answer.sort === 'cpu' ? percentOf : bytesLabel
	const span = Duration.toMillis(answer.minutes)
	const first = DateTime.toEpochMillis(history.time) - span
	return Plot(h, {
		format: label,
		label: `${MEASURES[answer.sort]}, peak ${label(highest)}`,
		series: [{key: 'lead', points}],
		slots: SLOTS,
		ticks: Array.map(TICKS, x => ({
			label: momentOf(
				span > Duration.toMillis(Duration.days(1)) ? '7d' : '24h',
				span / SLOTS,
				first + (Number.increment(x) * span) / SLOTS
			),
			x
		})),
		top: answer.sort === 'cpu' && Option.isNone(id) ? 100 : step
	})
}

// What read_resource_history answered: one app's use of the measure asked for, or the machine's with the apps that used the most of it, over the window's chart.
export function resourcesAnswer(
	h: WebHost,
	answer: ResourceAnswer,
	read: {
		readonly history: HistoryRead
		readonly ids: Readonly<Record<string, AppId>>
		readonly tiles: Readonly<Record<string, Tile>>
	}
) {
	const only = Option.filter(Array.head(answer.apps), () => Option.isSome(answer.app) && answer.apps.length === 1)
	function titleOf(name: string) {
		return pipe(read.tiles, Record.get(name), Option.match({onNone: () => name, onSome: Struct.get('name')}))
	}
	const whole = {cpu: answer.cpuPct, disk: answer.diskPct, memory: answer.memoryPct}[answer.sort]
	return Option.match(only, {
		onNone: () => [
			AnswerLead(h, {
				named: true,
				note: {
					text: said(answer.sort, {
						// Disk space is what it holds now.
						mean: Option.map(answer.sort === 'disk' ? whole.last : whole.mean, percentOf),
						peak: pipe(
							whole.max,
							Option.filter(() => answer.sort !== 'disk'),
							Option.map(percentOf)
						)
					}),
					tone: Option.none()
				},
				value: {text: answer.host, tone: Option.none()}
			}),
			chartOf(h, read.history, answer, Option.none()),
			AnswerRows(
				h,
				Array.map(answer.apps, app => {
					const tile = Record.get(read.tiles, app.name)
					return {
						end: Option.getOrElse(usageOf(app, answer.sort).mean, Function.constant('–')),
						key: app.name,
						lead: Mark(h, {
							...Option.getOrUndefined(Option.flatMap(tile, found => Tile.picture(found))),
							symbol: pipe(
								tile,
								Option.flatMap(found => Tile.symbol(found)),
								Option.getOrElse(Function.constant('server.rack' as const))
							)
						}),
						title: titleOf(app.name)
					}
				})
			)
		],
		onSome: app => [
			AnswerLead(h, {
				named: true,
				note: {text: said(answer.sort, usageOf(app, answer.sort)), tone: Option.none()},
				value: {text: titleOf(app.name), tone: Option.none()}
			}),
			// An app no longer on the machine has its figures but no chart: the machine's is not its own.
			...Option.toArray(
				pipe(
					read.ids,
					Record.get(app.name),
					Option.map(id => chartOf(h, read.history, answer, Option.some(id)))
				)
			)
		]
	})
}
