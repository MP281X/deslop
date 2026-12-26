// Past the gate: the graving dock, the two piers that climb out of it, the last deck.
import type {Clay} from './harbour-clay.ts'
import {coil, connect, deck, lampPost, road, shelf} from './harbour-piers.ts'
import {net, sail} from './harbour-ships.ts'
import {BRANCH, GROYNE_LINE, OUTER, SLOPE} from './harbour-ways.ts'

import {Line} from '#rules/line.ts'
import type {Vec3} from '#rules/math.ts'

// How high the dock and the last deck lie.
const DOCK = -0.83
const TOP = 1.47

function pier(clay: Clay, points: readonly Vec3[], halfWidth: number) {
	road(clay, {halfWidth, line: new Line(points), post: () => clay.dice.within(0.52, 0.96), rim: 0.79, start: 0})
}

function buildDock(clay: Clay) {
	deck(clay, [5, DOCK, -32.7], 15.2, 16)
	for (const x of [-2.6, 12.6]) clay.fence([x, DOCK, -24.7], [x, DOCK, -40.7], 0.91, 2.53)
	connect(clay, -24.7, DOCK, [
		[-2.6, 3.45],
		[6.55, 12.6]
	])
	connect(clay, -40.7, DOCK, [
		[-2.6, -1.23],
		[1.23, 3.5],
		[6.5, 12.6]
	])
	clay.crate([-1.6, DOCK, -26.44], 1.39, 0.12)
	clay.crate([-0.23, DOCK, -25.5], 0.74, 0.27)
	clay.crate([-1.85, DOCK, -27.65], 0.71, 0.18)
	clay.crate([10.67, DOCK, -39.62], 0.92, 0.17)
	clay.crate([11.52, DOCK, -38.7], 1.32, -0.43)
	clay.crate([11.06, DOCK, -37.4], 0.73, -0.24)
	clay.crate([11.7, DOCK, -26], 1.08, -0.14)
	shelf(clay, [-0.94, DOCK, -37.24], -0.37, 1.85)
	clay.employ(
		{at: [-0.61, DOCK, -38.19], dress: 1, kind: 'smith', yaw: -0.37},
		{at: [11.26, DOCK, -27.68], dress: 2, kind: 'idle', yaw: -2.73}
	)
	const left = [lampPost(clay, [-2.31, DOCK, -25.41], 3.51), lampPost(clay, [-2.32, DOCK, -32.88], 3.39)] as const
	sail(clay, left[0], left[1], 1.57)
	clay.cord(left[0], left[1], 0.039, 0.37)
	const right = [lampPost(clay, [12.37, DOCK, -40.5], 6.53), lampPost(clay, [12.4, DOCK, -35.13], 4.42)] as const
	clay.cord(right[0], right[1], 0.032, 0.47)
	net(clay, right[0], right[1], 1.75)
	lampPost(clay, [6.41, DOCK, -40.52], 4.32)
	lampPost(clay, [1.27, DOCK, -40.53], 3.57)
	coil(clay, [10.71, -0.81, -36.53], 0.6)
	clay.finish()
}

function buildTop(clay: Clay) {
	deck(clay, [2, TOP, -63.02], 12, 6.04)
	connect(clay, -60, TOP, [
		[-4, -1.23],
		[1.23, 3.01],
		[6.01, 8]
	])
	for (const x of [-4, 8]) clay.fence([x, TOP, -60], [x, TOP, -66.04], 1.01)
	clay.fence([-4, TOP, -66.04], [8, TOP, -66.04], 0.93)
	const posts = [lampPost(clay, [-3.84, TOP, -65.91], 4.1), lampPost(clay, [7.86, TOP, -65.93], 6.28)] as const
	clay.cord(posts[0], posts[1], 0.053, 1.82)
	sail(clay, posts[0], posts[1], 1.83)
	clay.employ(
		{at: [-2.56, TOP, -62.33], dress: 2, kind: 'idle', yaw: 1.04},
		{at: [1.46, TOP, -64.56], dress: 0, kind: 'idle', yaw: 2.73}
	)
	clay.crate([6.98, TOP, -65.11], 1.33)
	clay.crate([5.91, TOP, -65.31], 0.79, 0.23)
	coil(clay, [-0.44, 1.49, -64.16], 0.59)
	clay.finish()
}

export function buildWays(harbour: Clay) {
	harbour.setSolid({isSolid: true})
	harbour.fence(GROYNE_LINE.place(-6.77, -1.43), GROYNE_LINE.place(-6.77, 1.43), 0.93)
	harbour.fence([2.15, 0, -11.03], [2.15, 0, -15.53])
	harbour.guard([2.15, 0, -15.53], [5.55, 0, -15.53])
	harbour.guard([8.65, 0, -15.53], [10.65, 0, -15.53])
	pier(harbour, SLOPE, 1.55)
	coil(harbour, [8.41, 0.016, -12.1], 0.38)
	harbour.finish()
	buildDock(harbour)
	pier(harbour, OUTER, 1.5)
	pier(harbour, BRANCH, 1.23)
	harbour.finish()
	buildTop(harbour)
	harbour.setSolid({isSolid: false})
}
