// Both the sound of the step and the ring under it follow the street's grain.
import {Number} from 'effect'

import {hourOf} from './hour.ts'

import {atNum, lerp, smooth} from '#rules/math.ts'

function tile(value: number) {
	return ((value % 256) + 256) % 256
}

function grain(noise: Uint8Array, x: number, z: number, channel: number) {
	const a = Math.floor(x - 0.5)
	const b = Math.floor(z - 0.5)
	function row(j: number) {
		const index = tile(j) * 1024 + channel
		return lerp(atNum(noise, index + tile(a) * 4), atNum(noise, index + tile(Number.increment(a)) * 4), x - 0.5 - a)
	}
	return lerp(row(b), row(Number.increment(b)), z - 0.5 - b) / 255
}

export function wet(noise: Uint8Array, x: number, z: number, clock: number) {
	return (
		hourOf(clock).rain > 0.4 ||
		grain(noise, x * 1.5 + 31, z * 1.5 + 31, 0) * 0.92 +
			grain(noise, x * 5 + 7, z * 5 + 7, 1) * 0.08 +
			(1 - smooth(Math.hypot(x - 1.7, z - 1.1), 0.2, 2.4)) * 0.2 >
			0.56
	)
}
