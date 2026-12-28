// The portraits of the enemies in Dev mode, by the name of their kind.
import caged from '#menu/face-caged.webp?url'
import first from '#menu/face-first.webp?url'
import half from '#menu/face-half.webp?url'
import type {KindName} from '#rules/body.ts'

type Face = {readonly name: typeof KindName.Type; readonly url: string; readonly words: readonly string[]}

export const FACES = [
	{name: 'first', url: first, words: ['FIRST', 'ENEMY']},
	{name: 'caged', url: caged, words: ['CAGED', 'LIGHT']},
	{name: 'half', url: half, words: ['HALF', 'DRAWN']}
] satisfies readonly Face[]
