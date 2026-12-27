// The harbour: two at their anvils, and porters who look up and turn to whoever comes near.
import {Array, Schema} from 'effect'

import {Worker, nearestOf, standing} from './staff.ts'
import type {Staff} from './staff.ts'

import {At} from '#places/file.ts'
import file from '#places/harbour.json' with {type: 'json'}
import type {Body} from '#rules/body.ts'
import {wrap} from '#rules/math.ts'

// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the figures need it before anything is drawn.
const DATA = Schema.decodeUnknownSync(
	Schema.Struct({
		workers: Schema.Array(
			Schema.Struct({at: At, dress: Schema.Int, kind: Schema.Literals(['idle', 'smith']), yaw: Schema.Finite})
		)
	})
)(file)
// How much of the way round they turn per step of the rules.
const TURN = 0.036

export class HarbourStaff implements Staff {
	readonly gaits = ['idle', 'smith', 'startled'] as const
	readonly isTending = false
	readonly workers = Array.map(DATA.workers, post => new Worker({...post, gait: post.kind}))

	bystanders() {
		return Array.map(this.workers, worker => standing(worker, 0.37, 1.9))
	}

	move(_: number, bodies: readonly Body[]) {
		for (const worker of Array.filter(this.workers, one => one.gait !== 'smith')) {
			const near = nearestOf(worker, bodies)
			worker.gait = near.far < 3.8 ? 'startled' : 'idle'
			if (near.far < 6) worker.yaw += wrap(near.yaw - worker.yaw) * TURN
		}
	}
}
