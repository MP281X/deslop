// Shared literal schemas imported by both network contracts and pure game rules.
import {Schema} from 'effect'

export type BlowKind = typeof BlowKind.Type
export const BlowKind = Schema.Literals([
	'slam',
	'sweep',
	'shove',
	'slide',
	'late',
	'drop',
	'jab',
	'arm',
	'crush',
	'hook'
])

export type FighterState = typeof FighterState.Type
export const FighterState = Schema.Literals(['free', 'brace', 'move', 'dodge', 'hurt', 'clang', 'cash', 'rise', 'down'])

export type FoeState = typeof FoeState.Type
export const FoeState = Schema.Literals(['away', 'wait', 'hop', 'tell', 'leap', 'flat', 'dazed', 'hurt'])

export type MoveKind = typeof MoveKind.Type
export const MoveKind = Schema.Literals(['l1', 'l2', 'l3', 'rise', 'air', 'air2', 'air3', 'plunge', 'dull'])

export type TileState = typeof TileState.Type
export const TileState = Schema.Literals(['whole', 'cracked', 'sunk', 'tilted', 'ramp'])

export type WeaponId = typeof WeaponId.Type
export const WeaponId = Schema.Literals(['blade', 'shield', 'spear', 'hook', 'bare'])
