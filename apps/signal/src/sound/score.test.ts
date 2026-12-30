import {assert, it} from '@effect/vitest'

import {Option} from 'effect'

import {direction} from './country.ts'
import {renderCue} from './cue.ts'
import {Score} from './score.ts'

import {f32, forRange, larger} from '#rules/math.ts'

const STILL = {boss: false, crest: false, fight: false, site: ''}

it('plays once per discovery, leaves space on busy walks and waits for the last fight', () => {
	const score = new Score()
	const bridge = {...STILL, site: 'bridge'}
	score.step(0, bridge)
	assert.deepEqual(score.due(0), Option.some('discovery'))
	score.played(0)
	score.step(5, {...STILL, crest: true})
	score.step(26, bridge)
	assert.isTrue(Option.isNone(score.due(26)))
	score.step(27, {...STILL, crest: true})
	assert.deepEqual(score.due(27), Option.some('vista'))
	score.played(27)
	score.step(29, {...STILL, boss: true})
	score.step(30, STILL)
	score.step(52, {...STILL, fight: true})
	score.step(53, STILL)
	score.step(76, {...STILL, site: 'gate'})
	assert.isTrue(Option.isNone(score.due(76)))
	score.step(77, STILL)
	assert.deepEqual(score.due(77), Option.some('release'))
	score.played(77)
	score.step(110, STILL)
	assert.isTrue(Option.isNone(score.due(110)))
})

it('keeps over sixty percent of a continuous sequence of discoveries quiet', () => {
	const score = new Score()
	const cue = renderCue('discovery', 0)
	const total = {seconds: 0}
	forRange(0, 300, now => {
		score.step(now, {...STILL, site: `gate-${now}`})
		if (Option.isSome(score.due(now))) {
			total.seconds += cue.samples.length / cue.rate
			score.played(now)
		}
	})
	assert.isBelow(total.seconds, 120)
})

it('turns the pool across the stereo field and falls silent beyond earshot', () => {
	const ear = {ex: 0, ey: 1, ez: 0, ready: true, rx: 1, ry: 0, rz: 0}
	const pool = {x: 7, y: 1, z: 0}
	forRange(0, 5, i => {
		const angle = (i * Math.PI) / 2
		const placed = direction({...ear, rx: Math.cos(angle), rz: Math.sin(angle)}, pool, 34)
		assert.approximately(placed.pan, Math.cos(angle) * 0.91, 0.001)
	})
	assert.strictEqual(direction(ear, {...pool, x: 35}, 34).gain, 0)
})

it('keeps the body under the first contact and clears the stone reflection before the next pair', () => {
	const stone = renderCue('masonry', 0)
	const air = renderCue('openAir', 0)
	const peak = {early: 0, late: 0}
	forRange(0, stone.samples.length, i => {
		const value = Math.abs(f32(stone.samples, i))
		if (i < stone.rate * 0.01) peak.early = larger(peak.early, value)
		if (i > stone.rate * 0.14) peak.late = larger(peak.late, value)
	})
	assert.isAbove(peak.early, 0.15)
	assert.isAbove(peak.late, 0.001)
	assert.isBelow(peak.late, 0.025)
	assert.isBelow(air.samples.length, stone.rate * 0.12)
})
