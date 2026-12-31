// How loud something is and on which side, from where it is and who listens.
import {clamp, larger, smooth} from '#rules/math.ts'

export type Ear = {ex: number; ey: number; ez: number; rx: number; rz: number}
export type Point = {readonly x: number; readonly y: number; readonly z: number}

export function distance(a: Point, b: Point) {
	return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function sight(ear: Ear, at: Point) {
	const x = at.x - ear.ex
	const z = at.z - ear.ez
	return {ahead: x * ear.rz - z * ear.rx, far: Math.hypot(x, at.y - ear.ey, z), side: x * ear.rx + z * ear.rz}
}

// What happens at once.
export function placed(ear: Ear, at: Point) {
	const seen = sight(ear, at)
	return {
		gain: clamp(1 / (1 + larger(0, seen.far - 2.4) * 0.13), 0.22, 1),
		pan: clamp(seen.side / larger(1.8, seen.far * 0.72), -0.85, 0.85)
	}
}

// A blow that is on its way stays loud from afar, and from outside the picture it is plainly on one side.
export function coming(ear: Ear, at: Point) {
	const seen = sight(ear, at)
	const place = placed(ear, at)
	const plain = seen.side < 0 ? -larger(-place.pan, 0.7) : larger(place.pan, 0.7)
	return {gain: larger(0.8, place.gain), pan: seen.ahead < Math.abs(seen.side) * 1.1 ? plain : place.pan}
}

// The land, silent beyond a radius.
export function direction(ear: Ear, at: Point, radius: number) {
	const seen = sight(ear, at)
	return {gain: 1 - smooth(seen.far, 2, radius), pan: clamp(seen.side / larger(2, seen.far), -0.91, 0.91)}
}
