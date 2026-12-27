// Where the ways of the harbour run, in metres: over the groyne, down to the dock, and by two piers up to the last deck.
import {Line} from '#rules/line.ts'
import type {Vec3} from '#rules/math.ts'

export const GATE: Vec3 = [7.1, 0, -15.08]
export const GROYNE: readonly Vec3[] = [
	[0, 0, 0],
	[0.15, -0.13, -2],
	[0.6, -0.26, -3.5],
	[1.68, -0.29, -5.35],
	[3.3, -0.17, -7],
	[5.3, -0.03, -8.7],
	[6.48, 0, -10],
	[7.06, 0, -11.03]
]
export const GROYNE_LINE = new Line(GROYNE)
export const SLOPE: readonly Vec3[] = [
	[7.1, 0, -15.53],
	[7.1, 0, -17.1],
	[6.68, -0.18, -19.2],
	[5.63, -0.5, -21.76],
	[5.02, -0.76, -23.53],
	[5, -0.83, -24.7]
]
export const OUTER: readonly Vec3[] = [
	[5, -0.83, -40.7],
	[5, -0.83, -42],
	[5.77, -0.41, -44.3],
	[7.1, 0.03, -47.6],
	[7.4, 0.51, -50.8],
	[6.83, 0.96, -53.31],
	[5.12, 1.3, -56.29],
	[4.51, 1.47, -58.56],
	[4.51, 1.47, -60]
]
export const BRANCH: readonly Vec3[] = [
	[0, -0.83, -40.7],
	[0, -0.83, -42],
	[-0.81, -0.4, -44.4],
	[-3.13, 0.53, -47.91],
	[-3.53, 0.81, -50.44],
	[-2.65, 1.06, -53.11],
	[-0.6, 1.36, -56.4],
	[0, 1.47, -58.72],
	[0, 1.47, -60]
]
