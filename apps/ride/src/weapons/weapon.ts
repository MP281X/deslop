// A weapon: one file per weapon, one line in list.ts.
import {WeaponId} from '#room/shared.ts'

// oxlint-disable-next-line @deslop/lint/no-barrel-module -- External callers in sim.ts and rig/cast.ts import WeaponId from this module.
export {WeaponId}

export type Weapon = {
	readonly dmg: number
	readonly id: WeaponId
	readonly jump: number
	readonly long: number
	readonly name: string
	readonly parry: number
	readonly pull: boolean
	readonly vault: boolean
	readonly wide: boolean
}
