// How a gait changes with speed.
import {lerp} from './math.ts'

const SPEEDS = [0.4, 1.2, 2.2, 3.2, 4.5, 6.6] as const

export type Curve = readonly [number, number, number, number, number, number]

export function bySpeed(speed: number, curve: Curve) {
	const [a, b, c, d, e, f] = SPEEDS
	if (speed <= a) return curve[0]
	if (speed < b) return lerp(curve[0], curve[1], (speed - a) / (b - a))
	if (speed < c) return lerp(curve[1], curve[2], (speed - b) / (c - b))
	if (speed < d) return lerp(curve[2], curve[3], (speed - c) / (d - c))
	if (speed < e) return lerp(curve[3], curve[4], (speed - d) / (e - d))
	return speed < f ? lerp(curve[4], curve[5], (speed - e) / (f - e)) : curve[5]
}
