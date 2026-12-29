import {assert, describe, it} from '@effect/vitest'

import {Array, Function, MutableHashMap, Number, Option, Struct} from 'effect'

import {GpuPass, decodeChipBatch} from './chip-clock.ts'
import {Reach} from './lists.ts'
import type {View, Way} from './lists.ts'
import {poolWorldCoord} from './pools.ts'

import {Bench, MEASURE_STEPS, stopsFor, topPass} from '#dev/bench.ts'
import type {Result} from '#dev/bench.ts'
import {forRange} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'
import {cadence} from '#stage/cadence.ts'
import {computeCanvasSize, stepAdaptiveScale} from '#stage/play.ts'

function writeTimestampNs(words: Uint32Array, queryIndex: number, ns: number) {
	const hi = Math.floor(ns / 2 ** 32)
	const lo = ns - hi * 2 ** 32
	words.set([lo, hi], queryIndex * 2)
}

describe('hardware timestamp decoding and pool coordinates', () => {
	it('decodes per-pass buckets and skips unwritten passes across 64-bit timestamps', () => {
		const queriesPerPicture = 15 * 2
		const words = new Uint32Array(2 * queriesPerPicture * 2)
		const masks = new Uint32Array(2)

		// Picture 0: SunShade (1.5 ms), Air (0.5 ms), Mirror (0.8 ms), Main (1.4 ms), scene (1.6 ms), bloom (0.2 ms), Stamp (0.4 ms)
		// Base timestamp above 2^32 ns (~5 s) to exercise 64-bit split arithmetic.
		const baseNs = 5_000_000_000
		const entries: readonly (readonly [number, number, number])[] = [
			[GpuPass.SunShade, baseNs, baseNs + 1_500_000],
			[GpuPass.Air, baseNs + 1_600_000, baseNs + 2_100_000],
			[GpuPass.Mirror, baseNs + 2_100_000, baseNs + 2_900_000],
			[GpuPass.LagoonScene, baseNs + 3_000_000, baseNs + 4_600_000],
			[GpuPass.LagoonBloom, baseNs + 4_600_000, baseNs + 4_800_000],
			[GpuPass.Main, baseNs + 4_800_000, baseNs + 6_200_000],
			[GpuPass.Stamp, baseNs + 6_200_000, baseNs + 6_600_000]
		]
		for (const entry of entries) {
			const passId = entry[0]
			masks[0] = (masks[0] ?? 0) + 2 ** passId
			writeTimestampNs(words, passId * 2, entry[1])
			writeTimestampNs(words, Number.increment(passId * 2), entry[2])
		}
		// Write garbage into an unmarked pass (LightRoom) to prove mask filtering ignores stale slots.
		writeTimestampNs(words, GpuPass.LightRoom * 2, baseNs)
		writeTimestampNs(words, Number.increment(GpuPass.LightRoom * 2), baseNs + 99_000_000)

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
		assert.closeTo(batch.passes.post[0] ?? 0, 0.6, 0.001)
		assert.closeTo((batch.frame[1] ?? 0) - (batch.frame[0] ?? 0), 6.6, 0.001)

		assert.closeTo(batch.passes.shadow[1] ?? 0, 1, 0.001)
		assert.strictEqual(batch.passes.main[1], 0)
		assert.closeTo((batch.frame[3] ?? 0) - (batch.frame[2] ?? 0), 1, 0.001)
	})

	it('maps wrapped lamp-pool texels to the exact world cell sampled by look.wgsl', () => {
		for (const centre of [-48, 0, 32, 176]) {
			for (const texel of [0, 1, 127, 128, 255]) {
				const world = poolWorldCoord(texel, centre)
				assert.isAtLeast(world, centre - 64)
				assert.isBelow(world, centre + 64)
				// look.wgsl samples fract(w / 128.0) -> floor((world / 0.5)) mod 256 === texel
				const sampledTexel = ((Math.floor(world * 2) % 256) + 256) % 256
				assert.strictEqual(sampledTexel, texel)
			}
		}
	})
})

describe('canvas sizing, adaptive resolution scale and benchmark GPU sourcing', () => {
	it('keeps strict budget overruns separate from lost refreshes and accounts for long stalls', () => {
		assert.deepStrictEqual(cadence([8, 9, 17, 25]), {missed120: 3, overBudget120: 3, rate: 67.8, slowest: 25})
		assert.deepStrictEqual(cadence([]), {missed120: 0, overBudget120: 0, rate: 0, slowest: 0})
	})

	it('charges gradual lens drift against the last list and combines it with turning', () => {
		const reach = new Reach()
		const view: View = {
			angle: 1,
			areas: MutableHashMap.empty(),
			aspect: 1,
			door: false,
			eye: [0, 0, 0],
			frame: new Float32Array(160),
			height: 900,
			revision: 1,
			sink: 0,
			view: new Float32Array(16),
			works: false
		}
		const way: Way = {forward: [0, 0, 1], right: [1, 0, 0]}
		reach.take(view, way, {travel: 0, turn: 0})
		const slight = {...view, angle: 1.001}
		assert.isAbove(reach.lasts(slight, way), 0)
		assert.strictEqual(reach.lasts({...view, angle: 1.003}, way), -1)
		const turn = 0.0515
		const facing: Way = {forward: [Math.sin(turn), 0, Math.cos(turn)], right: [Math.cos(turn), 0, -Math.sin(turn)]}
		assert.isAbove(reach.lasts(view, facing), 0)
		assert.strictEqual(reach.lasts(slight, facing), -1)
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

	it('counts distinct completions and the entire wait for an unfinished tail', () => {
		const finished: {rows: readonly Result[]} = {rows: []}
		const bench = new Bench({
			ends: results => {
				finished.rows = results
			},
			fence: Function.constant(0),
			isReady: Function.constTrue,
			map: 'lisbon',
			mode: 'full',
			prepare: Function.constVoid,
			refill: Function.constVoid,
			stage: Function.constVoid
		})
		const cost = {graphics: 1, sound: {nodes: 1, voices: 1}, work: 2}
		const duration = HZ + MEASURE_STEPS
		forRange(0, duration * 10, step => {
			const at = (step * 1000) / HZ
			bench.step(at)
			const frame = Number.increment((step % duration) - HZ)
			if (step < duration) {
				if (frame % 2 !== 0) return
				bench.submit(cost)?.(at + 2)
				bench.submit(cost)?.(at + 2.1)
			} else if (frame < MEASURE_STEPS - 24) {
				bench.submit(cost)?.(at + 2)
			}
		})
		assert.strictEqual(finished.rows[0]?.rate, 60)
		assert.strictEqual(finished.rows[0]?.missed120, 150)
		assert.strictEqual(finished.rows[1]?.rate, 110.4)
		assert.strictEqual(finished.rows[1]?.missed120, 24)
		assert.strictEqual(finished.rows[10]?.missed120, 150 + 9 * 24)
		assert.isAbove(finished.rows[10]?.slowest ?? 0, 200)
	})

	it('runs map-aware Quick/Full de-confounded sweeps with land-ready settle, stop-fenced GPU epochs and equal-stop ALL summary', () => {
		const quickStops = stopsFor('lisbon', 'quick')
		const arenaQuick = stopsFor('arena', 'quick')
		const arenaFull = stopsFor('arena', 'full')
		const stops = Array.map(['COVE', 'BRIDGE', 'SHORE', 'FALLS'], (name, i) => ({
			name,
			spot: {x: 0, y: 0, yaw: i, z: 0}
		}))
		assert.deepStrictEqual(Array.map(stopsFor(stops, 'quick'), Struct.get('name')), [
			'COVE',
			'BRIDGE',
			'SHORE',
			'FALLS'
		])
		assert.deepStrictEqual(Array.map(stopsFor(stops, 'full'), Struct.get('metres')), [0, 1, 2, 3, 0, 1])
		assert.strictEqual(quickStops.length, 5)
		assert.strictEqual(arenaQuick.length, 5)
		assert.strictEqual(arenaFull.length, 9)
		// Arena stops never use Lisbon stop names.
		assert.strictEqual(arenaQuick[0]?.name, 'COURT')
		assert.strictEqual(arenaFull[0]?.name, 'COURT')

		const finished: {rows: readonly Result[]} = {rows: []}
		const ready = {value: false}
		const epoch = {value: 0}
		const bench = new Bench({
			ends: results => {
				finished.rows = results
			},
			fence: () => {
				epoch.value += 1
				return epoch.value
			},
			isReady: () => ready.value,
			map: 'lisbon',
			mode: 'quick',
			prepare: Function.constVoid,
			refill: Function.constVoid,
			stage: () => {
				ready.value = false
			}
		})

		const time = {ms: 0}
		for (const stopIdx of Array.range(0, Number.decrement(quickStops.length))) {
			forRange(0, 20, () => {
				bench.step(time.ms)
				time.ms += 16.6
				// Frames during settle must be ignored.
				bench.submit({graphics: 99, sound: {nodes: 99, voices: 99}, work: 99})?.(time.ms)
			})
			ready.value = true
			forRange(0, HZ, () => {
				bench.step(time.ms)
			})
			// Every stop starts measuring from identical camera sway (0 rad).
			assert.strictEqual(bench.sway, 0)
			// Deliver a stale batch from the previous epoch -> must be ignored!
			bench.chip({
				count: 1,
				epoch: Number.decrement(epoch.value),
				frame: Float64Array.of(10, 99),
				passes: {
					main: Float64Array.of(90),
					post: Float64Array.of(0),
					probes: Float64Array.of(0),
					reflection: Float64Array.of(0),
					shadow: Float64Array.of(0)
				}
			})
			forRange(0, MEASURE_STEPS, step => {
				bench.step(time.ms)
				// Stop 0 runs at 60 FPS (16.6 ms), Stop 1 runs at 120 FPS (8.3 ms) to test equal-stop ALL weighting.
				if (step % (stopIdx === 1 ? 1 : 2) === 0) {
					time.ms += stopIdx === 1 ? 8.3 : 16.6
					bench.submit({
						graphics: stopIdx === 1 ? 8.5 : -1,
						sound: {nodes: 9 + stopIdx * 3, voices: 2 + stopIdx},
						work: 2.1
					})?.(time.ms)
				}
				if (stopIdx === 0 && step === 10) {
					bench.chip({
						count: 2,
						epoch: epoch.value,
						frame: Float64Array.of(100, 103.6, 120, 124.2),
						passes: {
							main: Float64Array.of(2.1, 2.4),
							post: Float64Array.of(0.2, 0.3),
							probes: Float64Array.of(0.3, 0.4),
							reflection: Float64Array.of(0.2, 0.3),
							shadow: Float64Array.of(0.8, 0.8)
						}
					})
				}
			})
		}

		assert.strictEqual(finished.rows.length, Number.increment(quickStops.length))
		const first = finished.rows[0]
		const second = finished.rows[1]
		const third = finished.rows[2]
		const summary = finished.rows[quickStops.length]
		assert.isDefined(first)
		assert.isDefined(second)
		assert.isDefined(third)
		assert.isDefined(summary)
		assert.strictEqual(first.gpuSource, 'chip')
		assert.strictEqual(first.graphics, 4.2)
		assert.strictEqual(first.passes.shadow, 0.8)
		assert.strictEqual(first.passes.main, 2.4)
		assert.strictEqual(second.gpuSource, 'wall')
		assert.strictEqual(second.graphics, 8.5)
		assert.strictEqual(third.gpuSource, 'none')
		assert.strictEqual(third.graphics, -1)
		assert.strictEqual(first.sound.voices, 2)
		assert.strictEqual(first.sound.nodes, 9)
		assert.strictEqual(second.sound.voices, 3)
		assert.strictEqual(second.sound.nodes, 12)
		assert.strictEqual(third.sound.voices, 4)
		assert.strictEqual(third.sound.peakNodes, 15)
		assert.strictEqual(summary.name, 'ALL')
		assert.strictEqual(first.rate, 60.2)
		assert.strictEqual(first.missed120, first.pictures)
		assert.strictEqual(second.missed120, 0)
		assert.strictEqual(summary.missed120, first.pictures * 4)
		assert.strictEqual(summary.worst, 16.6)
		assert.strictEqual(summary.slowest, 16.6)
		// Equal-stop mean of [16.6, 8.3, 16.6, 16.6, 16.6] = 14.9 ms (not biased toward 8.3 ms!).
		assert.closeTo(summary.middle, 14.9, 0.2)
		assert.isTrue(Array.every(finished.rows, row => row.work === 2.1))
		assert.isTrue(Option.exists(topPass(first.passes), best => best.name === 'MAIN' && best.ms === 2.4))
	})
})
