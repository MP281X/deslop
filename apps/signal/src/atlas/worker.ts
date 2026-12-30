import {Array, Cause, Deferred, Effect, Layer, Stream, pipe, Number, Predicate} from 'effect'

import {REACH} from './trail.ts'
import type {Request} from './trail.ts'

import {readLagoon} from '#rules/lagoon.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {FIELD, scatter} from '#rules/watershed.ts'

function crown(g: OffscreenCanvasRenderingContext2D, kind: string) {
	g.moveTo(-1, 0.1)
	if (kind === 'pine') {
		g.lineTo(-0.49, -0.79)
		g.lineTo(-0.8, -0.68)
		g.lineTo(0.07, -2.13)
		g.lineTo(0.72, -0.72)
		g.lineTo(0.46, -0.83)
	} else {
		g.quadraticCurveTo(-1.38, -0.84, -0.69, -1.01)
		g.bezierCurveTo(-0.66, -1.97, 0.58, -1.8, 0.66, -1.13)
		g.quadraticCurveTo(1.34, -0.89, 0.98, 0.04)
	}
	g.lineTo(1, 0.09)
	g.quadraticCurveTo(0.2, 0.39, -1, 0.1)
}

const paint = Effect.fnUntraced(function* (world: Effect.Success<ReturnType<typeof readLagoon>>, request: Request) {
	const size = FIELD * request.scale
	const page = new OffscreenCanvas(size, size)
	const wash = new OffscreenCanvas(size, size)
	const g = page.getContext('2d')
	const mask = wash.getContext('2d')
	if (Predicate.isNull(g) || Predicate.isNull(mask)) return yield* Effect.die('No canvas to paint the map on')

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
				const high = smooth(h + puddle * 4, 24, 59)
				const ridge = Math.abs(h - Number.round(h / 3, 0) * 3 + tooth * nib * 0.56)
				const line = smooth(ridge, nib * 1.37, 0) * smooth(slope, 0.02, 0.13)
				const hatch = smooth(Math.sin(x * 6 - z * 4 + tide) + grit, 0.64, 1) * smooth(dx + dz, -0.17, -0.74)
				const shade = clamp((dx + dz) * 39, -43, 26) + stain - (62 + pressure * 62) * line - 88 * shore - 47 * hatch
				pixels.data[index] = lerp(234 - 91 * grove, 212, high) + shade
				pixels.data[Number.increment(index)] = lerp(208 - 45 * grove, 200, high) + shade
				pixels.data[index + 2] = lerp(150 - 38 * grove, 191, high) + shade * 0.79
			}
			pixels.data[index + 3] = 255
		})
	)
	g.putImageData(pixels, 0, 0)
	g.save()
	g.setTransform(request.scale, 0, 0, request.scale, -left * request.scale, -top * request.scale)

	g.strokeStyle = '#49372a'
	g.lineWidth = 0.21
	Array.forEach(world.land.near(left + FIELD / 2, top + FIELD / 2, FIELD / 2 + 3), solid => {
		if (solid.name === 'pine' || solid.name === 'oak' || solid.name === 'orchard' || solid.name === 'birch') {
			const x: number = solid.centre.x
			const z: number = solid.centre.z
			const r = 0.8 + solid.radius
			const pine = solid.name === 'pine'
			g.save()
			g.translate(x, z)
			g.scale(r, r)
			g.fillStyle = pine ? '#36626066' : '#65813866'
			g.beginPath()
			g.ellipse(-0.2, -0.42, 1.46, 1.09, 0.41, 0, Math.PI * 2)
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Offscreen canvas path fill.
			g.fill()
			g.beginPath()
			crown(g, solid.name)
			g.fillStyle = pine ? '#345550a8' : '#637b41a6'
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Offscreen canvas path fill.
			g.fill()
			g.moveTo(0, 0.69)
			g.lineTo(0.06, -0.97)
			g.lineTo(0.02, -0.42)
			g.lineTo(-0.49, -0.82)
			g.strokeStyle = '#392d26d9'
			g.lineWidth = 0.16
			g.stroke()
			g.restore()
			return
		}
		if (solid.name === 'anchor') {
			g.save()
			g.beginPath()
			g.arc(solid.centre.x, solid.centre.z, 0.72, 0, Math.PI * 2)
			g.lineWidth = 0.49
			g.stroke()
			g.strokeStyle = '#eb6434'
			g.lineWidth = 0.24
			g.stroke()
			g.restore()
			return
		}
		const bridge = solid.name === 'causeway'
		if (
			!bridge &&
			!Array.contains(['ruin', 'column', 'rail', 'stele', 'tower', 'chalet', 'abbey', 'pier', 'arcade'], solid.name)
		) {
			return
		}
		g.save()
		g.translate(solid.centre.x, solid.centre.z)
		g.rotate(Math.atan2(solid.axes[0].z, solid.axes[0].x))
		const a = larger(bridge ? 0.13 : 0.36, solid.half.x)
		const b = larger(0.4, solid.half.z)
		g.fillStyle = bridge ? '#d2a56d' : '#785243'
		g.fillRect(-a, -b, a * 2, b * 2)
		g.lineWidth = bridge ? 0.087 : 0.23
		g.strokeRect(-a, -b, a * 2, b * 2)
		if (!bridge && solid.name !== 'rail') {
			g.fillStyle = '#f8e3b1'
			g.fillRect(-a, -b, a * 2, smaller(0.4, b))
		}
		g.restore()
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
	const tile = page.transferToImageBitmap()
	postMessage(tile, {transfer: [tile]})
})

// The parcel is the original GLB backing the live terrain. Decode it once;
// only ever queue one visible page, so a pan can supersede the rest.
// oxlint-disable-next-line repository/no-import-side-effects -- Worker entry point.
pipe(
	Layer.effectDiscard(
		// The atlas hears an error, and makes another worker.
		Effect.tapCause(
			Effect.gen(function* () {
				const messages = Stream.fromEventListener<MessageEvent<ArrayBuffer | Request>>(self, 'message')

				const ready = yield* Deferred.make<Effect.Success<ReturnType<typeof readLagoon>>>()
				yield* Stream.runForEach(messages, event => {
					const packet: ArrayBuffer | Request = event.data
					return packet instanceof ArrayBuffer
						? Effect.flatMap(readLagoon(packet), land => Deferred.succeed(ready, land))
						: Effect.flatMap(Deferred.await(ready), land => paint(land, packet))
				})
			}),
			cause => Effect.sync(() => reportError(Cause.squash(cause)))
		)
	),
	Layer.launch,
	Effect.runFork
)
