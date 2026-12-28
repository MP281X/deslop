import {assert, describe, it} from '@effect/vitest'

import {MutableRef} from 'effect'

import {SoundKind, VARIATIONS, renderSound} from './synth.ts'
import {SR} from './tone.ts'

import {f32, forRange, isFiniteNumber} from '#rules/math.ts'

describe('frozen fight sound synthesiser', () => {
	it('renders every sound kind deterministically with finite calibrated peaks', () => {
		assert.isAtLeast(SoundKind.literals.length, 28)
		for (const kind of SoundKind.literals) {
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
		}
		assert.strictEqual(VARIATIONS, 4)
	})

	it('keeps parry longer than choked block', () => {
		const parry = renderSound('parry', 0)
		const block = renderSound('block', 0)
		assert.isAbove(parry.length, block.length * 3)
	})
})
