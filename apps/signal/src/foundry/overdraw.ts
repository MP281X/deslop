// The text of a program written elsewhere, in a style: it paints its own colours first, then the style turns them into its own.
import {Match, Option, String, pipe} from 'effect'

import type {StyleTexts} from './hand.ts'

// Where the words of a style go: before the first function.
const FIRST_FUNCTION =
	/\n\s*(?:float gInk|float body|void |float vfxSide|vec3 vfxAir|vec3 tone|vec3 sampleColour|vec3 lit|float flick|vec3 skyc)/u
const CAST = 'uniform float uDark; void main()'

export function overdraw(text: string, texts: StyleTexts) {
	return pipe(
		// Whose program it is, by a word only that one has.
		Match.value(text),
		Match.when(String.includes('uGrain'), () => Option.some(texts.others.blow)),
		Match.when(String.includes('peoplePlate'), () => Option.some(texts.others.people)),
		Match.when(String.includes('OUTLINE'), () => Option.some(texts.others.peopleLine)),
		Match.when(String.includes('vellum'), () => Option.some(texts.others.hero)),
		Match.when(String.includes('pigment'), () => Option.some(texts.others.heroLine)),
		Match.orElse(() => Option.none()),
		Option.match({
			onNone: () => String.replace(text, /gl_FragColor\s*=\s*vec4\(\s*\.051[^;]*;/u, texts.shadow),
			onSome: over => {
				const output = String.includes(text, 'gl_FragColor') ? 'gl_FragColor' : 'outColor'
				const drawn = `{ plain(); vec4 c = ${output}; ${over.body} ${output} = c; }\n`
				const worded = pipe(
					text,
					String.search(FIRST_FUNCTION),
					Option.match({
						onNone: () => text,
						onSome: at => `${String.slice(text, 0, at)}\n${over.words}${String.slice(text, at)}`
					})
				)
				if (!String.includes(text, 'void drawn()')) {
					return `${String.replace(worded, /void main\(\)\s*\{/u, 'void plain() {')}\nvoid main() ${drawn}`
				}
				return pipe(
					worded,
					String.replace(/void drawn\(\)\s*\{/u, 'void plain() {'),
					String.replace(CAST, `void drawn() ${drawn}${CAST}`)
				)
			}
		})
	)
}
