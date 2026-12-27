// Points, ways and the turned axes a knight is put together from.
import type {Frame} from './pose.ts'

import type {Vec3} from '#rules/math.ts'

export const NOWHERE: Vec3 = [0, 0, 0]
export const LEFT: Vec3 = [1, 0, 0]
export const UP: Vec3 = [0, 1, 0]
export const AHEAD: Vec3 = [0, 0, 1]

export function add(from: Vec3, way: Vec3, by = 1) {
	return [from[0] + by * way[0], from[1] + by * way[1], from[2] + by * way[2]] satisfies Vec3
}

export function sub(to: Vec3, from: Vec3) {
	return [to[0] - from[0], to[1] - from[1], to[2] - from[2]] satisfies Vec3
}

export function scale(way: Vec3, by: number) {
	return [way[0] * by, way[1] * by, way[2] * by] satisfies Vec3
}

export function dot(one: Vec3, other: Vec3) {
	return one[0] * other[0] + one[1] * other[1] + one[2] * other[2]
}

export function long(way: Vec3) {
	return Math.sqrt(dot(way, way))
}

export function unit(way: Vec3) {
	const size = long(way)
	return scale(way, 1 / (size === 0 ? 1 : size))
}

export function cross(one: Vec3, other: Vec3) {
	return [
		one[1] * other[2] - one[2] * other[1],
		one[2] * other[0] - one[0] * other[2],
		one[0] * other[1] - one[1] * other[0]
	] satisfies Vec3
}

// What is left of a way once its part along an axis is taken out.
export function across(way: Vec3, axis: Vec3) {
	return add(way, axis, -dot(way, axis))
}

export function turnX(angle: number) {
	const cos = Math.cos(angle)
	const sin = Math.sin(angle)
	return [LEFT, [0, cos, sin], [0, -sin, cos], NOWHERE] satisfies Frame
}

export function turnY(angle: number) {
	const cos = Math.cos(angle)
	const sin = Math.sin(angle)
	return [[cos, 0, -sin], UP, [sin, 0, cos], NOWHERE] satisfies Frame
}

export function turnZ(angle: number) {
	const cos = Math.cos(angle)
	const sin = Math.sin(angle)
	return [[cos, sin, 0], [-sin, cos, 0], AHEAD, NOWHERE] satisfies Frame
}

export function placeAt(at: Vec3, turn: Frame) {
	return [turn[0], turn[1], turn[2], at] satisfies Frame
}

// A way, and a point, of a frame's own in the world.
export function wayIn(frame: Frame, way: Vec3) {
	return [
		frame[0][0] * way[0] + way[1] * frame[1][0] + way[2] * frame[2][0],
		frame[0][1] * way[0] + way[1] * frame[1][1] + way[2] * frame[2][1],
		frame[0][2] * way[0] + way[1] * frame[1][2] + way[2] * frame[2][2]
	] satisfies Vec3
}

export function pointIn(frame: Frame, point: Vec3) {
	return add(wayIn(frame, point), frame[3])
}

export function join(outer: Frame, inner: Frame) {
	return [
		wayIn(outer, inner[0]),
		wayIn(outer, inner[1]),
		wayIn(outer, inner[2]),
		pointIn(outer, inner[3])
	] satisfies Frame
}

// Its second axis along a bone, its third as near as can be to `front`.
export function boneAt(at: Vec3, along: Vec3, front: Vec3) {
	const y = unit(along)
	const x = unit(cross(y, front))
	return [x, y, cross(x, y), at] satisfies Frame
}
