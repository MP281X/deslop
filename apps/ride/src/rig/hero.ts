// The hero's wardrobe on the graphics card: his hard pieces, what tells friends apart and what they carry are there once for everybody.
import {Array, Option, Record, Tuple, pipe} from 'effect'

import type {Body} from './body.ts'
import {FRIENDS, wear} from './friends.ts'
import type {Friend} from './friends.ts'
import type {Puppet} from './puppet.ts'
import {BONES, carried, palmPile, shellPile} from './shell.ts'

import {Model} from '#looks/model.ts'
import type {WeaponId} from '#room/shared.ts'
import {WEAPON_BY_ID} from '#weapons/list.ts'

export class Wardrobe {
	readonly weapons: Readonly<Record<WeaponId, Model>>
	private readonly shell: Model
	private readonly palm: Model
	private readonly fist: Model
	private readonly things: readonly (readonly [Friend, Model])[]

	constructor(gl: WebGL2RenderingContext) {
		this.shell = new Model(gl, shellPile())
		this.palm = new Model(gl, palmPile({isShut: false}))
		this.fist = new Model(gl, palmPile({isShut: true}))
		this.things = Array.map(FRIENDS, friend => Tuple.make(friend, new Model(gl, carried(BONES.head, wear(friend)))))
		this.weapons = Record.map(WEAPON_BY_ID, weapon => new Model(gl, carried(BONES.tool, weapon.drawn.build)))
	}

	dress(body: Body) {
		return {
			bones: body.bones,
			glows: [],
			loud: body.friend.colour,
			pieces: [
				this.shell,
				body.hasFist ? this.fist : this.palm,
				...pipe(
					this.things,
					Array.findFirst(thing => thing[0] === body.friend),
					Option.map(thing => thing[1]),
					Option.toArray
				),
				this.weapons[body.held],
				body
			]
		} satisfies Puppet
	}

	dispose() {
		for (const model of [
			this.shell,
			this.palm,
			this.fist,
			...Array.map(this.things, thing => thing[1]),
			...Record.values(this.weapons)
		]) {
			model.dispose()
		}
	}
}
