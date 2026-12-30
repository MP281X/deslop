import {Array, Deferred, Effect, Layer, Stream, pipe, Number, Predicate} from 'effect'

import {REACH} from './trail.ts'
import type {Request} from './trail.ts'

import {readLagoon} from '#rules/lagoon.ts'
import {clamp, forRange, larger, lerp, smaller, smooth} from '#rules/math.ts'
import {FIELD, scatter} from '#rules/watershed.ts'

function paint(world: Effect.Success<ReturnType<typeof readLagoon>>, request: Request) {
	const size = FIELD * request.scale
	const page = new OffscreenCanvas(size, size)
	const wash = new OffscreenCanvas(size, size)
	const g = page.getContext('2d')
	const mask = wash.getContext('2d')
	if (Predicate.isNull(g) || Predicate.isNull(mask)) return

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
			const stain = grit * 18 + tide * 2 + Math.sin(z * 9 + x * 2 + tide) * 2
			const depth = w - h
			if (depth > 0) {
				const drop =
					Math.abs(world.land.water(x + 0.5, z) - world.land.water(x - 0.5, z)) +
					Math.abs(world.land.water(x, z + 0.5) - world.land.water(x, z - 0.5))
				const spray = world.country.map.read(x, z, 'fall') * smooth(drop, 0.42, 1.3) * (0.86 + grit * 0.28)
				const bank = smooth(depth, 0, 0.65)
				const ripple = stain + 6 * Math.sin(13 * z + tide + x * 0.76)
				pixels.data[index] = lerp(151 - 88 * bank, 249, spray) + ripple
				pixels.data[Number.increment(index)] = lerp(195 - 58 * bank, 247, spray) + ripple
				pixels.data[index + 2] = lerp(173 - 36 * bank, 223, spray) + ripple
			} else {
				const grove = smooth(world.country.map.read(x, z, 'grove') + tide * 0.04, -0.23, 0.56)
				const high = smooth(h, 18, 58)
				const ridge = Math.abs(h - Number.round(h / 3, 0) * 3)
				const line = (1 - smooth(ridge, 0.018, 0.036 + slope * 0.23)) * smooth(slope, 0.02, 0.13)
				const shore = 1 - smooth(-depth, 0.01, 0.09 + slope * 0.18)
				const shade = clamp((dx + dz) * 47, -51, 32) + stain - 51 * line - 62 * shore
				pixels.data[index] = lerp(208 - 72 * grove, 222, high) + shade
				pixels.data[Number.increment(index)] = lerp(194 - 37 * grove, 205, high) + shade
				pixels.data[index + 2] = lerp(137 - 29 * grove, 181, high) + shade * 0.69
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
			g.beginPath()
			g.moveTo(x - r, z + 0.3)
			g.quadraticCurveTo(x - r * 0.6, z - r * 1.6, x + 0.1, z - r * 1.8)
			g.quadraticCurveTo(x + r, z - r * 0.9, x + r, z)
			g.lineTo(x, z + 0.4)
			g.closePath()
			g.fillStyle = solid.name === 'pine' ? '#34555099' : '#537448a6'
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Offscreen canvas path fill.
			g.fill()
			g.strokeStyle = '#35402d88'
			g.stroke()
			g.strokeStyle = '#49372a'
			return
		}
		if (solid.name === 'anchor') {
			g.save()
			g.beginPath()
			g.arc(solid.centre.x, solid.centre.z, 0.72, 0, Math.PI * 2)
			g.lineWidth = 0.49
			g.stroke()
			g.strokeStyle = '#ffcf6e'
			g.lineWidth = 0.24
			g.stroke()
			g.restore()
			return
		}
		const bridge = solid.name === 'causeway'
		if (!bridge && solid.name !== 'ruin' && solid.name !== 'column' && solid.name !== 'rail') return
		g.save()
		g.translate(solid.centre.x, solid.centre.z)
		g.rotate(Math.atan2(solid.axes[0].z, solid.axes[0].x))
		const a = larger(bridge ? 0.13 : 0.36, solid.half.x)
		const b = larger(0.4, solid.half.z)
		g.fillStyle = bridge ? '#c1b499' : '#765848'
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
}

// The parcel is the original GLB backing the live terrain. Decode it once;
// only ever queue one visible page, so a pan can supersede the rest.
// oxlint-disable-next-line repository/no-import-side-effects -- Worker entry point.
pipe(
	Layer.effectDiscard(
		Effect.gen(function* () {
			const messages = Stream.fromEventListener<MessageEvent<ArrayBuffer | Request>>(self, 'message')

			const ready = yield* Deferred.make<Effect.Success<ReturnType<typeof readLagoon>>>()
			yield* Stream.runForEach(messages, event => {
				const packet: ArrayBuffer | Request = event.data
				return packet instanceof ArrayBuffer
					? Effect.flatMap(readLagoon(packet), land => Deferred.succeed(ready, land))
					: Effect.map(Deferred.await(ready), land => {
							paint(land, packet)
						})
			})
		})
	),
	Layer.launch,
	Effect.runFork
)
