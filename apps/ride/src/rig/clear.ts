// What is not cape keeps out of it: how deep a ball stands in it, or behind it, and the short way out.
import {Array, MutableRef, Number, Option, Predicate, pipe} from 'effect'

import {add, cross, dot, len, mix, mul, nearest, sub, unit} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

export type Net = readonly (readonly Vec3[])[]

type Hit = {readonly at: Vec3; readonly column: number; readonly far: number; readonly n: Vec3; readonly row: number}

// `side`: the way past the edge that is his own.
export function clearOf(net: Net, q: Vec3, r: number, side: Vec3) {
	// The nearest point of the cape to the ball.
	const best = MutableRef.make<Option.Option<Hit>>(Option.none())
	const farthest = MutableRef.make(Infinity)
	Array.forEach(net, (line, row) => {
		const under = net[Number.increment(row)]
		if (row === 0 || Predicate.isUndefined(under)) return
		Array.forEach(line, (a, column) => {
			const b = line[Number.increment(column)]
			const c = under[Number.increment(column)]
			const d = under[column]
			if (Predicate.isUndefined(b) || Predicate.isUndefined(c) || Predicate.isUndefined(d)) return
			const away = len(sub(mix(a, c, 0.5), q))
			if (away > 0.4 || away - 0.16 > MutableRef.get(farthest)) return
			for (const t of [
				[a, b, c],
				[a, c, d]
			] as const) {
				const at = nearest(t[0], t[1], t[2], q)
				const far = len(sub(at, q))
				if (far < MutableRef.get(farthest)) {
					MutableRef.set(farthest, far)
					MutableRef.set(best, Option.some({at, column, far, n: unit(cross(sub(t[2], t[0]), sub(t[1], t[0]))), row}))
				}
			}
		})
	})
	return Option.flatMap(MutableRef.get(best), hit => {
		const off = sub(q, hit.at)
		const out = dot(off, hit.n)
		const last = (net[0]?.length ?? 0) - 2
		// Past the rim, or behind the cape.
		if (((hit.column === 0 || hit.column === last) && dot(side, off) > hit.far * 0.72) || (out < 0 && hit.far > 1e-5)) {
			const way = hit.far < 1e-4 ? side : mul(off, 1 / hit.far)
			return hit.far >= r ? Option.none() : Option.some({deep: r - hit.far, way})
		}
		if (out > 0.3) return Option.none()
		const edge = pipe(
			[net[hit.row], net[Number.increment(hit.row)]],
			Array.flatMap(line => [line?.[0] ?? q, line?.[Number.increment(last)] ?? q]),
			Array.reduce(-Infinity, (far: number, p) => Number.max(far, dot(side, sub(p, q))))
		)
		// To the front, or past the side, whichever is nearer.
		if (edge < out) return edge + r > 0 ? Option.some({deep: edge + r, way: side}) : Option.none()
		return Option.some({deep: out + r, way: mul(hit.n, -1)})
	})
}

export function pushed(by: Vec3, way: Vec3, most: number) {
	const sum = add(by, way)
	const l = len(sum)
	return l > most ? mul(sum, most / l) : sum
}
