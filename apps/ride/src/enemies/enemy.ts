// A small enemy: one file per kind, one line in list.ts.
import type {Foe} from '#rules/foe.ts'
import type {Sim} from '#rules/sim.ts'

export type EnemySpec = {
	readonly hp: number
	readonly id: string
	readonly make: (sim: Sim, id: number) => Foe
	readonly name: string
	readonly respawn: number
}
