// Single source of truth for all bridges, viaducts, archways, shrines, basalt columns, lanterns and grapple rings.
// Both 120 Hz physics collision (World) and GPU block rendering (world-builder) derive from these exact descriptors.
import {Array, MutableRef, Number, Option} from 'effect'

import {exactAtan2, exactCos, exactSin} from './exact.ts'
import {clamp, forRange, larger, lerp, smaller} from './math.ts'
import type {Vec3} from './math.ts'
import {makeBox, makePost} from './solid.ts'
import type {Solid} from './solid.ts'
import {HUB_Y, LANDMARKS, WORLD_RINGS, sampleTerrainHeight, zoneContains} from './world-layout.ts'
import type {StretchZone} from './world-layout.ts'

export const Mat = {
	Basalt: 22,
	Brass: 28,
	Cloth: 26,
	Crystal: 20,
	Iron: 26,
	Lantern: 46,
	Moss: 41,
	Ochre: 25,
	Paving: 29,
	RedWood: 26,
	Stone: 22,
	Timber: 0
} as const

export const Mesh = {Box: 0, Cone: 2, Drum: 1, Sphere: 3, Wedge: 4} as const

type BlockPartOptions = {
	readonly colour: Vec3
	readonly kind: number
	readonly mesh: number
	readonly roll?: number
	readonly rule?: number
	readonly sx: number
	readonly sy: number
	readonly sz: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}

type BlockPart = BlockPartOptions & {readonly roll: number; readonly rule: number}

type LampLight = {readonly power: number; readonly x: number; readonly y: number; readonly z: number}

export type WalkDeck = {
	readonly arch: number
	readonly baseY: number
	readonly cos: number
	readonly halfLen: number
	readonly halfW: number
	readonly id: string
	readonly sin: number
	readonly thickness: number
	readonly x: number
	readonly z: number
}

type WorldArchitecture = {
	readonly decks: readonly WalkDeck[]
	readonly lamps: readonly LampLight[]
	readonly parts: readonly BlockPart[]
	readonly solids: readonly Solid[]
}

function makeDeck(options: {
	readonly arch?: number
	readonly halfLen: number
	readonly halfW: number
	readonly id: string
	readonly thickness?: number
	readonly x: number
	readonly y: number
	readonly yaw: number
	readonly z: number
}) {
	return {
		arch: options.arch ?? 0,
		baseY: options.y,
		cos: exactCos(options.yaw),
		halfLen: options.halfLen,
		halfW: options.halfW,
		id: options.id,
		sin: exactSin(options.yaw),
		thickness: options.thickness ?? 1.4,
		x: options.x,
		z: options.z
	} satisfies WalkDeck
}

export function deckOver(deck: WalkDeck, x: number, z: number) {
	const dx = x - deck.x
	const dz = z - deck.z
	return (
		Math.abs(dx * deck.cos + dz * deck.sin) <= deck.halfLen && Math.abs(-dx * deck.sin + dz * deck.cos) <= deck.halfW
	)
}

export function deckTop(deck: WalkDeck, x: number, z: number) {
	if (deck.arch === 0) return deck.baseY
	const u = clamp(Math.abs(((x - deck.x) * deck.cos + (z - deck.z) * deck.sin) / deck.halfLen))
	return deck.baseY + deck.arch * (1 - u * u)
}

class ArchBuilder {
	readonly decks = Array.empty<WalkDeck>()
	readonly lamps = Array.empty<LampLight>()
	readonly parts = Array.empty<BlockPart>()
	readonly solids = Array.empty<Solid>()

	deck(deck: WalkDeck) {
		this.decks[this.decks.length] = deck
		return deck
	}

	lamp(light: LampLight) {
		this.lamps[this.lamps.length] = light
	}

	part(item: BlockPartOptions) {
		this.parts[this.parts.length] = {...item, roll: item.roll ?? 0, rule: item.rule ?? 1}
	}

	box(options: {
		readonly collide?: boolean
		readonly colour: Vec3
		readonly kind: number
		readonly name?: string
		readonly roll?: number
		readonly rule?: number
		readonly stand?: boolean
		readonly sx: number
		readonly sy: number
		readonly sz: number
		readonly x: number
		readonly y: number
		readonly yaw?: number
		readonly z: number
	}) {
		const yaw = options.yaw ?? 0
		this.part({
			colour: options.colour,
			kind: options.kind,
			mesh: Mesh.Box,
			roll: options.roll ?? 0,
			rule: options.rule ?? 1,
			sx: options.sx,
			sy: options.sy,
			sz: options.sz,
			x: options.x,
			y: options.y,
			yaw,
			z: options.z
		})
		if (options.collide === true) {
			this.solids[this.solids.length] = makeBox({
				a: -yaw,
				hx: options.sx * 0.5,
				hz: options.sz * 0.5,
				name: options.name ?? 'wall',
				stand: options.stand ?? false,
				x: options.x,
				y0: options.y - options.sy * 0.5,
				y1: options.y + options.sy * 0.5,
				z: options.z
			})
		}
	}

	post(options: {
		readonly collide?: boolean
		readonly colour: Vec3
		readonly kind: number
		readonly name?: string
		readonly r: number
		readonly sy: number
		readonly x: number
		readonly y: number
		readonly z: number
	}) {
		this.part({
			colour: options.colour,
			kind: options.kind,
			mesh: Mesh.Drum,
			rule: 0,
			sx: options.r * 2,
			sy: options.sy,
			sz: options.r * 2,
			x: options.x,
			y: options.y,
			yaw: 0,
			z: options.z
		})
		if (options.collide === true) {
			this.solids[this.solids.length] = makePost({
				name: options.name ?? 'pillar',
				r: options.r,
				x: options.x,
				y0: options.y - options.sy * 0.5,
				y1: options.y + options.sy * 0.5,
				z: options.z
			})
		}
	}

	lantern(x: number, groundY: number, z: number, power = 1.15) {
		this.box({
			collide: true,
			colour: [0.22, 0.2, 0.24],
			kind: Mat.Stone,
			name: 'lantern',
			sx: 0.48,
			sy: 2.3,
			sz: 0.48,
			x,
			y: groundY + 0.9,
			z
		})
		this.part({
			colour: [1, 0.72, 0.28],
			kind: Mat.Lantern,
			mesh: Mesh.Sphere,
			rule: 0,
			sx: 0.56,
			sy: 0.64,
			sz: 0.56,
			x,
			y: groundY + 2.35,
			yaw: 0,
			z
		})
		this.box({colour: [0.18, 0.16, 0.2], kind: Mat.Stone, sx: 0.78, sy: 0.16, sz: 0.78, x, y: groundY + 2.75, z})
		this.lamp({power, x, y: groundY + 2.5, z})
	}

	archway(options: {
		readonly accent: Vec3
		readonly height: number
		readonly span: number
		readonly stone: Vec3
		readonly x: number
		readonly y: number
		readonly yaw: number
		readonly z: number
	}) {
		const c = exactCos(options.yaw)
		const s = exactSin(options.yaw)
		const half = options.span * 0.5 + 0.85
		for (const side of [-1, 1] as const) {
			const px = options.x + c * side * half
			const pz = options.z + s * side * half
			this.box({
				collide: true,
				colour: options.stone,
				kind: Mat.Stone,
				name: 'arch',
				sx: 1.7,
				sy: options.height + 3,
				sz: 1.9,
				x: px,
				y: options.y + (options.height - 3) * 0.5,
				yaw: options.yaw,
				z: pz
			})
			this.box({
				colour: options.accent,
				kind: Mat.Stone,
				sx: 2.1,
				sy: 0.6,
				sz: 2.3,
				x: px,
				y: options.y + options.height - 0.1,
				yaw: options.yaw,
				z: pz
			})
			this.lantern(
				options.x + c * side * (half + 1.8) - s * 1.4,
				options.y,
				options.z + s * side * (half + 1.8) + c * 1.4,
				1.1
			)
		}
		this.box({
			colour: options.stone,
			kind: Mat.Stone,
			sx: options.span + 3.8,
			sy: 1.25,
			sz: 2.1,
			x: options.x,
			y: options.y + options.height + 0.7,
			yaw: options.yaw,
			z: options.z
		})
		this.box({
			colour: options.accent,
			kind: Mat.Stone,
			sx: 2.4,
			sy: 1.1,
			sz: 1.6,
			x: options.x,
			y: options.y + options.height + 1.7,
			yaw: options.yaw,
			z: options.z
		})
	}
}

function buildSanctuaryHub(b: ArchBuilder) {
	const stone: Vec3 = [0.76, 0.73, 0.68]
	b.archway({accent: [0.32, 0.72, 0.66], height: 7.4, span: 6.6, stone, x: 20, y: HUB_Y, yaw: Math.PI * 0.5, z: 0})
	b.archway({accent: [0.85, 0.44, 0.24], height: 7.4, span: 6.6, stone, x: 0, y: HUB_Y, yaw: 0, z: 20})
	b.archway({accent: [0.88, 0.26, 0.14], height: 7.4, span: 6.6, stone, x: -20, y: HUB_Y, yaw: Math.PI * 0.5, z: 0})
	b.archway({accent: [0.34, 0.37, 0.44], height: 7.4, span: 6.6, stone, x: 0, y: HUB_Y, yaw: 0, z: -20})

	for (const quad of [0, 1, 2, 3] as const) {
		const startA = quad * (Math.PI * 0.5) + 0.32
		const endA = Number.increment(quad) * (Math.PI * 0.5) - 0.32
		forRange(0, 4, step => {
			const a = lerp(startA, endA, (step + 0.5) / 4)
			b.box({
				collide: true,
				colour: [0.7, 0.68, 0.64],
				kind: Mat.Stone,
				name: 'parapet',
				sx: 4.1,
				sy: 2.2,
				sz: 0.75,
				x: exactCos(a) * 21.6,
				y: HUB_Y + 0.1,
				yaw: a + Math.PI * 0.5,
				z: exactSin(a) * 21.6
			})
		})
	}

	b.box({
		colour: [0.78, 0.75, 0.69],
		kind: Mat.Paving,
		rule: 4,
		sx: 12,
		sy: 0.16,
		sz: 12,
		x: 0,
		y: HUB_Y - 0.08,
		yaw: Math.PI * 0.25,
		z: 0
	})
}

function buildLagoonWing(b: ArchBuilder) {
	// Timber Suspension Bridge flush with bridge anchor pads at x = 111 and x = 169 (halfLen = 29).
	const bridge = b.deck(
		makeDeck({arch: 1.1, halfLen: 29, halfW: 2.4, id: 'lagoon-bridge', thickness: 0.6, x: 140, y: 6, yaw: 0, z: 5})
	)

	const segments = 24
	forRange(0, segments, i => {
		const x = lerp(111.5, 168.5, (i + 0.5) / segments)
		const y = deckTop(bridge, x, 5)
		const slope = (-2 * bridge.arch * (x - bridge.x)) / (bridge.halfLen * bridge.halfLen)
		b.box({
			colour: [0.58, 0.39, 0.24],
			kind: Mat.Timber,
			roll: exactAtan2(slope, 1),
			rule: 0,
			sx: 2.38,
			sy: 0.26,
			sz: 4.8,
			x,
			y: y - 0.13,
			z: 5
		})
		if (i % 4 === 0) {
			for (const side of [-1, 1] as const) {
				const pz = 5 + side * 2.45
				b.box({
					collide: true,
					colour: [0.46, 0.3, 0.18],
					kind: Mat.Timber,
					name: 'rail',
					sx: 0.28,
					sy: 1.35,
					sz: 0.28,
					x,
					y: y + 0.52,
					z: pz
				})
				b.box({
					collide: true,
					colour: [0.52, 0.36, 0.22],
					kind: Mat.Timber,
					name: 'rail',
					sx: 9.6,
					sy: 0.18,
					sz: 0.18,
					x: x + 4.6,
					y: y + 0.92,
					z: pz
				})
			}
		}
	})

	for (const bx of [111, 169] as const) {
		for (const side of [-1, 1] as const) {
			b.box({
				collide: true,
				colour: [0.44, 0.29, 0.18],
				kind: Mat.Timber,
				name: 'pillar',
				sx: 0.65,
				sy: 10.5,
				sz: 0.65,
				x: bx,
				y: 5.2,
				z: 5 + side * 2.75
			})
		}
		b.lamp({power: 1, x: bx, y: 9.8, z: 2.25})
		b.lamp({power: 1, x: bx, y: 9.8, z: 7.75})
	}

	const px = 249
	const py = 7
	b.box({
		collide: true,
		colour: [0.8, 0.78, 0.72],
		kind: Mat.Stone,
		name: 'shrine',
		sx: 7.6,
		sy: 3.4,
		sz: 7.6,
		x: px,
		y: py - 1.7,
		z: 0
	})
	for (const side of [-1, 1] as const) {
		b.box({
			collide: true,
			colour: [0.76, 0.74, 0.68],
			kind: Mat.Stone,
			name: 'pillar',
			sx: 1.4,
			sy: 9.2,
			sz: 1.4,
			x: px + 1.4,
			y: py + 4.2,
			z: side * 3.1
		})
	}
	b.box({colour: [0.78, 0.76, 0.7], kind: Mat.Stone, sx: 1.7, sy: 1.1, sz: 8.2, x: px + 1.4, y: py + 9.1, z: 0})
	b.box({
		colour: [0.48, 0.88, 0.94],
		kind: Mat.Crystal,
		roll: Math.PI * 0.25,
		sx: 2.2,
		sy: 3.4,
		sz: 2.2,
		x: px + 1.4,
		y: py + 4.8,
		yaw: Math.PI * 0.25,
		z: 0
	})
	b.lamp({power: 1.45, x: px, y: py + 5.2, z: 0})
}

function buildOchreWing(b: ArchBuilder) {
	const ochre: Vec3 = [0.82, 0.56, 0.36]
	const warmStone: Vec3 = [0.76, 0.49, 0.31]
	b.deck(
		makeDeck({halfLen: 43, halfW: 3.2, id: 'ochre-viaduct', thickness: 1.8, x: 0, y: 14, yaw: Math.PI * 0.5, z: 158.5})
	)
	b.deck(
		makeDeck({halfLen: 7.2, halfW: 6.5, id: 'ochre-bastion', thickness: 1.8, x: 0, y: 14, yaw: Math.PI * 0.5, z: 158.5})
	)

	b.box({colour: ochre, kind: Mat.Ochre, rule: 4, sx: 6.4, sy: 1.3, sz: 86, x: 0, y: 13.35, z: 158.5})
	b.box({colour: ochre, kind: Mat.Ochre, rule: 4, sx: 13, sy: 1.3, sz: 14.4, x: 0, y: 13.35, z: 158.5})

	forRange(0, 6, i => {
		const pz = 122 + i * 14.6
		b.box({
			collide: true,
			colour: warmStone,
			kind: Mat.Ochre,
			name: 'pier',
			sx: 5.8,
			sy: 15.5,
			sz: 3.4,
			x: 0,
			y: 5.4,
			z: pz
		})
		if (Math.abs(pz - 158.5) > 9) {
			for (const side of [-1, 1] as const) {
				b.box({
					collide: true,
					colour: ochre,
					kind: Mat.Ochre,
					name: 'parapet',
					sx: 0.62,
					sy: 1.05,
					sz: 5.6,
					x: side * 3.15,
					y: 14.52,
					z: pz
				})
			}
		}
	})

	// Twin Ochre Amphitheater Gate Monoliths deeply grounded into canyon bedrock (y0 = 0).
	for (const side of [-1, 1] as const) {
		b.box({
			collide: true,
			colour: warmStone,
			kind: Mat.Ochre,
			name: 'monolith',
			sx: 4.8,
			sy: 36,
			sz: 4.8,
			x: side * 12,
			y: 18,
			z: 266
		})
		b.box({colour: [0.88, 0.62, 0.4], kind: Mat.Ochre, sx: 5.8, sy: 1.4, sz: 5.8, x: side * 12, y: 36.2, z: 266})
		b.lantern(side * 9.5, 16, 258, 1.2)
	}
	b.box({colour: ochre, kind: Mat.Ochre, sx: 29, sy: 2.2, sz: 4.2, x: 0, y: 34.4, z: 266})
}

function buildEmberWing(b: ArchBuilder) {
	const darkStone: Vec3 = [0.28, 0.25, 0.3]
	const crimson: Vec3 = [0.78, 0.2, 0.12]
	const wood: Vec3 = [0.34, 0.21, 0.16]

	const bridge = b.deck(
		makeDeck({arch: 0.6, halfLen: 18, halfW: 2.6, id: 'ember-bridge', thickness: 1, x: -115, y: 13.5, yaw: 0, z: -5})
	)
	forRange(0, 14, i => {
		const x = lerp(-132.5, -97.5, (i + 0.5) / 14)
		const y = deckTop(bridge, x, -5)
		const slope = (-2 * bridge.arch * (x - bridge.x)) / (bridge.halfLen * bridge.halfLen)
		b.box({
			colour: wood,
			kind: Mat.Timber,
			roll: exactAtan2(slope, 1),
			sx: 2.52,
			sy: 0.34,
			sz: 5.2,
			x,
			y: y - 0.17,
			z: -5
		})
		if (i % 3 === 0) {
			for (const side of [-1, 1] as const) {
				b.box({
					collide: true,
					colour: crimson,
					kind: Mat.RedWood,
					name: 'rail',
					sx: 0.32,
					sy: 1.4,
					sz: 0.32,
					x,
					y: y + 0.55,
					z: -5 + side * 2.55
				})
			}
		}
	})
	for (const px of [-103, -127] as const) {
		b.box({
			collide: true,
			colour: darkStone,
			kind: Mat.Stone,
			name: 'pier',
			sx: 2.6,
			sy: 12,
			sz: 4.8,
			x: px,
			y: 7.4,
			z: -5
		})
	}

	for (const gate of [
		{x: -58, y: 15.8, z: -2.6},
		{x: -148, y: 14.3, z: -4.6},
		{x: -214, y: 19, z: -1}
	] as const) {
		for (const side of [-1, 1] as const) {
			b.post({
				collide: true,
				colour: crimson,
				kind: Mat.RedWood,
				name: 'pillar',
				r: 0.42,
				sy: 10.5,
				x: gate.x,
				y: gate.y + 3.4,
				z: gate.z + side * 3.8
			})
			b.lantern(gate.x + 1.6, gate.y, gate.z + side * 4.9, 1.25)
		}
		b.box({colour: crimson, kind: Mat.RedWood, sx: 0.72, sy: 0.65, sz: 9.8, x: gate.x, y: gate.y + 8.4, z: gate.z})
		b.box({
			colour: [0.18, 0.14, 0.18],
			kind: Mat.Stone,
			sx: 1.05,
			sy: 0.35,
			sz: 10.8,
			x: gate.x,
			y: gate.y + 8.95,
			z: gate.z
		})
		b.box({colour: crimson, kind: Mat.RedWood, sx: 0.45, sy: 0.42, sz: 8.2, x: gate.x, y: gate.y + 6.9, z: gate.z})
	}

	b.box({
		collide: true,
		colour: darkStone,
		kind: Mat.Stone,
		name: 'shrine',
		sx: 9,
		sy: 6,
		sz: 12,
		x: -249,
		y: 17.8,
		z: 0
	})
	b.post({
		collide: true,
		colour: [0.22, 0.15, 0.14],
		kind: Mat.Timber,
		name: 'trunk',
		r: 2.1,
		sy: 22,
		x: -254,
		y: 25,
		z: 0
	})
	for (const branch of [
		{roll: 0.45, x: -251, y: 34, yaw: 0.4, z: 3.4},
		{roll: -0.45, x: -251, y: 34.5, yaw: -0.4, z: -3.4},
		{roll: 0.38, x: -248, y: 33.5, yaw: 0, z: 0}
	] as const) {
		b.box({
			colour: [0.24, 0.16, 0.14],
			kind: Mat.Timber,
			roll: branch.roll,
			sx: 1.6,
			sy: 9.5,
			sz: 1.6,
			x: branch.x,
			y: branch.y,
			yaw: branch.yaw,
			z: branch.z
		})
	}
	for (const l of [
		[-244, 24.5, -4.5],
		[-244, 24.5, 4.5],
		[-247, 26.2, -7.5],
		[-247, 26.2, 7.5],
		[-242, 26.8, 0]
	] as const) {
		b.part({
			colour: [1, 0.78, 0.3],
			kind: Mat.Lantern,
			mesh: Mesh.Sphere,
			rule: 0,
			sx: 1.15,
			sy: 1.35,
			sz: 1.15,
			x: l[0],
			y: l[1],
			yaw: 0,
			z: l[2]
		})
		b.lamp({power: 1.6, x: l[0], y: l[1], z: l[2]})
	}
}

function buildBasaltWing(b: ArchBuilder) {
	const basalt: Vec3 = [0.27, 0.3, 0.36]
	const stone: Vec3 = [0.44, 0.46, 0.5]
	const moss: Vec3 = [0.34, 0.47, 0.24]

	b.deck(
		makeDeck({halfLen: 33, halfW: 2.9, id: 'basalt-causeway', thickness: 1.6, x: 2, y: 10, yaw: Math.PI * 0.5, z: -155})
	)
	b.box({colour: stone, kind: Mat.Basalt, rule: 4, sx: 5.8, sy: 1.4, sz: 66, x: 2, y: 9.3, z: -155})

	forRange(0, 12, i => {
		const cz = -124 - i * 5.6
		for (const side of [-1, 1] as const) {
			const h = 11.5 + ((i * 7 + (side > 0 ? 3 : 1)) % 5) * 1.4
			b.post({
				collide: true,
				colour: basalt,
				kind: Mat.Basalt,
				name: 'basalt',
				r: 1.25,
				sy: h + 8,
				x: 2 + side * 4.2,
				y: (h - 8) * 0.5,
				z: cz
			})
			const h2 = 6.5 + ((i * 5 + (side > 0 ? 2 : 4)) % 4) * 1.8
			b.post({
				collide: true,
				colour: [0.22, 0.25, 0.31],
				kind: Mat.Basalt,
				name: 'basalt',
				r: 1.55,
				sy: h2 + 8,
				x: 2 + side * 7.6,
				y: (h2 - 8) * 0.5,
				z: cz + side * 1.8
			})
		}
	})

	b.box({
		colour: [0.66, 0.65, 0.61],
		kind: Mat.Paving,
		rule: 4,
		sx: 28,
		sy: 0.16,
		sz: 28,
		x: 0,
		y: 11.42,
		yaw: Math.PI * 0.25,
		z: -268
	})
	for (const side of [-1, 1] as const) {
		b.lantern(side * 8.5, 11.5, -249, 1.3)
		b.lantern(side * 15, 11.5, -262, 1.3)
	}

	const archCenterY = 18.5
	const archRadius = 13.2
	const archZ = -287
	const segments = 15
	forRange(0, segments, i => {
		const a = lerp(-Math.PI * 0.12, Math.PI * 1.12, i / Number.decrement(segments))
		const ax = exactCos(a) * archRadius
		const ay = archCenterY + exactSin(a) * archRadius
		b.box({
			collide: ay < 20,
			colour: i % 3 === 0 ? [0.36, 0.39, 0.45] : stone,
			kind: Mat.Basalt,
			name: 'arch',
			roll: a - Math.PI * 0.5,
			sx: 3.1,
			sy: 3.6,
			sz: 3.2,
			x: ax,
			y: ay,
			z: archZ
		})
		if (ay > 28 && i % 2 === 0) {
			b.box({colour: moss, kind: Mat.Moss, sx: 2.2, sy: 0.7, sz: 2.4, x: ax, y: ay + 1.8, z: archZ})
		}
	})
	for (const side of [-1, 1] as const) {
		b.box({
			collide: true,
			colour: basalt,
			kind: Mat.Basalt,
			name: 'arch',
			sx: 4.4,
			sy: 19,
			sz: 4.4,
			x: side * archRadius,
			y: 8.5,
			z: archZ
		})
	}
}

function steleOffset(index: number) {
	if (index === 1) return {dx: -6, dz: 6.5}
	if (index === 2) return {dx: 6.5, dz: -6}
	if (index === 3) return {dx: 6, dz: 6.5}
	return {dx: 6.5, dz: 6}
}

function buildRingAnchorsAndMarkers(b: ArchBuilder) {
	for (const ring of WORLD_RINGS) {
		const px = ring.at.x - ring.out.x * 0.55
		const pz = ring.at.z - ring.out.z * 0.55
		const top = ring.at.y - 0.15
		const bottom = smaller(sampleTerrainHeight(px, pz) - 2, ring.at.y - 3)
		b.box({
			collide: true,
			colour: [0.34, 0.33, 0.37],
			kind: Mat.Stone,
			name: 'ring-post',
			sx: 0.72,
			sy: larger(1.5, top - bottom),
			sz: 0.72,
			x: px,
			y: (top + bottom) * 0.5,
			z: pz
		})
	}

	for (const landmark of LANDMARKS) {
		if (landmark.index > 0) {
			const offset = steleOffset(landmark.index)
			const sx = landmark.warp.x + offset.dx
			const sz = landmark.warp.z + offset.dz
			const sy = sampleTerrainHeight(sx, sz)
			b.box({
				collide: true,
				colour: [0.14, 0.12, 0.18],
				kind: Mat.Basalt,
				name: 'stele',
				sx: 0.7,
				sy: 3.4,
				sz: 0.32,
				x: sx,
				y: sy + 1.4,
				z: sz
			})
			b.part({
				colour: [0.95, 0.3, 0.14],
				kind: Mat.Lantern,
				mesh: Mesh.Box,
				rule: 0,
				sx: 0.16,
				sy: 1.9,
				sz: 0.36,
				x: sx,
				y: sy + 1.85,
				yaw: 0,
				z: sz
			})
			b.lamp({power: 0.9, x: sx, y: sy + 2.1, z: sz})
		}
	}
}

const CACHED = MutableRef.make(Option.none<WorldArchitecture>())

export function worldArchitecture() {
	return Option.getOrElse(CACHED.current, () => {
		const b = new ArchBuilder()
		buildSanctuaryHub(b)
		buildLagoonWing(b)
		buildOchreWing(b)
		buildEmberWing(b)
		buildBasaltWing(b)
		buildRingAnchorsAndMarkers(b)
		const built: WorldArchitecture = {decks: b.decks, lamps: b.lamps, parts: b.parts, solids: b.solids}
		CACHED.current = Option.some(built)
		return built
	})
}

export function partsForZone(zone: StretchZone) {
	return Array.filter(worldArchitecture().parts, part => zoneContains(zone, part.x, part.z))
}

export function lampsForZone(zone: StretchZone) {
	return Array.filter(worldArchitecture().lamps, lamp => zoneContains(zone, lamp.x, lamp.z))
}

export function ringsForZone(zone: StretchZone) {
	return Array.filter(WORLD_RINGS, ring => zoneContains(zone, ring.at.x, ring.at.z))
}

export function deckHeightAt(x: number, z: number, ceiling: number) {
	const best = {blocked: false, h: -Infinity}
	for (const deck of worldArchitecture().decks) {
		if (!best.blocked && deckOver(deck, x, z)) {
			const top = deckTop(deck, x, z)
			if (top > ceiling && top - deck.thickness < ceiling + 1.75) best.blocked = true
			else if (top <= ceiling && top > best.h) best.h = top
		}
	}
	return best.blocked ? Infinity : best.h
}

export function deckRoofAt(x: number, z: number, y: number) {
	const best = {h: Infinity}
	for (const deck of worldArchitecture().decks) {
		if (deckOver(deck, x, z)) {
			const underside = deckTop(deck, x, z) - deck.thickness
			if (y < underside - 0.1 && underside < best.h) best.h = underside
		}
	}
	return best.h
}
