import {Array, MutableHashMap, Option, pipe} from 'effect'

import type {CurrentGuest} from '@deslop/runtime/shared/auth'

import type {SeatKey} from './contract.ts'
import type {Lobby} from './room.ts'

// How many of the world's places one browser may hold, and one network by how much of it is counted: an address or a home, then all a provider gives one customer. The admin may hold any.
const MOST = {guest: 2, networks: [6, 12]} as const

export type Guest = CurrentGuest['Service']

// Who holds each of the world's places, in memory alone.
export function makePlaces(lobby: Lobby) {
	const holders = MutableHashMap.empty<number, Guest>()
	function held(isTheirs: (holder: Guest) => boolean) {
		return Array.filter(Array.fromIterable(holders), entry => lobby.holds(entry[0]) && isTheirs(entry[1]))
	}
	return {
		hold: (slot: number, guest: Guest) => {
			MutableHashMap.set(holders, slot, guest)
		},
		// Whether a guest may come in with this key. A place kept for an earlier tab of theirs gives way.
		mayEnter: (key: SeatKey, guest: Guest) => {
			if (guest.isAdmin || Array.some(lobby.seats, seat => seat.key === key)) return true
			const own = held(holder => holder.id === guest.id)
			if (own.length >= MOST.guest) {
				const left = Array.findFirst(own, entry => Option.isNone(lobby.seats[entry[0]]?.line ?? Option.none()))
				Option.map(left, entry => {
					lobby.release(entry[0])
				})
				if (Option.isNone(left)) return false
			}
			return pipe(
				guest.networks,
				Array.zip(MOST.networks),
				Array.every(counted => held(holder => Array.contains(holder.networks, counted[0])).length < counted[1])
			)
		}
	}
}
