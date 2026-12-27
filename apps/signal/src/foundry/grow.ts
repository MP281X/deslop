import {Array, Tuple, Function, MutableList, Number, Predicate, pipe} from 'effect'

import {Mason} from './mesh.ts'
import type {Batch} from './mesh.ts'

import type {Survey} from '#places/basin.ts'
import type {Plot, plots} from '#places/plots.ts'
import {cell, field, random} from '#places/relief.ts'
import type {Station, Link} from '#places/roads.ts'
import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

function beside(p: Station, t: number, h = 0) {
	return [p.x + p.u * t, p.y + h, p.z + p.v * t] satisfies Vec3
}

export class City {
	private readonly basin: Survey
	private readonly town: ReturnType<typeof plots>
	private readonly send: (chunk: Batch) => void
	private readonly R
	private readonly tau = Math.PI * 2
	private readonly noise
	private readonly mesh = new Mason()
	private readonly rock
	private readonly grass
	private readonly ink = 0x24_20_33
	private readonly gold = 0xd3_8b_4e
	private readonly brass = 0x80_60_58
	private readonly wall
	private readonly tile
	private readonly sun = 0xff_bc_53
	private readonly portals = Array.empty<Station>()
	private readonly crossings: Int32Array
	constructor(b: Survey, town: ReturnType<typeof plots>, send: (chunk: Batch) => void) {
		this.basin = b
		this.town = town
		this.send = send
		this.R = random(this.basin.seed)
		this.noise = field(this.basin.seed)
		this.rock = [0x55_46_55, 0x53_53_77, 0x36_55_68][this.basin.type] ?? 0
		this.grass = [0x93_50_39, 0x72_85_60, 0x45_76_79][this.basin.type] ?? 0
		this.wall = [0x77_60_61, 0xcb_a5_90, 0xab_b7_bb][this.basin.type] ?? 0
		this.tile = [0x39_42_52, 0x30_52_61, 0x99_47_35][this.basin.type] ?? 0
		this.crossings = Int32Array.from(this.basin.H, Function.constant(-2))
	}
	private land(x: number, z: number) {
		return this.basin.H[cell(x, z)] ?? 0
	}
	private room(x: number, z: number) {
		return this.town.room[cell(x, z)] ?? 0
	}
	private pick(a: number[]) {
		return a[Math.floor(this.R() * a.length)] ?? 0
	}
	private point(...values: [readonly number[], number, number, number, number]) {
		const [p, c, m, u, b] = values
		this.mesh.point(p, c, m, [u, b])
	}
	private quad(
		...values: [readonly number[], readonly number[], readonly number[], readonly number[], number, number]
	) {
		const [a, b, c, d, col, m] = values
		const k = this.mesh.length / 9
		this.point(a, col, m, 0, 0)
		this.point(b, col, m, 1, 0)
		this.point(c, col, m, 1, 1)
		this.point(d, col, m, 0, 1)
		this.mesh.faces(k, Number.increment(k), k + 2, k, k + 2, k + 3)
	}
	private flush(x: number, z: number, radius: number, options: {far: boolean}) {
		this.send(this.mesh.batch(x, z, radius, options))
	}
	private beam(...values: [readonly number[], readonly number[], number, number, number, number]) {
		const [a, b, w, c, h, m] = values
		const x = (b[0] ?? 0) - (a[0] ?? 0)
		const z = (b[2] ?? 0) - (a[2] ?? 0)
		const y = (b[1] ?? 0) - (a[1] ?? 0)
		const l = Number.max(0.0001, Math.hypot(x, z))
		const L = Math.hypot(x, y, z)
		const slanted = x !== 0 || z !== 0
		const u = slanted ? z / l : 1
		const t = -x / l
		function corners(p: readonly number[]) {
			function corner(r: number, side: number) {
				const f = side * h * 0.5
				return [
					(p[0] ?? 0) + u * r * w * 0.5 + (slanted ? (-x * y) / l / L : 0) * f,
					(p[1] ?? 0) + (slanted ? l / L : 0) * f,
					(p[2] ?? 0) + t * r * w * 0.5 + (slanted ? (-z * y) / l / L : 1) * f
				]
			}
			return Tuple.make(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1))
		}
		const q = corners(a)
		const r = corners(b)
		forRange(0, 4, i => {
			const j = Number.increment(i) % 4
			this.quad(q[i] ?? a, q[j] ?? a, r[j] ?? b, r[i] ?? b, c, m)
		})
		this.quad(q[0], q[1], q[2], q[3], c, m)
		this.quad(r[0], r[1], r[2], r[3], c, m)
	}
	private post(...values: [number, number, number, number, number, number, number, number]) {
		const [x, y, z, w, h, c, d, m] = values
		this.beam([x, y, z], [x, y + h, z], w, c, d, m)
	}
	private lathe(
		...values: [number, number, number, number, number, number, [number, number][], number, number, number, number]
	) {
		const [x, y, z, r, h, c, rows, n, m, rough, lean] = values
		const angles: [number, number][] = Array.makeBy(n, i => [(i * this.tau) / n, 1 + (this.R() - 0.5) * rough])

		const ring = {before: Array.empty<number[]>()}
		for (const ringPoint of rows) {
			const next = Array.map(angles, pair => {
				const [t, f] = pair
				return [
					x + Math.cos(t) * r * ringPoint[1] * f + lean * ringPoint[0],
					y + h * ringPoint[0] + rough * r * (this.R() - 0.5) * 0.24,
					z + Math.sin(t) * r * ringPoint[1] * f
				]
			})
			const prev = ring.before
			if (Array.isArrayNonEmpty(prev)) {
				forRange(0, n, i => {
					const j = Number.increment(i) % n
					this.quad(prev[i] ?? [0, 0, 0], prev[j] ?? [0, 0, 0], next[j] ?? [0, 0, 0], next[i] ?? [0, 0, 0], c, m)
				})
			}
			ring.before = next
		}
	}
	private wheel(x: number, y: number, z: number, r: number) {
		Array.forEach(
			[
				[r, 0.45, this.ink],
				[r * 0.89, 0.13, this.gold],
				[r * 0.28, 0.37, this.brass]
			] as const,
			pair => {
				function p(a: number, d = 0) {
					return [x + Math.cos(a) * pair[0], y + Math.sin(a) * pair[0], z + d]
				}

				forRange(0, 32, i => {
					const a = (i * this.tau) / 32
					this.beam(p(a), p(a + this.tau / 32), pair[1], pair[2], pair[1], 0)
					if (i % 4 === 0 && pair[0] === r) {
						this.beam([x, y, z], p(a), 0.25, this.brass, 0.25, 0)
						this.beam(p(a, -0.88), p(a, 0.88), 0.49, this.ink, 0.49, 0)
					}
				})
			}
		)
		this.post(x, y - 0.7, z, 1.4, 1.4, this.ink, 3, 0)
	}
	private house(...values: [number, number, number, number, number, number]) {
		const [x, y, z, side, r, h] = values
		const floors = Math.floor(h / 3)
		const face = x - side * r
		const C = this.pick([this.wall, this.brass, this.rock, this.tile])
		const burnt = this.R() < 0.28
		for (const t of [-1, 1]) {
			const X = face - side * 0.37
			this.post(X, y - 4, z + t * r, 0.52, h + 4.4, this.ink, 0.52, 0)
			forRange(0, Number.increment(h / 3), storey => {
				const Y = y + storey * 3
				this.post(X, Y, z + t * r, 0.61, 0.41, this.gold, 0.61, 0)
				this.beam([X, Y, z + t * (r - 0.1)], [X, Y + 1.6, z + t * (r - 1.6)], 0.2, this.ink, 0.2, 0)
			})
		}
		for (const i of [-1, 1]) {
			this.post(x + i * r * 0.81, y - 6, z + r + 0.22, 0.36, h + 6.6, this.ink, 0.47, 0)
			this.beam([x + i * r * 0.81, y + h, z + r + 0.22], [x, y + h + 2.7, z + 0.84 * r], 0.38, this.ink, 0.38, 0)
		}
		forRange(0, 3, j => {
			this.post(
				x,
				y + h + j * 0.23,
				z,
				2 * r + 0.42 + j * 0.41,
				0.18,
				j === 1 ? this.brass : this.ink,
				2 * r + 0.42 + j * 0.41,
				0
			)
		})
		this.post(face - side * 1.7, y - 0.54, z, 4.2, 0.53, this.rock, 2 * r, 0)
		if (this.basin.type === 0) {
			forRange(-1, Number.increment(1), i => {
				const X = face - side * 0.56
				const Z = z + i * 2.35
				const Y = y + 1.55
				this.post(X, Y - 1.57, Z, 0.17, 1.81, this.ink, 1.76, 0)
				function p(a: number) {
					return [X, Y + 0.9 * Math.sin(a), Z + 0.9 * Math.cos(a)]
				}
				forRange(0, 12, j => {
					this.beam(p((j * Math.PI) / 12), p((Number.increment(j) * Math.PI) / 12), 0.31, this.brass, 0.3, 0)
				})
				if (i === 0 || burnt) return
				this.post(X - side * 0.13, y, Z, 0.14, 1.47, this.sun, 1.36, 5)
				forRange(-2, Number.increment(2), b => {
					this.post(X - side * 0.23, y, Z + 0.26 * b, 0.08, 1.55, this.ink, 0.08, 0)
				})
				MutableList.appendAll(this.mesh.fx, [
					[X - side * 0.48, y + 0.17, Z, 1.57, 2.4, 0, 0.96, 2],
					[X - side * 0.67, y + 0.07, Z, 6, 5, 3, 0.97, 2]
				])
			})
		}

		this.post(x, y - 38, z, 2 * r, h + 38, C, 2 * r, 0)
		forRange(0, Number.increment(floors), j => {
			const Y = y + j * 3
			this.post(x, Y - 0.24, z, r * 2 + 0.44, 0.32, this.ink, r * 2 + 0.44, 0)
			forRange(-1, Number.increment(1), i => {
				const Z = z + i * r * 0.62
				this.post(face - side * 0.1, Y, Z, 0.22, 2.9, this.brass, 0.22, 0)
				if (j >= floors) return
				const glass = burnt ? 0 : 4

				this.post(x + i * r * 0.62, Y + 0.45, z - r - 0.05, 1.1, 1.71, this.ink, 0.18, 0)
				this.post(
					x + i * r * 0.62,
					Y + 0.62,
					z - r - 0.16,
					0.72,
					1.32,
					!burnt && this.R() < 0.49 ? this.sun : this.tile,
					0.06,
					glass
				)
				this.post(face - side * 0.14, Y + 0.39, Z, 0.24, 1.71, this.ink, 1.14, 0)
				this.post(
					face - side * 0.28,
					Y + 0.66,
					Z,
					0.05,
					1.28,
					!burnt && this.R() < 0.45 ? this.sun : this.tile,
					0.76,
					glass
				)
				this.post(x + i * r * 0.62, Y + 0.45, z + r + 0.05, 0.92, 1.44, this.ink, 0.18, 0)
				this.post(
					x + i * r * 0.62,
					Y + 0.62,
					z + r + 0.16,
					0.52,
					1.07,
					!burnt && this.R() < 0.56 ? this.sun : this.ink,
					0.06,
					glass
				)
			})
		})
		forRange(0, floors, i => {
			for (const t of [-1, 1]) {
				const X = x + side * (r + 0.09)
				const Y = y + i * 3 + 0.4
				const Z = z + r * t * 0.56
				this.post(X, Y, Z, 0.28, 1.89, this.ink, 1.14, 0)
				this.post(X + side * 0.19, Y + 0.17, Z, 0.14, 1.38, burnt ? this.tile : this.sun, 0.7, burnt ? 0 : 4)
			}
		})
		this.post(face - side * 0.32, y, z, 0.32, 2.42, this.ink, 1.54, 0)
		this.beam([face - side * 1.6, y + 2.42, z], [face - side * 0.23, y + 2.94, z], 2.65, this.tile, 0.15, 0)
		forRange(0, this.basin.type === 1 ? 3 : 1, i => {
			const radius = (r + 1.3) * (1 - i * 0.22)
			this.lathe(
				x,
				y + h + i * 2.7,
				z,
				radius * 1.38,
				3.8,
				this.tile,
				[
					[0, 1],
					[0.12, 0.8],
					[0.49, 0.5],
					[1, 0.09]
				],
				4,
				0,
				0,
				0
			)
		})
		if (this.basin.type === 2) {
			this.lathe(
				x,
				y + h,
				z,
				1.1,
				7,
				this.ink,
				[
					[0, 1],
					[0.7, 0.5],
					[1, 0]
				],
				8,
				0,
				0,
				0
			)
		}
		if (this.basin.type === 0) {
			const H = burnt ? 4 : 5 + this.R() * 16
			forRange(1, Number.increment(4), j => {
				this.lathe(
					x,
					y + h + (H * j) / 5,
					z,
					r * 0.51 - H * j * 0.002,
					0.24,
					this.brass,
					[
						[0, 1],
						[1, 1]
					],
					12,
					0,
					0,
					0
				)
			})

			this.lathe(
				x,
				y + h,
				z,
				r * 0.49,
				H,
				this.ink,
				[
					[0, 1],
					[0.6, 0.68],
					[0.65, 0.79],
					[0.7, 0.67],
					[1, 0.6]
				],
				12,
				0,
				0,
				0
			)
			this.lathe(
				x,
				y + h + H - 0.7,
				z,
				r * 0.37,
				1,
				this.brass,
				[
					[0, 1],
					[0.65, 1],
					[0.65, 0.86],
					[1, 0.86]
				],
				12,
				0,
				0,
				0
			)
			if (!burnt) {
				MutableList.appendAll(this.mesh.fx, [
					[x, y + h + H - 0.7, z, 8, 18, 1, 0.62, 3],
					[x, Number.decrement(y + h + H), z, 4, 5, 0, 0.92, 1]
				])
			}
		}
	}
	private sails(...values: [number, number, number, number, number]) {
		const [x, y, z, height, _side] = values
		const H = height
		this.post(x, y - 17, z, 0.37, H + 17, this.ink, 0.37, 0)
		Array.forEach([0, 1], j => {
			const h = H * (j === 0 ? 0.79 : 0.47)
			const w = H * (j === 0 ? 0.27 : 0.34)
			this.beam([x - w, y + h, z], [x + w, y + h, z], 0.17, this.brass, 0.17, 0)
			function sail(u: number, v: number) {
				return [
					x + w * u * (1 + v * 0.21),
					y + h - H * 0.28 * v + (1 - u * u) * 0.8 * v,
					z + Math.sin(v * Math.PI) * w * 0.41 + v * 1.6
				]
			}
			forRange(0, 12, i => {
				const u = Number.decrement(i / 6)
				forRange(0, 6, k => {
					if (k === 5 && this.R() < 0.15) return
					this.quad(
						sail(u, k / 6),
						sail(u + 1 / 6, k / 6),
						sail(u + 1 / 6, Number.increment(k) / 6),
						sail(u, Number.increment(k) / 6),
						i === 3 || i === 8 ? 0xdb_53_36 : ([0xff_e6_c6, 0xdf_b1_88][j] ?? 0xdf_b1_88),
						0
					)
				})
			})
		})
		for (const t of [-1, 1]) {
			this.beam([x, y + H, z], [x + t * H * 0.37, y - 3, Number.increment(z)], 0.065, this.ink, 0.065, 0)
		}
		function p(u: number, t: number, h: number) {
			return [x + u * 5.7, y + h + 1.5 * u * u, z + t * (1 - u * u) * 2.1]
		}
		forRange(0, 20, i => {
			for (const t of [-1, 1]) {
				const u = Number.decrement(i * 0.1)
				const v = u + 0.1
				this.quad(p(u, t, -0.2), p(v, t, -0.2), p(v, t * 0.54, -4.7), p(u, t * 0.54, -4.7), this.brass, 0)
				this.beam(p(u, t, 0), p(v, t, 0), 0.22, this.ink, 0.22, 0)
				this.quad(p(u, -1, -0.24), p(v, -1, -0.24), p(v, 1, -0.24), p(u, 1, -0.24), this.tile, 0)
			}
		})
	}
	private beacon(x: number, y: number, z: number) {
		const H = 16 + this.R() * 16
		this.lathe(
			x,
			y - 12,
			z,
			5,
			H + 12,
			this.wall,
			[
				[0, 1.2],
				[0.4, 1],
				[0.81, 0.59],
				[0.84, 0.77],
				[0.86, 0.55],
				[1, 0.49]
			],
			16,
			0,
			0,
			0
		)
		forRange(0, 3, j => {
			this.lathe(
				x,
				Number.decrement(y + H) + j * 0.31,
				z,
				3.8,
				0.32,
				j === 1 ? this.brass : this.ink,
				[
					[0, 1],
					[1, 1.1],
					[1, 0]
				],
				16,
				0,
				0,
				0
			)
		})
		this.lathe(
			x,
			y + H,
			z,
			2.38,
			3,
			this.sun,
			[
				[0, 1],
				[1, 1]
			],
			16,
			4,
			0,
			0
		)
		forRange(0, 12, j => {
			const a = (j * this.tau) / 12
			this.post(x + 2.42 * Math.cos(a), y + H, z + 2.42 * Math.sin(a), 0.25, 3, this.ink, 0.25, 0)
		})
		this.lathe(
			x,
			y + H + 3,
			z,
			3.7,
			6,
			this.tile,
			[
				[0, 1],
				[0.15, 0.88],
				[0.46, 0.36],
				[1, 0]
			],
			16,
			0,
			0,
			0
		)
		MutableList.appendAll(this.mesh.fx, [[x, y + H, z, 14, 9, 3, 1, 1]])
	}
	private relief() {
		// Relief and stream beds. Keep the land resident; paint and structures are separate spatial batches.
		const earth = [0x55_45_53, 0x74_85_59, 0x56_79_76][this.basin.type] ?? 0
		const xyz = (i: number, h = this.basin.H[i] ?? 0) =>
			[((i % this.basin.N) - 128) * 4, h, (Math.floor(i / this.basin.N) - 128) * 4] satisfies Vec3

		forRange(0, this.basin.H.length, i => {
			const [x, y, z] = xyz(i)
			const earthTone = this.noise(x, z, 55) > 0.36 ? earth : this.rock
			const moist = (this.basin.wet[i] ?? 0) > 10 || y < 5
			this.point(
				[x, y, z],
				moist ? this.grass : earthTone,
				2,
				Number.min(1, (this.basin.wet[i] ?? 0) / 48),
				this.noise(x, z, 26)
			)
			if (i >= this.basin.N && i % this.basin.N !== 0) {
				this.mesh.faces(
					Number.decrement(i - this.basin.N),
					i - this.basin.N,
					i,
					i,
					Number.decrement(i),
					Number.decrement(i - this.basin.N)
				)
			}
		})
		this.quad([-1400, 0, -1400], [1400, 0, -1400], [1400, 0, 1400], [-1400, 0, 1400], 0x36_75_76, 3)
		forRange(0, this.basin.H.length, i => {
			const k = this.basin.flow[i] ?? 0
			if (
				k < 0 ||
				(this.basin.wet[i] ?? 0) < 18 ||
				(this.basin.H[i] ?? 0) < 0 ||
				(this.basin.clearance[i] ?? 0) < 6 ||
				(this.basin.clearance[k] ?? 0) < 6 ||
				this.water(i) - (this.basin.H[i] ?? 0) > 1.5 ||
				(this.basin.water[k] ?? 0) - (this.basin.H[k] ?? 0) > 1.5
			) {
				return
			}
			const a = xyz(i, this.water(i))

			this.beam(
				a,
				xyz(k, Number.min(this.water(i) - 0.01, this.basin.water[k] ?? 0)),
				Number.min(4.3, 0.16 * Math.sqrt(this.basin.wet[i] ?? 0)),
				0x44_88_94,
				0.13,
				3
			)
		})
		// Distant range continues beyond playable relief.
		forRange(0, 164, i => {
			const t = (this.tau * i) / 164
			const x = Math.cos(t) * 855
			const z = Math.sin(t) * 855
			const h = this.basin.type === 2 ? 78 + this.R() * 171 : 100 + this.R() * 144
			this.lathe(
				x,
				-65,
				z,
				73 + this.R() * 75,
				h,
				this.rock,
				[
					[0, 1.4],
					[0.59, 0.66],
					[0.63, 0.69],
					[0.85, 0.29],
					[1, 0]
				],
				19,
				2,
				0.61,
				60 * this.R() - 30
			)
		})
		this.flush(0, 0, 1700, {far: true})
	}
	private crown(...values: [number, number, number, number, number]) {
		const [x, y, z, r, c] = values
		const n = 10
		const rows = [
			[-0.5, 0.18],
			[-0.2, 0.83],
			[0.07, 1],
			[0.39, 0.7],
			[0.57, 0.14]
		] as const
		const k = this.mesh.length / 9
		forRange(0, rows.length, j => {
			forRange(0, n, i => {
				const [h, w] = rows[j] ?? [0, 0]
				const u = (i * this.tau) / n
				const t = r * w * (0.83 + this.R() * 0.33)
				this.point([x + t * Math.sin(u), y + (h + 0.2 * this.R()) * r, z + t * Math.cos(u)], c, 6, h + 0.5, Math.sin(u))
				if (j > 0) {
					const a = k + j * n + i
					const b = k + j * n + (Number.increment(i) % n)
					this.mesh.faces(a, b, b - n, b - n, a - n, a)
				}
			})
		})
	}
	private grove(...values: [number, number, number, number, boolean, boolean]) {
		const [x, y, z, h, detail, bloom] = values
		const c = bloom
			? this.pick([0xff_95_6c, 0xe9_65_69, 0xb6_3c_62, 0xf7_b5_70])
			: this.pick([0x46_80_76, 0x42_69_53, 0x80_90_47, 0x28_58_68])
		const b = (this.R() - 0.5) * h * 0.33
		this.lathe(
			x,
			y - 2,
			z,
			h * 0.052,
			h,
			this.ink,
			[
				[0, 1.4],
				[0.26, 0.78],
				[0.55, 0.56],
				[1, 0.28]
			],
			7,
			0,
			0.36,
			b
		)
		forRange(0, detail ? 6 : 3, j => {
			const t = j * 2.39 + this.basin.phase
			const dx = Math.cos(t) * h * 0.23
			const dz = Math.sin(t) * h * 0.23
			const u = x + b + dx
			const w = z + dz
			const v = y + h * (0.6 + j * 0.069 + this.R() * 0.15)
			this.beam([x + b * 0.48, y + h * 0.32, z], [u, v, w], h * 0.024, this.ink, h * 0.024, 0)
			this.crown(u, v, w, h * (0.22 + this.R() * 0.16), c)
			if (detail) {
				forRange(0, 4, () => {
					this.crown(
						u + (this.R() - 0.5) * h * 0.49,
						v + this.R() * h * 0.15,
						w + (this.R() - 0.5) * h * 0.47,
						h * 0.135,
						c
					)
				})
			}
		})
	}
	private monument() {
		if (this.basin.type === 0) {
			for (const side of [-1, 1]) {
				const x = this.town.landmark.x + side * 23
				this.lathe(
					x,
					this.town.landmark.y - 60,
					this.town.landmark.z,
					12,
					203,
					this.ink,
					[
						[0, 1.2],
						[0.4, 1],
						[0.58, 0.65],
						[0.63, 0.83],
						[0.82, 0.38],
						[0.94, 0.37],
						[1, 0.23]
					],
					13,
					0,
					0,
					0
				)
				this.beam(
					[x, this.town.landmark.y + 35, this.town.landmark.z],
					[this.town.landmark.x, this.town.landmark.y + 108, this.town.landmark.z],
					5,
					this.brass,
					5,
					0
				)
			}
			for (const z of [this.town.landmark.z - 3, this.town.landmark.z + 3]) {
				this.wheel(this.town.landmark.x, this.town.landmark.y + 112, z, 51)
				forRange(0, 69, i => {
					const a = (this.tau * i) / 69
					this.beam(
						[this.town.landmark.x + Math.cos(a) * 48, this.town.landmark.y + 112 + Math.sin(a) * 48, z],
						[this.town.landmark.x + Math.cos(a) * 54, this.town.landmark.y + 112 + Math.sin(a) * 54, z],
						3.1,
						this.ink,
						3,
						0
					)
					const p = (angle: number) => [
						this.town.landmark.x + Math.cos(angle) * 44,
						this.town.landmark.y + 112 + Math.sin(angle) * 44,
						z
					]

					this.beam(p(a), p(a + this.tau / 69), 1.1, this.sun, 1.1, 5)
				})
				forRange(0, 12, i => {
					const a = (this.tau * i) / 12
					this.beam(
						[this.town.landmark.x, this.town.landmark.y + 112, z],
						[this.town.landmark.x + Math.cos(a) * 50, this.town.landmark.y + 112 + Math.sin(a) * 50, z],
						2.42,
						this.ink,
						2.42,
						0
					)
				})
			}
			this.lathe(
				this.town.landmark.x,
				this.town.landmark.y + 101,
				this.town.landmark.z,
				11,
				22,
				this.sun,
				[
					[0, 0.44],
					[0.28, 1],
					[0.73, 1],
					[1, 0.38]
				],
				24,
				5,
				0,
				0
			)
			this.post(this.town.landmark.x, this.town.landmark.y - 18, this.town.landmark.z, 3.8, 130, this.sun, 4, 5)
			MutableList.appendAll(this.mesh.fx, [
				[this.town.landmark.x, this.town.landmark.y + 80, this.town.landmark.z - 7, 75, 64, 3, 1, 1]
			])
		} else if (this.basin.type === 1) {
			this.grove(this.town.landmark.x, this.town.landmark.y - 13, this.town.landmark.z, 126, true, true)
			forRange(0, 11, i => {
				const a = (this.tau * i) / 11
				const x = this.town.landmark.x + Math.cos(a) * 51
				const z = this.town.landmark.z + Math.sin(a) * 51
				const h = this.town.landmark.y + 92 + this.R() * 27
				this.beam([this.town.landmark.x, this.town.landmark.y + 46, this.town.landmark.z], [x, h, z], 3, this.ink, 3, 0)
				forRange(0, 8, () => {
					this.crown(x + this.R() * 22 - 11, h + this.R() * 13, z + this.R() * 22 - 11, 13 + this.R() * 16, 0xff_93_6f)
				})
				this.post(x, h - 30, z, 0.35, 29, this.gold, 0.35, 0)
				this.post(x, h - 33, z, 2, 4, this.sun, 2, 4)
			})
		} else {
			this.lathe(
				this.town.landmark.x,
				-45,
				this.town.landmark.z,
				16,
				197,
				this.wall,
				[
					[0, 1.5],
					[0.4, 1],
					[0.55, 0.73],
					[0.6, 0.81],
					[0.91, 0.4],
					[0.95, 0.66],
					[1, 0.66]
				],
				28,
				0,
				0,
				0
			)
			forRange(0, 9, i => {
				const a = (this.tau * i) / 9
				this.beam(
					[this.town.landmark.x + Math.cos(a) * 22, 0, this.town.landmark.z + Math.sin(a) * 22],
					[this.town.landmark.x + Math.cos(a) * 7, 146, this.town.landmark.z + Math.sin(a) * 7],
					2,
					this.tile,
					2,
					0
				)
			})
			this.lathe(
				this.town.landmark.x,
				152,
				this.town.landmark.z,
				9,
				14,
				this.sun,
				[
					[0, 1],
					[1, 1]
				],
				18,
				4,
				0,
				0
			)
			this.lathe(
				this.town.landmark.x,
				166,
				this.town.landmark.z,
				15,
				37,
				this.tile,
				[
					[0, 1],
					[0.3, 0.45],
					[1, 0]
				],
				18,
				0,
				0,
				0
			)
			MutableList.appendAll(this.mesh.fx, [[this.town.landmark.x, 125, this.town.landmark.z, 91, 74, 3, 1, 2]])
		}
		this.flush(this.town.landmark.x, this.town.landmark.z, 190, {far: true})
	}
	private forge(x: number, y: number, z: number) {
		this.post(x, y - 49, z, 5, 59, this.ink, 4, 0)
		forRange(0, 4, j => {
			this.post(x, y + 3 * j, z, 5.45, 0.32, this.brass, 4.35, 0)
		})
		for (const side of [-1, 1]) {
			const X = x + side * 2.64
			this.post(X, y - 0.1, z, 0.23, 4, this.sun, 2.1, 5)
			forRange(-2, Number.increment(2), i => {
				this.post(X + side * 0.17, y, z + i * 0.45, 0.09, 4, this.ink, 0.09, 0)
			})
			MutableList.appendAll(this.mesh.fx, [
				[X + side * 0.42, y, z, 3.1, 4, 0, 0.96, 2],
				[X + side * 0.76, Number.decrement(y), z, 10, 9, 3, 1, 3]
			])
		}
	}
	private arch(...values: [Station, number, number, number, boolean]) {
		const [p, w, h, c, burn] = values
		if (Array.some(this.portals, other => Math.hypot(other.x - p.x, other.z - p.z) < 172)) return
		this.portals[this.portals.length] = p
		const r = w + 0.9
		function q(i: number) {
			return beside(p, -Math.cos((i * Math.PI) / 20) * r, h - 2.85 + Math.sin((i * Math.PI) / 20) * 2.65)
		}
		for (const sign of [-1, 1]) {
			const U = p.x + p.u * r * sign
			const V = p.z + p.v * r * sign
			this.post(U, p.y - 60, V, 0.82, 60 + h, c, 0.82, 0)
			this.post(U, p.y + h - 0.55, V, 1.18, 0.54, this.brass, 1.18, 0)
			if (burn && sign === 1) {
				this.post(U, p.y - 11, V, 0.67, 11 + h, this.sun, 0.67, 5)
				MutableList.appendAll(this.mesh.fx, [
					[U, Number.decrement(p.y), V, 3, 6, 0, 1, 1],
					[U, p.y - 0.85, V, 12, 10, 3, 0.94, 2],
					[U, p.y + 3, V, 7, 9, 1, 0.62, 3]
				])
			}
		}
		this.beam(beside(p, Number.decrement(-r), h), beside(p, Number.increment(r), h), 1.2, c, 0.71, 0)
		if (this.basin.type === 1) {
			this.beam(
				beside(p, Number.decrement(-r), h + 1.2),
				beside(p, Number.increment(r), h + 1.2),
				1.41,
				this.ink,
				0.53,
				0
			)
			forRange(-3, Number.increment(3), j => {
				const [x, y, z] = beside(p, (j * w) / 4, h - 0.97)
				this.post(x, y, z, 0.42, 0.76, this.sun, 0.42, 4)
			})
		} else {
			forRange(0, 20, j => {
				this.beam(q(j), q(Number.increment(j)), 0.68, this.brass, 0.58, 0)
			})
		}
	}
	private shed(path: Station[], i: number) {
		const h = 7
		forRange(i, i + 14, j => {
			const a = path[j] ?? path[0]
			const b = path[Number.increment(j)] ?? path[0]
			if (Predicate.isUndefined(a) || Predicate.isUndefined(b)) return
			const w = a.w + 0.86
			if (j === i) this.arch(a, w, h, this.ink, j === i && this.basin.type === 0)
			for (const t of [1, -1]) {
				const x = beside(a, w * t, h)
				const X = beside(b, (b.w + 0.86) * t, h)
				this.quad(x, X, beside(b, 0, h + 2.6), beside(a, 0, h + 2.6), this.tile, 0)
				if (t === 1 || j % 4 === 0) {
					this.quad(beside(a, w * t, -1), beside(b, (b.w + 0.86) * t, -1), X, x, this.rock, 0)
				}
				if (j % 3 === 0) this.beam(x, beside(a, 0, h + 2.6), 0.2, this.ink, 0.2, 0)
			}
		})
	}
	private iron(p: Station, f: (l: number, h: number, b: number) => Vec3) {
		if (p.d === 0) {
			// Hot feed line. Sections have split and are pouring down the retaining wall.
			forRange(0, 5, i => {
				const h = 3.8 - 0.2 * i
				this.beam(f(p.w + 0.62, h, i - 2), f(p.w + 0.62, h - 0.16, Number.decrement(i)), 0.47, this.brass, 0.47, 0)
			})
			this.beam(f(p.w + 0.62, 3.8, -2), f(p.w + 0.62, -3, -2), 0.54, this.ink, 0.54, 0)
			this.beam(f(p.w + 0.62, 2.95, 3), f(p.w + 0.62, -6, 3), 0.43, this.sun, 0.41, 5)
			const [U, Y, V] = f(p.w + 0.46, -1, 3)
			MutableList.appendAll(this.mesh.fx, [
				[U, Y, V, 2.2, 3.3, 0, 0.98, 2],
				[U, Y, V, 9, 7, 3, 1, 1],
				[U, Y + 2, V, 3, 5, 1, 0.48, 5]
			])
		} else if (p.d === 1) {
			forRange(0, 3, j => {
				const h = j * 0.27 + 0.29
				this.beam(f(p.w + 0.45, h, -1.1), f(p.w + 0.45, h, 1.1), 1.24, this.brass, 0.23, 0)
			})
			forRange(0, 9, j => {
				const q = f(p.w + 0.87 - this.R(), 1 + this.R() * 0.16, this.R() * 1.7 - 0.85)
				this.beam(
					q,
					[q[0] + 0.17, q[1] + 0.22, q[2] + 0.19],
					0.24,
					j % 3 === 0 ? this.sun : this.ink,
					0.21,
					j % 3 === 0 ? 5 : 0
				)
			})
			for (const s of [-1, 1]) {
				this.beam(f(p.w + 0.48, -3, s), f(p.w + 0.48, 1.19, s), 0.16, this.ink, 0.16, 0)
			}
		} else {
			this.beam(f(p.w + 0.17, -15, 0), f(p.w + 0.17, 5.3, 0), 0.32, this.ink, 0.32, 0)
			this.beam(f(p.w + 0.17, 5, 0), f(p.w - 1.6, 4.2, 0), 0.18, this.brass, 0.18, 0)
			forRange(0, 6, j => {
				this.beam(
					f(p.w - 1.56, 4.2 - j * 0.24, 0),
					f(p.w - 1.55, 3.95 - j * 0.24, 0),
					j % 2 === 0 ? 0.069 : 0.11,
					this.ink,
					j % 2 === 0 ? 0.069 : 0.11,
					0
				)
			})
		}
	}
	private traces(p: Station, t: number) {
		function f(l: number, h: number, b = 0) {
			return [p.x + p.u * l * t - p.v * b, p.y + h, p.z + p.v * l * t + p.u * b] satisfies Vec3
		}
		const u = p.w - 0.33
		if (this.basin.type === 0) {
			this.iron(p, f)
			return
		}
		if (this.basin.type === 1) {
			if (p.d === 0) {
				// Wind-torn ribbon and bells.
				this.beam(f(u, -1), f(u, 4.6), 0.14, this.ink, 0.14, 0)
				this.beam(f(u, 4.4, -1.5), f(u, 4.4, 1.5), 0.11, this.brass, 0.11, 0)
				forRange(0, 8, j => {
					const b = j * 0.36 - 1.44
					this.quad(
						f(u, 4.36, b),
						f(u, 4.36, b + 0.34),
						f(u + 0.47, 1.8 + this.R(), b + 0.45),
						f(u + 0.51, 1.66 + this.R(), b + 0.13),
						0xbb_34_24,
						0
					)
				})
			} else if (p.d === 1) {
				// Stone wayshrines with broken caps.
				const [U, Y, V] = f(p.w + 0.23, 0)
				this.post(U, Y - 3, V, 0.64, 4, this.rock, 0.64, 0)
				this.post(U, Y + 0.91, V, 0.94, 0.18, this.ink, 0.94, 0)
				this.post(U, Y + 1.09, V, 0.53, 0.42, this.sun, 0.53, 4)
				if (this.R() > 0.32) {
					this.lathe(
						U,
						Y + 1.51,
						V,
						0.8,
						0.71,
						this.ink,
						[
							[0, 1],
							[0.22, 0.71],
							[1, 0.1]
						],
						6,
						0,
						0,
						0
					)
				}
			} else {
				forRange(0, 8, () => {
					const b = this.R() * 3 - 1.5
					this.beam(f(p.w + 0.33, -0.74, b), f(p.w + 0.53, 0.54 + this.R(), b), 0.085, 0xbc_8e_48, 0.085, 0)
				})
				this.beam(f(p.w + 0.41, 0.54, -1.63), f(p.w + 0.41, 0.32, 1.7), 0.12, this.brass, 0.12, 0)
			}
		} else if (p.d === 0) {
			this.beam(f(p.w, -5), f(p.w, 4), 0.16, this.ink, 0.16, 0)
			forRange(0, 5, i => {
				const a = i / 5
				const b = Number.increment(i) / 5
				this.beam(f(p.w, 3.8 - a * 2.7), f(p.w, 3.8 - b * 2.7), 0.2, i % 2 === 0 ? 0xae_39_23 : this.wall, 0.2, 0)
			})
		} else if (p.d === 1) {
			// Hull ribs snagged between the piles.
			forRange(-3, Number.increment(3), i => {
				const U = p.w + 0.3 + i * i * 0.066
				this.beam(
					f(U, -2.6, i * 0.56),
					f(Number.increment(U), 1.44 + 0.25 * this.R(), i * 0.56),
					0.21,
					this.brass,
					0.21,
					0
				)
			})
			this.beam(f(p.w + 0.83, 0.41, -2.5), f(p.w + 1.13, 0.77, 2.36), 0.24, this.ink, 0.24, 0)
		} else {
			// A sagging net, half torn off the frame.
			for (const b of [-2, 2]) {
				this.beam(f(p.w + 0.06, -4, b), f(p.w + 0.06, 2.9, b), 0.21, this.brass, 0.21, 0)
			}
			forRange(0, Number.increment(9), j => {
				const b = (j * 4) / 9 - 2
				this.beam(
					f(p.w + 0.06, 2 + b * b * 0.21, b),
					f(p.w + 0.45, 0.15 + this.R(), b + 0.05),
					0.038,
					this.ink,
					0.038,
					0
				)
			})
			forRange(0, 4, j => {
				this.beam(f(p.w + 0.06, 2.74 - j * 0.4, -2), f(p.w + 0.25, 2 - j * 0.38, 0), 0.044, this.ink, 0.044, 0)
			})
		}
	}
	private platform(path: Station[]) {
		const end = path[42]
		if (Predicate.isUndefined(end)) return
		forRange(12, 42, j => {
			const a = path[j] ?? end
			const b = path[Number.increment(j)] ?? end
			this.quad(beside(a, -a.w), beside(a, a.w), beside(b, b.w), beside(b, -b.w), this.wall, j < 32 ? 8 : 7)
			for (const t of [-1, 1]) {
				const low = j < 32 ? -1 : -44
				this.quad(
					beside(a, t * a.w),
					beside(b, t * b.w),
					beside(b, t * b.w, low),
					beside(a, t * a.w, low),
					this.tile,
					0
				)
				if (j % 3 === 0) this.post(a.x + t * a.u * a.w, a.y - 18, a.z + t * a.v * a.w, 0.3, 18.86, this.brass, 0.3, 0)
				if (j > 32) this.beam(beside(a, t * a.w, 0.84), beside(b, t * b.w, 0.84), 0.12, this.gold, 0.12, 0)
			}
		})
		this.quad(beside(end, -end.w), beside(end, end.w), beside(end, end.w, -44), beside(end, -end.w, -44), this.wall, 0)
		forRange(-3, Number.increment(3), j => {
			const p = beside(end, j * 1.35, -1.89)
			this.post(p[0], p[1], p[2], 0.54, 0.9, this.sun, 0.54, 4)
		})
		this.flush(end.x, end.z, 48, {far: false})
	}

	private booth(p: Plot) {
		const red = this.basin.type === 1 ? 0xc3_38_21 : 0x93_3f_31
		this.post(p.x, p.y - 3, p.z, 1.58, 3.04, this.ink, 1.62, 0)
		if (p.kind === 'brazier') {
			this.lathe(
				p.x,
				p.y,
				p.z,
				0.72,
				1.29,
				this.brass,
				[
					[0, 1],
					[0.14, 0.89],
					[0.24, 0.55],
					[0.75, 0.65],
					[0.9, 1],
					[1, 0.93]
				],
				8,
				0,
				0.03,
				0
			)
			this.post(p.x, Number.increment(p.y), p.z, 0.82, 0.29, this.sun, 0.82, 5)
			for (const t of [-1, 1]) {
				this.beam(
					[p.x - t * 0.4, p.y + 1.12, p.z - 0.3],
					[p.x + t * 0.34, p.y + 1.6, p.z + 0.31],
					0.18,
					this.ink,
					0.19,
					0
				)
			}
			MutableList.appendAll(this.mesh.fx, [
				[p.x, p.y + 1.26, p.z, 1.65, 2.52, 0, 0.96, 2],
				[p.x, p.y + 0.6, p.z, 5.5, 4.6, 3, 0.77, 1],
				[p.x, p.y + 2.7, p.z, 2.06, 5.2, 1, 0.31, 3]
			])
			return
		}
		if (p.kind === 'stall') {
			for (const t of [-1, 1]) {
				this.post(p.x + t * 0.74, p.y, p.z, 0.11, 3.51, this.ink, 0.17, 0)
				this.post(p.x, p.y + 0.76, p.z + t * 0.53, 1.61, 0.12, this.wall, 0.46, 0)
			}
			const shade = p.d === 1 ? red : 0x31_53_5b
			forRange(0, 7, i => {
				const dx = p.x + (i - 3) * 0.31
				const colour = i % 3 === 0 ? 0xc8_98_68 : shade
				this.beam([dx, p.y + 3.5, p.z], [dx, p.y + 2.74, p.z - 1.18], 0.34, colour, 0.08, 0)
				this.beam([dx, p.y + 3.5, p.z], [dx, p.y + 2.96, Number.increment(p.z)], 0.34, colour, 0.08, 0)
				this.post(dx, p.y + 2.38 + this.R() * 0.15, p.z - 1.17, 0.304, 0.38, colour, 0.057, 0)
			})
			this.post(p.x, p.y + 1.97, p.z, 0.34, 0.51, this.sun, 0.32, 4)
			this.post(p.x, p.y + 2.48, p.z, 0.04, 1, this.ink, 0.04, 0)
		} else if (p.kind === 'cart') {
			for (const t of [-1, 1]) {
				this.lathe(
					p.x + t * 0.64,
					p.y + 0.45,
					p.z,
					0.48,
					0.16,
					this.brass,
					[
						[0, 1],
						[1, 1]
					],
					9,
					0,
					0,
					0
				)
				this.post(p.x + t * 0.69, p.y + 0.56, p.z, 0.14, 0.56, this.brass, 1.85, 0)
				this.beam(
					[p.x + t * 0.53, p.y + 0.7, p.z - 0.7],
					[p.x + t * 0.53, p.y + 0.25, p.z + 2.05],
					0.11,
					this.ink,
					0.12,
					0
				)
			}
			this.post(p.x, p.y + 0.416, p.z, 1.46, 0.21, this.wall, 1.8, 0)
		} else {
			this.post(p.x, p.y, p.z, 1.4, 0.78, this.brass, 1.27, 0)
			forRange(0, 4, i => {
				this.post(p.x - 0.54 + i * 0.36, p.y + 0.15, p.z, 0.07, 0.63, this.ink, 1.3, 0)
			})
		}
		forRange(0, 7, i => {
			const q = p.x + this.R() - 0.5
			const r = p.z + this.R() - 0.5
			this.beam(
				[q, p.y + 0.76, r],
				[q + 0.2, p.y + 0.91 + 0.37 * this.R(), r + 0.18],
				0.22,
				i === 2 ? this.sun : this.rock,
				0.34,
				i === 2 ? 4 : 0
			)
		})
	}
	private waymark(p: Station, sign: number) {
		const nose = [p.x - sign * p.v * 0.35, p.y + 0.131, p.z + sign * p.u * 0.35]
		for (const t of [-1, 1]) {
			this.beam(
				[p.x + sign * p.v * 0.46 + p.u * 0.62 * t, p.y + 0.124, p.z - sign * p.u * 0.46 + p.v * 0.62 * t],
				nose,
				0.115,
				this.gold,
				0.064,
				4
			)
		}
	}
	private slope(k: number) {
		return (
			Math.abs((this.basin.H[Number.increment(k)] ?? 0) - (this.basin.H[Number.decrement(k)] ?? 0)) +
			Math.abs((this.basin.H[k + this.basin.N] ?? 0) - (this.basin.H[k - this.basin.N] ?? 0))
		)
	}
	private water(i: number) {
		return this.basin.water[i] ?? 0
	}
	private lot(p: Plot) {
		if (p.kind === 'forge') {
			this.forge(p.x, p.y, p.z)
			if (p.x < 0) this.wheel(p.x, p.y + 5, p.z + 5, 4.7)
		} else if (p.kind === 'tree') {
			this.grove(p.x, p.y, p.z, p.h, true, p.d !== 2)
		} else if (p.kind === 'sail') {
			this.sails(p.x, p.y, p.z, p.h, p.side)
		} else if (p.kind === 'beacon') {
			this.beacon(p.x, p.y, p.z)
		} else {
			this.house(p.x, p.y, p.z, p.side, p.r, p.h)
		}
	}
	private block(tx: number, tz: number) {
		for (const prop of this.town.goods) {
			if (Math.floor(prop.x / 100) === tx && Math.floor(prop.z / 100) === tz) this.booth(prop)
		}
		const lots = Array.filter(this.town.lots, p => Math.floor(p.x / 100) === tx && Math.floor(p.z / 100) === tz)
		for (const p of lots) {
			this.lot(p)
		}
		forRange(0, 58, i => {
			const x = (tx + this.R()) * 100
			const z = (tz + this.R()) * 100
			const y = this.land(x, z)
			const k = cell(x, z)
			const wetness = this.basin.wet[k] ?? 0
			const r = this.room(x, z)
			if (r < 3.7 || y < -0.5) return
			const slope = this.slope(k)
			if (slope > 7 && r > 12 && i % 4 === 0) {
				const size = Number.min(r * 0.62, 6 + this.R() * 14)
				const h = size * (0.4 + this.R() * 0.96)
				this.lathe(
					x,
					y - size * 2,
					z,
					size,
					h + size * 2,
					this.rock,
					[
						[0, 1.26],
						[0.43, 1],
						[0.48, 0.78],
						[0.51, 0.94],
						[0.71, 0.91],
						[0.74, 0.65],
						[0.78, 0.76],
						[0.91, 0.56],
						[1, 0]
					],
					14,
					2,
					0.41,
					(this.R() - 0.5) * size * 0.42
				)
			} else if (((this.basin.type === 1 && this.R() < 0.48) || (wetness > 14 && this.R() < 0.67)) && r > 5) {
				this.grove(
					x,
					Number.decrement(y),
					z,
					5 + this.R() * 8,
					false,
					this.basin.type === 1 && this.noise(x, z, 107) < 0.61
				)
			} else if (slope < 5 && this.basin.type === 1 && i % 6 === 0 && r > 10) {
				forRange(-3, 4, j => {
					this.beam([x - 5, y - 0.4, z + j * 1.35], [x + 5, y - 0.4, z + j * 1.35], 0.91, 0xac_c0_5b, 1.2, 0)
				})
			} else if (r < 15 || wetness > 6) {
				forRange(0, 4, () => {
					const a = x + this.R() * 2
					const b = z + this.R() * 2
					this.lathe(
						a,
						y - 0.77,
						b,
						0.32 + this.R() * 0.77,
						1 + this.R() * 0.9,
						wetness > 7 ? 0x58_73_62 : this.rock,
						[
							[0, 0.96],
							[0.67, 1],
							[1, 0]
						],
						6,
						2,
						0.57,
						0
					)
				})
			}
		})
		if (this.mesh.length >= 9) this.flush(tx * 100 + 50, tz * 100 + 50, 92, {far: false})
	}

	private deck(...values: [Station, Station, number, number, number, number, boolean, boolean, boolean, number]) {
		const [a, b, j, id, n, gap, over, steep, dock, material] = values
		if (!over && id % 5 === 0 && a.d === 0 && gap > 6 && j > 22 && j < n - 22) {
			for (const t of [-1, 1]) {
				const U = a.w + 0.43
				this.quad(
					beside(a, t * U, -0.3),
					beside(b, t * (b.w + 0.43), -0.3),
					beside(b, t * (b.w + 0.43), -gap - 4),
					beside(a, t * U, -gap - 4),
					this.wall,
					0
				)
				this.beam(beside(a, t * U, 0.16), beside(b, t * (b.w + 0.43), 0.16), 0.37, this.tile, 0.42, 0)
				if (j % 3 === 0) {
					this.beam(beside(a, t * U, -0.43), beside(a, t * U, -gap - 3), 0.28, this.ink, 0.28, 0)
				}
			}
		}
		if (steep && !dock) {
			const treads = (id + a.d) % 2 === 0 ? 2 : 3
			const lip = (j + id) % 5 === 0 ? this.brass : this.ink
			forRange(0, treads, f => {
				function p(u: number, t: number, h: number) {
					return [
						a.x + (b.x - a.x) * u + (a.u + (b.u - a.u) * u) * (a.w + u * (b.w - a.w)) * t,
						h,
						a.z + (b.z - a.z) * u + (a.v + (b.v - a.v) * u) * (a.w + u * (b.w - a.w)) * t
					]
				}
				const u = f / treads
				const m = a.y + (b.y - a.y) * u
				const next = Number.increment(f) / treads
				this.quad(p(u, -1, m), p(u, 1, m), p(next, 1, m), p(next, -1, m), this.wall, material)
				this.quad(
					p(next, -1, m),
					p(next, 1, m),
					p(next, 1, m + (b.y - a.y) / treads),
					p(next, -1, m + (b.y - a.y) / treads),
					lip,
					0
				)
			})
		} else {
			this.quad(beside(a, -a.w), beside(a, a.w), beside(b, b.w), beside(b, -b.w), this.wall, material)
		}
	}
	private abutment(...values: [Station, Station, number, Link, number, number, boolean]) {
		const [a, b, j, e, t, gap, over] = values
		this.quad(
			beside(a, a.w * t),
			beside(b, b.w * t),
			beside(b, b.w * t, -0.86),
			beside(a, a.w * t, -0.86),
			this.rock,
			0
		)
		if (!over && !e.high && gap < 6) {
			this.quad(
				beside(a, a.w * t, -0.73),
				beside(b, b.w * t, -0.73),
				beside(b, (b.w + 0.71) * t, -8),
				beside(a, (a.w + 0.71) * t, -8),
				this.basin.type === 1 ? 0x5e_73_3f : this.rock,
				2
			)
		}
		if (!over && gap > 3.1 && j % 9 === 0) {
			const [X, Y, Z] = beside(a, (a.w - 0.4) * t, -0.17)
			this.post(
				X,
				Number.min(Number.decrement(Y), this.land(X, Z) - 4),
				Z,
				0.69,
				Y - Number.min(Number.decrement(Y), this.land(X, Z) - 4),
				this.ink,
				0.69,
				0
			)
			this.beam([X, Y - 3.2, Z], beside(e.path[j - 3] ?? a, t * (a.w - 0.4), -0.49), 0.42, this.brass, 0.42, 0)
		}
	}
	private rail(...values: [Station, Station, number, Link, number, number, number, boolean, boolean]) {
		const [a, b, j, e, t, n, gap, over, dock] = values
		if (j > 19 && j < n - 19 && (dock || e.high || gap > 8) && !over) {
			if (j % 4 === 0) this.beam(beside(a, t * a.w), beside(a, t * a.w, 0.89), 0.19, this.brass, 0.19, 0)
			if (e.high || gap > 15) {
				this.beam(beside(a, t * a.w, 0.7), beside(b, t * b.w, 0.7), 0.12, this.ink, 0.12, 0)
			}
		}
		if (!over && dock && j % 8 === 0) {
			const a0 = beside(a, t * (a.w - 0.24), 0.03)

			this.beam(a0, beside(b, t * (b.w - 0.24), 0.03), 0.12, this.brass, 0.11, 0)
		}
	}
	private trim(...values: [Station, Station, number, Link, number, Station, boolean, boolean, boolean]) {
		const [a, b, j, e, t, mid, steep, dock, over] = values
		if (steep && !dock && !over) {
			this.beam(beside(a, t * (a.w - 0.08), 0.09), beside(b, t * (b.w - 0.08), 0.09), 0.31, this.brass, 0.28, 0)
			if (j % 7 === 0) this.beam(beside(a, t * a.w), beside(a, t * a.w, 0.89), 0.19, this.brass, 0.19, 0)
		}
		if (j % 3 === 0 && a.d === 0 && !over) {
			this.beam(
				beside(a, t * a.w, 0.035),
				beside(e.path[j + 2] ?? mid, (e.path[j + 2] ?? mid).w * t, 0.035),
				0.32,
				this.brass,
				0.17,
				0
			)
		}
		if (j % 2 === 0 && this.R() < 0.52) {
			const p = beside(a, t * (a.w - 0.3 - this.R() * 0.72), 0.024)
			this.quad(
				p,
				[p[0] + 0.17, p[1] + 0.05, p[2]],
				[p[0] + 0.22, p[1] + 0.07, p[2] + 0.23],
				[p[0] - 0.04, p[1], p[2] + 0.12],
				this.basin.type === 1 ? 0xf6_99_81 : this.brass,
				0
			)
		}
	}
	private curb(...values: [Station, number, number, Link, number]) {
		const [a, j, id, e, gap] = values
		if ((j + id * 13) % 31 === 12 && (this.basin.type === 0 || a.d !== 2)) {
			const F = beside(a, (j % 2 === 0 ? -1 : 1) * (a.w + 0.47), -0.24)
			this.post(F[0], F[1] - 13, F[2], 1.2, 14.4, this.ink, 1.2, 0)
			this.post(F[0], F[1] + 1.36, F[2], 1.66, 0.25, this.brass, 1.66, 0)
			MutableList.appendAll(this.mesh.fx, [
				[F[0], F[1] + 1.58, F[2], 2.2, 3, 0, 0.98, 3],
				[F[0], F[1] + 0.6, F[2], 7, 7, 3, 0.85, 1],
				[F[0], F[1] + 2.4, F[2], 3.7, 6, 1, 0.49, 5]
			])
		}
		if ((j + id * 11) % 23 === 2) this.traces(a, Math.sin(j * 0.73) > 0 ? 1 : -1)
		if (this.basin.type === 1 && j % 3 === 0 && !e.high && gap < 4) {
			forRange(0, 5, k => {
				const t = (k % 2 === 0 ? -1 : 1) * (a.w - 0.21 + this.R() * 0.62)
				const u = beside(a, t, -0.81)
				const v = beside(a, t + 0.2, this.R() * 0.81)
				this.quad(u, [u[0] + 0.17, u[1], u[2]], v, [v[0] - 0.04, v[1] - 0.1, v[2]], 0x8e_aa_57, 0)
			})
		}
	}
	private gate(a: Station, id: number) {
		this.arch(
			a,
			a.w,
			7 + 2 * this.R(),
			this.basin.type === 1 ? 0xc3_38_21 : this.ink,
			a.d === 0 && id % 2 === 0 && this.basin.type === 0
		)
	}
	build() {
		this.relief()
		this.monument()
		Array.forEach(this.basin.sites, p => {
			this.lathe(
				p.x,
				p.y - 72,
				p.z,
				14,
				72,
				this.rock,
				[
					[0, 0.85],
					[0.95, 0.88],
					[0.96, 1],
					[1, 1]
				],
				48,
				0,
				0,
				0
			)
			function corner(a: number, r: number) {
				return [p.x + r * Math.cos(a), p.y, p.z + r * Math.sin(a)] satisfies Vec3
			}
			forRange(0, 48, i => {
				const a = (i * this.tau) / 48
				const b = (Number.increment(i) * this.tau) / 48

				this.quad(corner(a, 0), corner(a, 14), corner(b, 14), corner(b, 0), this.rock, 1)
			})
			if (this.basin.type === 0 && p.d === 0) {
				forRange(0, 2, i => {
					const off = (i === 0 ? -1 : 1) * 10
					this.beam([p.x - 23, p.y + 18, p.z + off], [p.x + 23, p.y + 18, p.z + off], 1.2, this.ink, 1.2, 0)
					for (const t of [-1, 1]) {
						this.post(p.x + t * 23, p.y - 34, p.z + off, 1.74, 53, this.ink, 1.74, 0)
					}
					forRange(-4, Number.increment(4), j => {
						this.post(p.x + j * 4, p.y + 12 + this.R() * 3, p.z + off, 0.06, 6, this.brass, 0.06, 0)
					})
				})
			}
			this.flush(p.x, p.z, 72, {far: false})
		})
		Array.forEach(this.basin.links, (e, i) => {
			for (const p of pipe(e.path, Array.drop(16), Array.dropRight(16))) {
				const k = cell(p.x, p.z)
				forRange(-2, Number.increment(2), a => {
					forRange(-2, Number.increment(2), b => {
						const j = k + a + b * this.basin.N
						this.crossings[j] = this.crossings[j] !== -2 && this.crossings[j] !== i ? -1 : i
					})
				})
			}
		})
		Array.forEach(this.basin.links, (e, id) => {
			const n = Number.decrement(e.path.length)
			const mid = e.path[Math.floor(n / 2)]
			if (Predicate.isUndefined(mid)) return
			const hall =
				id % 7 === 1 &&
				!e.high &&
				this.basin.type !== 2 &&
				n > 106 &&
				pipe(
					e.path,
					Array.drop(Math.floor(n * 0.34) - 3),
					Array.take(20),
					Array.every(p => this.crossings[cell(p.x, p.z)] !== -1)
				)
			const start = Math.floor(n * 0.34)
			if (hall) this.shed(e.path, start)
			const toward = (this.basin.costs[e.a] ?? 0) < (this.basin.costs[e.b] ?? 0) ? -1 : 1
			const gateway = this.basin.type !== 2 && id % 3 !== 0 && !hall ? Math.floor(n * 0.61) : -1
			forRange(13, n - 13, j => {
				const a = e.path[j] ?? mid
				const b = e.path[Number.increment(j)] ?? mid

				const gap = a.y - this.land(a.x, a.z)
				const dock = this.basin.type === 2 && (gap > 3 || a.y < 7)
				const over = this.crossings[cell(a.x, a.z)] === -1
				const material = dock ? 7 : ([1, 8, 9][a.d] ?? 1)
				const steep = Math.abs(a.y - b.y) > 0.129 && (id + a.d) % 3 !== 0
				if (j % 18 === 4 || j === 14 || j === n - 14) this.waymark(a, toward)
				this.deck(a, b, j, id, n, gap, over, steep, dock, material)
				for (const t of [-1, 1]) {
					this.abutment(a, b, j, e, t, gap, over)
					this.rail(a, b, j, e, t, n, gap, over, dock)
					this.trim(a, b, j, e, t, mid, steep, dock, over)
				}
				if (over || j < 22 || j > n - 22 || (hall && j >= start - 3 && j < start + 18)) return
				this.curb(a, j, id, e, gap)
				if (j === gateway) this.gate(a, id)
			})
			this.flush(mid.x, mid.z, n * 0.55 + 24, {far: false})
		})
		for (const path of this.basin.roofs) {
			this.platform(path)
		}
		forRange(-5, 5, tz => {
			forRange(-5, 5, tx => {
				this.block(tx, tz)
			})
		})
	}
}
