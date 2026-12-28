// What another body has learnt from the first enemy: his motions, but for the blows and the gesture that are its own.
import {Array, Record, Struct, pipe} from 'effect'

import {motion, wholeKeys} from './motion.ts'
import type {Motion, WholeKey} from './motion.ts'
import {FOE_MOTIONS} from './motions.ts'

// They end as it stands.
const STANDS: readonly string[] = [
	'broken',
	'fall',
	'hop',
	'hurt',
	'rebound',
	'rise',
	'short0',
	'short1',
	'stagger0',
	'stagger1'
]

// How it takes on a pose of his, and how it holds itself while nothing happens.
export type Ways = {readonly guard: Omit<WholeKey, 't'>; readonly takes: (key: WholeKey) => WholeKey}

function own(of: Motion, ways: Ways) {
	const [first, ...rest] = wholeKeys(of.shape.keys)
	const later = Array.map(rest, ways.takes)
	const end = Array.reduce(rest, 0, (_, key) => key.t)
	const keys = Array.contains(STANDS, of.name) ? [...Array.dropRight(later, 1), {...ways.guard, t: end}] : later
	return motion(of.name, {...of.shape, keys: [ways.takes(first), ...keys]})
}

export function learnt(ways: Ways) {
	return pipe(
		FOE_MOTIONS,
		Struct.omit(['beckon', 'reap', 'slam', 'sweep']),
		Record.map(of => own(of, ways))
	)
}
