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
import {computeCanvasSize, stepAdaptiveScale} from '#stage/play.ts'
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

	it('preserves full native resolution on desktop while capping mobile pixel budget', () => {
		const desktop = computeCanvasSize({clientHeight: 1440, clientWidth: 2560, dpr: 2, mobile: false, scale: 0.75})
		assert.strictEqual(desktop.width, 5120)
		assert.strictEqual(desktop.height, 2880)

		// Unfolded Duo portrait at 3x DPR would be 1755x2601 (4.56M px); mobile cap keeps it <= 1.65M px.
		const unfolded = computeCanvasSize({clientHeight: 867, clientWidth: 585, dpr: 3, mobile: true, scale: 1})
		assert.isAtMost(unfolded.width * unfolded.height, 1_650_000)
		assert.isAtLeast(unfolded.width, 900)

		const scaled = computeCanvasSize({clientHeight: 867, clientWidth: 585, dpr: 3, mobile: true, scale: 0.8})
		assert.isBelow(scaled.width, unfolded.width)
		assert.isBelow(scaled.height, unfolded.height)
	})

	it('scales down under GPU or thermal pressure and requires cooldown + cool streak to recover', () => {
		const hot = stepAdaptiveScale({
			coolStreak: 0,
			drift: 1.05,
			enabled: true,
			gpuMs: 9.2,
			lastChangedAt: 0,
			lastCheckedAt: 0,
			now: 4000,
			scale: 1
		})
		assert.isTrue(hot.changed)
		assert.strictEqual(hot.scale, 0.95)

		// Inside 3.5s cooldown: never oscillates.
		const cooldown = stepAdaptiveScale({
			coolStreak: 0,
			drift: 1.4,
			enabled: true,
			gpuMs: 11,
			lastChangedAt: 4000,
			lastCheckedAt: 4000,
			now: 6000,
			scale: 0.95
		})
		assert.isFalse(cooldown.changed)
		assert.strictEqual(cooldown.scale, 0.95)

		// A noisy CPU sample cannot force a resize in the GPU recovery range.
		const light = stepAdaptiveScale({
			coolStreak: 0,
			drift: 1.5,
			enabled: true,
			gpuMs: 2.8,
			lastChangedAt: 4000,
			lastCheckedAt: 6000,
			now: 8000,
			scale: 1
		})
		assert.isFalse(light.changed)

		// Thermal drift still triggers step-down before the GPU exhausts its budget.
		const thermal = stepAdaptiveScale({
			coolStreak: 0,
			drift: 1.3,
			enabled: true,
			gpuMs: 5.5,
			lastChangedAt: 4000,
			lastCheckedAt: 6000,
			now: 8000,
			scale: 0.95
		})
		assert.isTrue(thermal.changed)
		assert.strictEqual(thermal.scale, 0.9)

		// Recovery requires 4 consecutive cool checks.
		const cool1 = stepAdaptiveScale({
			coolStreak: 2,
			drift: 1.02,
			enabled: true,
			gpuMs: 3.8,
			lastChangedAt: 8000,
			lastCheckedAt: 10_000,
			now: 12_000,
			scale: 0.9
		})
		assert.isFalse(cool1.changed)
		assert.strictEqual(cool1.coolStreak, 3)

		const cool4 = stepAdaptiveScale({
			coolStreak: 3,
			drift: 1.02,
			enabled: true,
			gpuMs: 3.8,
			lastChangedAt: 8000,
			lastCheckedAt: 12_000,
			now: 13_500,
			scale: 0.9
		})
		assert.isTrue(cool4.changed)
		assert.strictEqual(cool4.scale, 0.95)
		assert.strictEqual(cool4.coolStreak, 0)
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
