import {assert, describe, it} from '@effect/vitest'

import {Array, MutableRef, Number, Option, pipe} from 'effect'

import {cut} from './hits.ts'
import type {BladeEdge, Capsule, OrientedBox} from './hits.ts'
import {len, mix, rng} from './math.ts'
import type {Vec3} from './math.ts'
import {shapes} from './pose.ts'
import {HAND, IDLE_INPUT, Sim} from './sim.ts'
import type {Doorman} from './sim.ts'

import type {BlowKind} from '#bosses/boss.ts'
import type {MoveKind} from '#room/shared.ts'

function repeatSteps(limit: number, stepFn: () => boolean) {
	const count = MutableRef.make(0)
	while (MutableRef.get(count) < limit) {
		if (!stepFn()) break
		MutableRef.set(count, Number.increment(MutableRef.get(count)))
	}
}

function isCapsules(shape: OrientedBox | readonly Capsule[]): shape is readonly Capsule[] {
	return Array.isArray(shape)
}

function pointSegDist(point: Vec3, a: Vec3, b: Vec3) {
	const dx = b[0] - a[0]
	const dy = b[1] - a[1]
	const dz = b[2] - a[2]
	const d2 = dx * dx + dy * dy + dz * dz
	const t = Number.clamp(d2 > 0 ? ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy + (point[2] - a[2]) * dz) / d2 : 0, {
		maximum: 1,
		minimum: 0
	})
	return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dy * t), point[2] - (a[2] + dz * t))
}

function pointBoxDist(point: Vec3, o: OrientedBox) {
	const dx = point[0] - o.c[0]
	const dy = point[1] - o.c[1]
	const dz = point[2] - o.c[2]
	const x = Number.max(0, Math.abs(dx * o.W[0] + dy * o.W[1] + dz * o.W[2]) - o.w)
	const y = Number.max(0, Math.abs(dx * o.A[0] + dy * o.A[1] + dz * o.A[2]) - o.l)
	const z = Number.max(0, Math.abs(dx * o.N[0] + dy * o.N[1] + dz * o.N[2]) - o.t)
	return Math.hypot(x, y, z)
}

function sampleCutDistance(x: BladeEdge, y: BladeEdge, boss: Doorman) {
	const parts = shapes(boss.bones)
	const best = MutableRef.make(9)
	for (const u of Array.range(0, 60)) {
		const ku = u / 60
		const hx = x.h[0] + (y.h[0] - x.h[0]) * ku
		const hy = x.h[1] + (y.h[1] - x.h[1]) * ku
		const hz = x.h[2] + (y.h[2] - x.h[2]) * ku
		const tx = x.t[0] + (y.t[0] - x.t[0]) * ku
		const ty = x.t[1] + (y.t[1] - x.t[1]) * ku
		const tz = x.t[2] + (y.t[2] - x.t[2]) * ku
		for (const v of Array.range(0, 80)) {
			const kv = v / 80
			const pt: Vec3 = [hx + (tx - hx) * kv, hy + (ty - hy) * kv, hz + (tz - hz) * kv]
			MutableRef.set(
				best,
				Array.reduce(parts, Number.min(MutableRef.get(best), pointBoxDist(pt, boss.bones.door)), (m, c) =>
					Number.min(m, pointSegDist(pt, c.a, c.b) - c.r)
				)
			)
		}
	}
	return MutableRef.get(best)
}

function checkOneCutSample(i: number, R: () => number, moveKinds: readonly MoveKind[]) {
	const sim = new Sim({friends: 0, seed: i})
	sim.boss.x = 0
	sim.boss.z = 0
	sim.boss.base = 0
	sim.me.x = 0
	sim.me.z = 9
	sim.boss.face = Number.increment(i % 2)
	sim.step(0.05, [IDLE_INPUT])
	if (i % 3 !== 0) {
		const hows = ['spin', 'ramp', 'trip'] as const
		sim.boss.helpless(hows[Math.floor(R() * 3)] ?? 'spin')
	}
	sim.step(0.1 + R() * 0.6, [IDLE_INPUT])
	const a = R() * 6.28
	const d = 0.8 + R() * 3.4
	const k = moveKinds[Math.floor(R() * 8)] ?? 'l1'
	sim.me.x = Math.sin(a) * d
	sim.me.z = Math.cos(a) * d
	sim.me.y = k === 'l1' || k === 'l2' || k === 'l3' || k === 'rise' ? 0 : 0.5 + R() * 2.5
	sim.me.yaw = R() < 0.6 ? Math.atan2(-sim.me.x, -sim.me.z) + R() - 0.5 : R() * 6.28
	sim.me.inv = 9
	sim.me.last = Option.none()
	sim.me.swing(k)
	if (R() < 0.5) sim.me.goal = Option.none()
	const near = MutableRef.make(9)
	const said = MutableRef.make(false)
	sim.watch = Option.some((_q, x, y) => {
		MutableRef.set(near, Number.min(MutableRef.get(near), sampleCutDistance(x, y, sim.boss)))
		if (Array.isReadonlyArrayNonEmpty(cut(x, y, shapes(sim.boss.bones), Option.some(sim.boss.bones.door), HAND))) {
			MutableRef.set(said, true)
		}
	})
	repeatSteps(50, () => {
		if (sim.me.s !== 'move' || MutableRef.get(said)) return false
		sim.step(1 / 120, [IDLE_INPUT])
		return true
	})
	return {near: MutableRef.get(near), said: MutableRef.get(said)}
}

function sampleBlowDoorDist(point: Vec3, oa: OrientedBox, ob: OrientedBox, k: number, r: number) {
	const A = mix(oa.A, ob.A, k)
	const W = mix(oa.W, ob.W, k)
	const N = mix(oa.N, ob.N, k)
	const lA = len(A) === 0 ? 1 : len(A)
	const lW = len(W) === 0 ? 1 : len(W)
	const lN = len(N) === 0 ? 1 : len(N)
	return (
		pointBoxDist(point, {
			A: [A[0] / lA, A[1] / lA, A[2] / lA],
			N: [N[0] / lN, N[1] / lN, N[2] / lN],
			W: [W[0] / lW, W[1] / lW, W[2] / lW],
			c: mix(oa.c, ob.c, k),
			l: ob.l,
			t: ob.t,
			w: ob.w
		}) - r
	)
}

function sampleBlowPoint(
	point: Vec3,
	a: OrientedBox | readonly Capsule[],
	b: OrientedBox | readonly Capsule[],
	k: number,
	r: number
) {
	if (isCapsules(a) && isCapsules(b)) {
		return pipe(
			a,
			Array.zip(b),
			Array.reduce(9, (m, pair) =>
				Number.min(m, pointSegDist(point, mix(pair[0].a, pair[1].a, k), mix(pair[0].b, pair[1].b, k)) - r - pair[1].r)
			)
		)
	}
	if (!isCapsules(a) && !isCapsules(b)) return sampleBlowDoorDist(point, a, b, k, r)
	return 9
}

function sampleBlowSweep(a: OrientedBox | readonly Capsule[], b: OrientedBox | readonly Capsule[], c: Capsule) {
	const best = MutableRef.make(9)
	for (const u of Array.range(0, 30)) {
		const k = u / 30
		for (const v of Array.range(0, 24)) {
			const kv = v / 24
			const pt: Vec3 = [
				c.a[0] + (c.b[0] - c.a[0]) * kv,
				c.a[1] + (c.b[1] - c.a[1]) * kv,
				c.a[2] + (c.b[2] - c.a[2]) * kv
			]
			MutableRef.set(best, Number.min(MutableRef.get(best), sampleBlowPoint(pt, a, b, k, c.r)))
		}
	}
	return MutableRef.get(best)
}

function checkOneBlowSample(i: number, R: () => number, blowKinds: readonly BlowKind[]) {
	const sim = new Sim({friends: 0, only: blowKinds[i % 9] ?? 'slam', seed: i})
	sim.boss.face = i % 9 > 4 ? 2 : 1
	sim.me.x = R() * 8 - 4
	sim.me.z = 4 + R() * 3
	repeatSteps(400, () => {
		if (sim.boss.s === 'blow' && Option.exists(sim.boss.b, b => sim.boss.t > b.tell - 0.2)) return false
		sim.step(1 / 120, [IDLE_INPUT])
		return true
	})
	sim.me.x += R() * 5 - 2.5
	sim.me.z += R() * 5 - 2.5
	sim.me.y = sim.groundAt(sim.me.x, sim.me.z) + (R() < 0.3 ? R() * 1.5 : 0)
	const near = MutableRef.make(9)
	const said = MutableRef.make(false)
	sim.watchBlow = Option.some((_q, a, b, c, at) => {
		if (Option.isSome(at)) MutableRef.set(said, true)
		MutableRef.set(near, Number.min(MutableRef.get(near), sampleBlowSweep(a, b, c)))
	})
	repeatSteps(220, () => {
		if (MutableRef.get(said) || sim.boss.s !== 'blow') return false
		sim.step(1 / 120, [IDLE_INPUT])
		return true
	})
	return {near: MutableRef.get(near), said: MutableRef.get(said)}
}

function verifyCutSamples(R: () => number, from: number) {
	const moveKinds: readonly MoveKind[] = ['l1', 'l2', 'l3', 'rise', 'air', 'air2', 'air3', 'plunge']
	const cuts = MutableRef.make(0)
	const wrongCuts = MutableRef.make(0)
	const cutIdx = MutableRef.make(from)
	while (MutableRef.get(cuts) < 250) {
		const res = checkOneCutSample(MutableRef.get(cutIdx), R, moveKinds)
		MutableRef.set(cutIdx, Number.increment(MutableRef.get(cutIdx)))
		if (res.near <= 8.9) {
			MutableRef.set(cuts, Number.increment(MutableRef.get(cuts)))
			if ((res.near <= 0 && !res.said) || (res.near > HAND + 0.03 && res.said)) {
				MutableRef.set(wrongCuts, Number.increment(MutableRef.get(wrongCuts)))
			}
		}
	}
	return {cuts: MutableRef.get(cuts), wrongCuts: MutableRef.get(wrongCuts)}
}

function verifyBlowSamples(R: () => number) {
	const blowKinds: readonly BlowKind[] = ['slam', 'sweep', 'shove', 'slide', 'late', 'jab', 'arm', 'hook', 'crush']
	const blows = MutableRef.make(0)
	const wrongBlows = MutableRef.make(0)
	const blowIdx = MutableRef.make(0)
	while (MutableRef.get(blows) < 1000) {
		const res = checkOneBlowSample(MutableRef.get(blowIdx), R, blowKinds)
		MutableRef.set(blowIdx, Number.increment(MutableRef.get(blowIdx)))
		if (res.near <= 8.9) {
			MutableRef.set(blows, Number.increment(MutableRef.get(blows)))
			if ((res.near <= -HAND - 0.03 && !res.said) || (res.near > 0.01 && res.said)) {
				MutableRef.set(wrongBlows, Number.increment(MutableRef.get(wrongBlows)))
			}
		}
	}
	return {blows: MutableRef.get(blows), wrongBlows: MutableRef.get(wrongBlows)}
}

// Every hit of the rules against a second, slower measure.
describe('what touches what', () => {
	it.each([11, 12, 13, 14])('250 cuts have no wrong hit, dice %i', dice => {
		assert.deepStrictEqual(verifyCutSamples(rng(dice), dice * 1000), {cuts: 250, wrongCuts: 0})
	})

	it('1,000 blows have no wrong hit', () => {
		assert.deepStrictEqual(verifyBlowSamples(rng(11)), {blows: 1000, wrongBlows: 0})
	})
})
