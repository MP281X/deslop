// The portraits of the enemies in Dev mode, by the name of their kind.
import first from '#menu/face-first.webp?url'
import type {KindName} from '#rules/body.ts'

type Face = {readonly name: typeof KindName.Type; readonly url: string; readonly words: readonly string[]}

export const FACES = [{name: 'first', url: first, words: ['FIRST', 'ENEMY']}] satisfies readonly Face[]
