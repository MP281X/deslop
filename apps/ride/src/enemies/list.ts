// Every small enemy in the game: one file, one line here.
import {Array, Option, pipe} from 'effect'

import type {EnemySpec} from './enemy.ts'
import {SHADE} from './shade.ts'

export const ENEMIES: readonly EnemySpec[] = [SHADE]

export function enemyById(id: string): EnemySpec {
	return pipe(
		ENEMIES,
		Array.findFirst(enemy => enemy.id === id),
		Option.getOrElse(() => SHADE)
	)
}
