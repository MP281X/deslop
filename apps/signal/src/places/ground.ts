import {Array, Number, Option, Predicate, Tuple} from 'effect'

import type {Survey} from './basin.ts'
import {plots} from './plots.ts'
import type {Station} from './roads.ts'

import {Ground, STEP_UP} from '#rules/ground.ts'
import type {PackedSlab} from '#rules/ground.ts'
import {clamp, forRange, lerp} from '#rules/math.ts'

export const OUTLET = 40
type Strip = {p: Station; q: Station}

function terrain(b: Survey, x: number, z: number) {
	if (Math.abs(x) >= 511 || Math.abs(z) >= 511) return -Infinity
	const a = x / 4 + 128
	const c = z / 4 + 128
	const i = Math.floor(a)
	const j = Math.floor(c)
	const k = i + j * 257
	const u = a - i
	const v = c - j
	return (
		(b.H[k] ?? 0) * (1 - Number.max(u, v)) +
		(b.H[k + 258] ?? 0) * Number.min(u, v) +
		(b.H[k + (u > v ? 1 : 257)] ?? 0) * Math.abs(u - v)
	)
}

// The outlet is the bridge's only local coordinate system. Vertical offsets keep the same fight rig on any lake level.
export class ValleyGround extends Ground {
	readonly survey: Survey
	readonly town: ReturnType<typeof plots>
	private readonly byCell = Array.makeBy(96 * 96, () => Array.empty<Strip>())
	private get(x: number, z: number) {
		return this.byCell[Math.floor(x / 12) + 48 + 96 * (Math.floor(z / 12) + 48)] ?? []
	}
	private add(path: Station[]) {
		Array.forEach(path, (p, i) => {
			const q = path[Number.increment(i)]
			if (Predicate.isUndefined(q)) return
			const strip = {p, q}
			const r = p.w + 2
			forRange(Math.floor((p.x - r) / 12), Number.increment(Math.floor((p.x + r) / 12)), u => {
				forRange(Math.floor((p.z - r) / 12), Number.increment(Math.floor((p.z + r) / 12)), v => {
					const list = this.get(u * 12, v * 12)
					list[list.length] = strip
				})
			})
		})
	}

	constructor(b: Survey, obstacles: readonly PackedSlab[]) {
		const town = plots(b)
		super(
			[
				...Array.map([...town.lots, ...town.goods, ...town.foundations], p => {
					const width = p.kind === 'tree' ? 1.4 : p.r * 2 + 0.69
					return Tuple.make(
						p.x - b.gate.x,
						p.y + p.h - b.gate.y,
						p.z - b.gate.z + OUTLET,
						width,
						width,
						p.h + 38,
						0,
						0,
						p.kind
					) satisfies PackedSlab
				}),
				...obstacles
			],
			Option.none()
		)
		this.town = town
		this.survey = b
		for (const link of b.links) this.add(link.path)
		for (const path of b.roofs) this.add(path)
	}
	private surface(x: number, y: number, z: number, pad: number) {
		const b = this.survey
		const h = terrain(b, x, z)
		// At an overpass the centre of the lower lane can be closer in plan.
		// Prefer the deck underfoot before comparing lateral distances within that level.
		function rank(lateral: number, level: number) {
			return lateral + (y === Infinity ? 0 : 64 * Number.max(0, Math.abs(y - level - STEP_UP) - 0.08))
		}
		const floor = {closest: Infinity, level: Number.between(h, {maximum: y, minimum: 0}) ? h : -Infinity}
		for (const p of b.sites) {
			if ((x - p.x) ** 2 + (z - p.z) ** 2 <= (14 + pad) ** 2 && p.y <= y) {
				floor.level = p.y
				floor.closest = rank(4, p.y)
			}
		}
		for (const strip of this.get(x, z)) {
			const u = strip.q.x - strip.p.x
			const v = strip.q.z - strip.p.z
			const dx = x - strip.p.x
			const dz = z - strip.p.z
			const f = (dx * u + dz * v) / Number.max(0.0000001, u * u + v * v)
			if (Number.between(f, {maximum: 1.15, minimum: -0.15})) {
				const t = clamp(f)
				const lateral = (dx - t * u) ** 2 + (dz - t * v) ** 2
				const height = lerp(strip.p.y, strip.q.y, t)
				const cost = rank(lateral, height)
				if (
					height <= y &&
					lateral <= (lerp(strip.p.w, strip.q.w, t) + pad) ** 2 &&
					(cost < floor.closest - 0.00001 || (Math.abs(cost - floor.closest) <= 0.00001 && height > floor.level))
				) {
					floor.closest = cost
					floor.level = height
				}
			}
		}
		return floor.level - b.gate.y
	}
	protected paving(x: number, y: number, z: number, pad: number) {
		return this.surface(x + this.survey.gate.x, y + this.survey.gate.y, z + this.survey.gate.z - OUTLET, pad)
	}
	override isInside(x: number, z: number) {
		return this.paving(x, Infinity, z, 0) > -Infinity
	}
	override under(x: number, y: number, z: number, pad = 0) {
		const level = this.paving(x, y, z, pad)
		return {ceiling: Infinity, kind: level > -Infinity ? Option.some('bridge') : Option.none<string>(), level}
	}
}
