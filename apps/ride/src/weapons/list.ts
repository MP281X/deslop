import {bare} from './bare.ts'
import {blade} from './blade.ts'
import {hook} from './hook.ts'
import {shield} from './shield.ts'
import {spear} from './spear.ts'
import type {Weapon} from './weapon.ts'

// Every weapon in the game: one file, one line here.
import type {WeaponId} from '#room/shared.ts'

export const WEAPON_BY_ID: Readonly<Record<WeaponId, Weapon>> = {bare, blade, hook, shield, spear}

export const KIT: readonly WeaponId[] = ['blade', 'shield', 'hook', 'spear']
