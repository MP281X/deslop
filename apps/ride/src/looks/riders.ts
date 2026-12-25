// The four riders in paint.
import {Array, Option, pipe} from 'effect'

import {Bones, Clay, clayProgram} from './clay.ts'
import type {Program, Stage} from './stage.ts'

import type {Figure} from '#game/figure.ts'
import {colours} from '#rig/colours.ts'
import {RIDER_BONES, RIDER_POSES, riderFrames} from '#rig/poses.ts'
import {at, back, times} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'

const BONES = 20
// By a rider's place: skin, hair, coat, trim, belt, legs, boots, wrap, glove, board, edge, scarf, white, ink, iris, lips.
export const CLOTHES = Array.map(
	[
		// oxlint-disable-next-line @deslop/lint/no-blue -- cloth and hair in a painting, not a colour of the interface
		'#f3a886 #262842 #f3e8d2 #efd9b0 #a2532b #3a3b62 #a3482b #efdfc0 #a3482b #d9a03a #7d3a26 #ee3a2a #fffaf0 #17141f #c9701f #a8443a',
		'#c98660 #f3e2b4 #f4b62e #fff0c8 #5b3a2a #544a43 #5a4236 #f1e4c6 #5a4236 #c3ccd0 #5b6a78 #f08a1d #fffaf0 #17141f #3f8f5a #94402f',
		// oxlint-disable-next-line @deslop/lint/no-blue -- cloth and hair in a painting, not a colour of the interface
		'#8f5a3c #8a3423 #35a897 #e9d08c #d8b45e #ece0c6 #33525a #e9d08c #33525a #a5683c #4a2f22 #1fb7a6 #fffaf0 #17141f #b98a2b #6e2c26',
		'#f0b89a #d8543c #5f7d3a #f1e0b8 #7a4a28 #4a3a34 #8c5a34 #f1e0b8 #8c5a34 #efe3c8 #8a5a3a #f3efe2 #fffaf0 #17141f #5a7a35 #a8443a'
	],
	colours
)

// A bone squeezed along its own y axis, the point `y` up it staying where `keep` has it.
function squeezed(bone: Frame, keep: Frame, y: number, by: number) {
	const [mx, my, mz] = at(keep, 0, y, 0)
	return [
		bone[0],
		bone[1],
		bone[2],
		bone[3] * by,
		bone[4] * by,
		bone[5] * by,
		bone[6],
		bone[7],
		bone[8],
		mx - bone[3] * by * y,
		my - bone[4] * by * y,
		mz - bone[5] * by * y
	] satisfies Frame
}

// One rider's bones, worked out again only when its pose changes.
class Body {
	private readonly bones = new Bones(BONES)
	private readonly rest = Array.map(riderFrames(RIDER_POSES.rest), back)
	private from: readonly Frame[] = []

	private lay(bone: number, frame: Frame) {
		pipe(
			this.rest,
			Array.get(bone),
			Option.map(rest => {
				this.bones.set(bone, times(frame, rest))
			})
		)
	}

	public rows(figure: Figure) {
		if (this.from === figure.frames) return this.bones.rows
		this.from = figure.frames
		Array.forEach(figure.frames, (frame, bone) => {
			this.lay(bone, frame)
		})
		Option.map(
			Option.all({
				head: Array.get(figure.frames, RIDER_BONES.head),
				mouth: Array.get(figure.frames, RIDER_BONES.mouth)
			}),
			face => {
				this.lay(RIDER_BONES.eyes, squeezed(face.head, face.head, 0.118, figure.eyes))
				this.lay(RIDER_BONES.mouth, squeezed(face.mouth, face.head, 0.045, 1))
			}
		)
		return this.bones.rows
	}
}

// A rider's place: its bones, its clothes and what is modelled for it.
type Dressed = {readonly body: Body; readonly clay: readonly Clay[]; readonly clothes: Float32Array}

export class Riders {
	private readonly program: Program
	private readonly dressed: readonly Dressed[]
	private readonly whole = new Bones(1)

	public constructor(stage: Stage) {
		this.program = clayProgram(stage, BONES, '1.0', '2.4')
		this.dressed = Array.map(CLOTHES, (clothes, place) => ({
			body: new Body(),
			clay: pipe(
				['rider', `hair${place}`],
				Array.map(name => stage.mesh('rider', name)),
				Array.getSomes,
				Array.map(mesh => new Clay(stage, this.program, mesh, 0.026))
			),
			clothes
		}))
	}

	private drawOne(figure: Figure, dressed: Dressed, origin: number) {
		const [xx, xy, xz, yx, yy, yz, zx, zy, zz, x, y, z] = figure.matrix
		this.whole.set(0, [xx, xy, xz, yx, yy, yz, zx, zy, zz, x, y, z + origin])
		this.program.fours('B', dressed.body.rows(figure))
		this.program.fours('M', this.whole.rows)
		this.program.threes('pal', dressed.clothes)
		for (const clay of dressed.clay) clay.draw()
	}

	public draw(figures: readonly Figure[], origin: number) {
		this.program.use()
		this.program.one('glow', 0)
		pipe(
			figures,
			Array.zip(this.dressed),
			Array.forEach(pair => {
				this.drawOne(pair[0], pair[1], origin)
			})
		)
	}
}
