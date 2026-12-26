// The two kinds of hothouse, both vaults of iron and glass, and the great wheel.
import {Number} from 'effect'

import {COLD, CREAM, KIND, hex, panel} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {TAU, frame, scaled} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const BAY = 4.2
const IRON = hex(0x11_1c_36)
const RED_IRON = hex(0x78_25_3b)
const RED_GLINT = hex(0xd4_66_71)
const SPOKE = {height: 0.365, kind: KIND.moss, pigment: [0.63, 0.65, 0.69], width: 0.365} as const

export type Vault = {readonly angle: number; readonly bays: number; readonly height: number; readonly radius: number}

// The red one, full of roses, its panes set a little behind their ribs and two of them gone.
export function roseHouse(bed: Bed, at: Vec3, own: Vault) {
	const spot = frame(at, own.angle)
	const width = own.bays * BAY
	function bow(turn: number, along: number, out = 0) {
		return spot(along, own.height + (own.radius + out) * Math.sin(turn), (own.radius + out) * Math.cos(turn))
	}
	forRange(0, own.bays, bay => {
		const from = BAY * (bay - own.bays / 2)
		const to = from + BAY
		bed.face(
			[spot(from, 0, own.radius), spot(to, 0, own.radius), spot(to, -8, own.radius), spot(from, -8, own.radius)],
			{kind: KIND.bleed}
		)
		const inner = own.radius - 0.14
		bed.face([spot(from, own.height, inner), spot(to, own.height, inner), spot(to, 0, inner), spot(from, 0, inner)], {
			kind: KIND.roseGlass,
			panel: panel(0.03, 0.455, 0.975, 0.955),
			pigment: CREAM
		})
		forRange(0, 3, index => {
			const x = from + 0.59 + 1.38 * index
			const share = 0.63 + 0.37 * Math.sin(bay + index * 3)
			bed.leaves(spot(x, own.height * share, own.radius - 0.091), 2.69, 2.52, {
				angle: own.angle,
				bend: 0.1,
				kind: KIND.rose,
				pigment: [1.14, 1.3, 1.39]
			})
			if (index === 0) {
				bed.leaves(spot(x + 0.74, own.height + 0.51, own.radius - 0.34), 2.58, 2.13, {
					angle: own.angle,
					bend: 0.12,
					kind: KIND.rose,
					pigment: CREAM
				})
			}
		})
		forRange(0, 10, row => {
			const low = (row * Math.PI) / 10
			const high = (Number.increment(row) * Math.PI) / 10
			const inset = 0.074 + 0.04 * Math.sin(bay * 3 + row)
			const u = (row % 5) / 5
			if (!((row === 3 && bay === 1) || (row === 6 && bay === 2))) {
				bed.face([bow(high, from, -inset), bow(high, to, -inset), bow(low, to, -inset), bow(low, from, -inset)], {
					kind: KIND.roseGlass,
					panel: panel(0.018, 0.83 - (u + 0.2) * 0.79, 0.991, 0.83 - u * 0.79),
					pigment: scaled(CREAM, 0.94 + 0.06 * Math.cos(bay * 2 - row))
				})
			}
			if (row % 3 === 0) {
				bed.plank(bow(low, from), bow(low, to), {height: 0.13, kind: KIND.plain, pigment: RED_IRON, width: 0.097})
			}
		})
	})
	forRange(0, Number.increment(own.bays * 2), index => {
		const along = -width * 0.5 + 2.1 * index + 0.085 * Math.sin(index * 2.4)
		const thick = index % 2 === 0 ? 0.153 : 0.085
		const rib = {height: thick, kind: KIND.plain, pigment: RED_IRON, width: thick}
		bed.plank(spot(along, 0, own.radius), spot(along, own.height, own.radius), rib)
		forRange(0, 10, row => {
			const low = (row * Math.PI) / 10
			const high = (Number.increment(row) * Math.PI) / 10
			if (index === 3 && row === 3) return
			bed.plank(bow(low, along), bow(high, along), rib)
			if (row <= 2 && index % 2 === 0) {
				bed.plank(bow(low, along + 0.072, 0.063), bow(high, along + 0.072, 0.063), {
					height: 0.026,
					kind: KIND.plain,
					pigment: RED_GLINT,
					width: 0.022
				})
			}
		})
		if (index % 3 === 0) {
			bed.leaves(spot(along, own.height * 0.94, own.radius + 0.02), 1.68, 1.94, {
				angle: own.angle,
				bend: 0.07,
				kind: KIND.rose
			})
		}
	})
	for (const side of [-1, 1]) {
		const end = width * 0.5 * side
		forRange(0, 10, row => {
			const low = (row * Math.PI) / 10
			const high = (Number.increment(row) * Math.PI) / 10
			bed.face(
				[
					bow(low, end),
					bow(high, end),
					spot(end, 0, own.radius * Math.cos(high)),
					spot(end, 0, own.radius * Math.cos(low))
				],
				{
					kind: KIND.roseGlass,
					panel: panel(Number.increment(Math.cos(low)) * 0.49, 0.14, Number.increment(Math.cos(high)) * 0.49, 0.98),
					pigment: CREAM
				}
			)
		})
		bed.leaves(spot(end, 1.78, own.radius * 0.28), 4.47, 3.8, {
			angle: own.angle + (side * Math.PI) / 2,
			bend: 0.087,
			kind: KIND.rose
		})
	}
}

// The cold one, its roof long fallen in.
export function glassHouse(bed: Bed, at: Vec3, own: Vault) {
	const spot = frame(at, own.angle)
	const iron = {kind: KIND.plain, pigment: IRON}
	function bow(turn: number, along: number) {
		return spot(along, own.height + own.radius * Math.sin(turn), own.radius * Math.cos(turn))
	}
	forRange(0, Number.increment(own.bays), bay => {
		const from = BAY * (bay - own.bays / 2)
		const to = from + BAY
		const isBay = bay < own.bays
		bed.plank(spot(from, 0, own.radius), spot(from, own.height, own.radius), {...iron, height: 0.112, width: 0.109})
		if (isBay) {
			bed.face(
				[
					spot(from, own.height, own.radius),
					spot(to, own.height, own.radius),
					spot(to, 0, own.radius),
					spot(from, 0, own.radius)
				],
				{kind: KIND.glass, panel: panel(0.036, 0.265, 0.972, 0.978), pigment: COLD}
			)
			bed.leaves(spot(from + 2.02, 0.37, own.radius + 0.02), 4.4, 2.28, {angle: own.angle, bend: 0.106, kind: KIND.ivy})
		}
		forRange(0, 10, row => {
			const low = (row * Math.PI) / 10
			const high = low + Math.PI / 10
			if (row > 3 && bay > 1 && isBay) return
			bed.plank(bow(low, from), bow(high, from), {...iron, height: 0.163, width: 0.149})
			if (isBay && row % 3 === 0) {
				bed.plank(bow(low, from), bow(low, to), {...iron, height: 0.1, width: 0.114})
			}
			if (isBay && row < 2) {
				bed.face([bow(high, from), bow(high, to), bow(low, to), bow(low, from)], {
					kind: KIND.glass,
					panel: panel(0.038, bay % 2 === 0 ? 0.03 : 0.13, 0.71, 0.312)
				})
			}
		})
	})
}

type Wheel = {readonly angle: number; readonly at: Vec3; readonly radius: number}

function bucket(bed: Bed, own: Wheel, index: number) {
	const spot = frame(own.at, own.angle)
	const turn = (TAU * index) / 36
	const from = spot((own.radius + 0.32) * Math.cos(turn), (own.radius + 0.32) * Math.sin(turn), -1.27)
	const to = spot((own.radius + 0.32) * Math.cos(turn), (own.radius + 0.32) * Math.sin(turn), 1.27)
	bed.plank(from, to, {height: 0.65, kind: KIND.moss, pigment: [0.89, 0.83, 0.76], width: 1.35})
	const middle = spot((own.radius + 0.89) * Math.cos(turn), (own.radius + 0.89) * Math.sin(turn), 0)
	bed.box(middle, [1.11, 0.22, 2.52], {angle: own.angle, pigment: CREAM, top: KIND.water})
	for (const side of [-0.61, 0.61]) {
		bed.box(add(middle, [side * Math.cos(own.angle), 0.12, -side * Math.sin(own.angle)]), [0.137, 0.56, 2.56], {
			angle: own.angle,
			kind: KIND.pale,
			pigment: CREAM
		})
	}
	for (const side of [-1.23, 1.23]) {
		bed.box(add(middle, [side * Math.sin(own.angle), 0.12, side * Math.cos(own.angle)]), [1.25, 0.56, 0.14], {
			angle: own.angle
		})
	}
	bed.plank(add(from, UP, 0.27), add(to, UP, 0.27), {
		height: 0.05,
		kind: KIND.plain,
		pigment: hex(0xff_ef_cd),
		width: 0.07
	})
	if (index >= 11 && index < 20) bed.runner(add(to, UP, 0.29), 1.07, 2.6 + bed.dice.roll() * 3, own.angle)
}
// The water wheel: two rims, every second bucket still there, and the water running from the low ones.
export function wheel(bed: Bed, at: Vec3, radius: number, angle: number) {
	const spot = frame(at, angle)
	function rim(turn: number, reach: number, z: number) {
		return spot(reach * Math.cos(turn), reach * Math.sin(turn), z)
	}

	for (const side of [-1, 1]) {
		forRange(0, 36, index => {
			const from = (TAU * index) / 36
			const to = from + TAU / 36
			bed.plank(rim(from, radius, side), rim(to, radius, side), {
				height: 0.605,
				kind: KIND.moss,
				pigment: [0.71, 0.69, 0.66],
				width: 0.48
			})
			bed.plank(rim(from, radius + 0.25, side + 0.16), rim(to, radius + 0.25, side + 0.16), {
				height: 0.067,
				kind: KIND.plain,
				pigment: hex(0xff_ec_d4),
				width: 0.064
			})
			if (index % 3 === 0) bed.plank(spot(0, 0, side), rim(from, radius, side), SPOKE)
			if (side > 0 && index % 2 === 0 && index < 23) bucket(bed, {angle, at, radius}, index)
		})
	}
	bed.drum(spot(0, 0, -2.5), spot(0, 0, 2.67), {end: 0.87, kind: KIND.timber, pigment: COLD, radius: 0.847, sides: 18})
	for (const side of [-1, 1]) {
		bed.box(spot(0, -4.41, side * 2.52), [2.21, 10, 1.64], {angle})
		bed.box(spot(0, 0.31, side * 2.52), [2.36, 0.71, 1.87], {angle, kind: KIND.pale, pigment: CREAM})
	}
	bed.box(spot(0, -12, 0), [17, 19.1, 6.41], {angle})
	forRange(-3, 4, index => {
		bed.runner(spot(index * 2.33, -2.37, 3.37), 2.3, 5, angle)
	})
}
