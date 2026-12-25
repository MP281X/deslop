// A boss: one file per boss, one line in list.ts.
import {Schema} from 'effect'

import {BlowKind} from '#room/shared.ts'

// oxlint-disable-next-line @deslop/lint/no-barrel-module -- External callers in sim.ts and sim.test.ts import BlowKind from this module.
export {BlowKind}

export type AnswerKind = typeof AnswerKind.Type
const AnswerKind = Schema.Literals(['aside', 'hand', 'jump', 'rope', 'spring', 'through'])

export type BlowSpec = {
	// oxlint-disable-next-line @deslop/lint/absence-is-option -- External caller sim.ts reads optional BlowSpec.arc directly.
	readonly arc?: number
	readonly dur: number
	readonly len: number
	readonly ring: boolean
	// oxlint-disable-next-line @deslop/lint/absence-is-option -- External caller sim.ts reads optional BlowSpec.speed directly.
	readonly speed?: number
	// oxlint-disable-next-line @deslop/lint/absence-is-option -- External caller sim.ts reads optional BlowSpec.step directly.
	readonly step?: number
	readonly tell: number
}

export type BossTrickKind = typeof BossTrickKind.Type
const BossTrickKind = Schema.Literals(['late', 'quick', 'side'])

export type BossTrick = {readonly kind: BossTrickKind; readonly side: number}

export type BossState = typeof BossState.Type
const BossState = Schema.Literals(['blow', 'dead', 'idle', 'reel', 'spent', 'stuck', 'turn', 'wait'])

export type BossSpec = {
	readonly answers: Readonly<Record<BlowKind, AnswerKind>>
	readonly blows: Readonly<Record<BlowKind, BlowSpec>>
	readonly full: number
	readonly id: string
	readonly name: string
	readonly one: readonly (readonly BlowKind[])[]
	readonly radius: number
	readonly slabs: number
	readonly two: readonly (readonly BlowKind[])[]
}
