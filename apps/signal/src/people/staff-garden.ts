// The garden: three who bend over their benches and look up when somebody comes near, without stepping away.
import {Array, Function, Schema} from 'effect'

import {Worker, nearestOf} from './staff.ts'
import type {Staff} from './staff.ts'

import {At} from '#places/file.ts'
import file from '#places/garden.json' with {type: 'json'}
import type {Body} from '#rules/body.ts'

// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, and the figures need it before anything is drawn.
const DATA = Schema.decodeUnknownSync(
	Schema.Struct({
		gardeners: Schema.Array(Schema.Struct({at: At, dress: Schema.Int, phase: Schema.Finite, yaw: Schema.Finite}))
	})
)(file)

export class GardenStaff implements Staff {
	// Their benches already stand in the way.
	readonly bystanders = Function.constant([])
	readonly gaits = ['idle', 'startled'] as const
	readonly isTending = true
	readonly workers = Array.map(DATA.gardeners, post => new Worker({...post, gait: 'idle'}))

	move(_: number, bodies: readonly Body[]) {
		for (const worker of this.workers) {
			worker.gait = nearestOf(worker, bodies).far < 3 ? 'startled' : 'idle'
		}
	}
}
