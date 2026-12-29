import {assert, describe, it} from '@effect/vitest'

import {Array, Number, Option} from 'effect'

import {GpuPass, decodeChipBatch} from './chip-clock.ts'

import {Bench, topPass} from '#dev/bench.ts'
import type {Result} from '#dev/bench.ts'
import {forRange} from '#rules/math.ts'
import {Word} from '#rules/wire.ts'
import {cadence} from '#stage/cadence.ts'
import {computeCanvasSize, stepAdaptiveScale} from '#stage/play.ts'

function writeTimestampNs(words: Uint32Array, queryIndex: number, ns: number) {
	const hi = Math.floor(ns / 2 ** 32)
	const lo = ns - hi * 2 ** 32
	words.set([lo, hi], queryIndex * 2)
}

describe('hardware timestamp decoding', () => {
	it('decodes per-pass buckets and skips unwritten passes across 64-bit timestamps', () => {
		const queriesPerPicture = 7 * 2
		const words = new Uint32Array(2 * queriesPerPicture * 2)
		const masks = new Uint32Array(2)

		// Picture 0: SunShade (1.5 ms), Skin (0.5 ms), Mirror (0.8 ms), Main (1.4 ms), scene (1.6 ms), bloom (0.2 ms)
		// Base timestamp above 2^32 ns (~5 s) to exercise 64-bit split arithmetic.
		const baseNs = 5_000_000_000
		const entries: readonly (readonly [number, number, number])[] = [
			[GpuPass.SunShade, baseNs, baseNs + 1_500_000],
			[GpuPass.Skin, baseNs + 1_600_000, baseNs + 2_100_000],
			[GpuPass.Mirror, baseNs + 2_100_000, baseNs + 2_900_000],
			[GpuPass.LagoonScene, baseNs + 3_000_000, baseNs + 4_600_000],
			[GpuPass.LagoonBloom, baseNs + 4_600_000, baseNs + 4_800_000],
			[GpuPass.Main, baseNs + 4_800_000, baseNs + 6_200_000]
		]
		for (const entry of entries) {
			const passId = entry[0]
			masks[0] = (masks[0] ?? 0) + 2 ** passId
			writeTimestampNs(words, passId * 2, entry[1])
			writeTimestampNs(words, Number.increment(passId * 2), entry[2])
		}
		// Write garbage into an unmarked pass (MovingShadow) to prove mask filtering ignores stale slots.
		writeTimestampNs(words, GpuPass.MovingShadow * 2, baseNs)
		writeTimestampNs(words, Number.increment(GpuPass.MovingShadow * 2), baseNs + 99_000_000)

		// Picture 1: two passes in the same shadow bucket (SunShade 0.7 ms + MovingShadow 0.3 ms)
		const p1Base = queriesPerPicture
		masks[1] = 2 ** GpuPass.SunShade + 2 ** GpuPass.MovingShadow
		writeTimestampNs(words, p1Base + GpuPass.SunShade * 2, baseNs + 20_000_000)
		writeTimestampNs(words, Number.increment(p1Base + GpuPass.SunShade * 2), baseNs + 20_700_000)
		writeTimestampNs(words, p1Base + GpuPass.MovingShadow * 2, baseNs + 20_700_000)
		writeTimestampNs(words, Number.increment(p1Base + GpuPass.MovingShadow * 2), baseNs + 21_000_000)

		const batch = decodeChipBatch(words, masks, 2)
		assert.closeTo(batch.passes.shadow[0] ?? 0, 1.5, 0.001)
		assert.closeTo(batch.passes.probes[0] ?? 0, 0.5, 0.001)
		assert.closeTo(batch.passes.reflection[0] ?? 0, 0.8, 0.001)
		assert.closeTo(batch.passes.main[0] ?? 0, 3, 0.001)
		assert.closeTo(batch.passes.post[0] ?? 0, 0.2, 0.001)
		assert.closeTo((batch.frame[1] ?? 0) - (batch.frame[0] ?? 0), 6.2, 0.001)

		assert.closeTo(batch.passes.shadow[1] ?? 0, 1, 0.001)
		assert.strictEqual(batch.passes.main[1], 0)
		assert.closeTo((batch.frame[3] ?? 0) - (batch.frame[2] ?? 0), 1, 0.001)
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
		const places = Array.map(['COVE', 'BRIDGE', 'SHORE', 'FALLS'], name => ({name, spot: {x: 0, y: 0, yaw: 1, z: 0}}))
		const bench = new Bench({
			ends: rows => {
				finished.rows = rows
			},
			fence: () => visits.length,
			mode: 'quick',
			places,
			visit: i => {
				visits[visits.length] = i
			}
		})
		const cost = {graphics: 2, sound: {nodes: 2, voices: 1}, work: 1}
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
				passes: {
					main: Float64Array.of(3),
					post: Float64Array.of(1),
					probes: Float64Array.of(0),
					reflection: Float64Array.of(0),
					shadow: Float64Array.of(0)
				}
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
		assert.isTrue(Option.exists(topPass(second.passes), best => best.name === 'MAIN'))
	})
})
