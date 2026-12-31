import {assert, describe, it} from '@effect/vitest'

import {MutableRef, Number, Record} from 'effect'

import {weatherSound} from './rain.ts'
import {SoundKind, renderSound} from './synth.ts'
import {SR} from './tone.ts'
import {SENTINEL_VOICE, STALKER_VOICE} from './voices.ts'

import {f32, forRange, isFiniteNumber} from '#rules/math.ts'

describe('frozen fight sound synthesiser', () => {
	it.each(SoundKind.literals)('renders %s deterministically with finite calibrated peaks', kind => {
		const pcmA = renderSound(kind, 0)
		const pcmB = renderSound(kind, 0)
		assert.isAbove(pcmA.length, Math.floor(SR * 0.04))
		assert.strictEqual(pcmA.length, pcmB.length)
		const peak = MutableRef.make(0)
		forRange(0, pcmA.length, index => {
			const sample = f32(pcmA, index)
			assert.isTrue(isFiniteNumber(sample))
			assert.strictEqual(sample, pcmB[index])
			const amp = Math.abs(sample)
			if (amp > peak.current) peak.current = amp
		})
		assert.isAbove(peak.current, 0.2)
		assert.isAtMost(peak.current, 0.9)
	})

	it.each([...Record.values(SENTINEL_VOICE.leads), ...Record.values(STALKER_VOICE.leads)])(
		'ends $kind as its blow arrives',
		lead => {
			assert.approximately(renderSound(lead.kind, 0).length / SR, lead.most, 0.001)
		}
	)

	it('keeps parry longer than choked block', () => {
		const parry = renderSound('parry', 0)
		const block = renderSound('block', 0)
		assert.isAbove(parry.length, block.length * 3)
	})
})

it.each(['leaf', 'stone', 'cloth'] as const)('keeps the %s bed within loop headroom', kind => {
	const pcm = weatherSound(kind)
	const peak = MutableRef.make(0)
	forRange(0, pcm.samples.length, i => {
		peak.current = Number.max(peak.current, Math.abs(f32(pcm.samples, i)))
	})
	assert.approximately(peak.current, 0.5, 1e-5)
})
