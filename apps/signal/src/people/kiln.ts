import {Array, Function, Number, Option, Schema} from 'effect'

import {Garment} from './garment.ts'
import data from './kiln.json' with {type: 'json'}
import {ROW} from './skeleton.ts'

import type {FoeView} from '#rules/body.ts'
import {clamp, lerp} from '#rules/math.ts'

const Face = Schema.Tuple([
	Schema.Int,
	Schema.Int,
	Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite]))
])
export function sew(kind: FoeView['kind']) {
	const faces = kind === 'doorman' ? data.gate : data.faces
	const base = kind === 'doorman' ? 34 : 41
	const garment = new Garment()
	for (const face of Array.filter(faces, Schema.is(Face))) {
		const [bone, color, points] = face
		garment.poly(bone, points, {light: bone === 3 ? 1.2 : 1, tile: base + color})
	}
	return garment.finish()
}

function motion(f: FoeView) {
	if (f.action === 'fall') return data.takes.fall
	if (f.action === 'idle') return data.takes.idle
	if (f.action !== 'warn' && f.action !== 'strike') return data.takes.reel
	if (f.attack === 'redLunge') return data.takes.red
	if (f.attack !== 'overhead') return data.takes.sweep
	return f.hp < 146 ? data.takes.snatch : data.takes.draw
}
function sample(clock: number, f: FoeView, last: number) {
	const p = Option.getOrElse(f.progress, Function.constant(0))
	if (f.action === 'idle') return (clock * 30) % last
	if (f.action === 'warn') return p * 30
	if (f.action === 'strike') return 30 + p * (last - 30)
	if (f.action === 'deflect') return p * 8
	if (f.action === 'stagger') return 8 + p * (last - 8)
	return p * last
}

// Local Blender take frames; contact is NOT keyed to any frame. The clock
// only sets playback speed, contact is evaluated against the final steel.
export class Kiln {
	readonly size = 1
	rows = new Float64Array(ROW)
	reset() {
		this.rows = new Float64Array(ROW)
	}
	pose(clock: number, f: FoeView) {
		const take = motion(f)
		const last = Number.decrement(take.length)
		const frame = clamp(sample(clock, f, last), 0, last)
		const index = Math.floor(frame)
		const a = take[index] ?? []
		const b = take[Number.increment(index)] ?? a
		Array.forEach(a, (value, i) => {
			this.rows[i] = lerp(value, b[i] ?? value, frame - index)
		})
		return this.rows
	}
}
