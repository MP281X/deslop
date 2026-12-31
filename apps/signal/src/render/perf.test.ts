import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Option} from 'effect'

import {GPU_PASSES, PASS_ORDER, decodeChipBatch, eachPass} from './chip-clock.ts'
import type {GpuPass} from './chip-clock.ts'
import {textureBytes} from './meter.ts'

import {Bench, topPass} from '#dev/bench.ts'
import type {Result} from '#dev/bench.ts'
import {forRange} from '#rules/math.ts'
import {Word} from '#rules/wire.ts'
import {cadence} from '#stage/cadence.ts'
import {Sharpness, pixelsOf} from '#stage/canvas.ts'
import {deedsOf} from '#stage/player.ts'
import {passStats} from '#stage/watch.ts'

function writeTimestampNs(words: Uint32Array, queryIndex: number, ns: number) {
	const hi = Math.floor(ns / 2 ** 32)
	const lo = ns - hi * 2 ** 32
	words.set([lo, hi], queryIndex * 2)
}

describe('hardware timestamp decoding', () => {
	it('decodes per-pass buckets and skips unwritten passes across 64-bit timestamps', () => {
		const queriesPerPicture = GPU_PASSES.length * 2
		const words = new Uint32Array(2 * queriesPerPicture * 2)
		const masks = new Uint32Array(2)
		// Above 2^32 ns (~4.3 s) to exercise 64-bit split arithmetic.
		const baseNs = 5_000_000_000
		function write(picture: number, name: GpuPass, from: number, to: number) {
			const pass = PASS_ORDER[name]
			const at = picture * queriesPerPicture + pass * 2
			writeTimestampNs(words, at, baseNs + from * 1e6)
			writeTimestampNs(words, Number.increment(at), baseNs + to * 1e6)
			return 2 ** pass
		}
		masks[0] = Number.sumAll([
			write(0, 'staticShadow', 0, 1.5),
			write(0, 'skin', 1.6, 2.1),
			write(0, 'reflection', 2.1, 2.9),
			write(0, 'scene', 3, 4.6),
			write(0, 'bloom', 4.6, 4.8),
			write(0, 'impression', 4.8, 6.2)
		])
		// Left over from an earlier picture: not in this one's mask.
		write(0, 'movingShadow', 0, 99)
		masks[1] = write(1, 'staticShadow', 20, 20.7) + write(1, 'movingShadow', 20.7, 21)

		const batch = decodeChipBatch(words, masks, 2)
		const first = {
			bloom: 0.2,
			cull: -1,
			impression: 1.4,
			late: -1,
			light: -1,
			movingShadow: -1,
			pyramid: -1,
			reflection: 0.8,
			scene: 1.6,
			skin: 0.5,
			staticShadow: 1.5
		}
		for (const name of GPU_PASSES) assert.closeTo(batch.passes[name][0] ?? 0, first[name], 0.001)
		assert.closeTo((batch.frame[1] ?? 0) - (batch.frame[0] ?? 0), 6.2, 0.001)

		assert.closeTo(batch.passes.staticShadow[1] ?? 0, 0.7, 0.001)
		assert.closeTo(batch.passes.movingShadow[1] ?? 0, 0.3, 0.001)
		assert.strictEqual(batch.passes.scene[1], -1)
		assert.closeTo((batch.frame[3] ?? 0) - (batch.frame[2] ?? 0), 1, 0.001)
	})

	it('measures a pass over the pictures that ran it, against a 120 Hz picture', () => {
		assert.deepStrictEqual(passStats(Float64Array.of(10, 2, 4)), {budget: 1.2, count: 3, mean: 5.33, p50: 4, p99: 10})
		assert.deepStrictEqual(passStats(new Float64Array()), {budget: -1, count: 0, mean: -1, p50: -1, p99: -1})
	})
})

describe('what a picture asks of the graphics chip', () => {
	it('sizes textures by their format, levels and samples', () => {
		const flat = {height: 8, mipLevelCount: 1, sampleCount: 1, width: 8}
		assert.strictEqual(textureBytes({...flat, format: 'rgba8unorm', mipLevelCount: 2}), 8 * 8 * 4 + 4 * 4 * 4)
		assert.strictEqual(textureBytes({...flat, format: 'depth24plus', sampleCount: 4}), 8 * 8 * 4 * 4)
		assert.strictEqual(textureBytes({...flat, format: 'depth16unorm'}), 128)
		// Never less than one block of 4 × 4 texels.
		assert.strictEqual(textureBytes({...flat, format: 'astc-4x4-unorm', mipLevelCount: 3}), 64 + 16 + 16)
	})

	it('counts only what the player himself did', () => {
		const events = [
			{n: 'dash', source: 2, target: 4},
			{n: 'dash', source: 1, target: 4},
			{n: 'hook', source: 2, target: -1},
			{n: 'parry', source: 40, target: 2},
			{n: 'parry', source: 2, target: 40}
		]
		assert.deepStrictEqual(deedsOf(events, 2), {dashes: 1, grapples: 1, parries: 1})
	})
})

describe('canvas sizing, adaptive resolution scale and benchmark GPU sourcing', () => {
	it('keeps strict budget overruns separate from lost refreshes and accounts for long stalls', () => {
		assert.deepStrictEqual(cadence([8, 9, 17, 25]), {missed120: 3, overBudget120: 3, rate: 67.8, slowest: 25})
		assert.deepStrictEqual(cadence([]), {missed120: 0, overBudget120: 0, rate: 0, slowest: 0})
	})

	it('draws every pixel of a desktop, and no more on a phone than it can keep up with', () => {
		assert.deepStrictEqual(pixelsOf({height: 1440, width: 2560}, {density: 2, device: 'desktop', scale: 1}), {
			height: 2880,
			width: 5120
		})
		// Unfolded it would be 1755 by 2601.
		const unfolded = {height: 867, width: 585}
		const whole = pixelsOf(unfolded, {density: 3, device: 'phone', scale: 1})
		assert.isAtMost(whole.width * whole.height, 1_650_000)
		assert.isAtLeast(whole.width, 900)
		const scaled = pixelsOf(unfolded, {density: 3, device: 'phone', scale: 0.8})
		assert.isBelow(scaled.width, whole.width)
		assert.isBelow(scaled.height, whole.height)
	})

	it('takes pixels from a graphics chip or a processor that is too slow, and gives them back once it stays cool', () => {
		const phone = new Sharpness('phone')
		phone.look(4000, {drift: 1.05, gpuMs: 9.2})
		assert.strictEqual(phone.scale, 0.95)
		phone.look(6000, {drift: 1.4, gpuMs: 11})
		assert.strictEqual(phone.scale, 0.95, 'the last change has to settle first')
		phone.look(8000, {drift: 1.5, gpuMs: 2.8})
		assert.strictEqual(phone.scale, 0.95, 'a noisy processor takes nothing from a cool chip')
		phone.look(9500, {drift: 1.3, gpuMs: 5.5})
		assert.strictEqual(phone.scale, 0.9)
		for (const now of [13_000, 14_500, 16_000]) phone.look(now, {drift: 1.02, gpuMs: 3.8})
		assert.strictEqual(phone.scale, 0.9)
		phone.look(17_500, {drift: 1.02, gpuMs: 3.8})
		assert.strictEqual(phone.scale, 0.95)

		const desktop = new Sharpness('desktop')
		desktop.look(4000, {drift: 1, gpuMs: 25})
		assert.strictEqual(desktop.scale, 1)
		desktop.look(6000, {drift: 1, gpuMs: 40})
		assert.strictEqual(desktop.scale, 0.95)
	})

	it('measures completed pictures, fences late samples and releases combat input', () => {
		const finished: {rows: readonly Result[]} = {rows: []}
		const visits = Array.empty<number>()
		const places = Array.map(['COVE', 'BRIDGE'], name => ({name, spot: {x: 0, y: 0, yaw: 1, z: 0}}))
		const bench = new Bench({
			ends: rows => {
				finished.rows = rows
			},
			fence: () => visits.length,
			places,
			visit: i => {
				visits[visits.length] = i
			}
		})
		const cost = {
			figures: {draws: 7},
			graphics: 2,
			memory: {'memory.terrain': 3},
			sound: {nodes: 2, voices: 1},
			work: 1
		}
		bench.step(0)
		assert.isUndefined(bench.submit(cost))
		bench.step(1000)
		assert.strictEqual(bench.input().word, Word.Cut)
		assert.strictEqual(bench.input().word, Word.None)
		const late = bench.submit(cost)
		forRange(1, 151, i => {
			const at = 1000 + (i * 1000) / 60
			bench.submit(cost)?.(at)
			bench.submit(cost)?.(at + 0.1)
		})
		bench.step(3500)
		bench.step(3600)
		bench.step(4600)
		late?.(4605)
		for (const epoch of [1, 2]) {
			bench.chip({
				count: 1,
				epoch,
				frame: Float64Array.of(10, epoch === 1 ? 90 : 14),
				passes: eachPass(name => Float64Array.of(name === 'scene' ? 3 : -1))
			})
		}
		bench.submit(cost)?.(4620)
		bench.step(7100)
		assert.deepStrictEqual(visits, [0, 1])
		assert.strictEqual(bench.input().word, Word.None)
		const [first, second, all] = finished.rows
		assert.isDefined(first)
		assert.isDefined(second)
		assert.isDefined(all)
		assert.strictEqual(first.rate, 60)
		assert.strictEqual(first.missed120, 150)
		assert.strictEqual(first.gpuSource, 'wall')
		assert.strictEqual(second.graphics, 4)
		assert.strictEqual(second.pictures, 1)
		assert.strictEqual(all.slowest, 2480)
		assert.isTrue(Option.exists(topPass(second.passes), best => best.name === 'SCENE'))
		assert.strictEqual(second.figures['draws.p50'], 7)
		assert.strictEqual(second.figures['memory.terrain'], 3)
	})
})
