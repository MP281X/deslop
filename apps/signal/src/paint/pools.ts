// The pool a dead enemy sinks into.
import {Array, Option, Predicate} from 'effect'

import type {FightEffect, Kit, Picture} from './effect.ts'
import type {Ground, Place} from './ground.ts'
import {VALUES} from './values.ts'

import {shiftOf} from '#hands/subject.ts'
import type {Standing} from '#hands/subject.ts'
import {smooth} from '#rules/math.ts'
import {Vec} from '#rules/vector.ts'

const ALONG = new Vec(1, 0, 0)

export class Pools implements FightEffect {
	private readonly ground: Ground
	private readonly from = new Vec()
	// By slot: whoever comes next in it finds his predecessor's pool gone.
	private readonly pools = Array.empty<Place>()
	constructor(kit: Kit) {
		this.ground = kit.ground
	}
	draw(frame: Picture) {
		for (const one of frame.standing) if (one.body.kind.foe) this.pool(one)
	}
	private pool(one: Standing) {
		const old = this.pools[one.body.slot]
		const isHis = Predicate.isNotUndefined(old) && old.grown >= 0
		const size = smooth(one.ink, 0.05, 0.75)
		if (one.ink <= 0) {
			if (isHis) {
				old.close()
				old.grow(-1)
			}
		} else if (isHis && old.count > 0) {
			old.grow(size)
		} else {
			this.open(one, size)
		}
	}
	private open(one: Standing, size: number) {
		shiftOf(one, this.from).add(one.body.rig.pelvis.at)
		this.from.y += 0.3
		Option.map(this.ground.drop(this.from, ALONG, VALUES.marks.pool), pool => {
			pool.grow(size)
			this.pools[one.body.slot] = pool
		})
	}
}
