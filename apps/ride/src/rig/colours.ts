import {Array, Function, Number, Option, String, pipe} from 'effect'

// Up to sixteen colours (`#a08060 #ffffff`) as the graphics chip takes them: three numbers each, 0 to 1.
export function colours(list: string) {
	const rgb = new Float32Array(48)
	rgb.set(
		pipe(
			String.split(list, ' '),
			Array.flatMap(colour => Array.map([1, 3, 5], from => `0x${String.slice(colour, from, from + 2)}`)),
			Array.map(pair => Option.getOrElse(Number.parse(pair), Function.constant(0)) / 255)
		)
	)
	return rgb
}
