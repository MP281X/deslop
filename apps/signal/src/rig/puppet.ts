// Whoever moves by bones: his bones, his colour, and the models they carry. All of them are drawn together.
import {Array} from 'effect'

import type {Mesh, Pens} from '#looks/model.ts'
import type {Drawn, Painter} from '#looks/painter.ts'
import type {Mat4, Program} from '#looks/stage.ts'
import type {Vec3} from '#rules/math.ts'

export type Piece = {readonly mesh: Mesh; readonly pens: Pens}

export type Puppet = {
	readonly bones: Float32Array
	// What shines by itself: eyes, lamps.
	readonly glows: readonly Piece[]
	readonly loud: Vec3
	readonly pieces: readonly Piece[]
}

// Whoever is dressed anew in every picture.
export type Actor = {readonly dispose: () => void; readonly puppets: () => readonly Puppet[]}

export class Troupe implements Omit<Drawn, 'over'> {
	puppets: readonly Puppet[] = []

	private each(program: Program, draw: (puppet: Puppet) => void) {
		for (const puppet of this.puppets) {
			program.uMat4('uBone', puppet.bones)
			draw(puppet)
		}
	}

	private faces(program: Program) {
		this.each(program, puppet => {
			for (const piece of [...puppet.pieces, ...puppet.glows]) piece.mesh.draw()
		})
	}

	shadow(painter: Painter, from: Mat4) {
		const program = painter.take('shadowBoned')
		program.uMat4('uFrom', from)
		this.faces(program)
	}

	shape(painter: Painter, turn: Mat4) {
		const program = painter.take('shapeBoned')
		program.uMat4('uTurn', turn)
		this.faces(program)
	}

	colour(painter: Painter) {
		const program = painter.take('person')
		painter.sheets.wear(painter.world, program, 'gear')
		this.each(program, puppet => {
			program.u3f('uLoud', puppet.loud[0], puppet.loud[1], puppet.loud[2])
			for (const piece of puppet.pieces) piece.mesh.draw()
		})
		if (!Array.some(this.puppets, puppet => Array.isReadonlyArrayNonEmpty(puppet.glows))) return
		const glow = painter.take('glowBoned')
		painter.sheets.wear(painter.world, glow, 'plain')
		this.each(glow, puppet => {
			for (const piece of puppet.glows) piece.mesh.draw()
		})
	}

	ink(painter: Painter) {
		this.each(painter.take('strokeBoned'), puppet => {
			for (const piece of [...puppet.pieces, ...puppet.glows]) piece.pens.draw()
		})
	}
}
