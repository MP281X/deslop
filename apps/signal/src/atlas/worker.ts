import {Array, Deferred, Effect, Function, pipe, Number, Predicate} from 'effect'

import {REACH} from './trail.ts'
import type {Request} from './trail.ts'

import {readLagoon} from '#rules/lagoon.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from '#rules/math.ts'
import type {Solid} from '#rules/solid.ts'
import {structureOf} from '#rules/structures.ts'
import type {Structure} from '#rules/structures.ts'
import {FIELD, scatter} from '#rules/watershed.ts'
import {serve} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'

// The parcel first, then its pages.
export type AtlasWork = Work<ArrayBuffer | Request, ImageBitmap>

const ready = Deferred.makeUnsafe<Effect.Success<ReturnType<typeof readLagoon>>>()

// How each kind of structure is drawn on the map.
class Signs {
	private readonly g: OffscreenCanvasRenderingContext2D
	constructor(g: OffscreenCanvasRenderingContext2D) {
		this.g = g
	}

	readonly draw = {
		broadleaf: (solid: Solid) => {
			this.tree(solid, '#65813866', '#637b41a6', () => {
				this.g.quadraticCurveTo(-1.38, -0.84, -0.69, -1.01)
				this.g.bezierCurveTo(-0.66, -1.97, 0.58, -1.8, 0.66, -1.13)
				this.g.quadraticCurveTo(1.34, -0.89, 0.98, 0.04)
			})
		},
		conifer: (solid: Solid) => {
			this.tree(solid, '#36626066', '#345550a8', () => {
				this.g.lineTo(-0.49, -0.79)
				this.g.lineTo(-0.8, -0.68)
				this.g.lineTo(0.07, -2.13)
				this.g.lineTo(0.72, -0.72)
				this.g.lineTo(0.46, -0.83)
			})
		},
		deck: (solid: Solid) => {
			this.footprint(solid, {fill: '#d2a56d', pen: 0.087, thinnest: 0.13})
			this.g.restore()
		},
		fence: (solid: Solid) => {
			this.footprint(solid, {fill: '#785243', pen: 0.23, thinnest: 0.36})
			this.g.restore()
		},
		hold: (solid: Solid) => {
			this.g.save()
			this.g.beginPath()
			this.g.arc(solid.centre.x, solid.centre.z, 0.72, 0, Math.PI * 2)
			this.g.lineWidth = 0.49
			this.g.stroke()
			this.g.strokeStyle = '#eb6434'
			this.g.lineWidth = 0.24
			this.g.stroke()
			this.g.restore()
		},
		none: Function.constVoid,
		// Lit from the north.
		wall: (solid: Solid) => {
			const size = this.footprint(solid, {fill: '#785243', pen: 0.23, thinnest: 0.36})
			this.g.fillStyle = '#f8e3b1'
			this.g.fillRect(-size.a, -size.b, size.a * 2, smaller(0.4, size.b))
			this.g.restore()
		}
	} satisfies Record<Structure['map'], (solid: Solid) => void>

	private tree(solid: Solid, shade: string, leaf: string, crown: () => void) {
		const r = 0.8 + solid.radius
		this.g.save()
		this.g.translate(solid.centre.x, solid.centre.z)
		this.g.scale(r, r)
		this.g.fillStyle = shade
		this.g.beginPath()
		this.g.ellipse(-0.2, -0.42, 1.46, 1.09, 0.41, 0, Math.PI * 2)
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Offscreen canvas path fill.
		this.g.fill()
		this.g.beginPath()
		this.g.moveTo(-1, 0.1)
		crown()
		this.g.lineTo(1, 0.09)
		this.g.quadraticCurveTo(0.2, 0.39, -1, 0.1)
		this.g.fillStyle = leaf
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Offscreen canvas path fill.
		this.g.fill()
		this.g.moveTo(0, 0.69)
		this.g.lineTo(0.06, -0.97)
		this.g.lineTo(0.02, -0.42)
		this.g.lineTo(-0.49, -0.82)
		this.g.strokeStyle = '#392d26d9'
		this.g.lineWidth = 0.16
		this.g.stroke()
		this.g.restore()
	}

	private footprint(solid: Solid, style: {readonly fill: string; readonly pen: number; readonly thinnest: number}) {
		this.g.save()
		this.g.translate(solid.centre.x, solid.centre.z)
		this.g.rotate(Math.atan2(solid.axes[0].z, solid.axes[0].x))
		const a = larger(style.thinnest, solid.half.x)
		const b = larger(0.4, solid.half.z)
		this.g.fillStyle = style.fill
		this.g.fillRect(-a, -b, a * 2, b * 2)
		this.g.lineWidth = style.pen
		this.g.strokeRect(-a, -b, a * 2, b * 2)
		return {a, b}
	}
}

const paint = Effect.fnUntraced(function* (world: Effect.Success<ReturnType<typeof readLagoon>>, request: Request) {
	const size = FIELD * request.scale
	const page = new OffscreenCanvas(size, size)
	const wash = new OffscreenCanvas(size, size)
	const g = page.getContext('2d')
	const mask = wash.getContext('2d')
	if (Predicate.isNull(g) || Predicate.isNull(mask)) return yield* Effect.die('No canvas to paint the map on')

	const colours = world.country.map.biome.map
	const left = request.i * FIELD
	const top = request.j * FIELD
	const pixels = g.createImageData(size, size)
	const mist = mask.createImageData(size, size)
	// Distance at metre knots. Interpolate the union, not the opacity of
	// individual stamps: retracing a path must not harden its edge.
	const stride = Number.increment(FIELD)
	const distances = new Float32Array(stride * stride)
	forRange(0, stride, z =>
		forRange(0, stride, x => {
			const index = x + z * stride
			distances[index] = REACH
			for (const mark of request.marks) {
				const dx = left + x - mark.x
				const dz = top + z - mark.z
				const d = dx * dx + dz * dz
				const near = distances[index] ?? REACH
				if (d < near * near) distances[index] = Math.sqrt(d)
			}
		})
	)
	function knot(n: number, t: number) {
		return lerp(distances[n] ?? REACH, distances[Number.increment(n)] ?? REACH, t)
	}
	forRange(0, size, row =>
		forRange(0, size, col => {
			const u = (col + 0.5) / request.scale
			const v = (row + 0.5) / request.scale
			const x = left + u
			const z = top + v
			const index = (row * size + col) * 4
			const grit = scatter(left * request.scale + col, top * request.scale + row, 27) - 0.5
			const tide = Math.sin(x * 0.49 + z * 0.31) + Math.sin(z * 1.17 - x * 0.24) * 0.63 + Math.sin(z * 3 + x * 2) * 0.27
			const k = Math.floor(u) + Math.floor(v) * stride
			const t = u - Math.floor(u)
			const fog = lerp(knot(k, t), knot(k + stride, t), v - Math.floor(v)) + tide + grit * 0.93
			if (fog >= REACH - 3) return
			mist.data[index + 3] = 255 * smooth(fog, REACH - 3, REACH - 10)
			const h = world.land.ground(x, z)
			const w = world.land.water(x, z)
			const dx = world.land.ground(x + 0.4, z) - world.land.ground(x - 0.4, z)
			const dz = world.land.ground(x, z + 0.4) - world.land.ground(x, z - 0.4)
			const slope = Math.hypot(dx, dz)
			// Pool the pigment along a warped wash edge. Use metres for the
			// blooms and pen pressure so strokes cross page boundaries.
			const puddle = Math.sin(x * 0.18 + tide * 0.48) + Math.cos(z * 0.27 - x * 0.09 + tide * 0.31)
			const tooth = Math.sin(z * 3.7 + x * 2 + tide) + grit
			const bloom = smooth(Math.abs(puddle + tooth * 0.12), 0.21, 0)
			const stain = grit * 15 + tide * 5 + puddle * 8 + tooth * 3 - bloom * 13
			const depth = w - h
			const pressure = smooth(tide + tooth * 0.64, -1.7, 0.9)
			const nib = larger(0.018, slope * (0.075 + 0.19 * pressure) * (6 / request.scale))
			const shore = smooth(Math.abs(depth + tooth * nib * 0.41), nib * 1.65, 0)
			if (depth > 0) {
				const drop =
					Math.abs(world.land.water(x + 0.5, z) - world.land.water(x - 0.5, z)) +
					Math.abs(world.land.water(x, z + 0.5) - world.land.water(x, z - 0.5))
				const spray = world.country.map.read(x, z, 'fall') * smooth(drop, 0.42, 1.3) * (0.86 + grit * 0.28)
				const bank = smooth(depth + 0.07 * tide, 0, 0.8)
				const wave = Math.sin(3 * z + x * 0.76 + tide * 1.6 + puddle * 2)
				const ripple =
					stain +
					smooth(wave + grit * 0.39, 0.67, 1.14) * smooth(puddle + tooth, -0.5, 1.4) * 67 +
					24 * smooth(Math.abs(depth - 0.1 + tooth * 0.03), 0.044, 0) -
					87 * shore
				pixels.data[index] = lerp(194 - 121 * bank, 249, spray) + ripple
				pixels.data[Number.increment(index)] = lerp(215 - 68 * bank, 247, spray) + ripple
				pixels.data[index + 2] = lerp(184 - 31 * bank, 223, spray) + ripple
			} else {
				const grove = smooth(world.country.map.read(x, z, 'grove') + tide * 0.09 + puddle * 0.12, -0.17, 0.52)
				const high = smooth(h + puddle * 4, ...colours.rise)
				const ridge = Math.abs(h - Number.round(h / 3, 0) * 3 + tooth * nib * 0.56)
				const line = smooth(ridge, nib * 1.37, 0) * smooth(slope, 0.02, 0.13)
				const hatch = smooth(Math.sin(x * 6 - z * 4 + tide) + grit, 0.64, 1) * smooth(dx + dz, -0.17, -0.74)
				const shade = clamp((dx + dz) * 39, -43, 26) + stain - (62 + pressure * 62) * line - 88 * shore - 47 * hatch
				for (const channel of [0, 1, 2] as const) {
					const low = lerp(colours.meadow[channel], colours.grove[channel], grove)
					pixels.data[index + channel] = lerp(low, colours.high[channel], high) + shade * (channel === 2 ? 0.79 : 1)
				}
			}
			pixels.data[index + 3] = 255
		})
	)
	g.putImageData(pixels, 0, 0)
	g.save()
	g.setTransform(request.scale, 0, 0, request.scale, -left * request.scale, -top * request.scale)

	g.strokeStyle = '#49372a'
	g.lineWidth = 0.21
	const signs = new Signs(g)
	Array.forEach(world.land.near(left + FIELD / 2, top + FIELD / 2, FIELD / 2 + 3), solid => {
		signs.draw[structureOf(solid).map](solid)
	})
	Array.forEach(world.land.places, place => {
		if (place.name !== 'FALLS') return
		g.fillStyle = '#f8faf0'
		forRange(-2, 3, n => g.fillRect(place.spot.x + n * 0.51, place.spot.z, 0.27, 1.5 + Math.cos(n)))
	})
	g.restore()
	mask.putImageData(mist, 0, 0)
	g.globalCompositeOperation = 'destination-in'
	g.drawImage(wash, 0, 0)
	g.globalCompositeOperation = 'source-over'
	return page.transferToImageBitmap()
})

// The parcel is the original GLB backing the live terrain. Decode it once;
// only ever queue one visible page, so a pan can supersede the rest.
// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<AtlasWork>((packet, answer) =>
	packet instanceof ArrayBuffer
		? Effect.flatMap(readLagoon(packet), land => Deferred.succeed(ready, land))
		: pipe(
				Deferred.await(ready),
				Effect.flatMap(land => paint(land, packet)),
				Effect.map(tile => {
					answer(tile, [tile])
				})
			)
)
