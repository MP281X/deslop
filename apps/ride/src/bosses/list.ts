// Every boss in the game: one file, one line here.
import {Array, Option, pipe} from 'effect'

import type {BossSpec} from './boss.ts'
import {DOORMAN} from './doorman.ts'

export const BOSSES: readonly BossSpec[] = [DOORMAN]

export function bossById(id: string): BossSpec {
	return pipe(
		BOSSES,
		Array.findFirst(boss => boss.id === id),
		Option.getOrElse(() => DOORMAN)
	)
}
