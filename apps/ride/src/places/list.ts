// Every place in the game: one file, one line here.
import {Array, Option, pipe} from 'effect'

import type {PlaceSpec} from './place.ts'
import {STREET} from './street.ts'

export const PLACES_LIST: readonly PlaceSpec[] = [STREET]

export function placeById(id: string): PlaceSpec {
	return pipe(
		PLACES_LIST,
		Array.findFirst(place => place.id === id),
		Option.getOrElse(() => STREET)
	)
}
