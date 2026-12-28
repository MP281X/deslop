// Points and directions of what stands still.
import type {Vec3} from '#rules/math.ts'

export function minus(a: Vec3, b: Vec3): Vec3 {
	return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

export function dot(a: Vec3, b: Vec3) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

export function cross(a: Vec3, b: Vec3): Vec3 {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

export function apart(a: Vec3, b: Vec3) {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function scaled(a: Vec3, by: number): Vec3 {
	return [a[0] * by, a[1] * by, a[2] * by]
}

export function moved(a: Vec3, way: Vec3, by: number): Vec3 {
	return [a[0] + way[0] * by, a[1] + way[1] * by, a[2] + way[2] * by]
}

export function towards(a: Vec3, b: Vec3, share: number): Vec3 {
	return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share]
}

export function unit(a: Vec3): Vec3 {
	const long = Math.hypot(...a)
	return long === 0 ? a : [a[0] / long, a[1] / long, a[2] / long]
}

export function part(a: Vec3, b: Vec3, nth: number, count: number): Vec3 {
	return [
		a[0] + ((b[0] - a[0]) * nth) / count,
		a[1] + ((b[1] - a[1]) * nth) / count,
		a[2] + ((b[2] - a[2]) * nth) / count
	]
}
