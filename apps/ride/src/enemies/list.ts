// Every small enemy in the game: one file, one line here.
import {Array, Option, pipe} from 'effect'

import {BLOT} from './blot.ts'
import type {EnemySpec} from './enemy.ts'

export const ENEMIES: readonly EnemySpec[] = [BLOT]

export function enemyById(id: string): EnemySpec {
	return pipe(
		ENEMIES,
		Array.findFirst(enemy => enemy.id === id),
		Option.getOrElse(() => BLOT)
	)
}
