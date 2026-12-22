import {Array, Option} from 'effect'

import type {ColorValue} from 'react-native'

import {SLOTS} from '@deslop/components/board'
import {packageView} from '@deslop/components/native/swift-ui'

import type {LoadChart as LoadChartOptions} from './screen.ts'

import {fixedLinePoints} from '#machine/screen.ts'

type LoadChartEncoded = LoadChartOptions & {
	readonly color: ColorValue | undefined
	readonly figures: readonly string[]
	readonly grid: readonly string[]
	readonly height: number
	readonly machine: ReturnType<typeof fixedLinePoints>
	readonly points: ReturnType<typeof fixedLinePoints>
	readonly restartColor: ColorValue
	readonly slots: number
	readonly times: readonly string[]
}

const chart = packageView<LoadChartEncoded>('LoadChartView', {}, 'DeployLoad')

// One measure as a card: its name and peak, then its history, which a finger across reads moment by moment.
export function LoadChart(
	options: LoadChartOptions,
	lookOptions: {
		// The app's ink; without one the line takes the text colour.
		readonly color?: string | undefined
		readonly height: number
		readonly restartColor: string
	}
) {
	return chart<never>()
		.key(options.title)
		.prop('title', options.title)
		.prop('machine', fixedLinePoints(Option.getOrElse(options.whole, Array.empty), options.top))
		.prop('points', options.read ? fixedLinePoints(options.lead, options.top) : [])
		.prop(
			'grid',
			Array.map([0, 0.5, 1], share => options.scaled(options.top * share))
		)
		.prop('peak', options.peak)
		.prop('figures', options.read ? Array.makeBy(SLOTS, options.figure) : [])
		.prop('times', options.read ? Array.makeBy(SLOTS, options.time) : [])
		.prop('restarts', options.restarts)
		.prop('ticks', options.ticks)
		.prop('slots', SLOTS)
		.prop('height', lookOptions.height)
		.prop('color', lookOptions.color)
		.prop('restartColor', lookOptions.restartColor)
		.prop('note', options.note)
		.prop('spoken', options.spoken)
}
