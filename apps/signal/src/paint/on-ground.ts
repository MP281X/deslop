// Marks that lie on what is there.
import type {Pen} from './pen.ts'

import type {Land} from '#rules/land.ts'
import {isFiniteNumber} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

export class OnGround {
	protected readonly pen: Pen
	protected readonly spot = new Vec()
	private readonly land: Pick<Land, 'floor'>

	constructor(pen: Pen, land: Pick<Land, 'floor'>) {
		this.pen = pen
		this.land = land
	}

	// Over a void it stays as high as `y`.
	protected heightAt(x: number, z: number, y: number) {
		const ground = this.land.floor(x, z, y)
		return isFiniteNumber(ground) ? ground : y
	}
}
