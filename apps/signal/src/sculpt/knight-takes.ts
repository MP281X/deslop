// Reads a recording of a performer: where each joint was, 120 times a second.
import {inflateRawSync} from 'node:zlib'

import {Array, Function, HashMap, Number, Option, String, pipe} from 'effect'

import {blurred} from './knight-lines.ts'
import {distance, scaled} from './vectors.ts'

import {add} from '#hero/frames.ts'
import type {Vec3} from '#rules/math.ts'

// The leg of the knight from hip to ankle, which every performer is scaled to.
const LEG = 0.96
const NOWHERE: Vec3 = [0, 0, 0]
const NOBODY: Track = {places: [], turns: []}
const STILL: Turn = [
	[1, 0, 0],
	[0, 1, 0],
	[0, 0, 1]
]
const DEGREE = Math.PI / 180

// Where the three axes of a joint point.
type Turn = readonly [Vec3, Vec3, Vec3]

type Joint = {
	readonly name: string
	readonly offset: Vec3
	readonly order: readonly string[]
	readonly parent: Option.Option<string>
	// Its first angle in a line of the recording.
	readonly start: number
}

type Track = {readonly places: readonly Vec3[]; readonly turns: readonly Turn[]}

export type Take = {
	readonly ahead: (joint: string) => readonly Vec3[]
	readonly place: (joint: string) => readonly Vec3[]
}

function turned(turn: Turn, by: Vec3) {
	return add(add(scaled(turn[0], by[0]), turn[1], by[1]), turn[2], by[2])
}

function about(axis: string, degrees: number) {
	const cos = Math.cos(degrees * DEGREE)
	const sin = Math.sin(degrees * DEGREE)
	if (axis === 'X') return [STILL[0], [0, cos, sin], [0, -sin, cos]] satisfies Turn
	if (axis === 'Y') return [[cos, 0, -sin], STILL[1], [sin, 0, cos]] satisfies Turn
	return [[cos, sin, 0], [-sin, cos, 0], STILL[2]] satisfies Turn
}

function together(first: Turn, then: Turn) {
	return [turned(first, then[0]), turned(first, then[1]), turned(first, then[2])] satisfies Turn
}

function wordsOf(line: string) {
	return pipe(line, String.trim, String.split(/\s+/u))
}

function numbersOf(words: readonly string[]) {
	return Array.map(words, word => Option.getOrElse(Number.parse(word), Function.constant(0)))
}

function vecOf(list: readonly number[], start = 0) {
	return [list[start] ?? 0, list[Number.increment(start)] ?? 0, list[start + 2] ?? 0] satisfies Vec3
}

// The skeleton a recording begins with.
class Skeleton {
	joints: readonly Joint[] = []
	private angles = 0
	private offset = NOWHERE
	// The joints around the line that is read, the closest one first.
	private open: readonly string[] = []

	read(line: string) {
		const words = wordsOf(line)
		const kind = words[0]
		if (kind === 'ROOT' || kind === 'JOINT' || kind === 'End') this.open = [words[1] ?? '', ...this.open]
		if (kind === '}') this.open = Array.drop(this.open, 1)
		if (kind === 'OFFSET') this.offset = vecOf(numbersOf(words), 1)
		if (kind === 'CHANNELS') this.join(words)
	}

	private join(words: readonly string[]) {
		this.angles += numbersOf(words)[1] ?? 0
		const joint = {
			name: this.open[0] ?? '',
			offset: this.offset,
			order: pipe(words, Array.takeRight(3), Array.map(String.takeLeft(1))),
			parent: Array.get(this.open, 1),
			start: this.angles - 3
		}
		this.joints = [...this.joints, joint]
	}
}

// Where each joint was and how it was turned, row by row, out of its own angles and the joint it hangs from.
class Dance {
	private tracks = HashMap.empty<string, Track>()

	track(joint: string) {
		return pipe(
			this.tracks,
			HashMap.get(joint),
			Option.getOrElse(() => NOBODY)
		)
	}

	add(joint: Joint, rows: readonly (readonly number[])[]) {
		const [first = '', second = '', third = ''] = joint.order
		const own = Array.map(rows, row => {
			const angles = vecOf(row, joint.start)
			return together(together(about(first, angles[0]), about(second, angles[1])), about(third, angles[2]))
		})
		const track = Option.match(joint.parent, {
			onNone: () => ({places: Array.map(rows, row => vecOf(row)), turns: own}) satisfies Track,
			onSome: name => {
				const held = this.track(name)
				return {
					places: Array.map(held.places, (at, row) => add(at, turned(held.turns[row] ?? STILL, joint.offset))),
					turns: Array.map(own, (turn, row) => together(held.turns[row] ?? STILL, turn))
				} satisfies Track
			}
		})
		this.tracks = HashMap.set(this.tracks, joint.name, track)
	}
}

// One axis of a joint, without the tremble of the cameras.
function axisOf(places: readonly Vec3[], axis: number, scale: number) {
	const values = Array.map(places, at => (at[axis] ?? 0) * scale)
	return blurred(values, 1.9)
}

export function takeOf(text: string) {
	const [head, body = ''] = String.split(text, 'MOTION')
	const skeleton = new Skeleton()
	for (const line of String.split(head, '\n')) skeleton.read(line)
	const rows = pipe(
		body,
		String.trim,
		String.split('\n'),
		Array.drop(2),
		Array.map(line => numbersOf(wordsOf(line)))
	)
	const dance = new Dance()
	for (const joint of skeleton.joints) dance.add(joint, rows)
	const knee = dance.track('LeftLeg').places
	const ankle = dance.track('LeftFoot').places
	const legs = Array.map(dance.track('LeftUpLeg').places, (hip, row) => {
		const middle = knee[row] ?? hip
		return distance(hip, middle) + distance(middle, ankle[row] ?? hip)
	})
	const scale = LEG / (Number.sumAll(legs) / legs.length)
	return {
		ahead: joint => Array.map(dance.track(joint).turns, turn => turn[2]),
		place: joint => {
			const places = dance.track(joint).places
			const [x, y, z] = [axisOf(places, 0, scale), axisOf(places, 1, scale), axisOf(places, 2, scale)]
			return Array.map(places, (_at, row) => [x[row] ?? 0, y[row] ?? 0, z[row] ?? 0] satisfies Vec3)
		}
	} satisfies Take
}

// The only file in an archive that holds one.
export function unpacked(archive: ArrayBuffer) {
	const view = new DataView(archive)
	const start = 30 + view.getUint16(26, true) + view.getUint16(28, true)
	return new TextDecoder().decode(inflateRawSync(new Uint8Array(archive, start, view.getUint32(18, true))))
}
