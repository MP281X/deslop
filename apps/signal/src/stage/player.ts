// What a player did and who is about him, for who measures the play.
import {Array} from 'effect'

import type {Standing} from '#hands/subject.ts'
import {FRIENDS} from '#rules/wire.ts'

export type Told = {readonly n: string; readonly source: number; readonly target: number}
// What he did himself, of all that was told since the last picture. Friends tell their own.
export function deedsOf(events: readonly Told[], slot: number) {
	return {
		dashes: Array.countBy(events, event => event.n === 'dash' && event.source === slot),
		grapples: Array.countBy(events, event => event.n === 'hook' && event.source === slot),
		parries: Array.countBy(events, event => event.n === 'parry' && event.target === slot)
	}
}

export function crowdOf(standing: readonly Standing[]) {
	const enemies = Array.countBy(standing, one => one.nth > FRIENDS)
	return {enemies, players: standing.length - enemies}
}
