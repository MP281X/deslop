// The four riders.
import {Array, Number, Predicate, pipe} from 'effect'

import {Bones, Clay, clayProgram} from './clay.ts'
import type {Drawn, Look, Thing} from './look.ts'
import type {Skin} from './skin.ts'
import type {Program, Stage} from './stage.ts'

import type {Camera} from '#game/camera.ts'
import {GROWN} from '#game/figure.ts'
import type {Figure} from '#game/figure.ts'
import {CLOTHES, STONE} from '#rig/colours.ts'
import {RIDER_BONES, RIDER_POSES, riderFrames} from '#rig/poses.ts'
import {at, back, mix} from '#rig/space.ts'
import type {Frame} from '#rig/space.ts'

const BONES = 20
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
		const rest = this.rest[bone]
		if (Predicate.isNotUndefined(rest)) this.bones.join(bone, frame, rest)
	}

	rows(figure: Figure) {
		if (this.from === figure.frames) return this.bones.rows
		this.from = figure.frames
		Array.forEach(figure.frames, (frame, bone) => {
			this.lay(bone, frame)
		})
		const head = figure.frames[RIDER_BONES.head]
		const mouth = figure.frames[RIDER_BONES.mouth]
		if (Predicate.isNotUndefined(head) && Predicate.isNotUndefined(mouth)) {
			this.lay(RIDER_BONES.eyes, squeezed(head, head, 0.118, figure.eyes))
			this.lay(RIDER_BONES.mouth, squeezed(mouth, head, 0.045, 1))
		}
		return this.bones.rows
	}
}

// Between stone and clothes: 0 for the computer, 1 for a person.
class Suit {
	private readonly clothes: Float32Array
	private readonly stone: Float32Array
	private readonly worn = new Float32Array(48)
	private share = -1

	constructor(clothes: Float32Array, stone: Float32Array) {
		this.clothes = clothes
		this.stone = stone
	}

	wear(share: number) {
		if (this.share === share) return this.worn
		this.share = share
		this.worn.set(this.clothes.map((colour, n) => mix(this.stone[n] ?? 0, colour, share)))
		return this.worn
	}
}

// A rider's place: its bones, its clothes and what is modelled for it.
type Dressed = {readonly body: Body; readonly clay: readonly Clay[]; readonly suit: Suit}

export class Riders implements Thing {
	private readonly dressed: readonly Dressed[]
	private readonly whole = new Bones(1)

	constructor(stage: Stage) {
		this.dressed = Array.map(CLOTHES, (clothes, place) => ({
			body: new Body(),
			clay: pipe(
				['rider', `hair${place}`],
				Array.map(name => stage.mesh('rider', name)),
				Array.getSomes,
				Array.map(mesh => new Clay(stage, mesh))
			),
			suit: new Suit(clothes, STONE[place] ?? clothes)
		}))
	}

	private drawOne(program: Program, figure: Figure, camera: Camera, look: Look) {
		// The ball around a rider, whatever they do: its middle goes round with them.
		const size = GROWN * figure.body.size
		const reach = 2.2 * size * Number.max(1, figure.body.board)
		const x = figure.matrix[9] + figure.matrix[3] * 0.7
		const y = figure.matrix[10] + figure.matrix[4] * 0.7
		const z = figure.matrix[11] + figure.matrix[5] * 0.7 + camera.origin
		const dressed = this.dressed[figure.place]
		if (Predicate.isUndefined(dressed) || !camera.holds(x, y, z, reach)) return
		const largest = size * Number.max(1, Number.max(figure.body.board, figure.body.hands))
		const off = camera.rough / (largest * camera.dots(x, y, z, reach))
		this.whole.set(0, figure.matrix)
		this.whole.rows[11] = figure.matrix[11] + camera.origin
		program.one('who', figure.place)
		program.fours('B', dressed.body.rows(figure))
		program.fours('M', this.whole.rows)
		program.threes('pal', dressed.suit.wear(figure.person))
		for (const clay of dressed.clay) clay.draw(program, look.lines.rider, off, look)
	}

	dress(skin: Skin) {
		const program = clayProgram(skin, 'RIDER', BONES)
		return {
			draw: (world, camera) => {
				program.use()
				program.one('glow', 0)
				program.one('size', GROWN)
				for (const figure of world.figures) this.drawOne(program, figure, camera, skin.look)
			},
			isClear: false
		} satisfies Drawn
	}
}
