// Deterministic Voronoi climate cells, geological strata and exact value noise shared by server, phone and worker.
import {Number, Schema} from 'effect'

import {exactAtan2, exactHypot} from './exact.ts'
import {clamp, forRange, lerp} from './math.ts'

// 38 m Voronoi climate cell size balances biome variety with clear landmark framing.
const CELL_SIZE = 38
// Hexagonal column density in Basalt Sea Sanctum (~3.7 m column spacing).
const HEX_SCALE = 0.27
const SQRT3 = 1.7320508075688772
// 2^32 modulus for pure-arithmetic cross-platform 32-bit hashing.
const TWO32 = 4_294_967_296

export const BiomeSchema = Schema.Literals(['basalt', 'ember', 'hub', 'lagoon', 'ochre'])
export type BiomeId = typeof BiomeSchema.Type
export const Biome = {
	Basalt: BiomeSchema.make('basalt'),
	Ember: BiomeSchema.make('ember'),
	Hub: BiomeSchema.make('hub'),
	Lagoon: BiomeSchema.make('lagoon'),
	Ochre: BiomeSchema.make('ochre')
} as const

function u32Mod(value: number) {
	const mod = value % TWO32
	return mod < 0 ? mod + TWO32 : mod
}

// Pure arithmetic 32-bit hash (no bitwise operators): bit-identical across Node, Safari, Chrome and workers.
export function hash2i(ix: number, iz: number, seed: number) {
	const a = u32Mod(Math.imul(ix, 374_761_393) + Math.imul(iz, 668_265_263) + Math.imul(seed, 1_442_695_041))
	const b = u32Mod(Math.imul(a + Math.floor(a / 8192), 1_274_126_177))
	return u32Mod(b + Math.floor(b / 65_536)) / TWO32
}

function quintic(t: number) {
	return t * t * t * (t * (t * 6 - 15) + 10)
}

export function noise2(x: number, z: number, seed: number) {
	const ix = Math.floor(x)
	const iz = Math.floor(z)
	const fx = quintic(x - ix)
	const fz = quintic(z - iz)
	const a = hash2i(ix, iz, seed)
	const b = hash2i(Number.increment(ix), iz, seed)
	const c = hash2i(ix, Number.increment(iz), seed)
	const d = hash2i(Number.increment(ix), Number.increment(iz), seed)
	return Number.decrement(lerp(lerp(a, b, fx), lerp(c, d, fx), fz) * 2)
}

export function fbm2(x: number, z: number, seed: number, octaves = 4) {
	const state = {amp: 0.5, freq: 1, norm: 0, sum: 0}
	forRange(0, octaves, n => {
		state.sum += noise2(x * state.freq, z * state.freq, seed + n * 101) * state.amp
		state.norm += state.amp
		state.freq *= 2.03
		state.amp *= 0.5
	})
	return state.norm > 0 ? state.sum / state.norm : 0
}

export function ridge2(x: number, z: number, seed: number) {
	const n = 1 - Math.abs(noise2(x, z, seed))
	return n * n
}

// Terraced geological strata: converts a continuous elevation into stepped rock benches with crisp risers.
export function terrace(height: number, step: number, sharpness: number) {
	const scaled = height / step
	const base = Math.floor(scaled)
	const flat = clamp((scaled - base - (1 - sharpness)) / sharpness)
	return (base + flat * flat * (3 - 2 * flat)) * step
}

// Which biome a Voronoi cell centre belongs to: central Hub plus four cardinal radial wings.
function sectorBiome(cx: number, cz: number) {
	if (exactHypot(cx, cz) < 44) return Biome.Hub
	const deg = (exactAtan2(cz, cx) * 180) / Math.PI
	if (Number.between(deg, {maximum: 45, minimum: -45})) return Biome.Lagoon
	if (Number.between(deg, {maximum: 135, minimum: 45})) return Biome.Ochre
	if (Number.between(deg, {maximum: -45, minimum: -135})) return Biome.Basalt
	return Biome.Ember
}

type ClimateSample = {
	readonly blend: number
	readonly cellId: number
	readonly edgeDist: number
	readonly primary: BiomeId
	readonly secondary: BiomeId
	readonly wBasalt: number
	readonly wEmber: number
	readonly wHub: number
	readonly wLagoon: number
	readonly wOchre: number
}

// Voronoi climate lookup: evaluates the 3x3 neighbourhood of 38 m climate cells around (x, z).
export function sampleClimate(x: number, z: number) {
	const gx = Math.floor(x / CELL_SIZE)
	const gz = Math.floor(z / CELL_SIZE)
	const best: {b1: BiomeId; b2: BiomeId; d1: number; d2: number; id1: number} = {
		b1: Biome.Hub,
		b2: Biome.Hub,
		d1: 1e9,
		d2: 1e9,
		id1: 0
	}
	forRange(-1, 2, dj => {
		forRange(-1, 2, di => {
			const ix = gx + di
			const iz = gz + dj
			const cx = (ix + 0.5 + (hash2i(ix, iz, 17) - 0.5) * 0.68) * CELL_SIZE
			const cz = (iz + 0.5 + (hash2i(ix, iz, 53) - 0.5) * 0.68) * CELL_SIZE
			const d = exactHypot(x - cx, z - cz)
			const biome = sectorBiome(cx, cz)
			if (d < best.d1) {
				best.d2 = best.d1
				best.b2 = best.b1
				best.d1 = d
				best.b1 = biome
				best.id1 = (ix + 512) * 1024 + iz + 512
			} else if (d < best.d2) {
				best.d2 = d
				best.b2 = biome
			}
		})
	})
	const edgeDist = best.d2 - best.d1
	const blend = best.b1 === best.b2 ? 0 : 0.5 * (1 - clamp(edgeDist / 18))
	const r = exactHypot(x, z)
	const hubMask = 1 - clamp((r - 28) / 28)
	const wingMask = 1 - hubMask
	const ang =
		exactAtan2(z, x) +
		(noise2(x * 0.018, z * 0.018, 91) * 0.14 + (best.b1 === Biome.Hub ? 0 : 0.05)) * clamp((r - 36) / 60)
	function cone(target: number) {
		const raw = Math.abs(ang - target)
		const diff = raw > Math.PI ? 2 * Math.PI - raw : raw
		return clamp(1 - diff / (Math.PI * 0.42)) ** 2
	}
	const rawLagoon = cone(0) + (best.b1 === Biome.Lagoon ? 0.35 : 0)
	const rawOchre = cone(Math.PI * 0.5) + (best.b1 === Biome.Ochre ? 0.35 : 0)
	const rawEmber = cone(Math.PI) + (best.b1 === Biome.Ember ? 0.35 : 0)
	const rawBasalt = cone(-Math.PI * 0.5) + (best.b1 === Biome.Basalt ? 0.35 : 0)
	const total = rawLagoon + rawOchre + rawEmber + rawBasalt
	const inv = total > 1e-6 ? wingMask / total : 0
	return {
		blend,
		cellId: best.id1,
		edgeDist,
		primary: best.b1,
		secondary: best.b2,
		wBasalt: rawBasalt * inv,
		wEmber: rawEmber * inv,
		wHub: hubMask,
		wLagoon: rawLagoon * inv,
		wOchre: rawOchre * inv
	} satisfies ClimateSample
}

type HexCell = {readonly cx: number; readonly cz: number; readonly dist: number; readonly id: number}

// Deterministic hexagonal lattice used for Basalt Sea Sanctum's stepped basalt columns.
export function sampleHexColumn(x: number, z: number) {
	const sx = x * HEX_SCALE
	const sz = z * HEX_SCALE
	const q = (2 / 3) * sx
	const r = (-1 / 3) * sx + (SQRT3 / 3) * sz
	const rq = Number.round(q, 0)
	const rr = Number.round(r, 0)
	const rs = Number.round(-q - r, 0)
	const dq = Math.abs(rq - q)
	const dr = Math.abs(rr - r)
	const ds = Math.abs(rs + q + r)
	const hq = dq > dr && dq > ds ? -rr - rs : rq
	const hr = dr > ds && !(dq > dr && dq > ds) ? -rq - rs : rr
	const cx = (1.5 * hq) / HEX_SCALE
	const cz = (SQRT3 * (hr + hq * 0.5)) / HEX_SCALE
	return {cx, cz, dist: exactHypot(x - cx, z - cz) * HEX_SCALE, id: (hq + 2048) * 4096 + hr + 2048} satisfies HexCell
}
