import {WeaponId} from '#room/shared.ts'
// A weapon: one file per weapon, one line in list.ts.
import type {Pile} from '#shape/pile.ts'

// oxlint-disable-next-line @deslop/lint/no-barrel-module -- External callers in sim.ts and rig/cast.ts import WeaponId from this module.
export {WeaponId}

export type Weapon = {
	readonly dmg: number
	// How it looks: z the way it points, y its edge, the hand at the middle; and how far it reaches ahead of the hand and behind it.
	readonly drawn: {readonly build: (pile: Pile) => void; readonly ends: readonly [number, number]}
	readonly id: WeaponId
	readonly jump: number
	readonly long: number
	readonly name: string
	readonly parry: number
	readonly pull: boolean
	readonly vault: boolean
	readonly wide: boolean
}
