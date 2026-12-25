import {assert, it} from '@effect/vitest'

import {DateTime, Duration, Option} from 'effect'

import {AppSample, Sample} from './contract.ts'
import {bytesLabel, meansOf, roundedPercent} from './shared.ts'

import {AppId} from '#inventory/contract.ts'

it('keeps a reading under a tenth of a percent', () => {
	assert.strictEqual(roundedPercent(0.014), 0.014)
})

it('words bytes in decimal MB under a gigabyte and GB from one', () => {
	assert.strictEqual(bytesLabel(154e6), '154\u00A0MB')
	assert.strictEqual(bytesLabel(7.43e9), '7.4\u00A0GB')
	assert.strictEqual(bytesLabel(32e9), '32.0\u00A0GB')
	assert.strictEqual(bytesLabel(1), '<1\u00A0MB')
})

const APP = AppId.make('service:user:app.service')
const NEW = AppId.make('container:0123456789ab')

function sample(seconds: number, cpu: number, apps: readonly AppSample[]) {
	return Sample.make({
		apps: Option.some(apps),
		cpu: Option.some(cpu),
		measured: Duration.seconds(seconds),
		memoryTotal: 1000,
		memoryUsed: cpu * 10,
		since: DateTime.makeUnsafe(0),
		step: Duration.minutes(1),
		storageUsed: Option.none(),
		time: DateTime.makeUnsafe(60_000)
	})
}

it('weighs each reading by the time it was measured, and an app missing from a sample as idle', () => {
	const means = meansOf([
		sample(30, 10, [AppSample.make({cpu: Option.some(4), id: APP, memory: 100})]),
		sample(10, 50, [
			AppSample.make({cpu: Option.some(8), id: APP, memory: 300}),
			AppSample.make({cpu: Option.none(), id: NEW, memory: 40})
		])
	])
	assert.deepStrictEqual(means.machine, {cpu: Option.some(20), memory: Option.some(200)})
	assert.deepStrictEqual(means.apps[APP], {cpu: Option.some(5), memory: Option.some(150)})
	assert.deepStrictEqual(means.apps[NEW], {cpu: Option.some(0), memory: Option.some(10)})
})
