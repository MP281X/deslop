// Every hand-written material as a raw one. three.js then keys a program by its text alone: equal text is one program,
// whatever it is drawn into, and 2,000 characters of header stay out of the compiler.
import {Array, Function, Option, Predicate, String, Tuple, pipe} from 'effect'

import type {ShaderMaterial} from 'three'

const HEAD = 'precision highp float;\nprecision highp int;\n'
const MATRICES = ['modelMatrix', 'viewMatrix', 'projectionMatrix', 'modelViewMatrix']
const OWN = [
	['position', 'vec3'],
	['normal', 'vec3'],
	['color', 'vec3'],
	['uv', 'vec2']
] as const
const HEADER_LINE =
	/^(?:uniform mat4 (?:model|view|projection)|uniform vec3 cameraPosition;|in (?:vec[23]|mat4) \w+;$|#define (?:attribute|varying|texture2D) )/u
const OUTPUT = /\bout\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(?<name>\w+)\s*;/u
const MAIN = /void\s+main\s*\(\s*(?:void)?\s*\)/u

function has(text: string, word: string) {
	return pipe(text, String.match(new RegExp(`\\b${word}\\b`, 'u')), Option.isSome)
}

function isTold(text: string, word: string) {
	return pipe(text, String.match(new RegExp(`\\b(?:attribute|in)\\s+[^;()]*\\b${word}\\b`, 'u')), Option.isSome)
}

// The lines whose word the text uses, where it does not declare it itself.
function linesFor(text: string, lines: readonly (readonly [word: string, line: string])[]) {
	return pipe(
		lines,
		Array.filter(line => has(text, line[0])),
		Array.map(line => line[1]),
		Array.join('')
	)
}

// A fragment shader's text with whatever header it needs.
export function dotText(text: string, options: {readonly isCasting: boolean}) {
	const own = pipe(text, String.match(OUTPUT), Option.flatMap(Array.get(1)))
	const output = Option.getOrElse(own, Function.constant('dotColour'))
	const uniforms = linesFor(text, [
		['cameraPosition', 'uniform vec3 cameraPosition;\n'],
		['viewMatrix', 'uniform mat4 viewMatrix;\n']
	])
	const declared = Option.isSome(own) ? '' : 'out vec4 dotColour;\n#define gl_FragColor dotColour\n'
	const words = linesFor(text, [
		['varying', '#define varying in\n'],
		['texture2D', '#define texture2D texture\n']
	])
	const body = options.isCasting
		? `${String.replace(text, MAIN, 'void drawn()')}\nuniform float uDark; void main() { if (uDark > .5) ${output} = vec4(1., gl_FragCoord.z, 0., 1.); else drawn(); }`
		: text
	return `${HEAD}${uniforms}${declared}${words}${body}`
}

// Text that somebody put in front of a finished header (a cloak's bending, say) goes behind it, with whatever words it needs.
function behindHeader(text: string) {
	const start = Option.getOrElse(String.indexOf(text, HEAD), Function.constant(0))
	if (start === 0) return text
	const before = String.slice(text, 0, start)
	const lines = pipe(text, String.slice(start), String.split('\n'))
	const own = [
		...Array.take(lines, 2),
		...pipe(
			lines,
			Array.drop(2),
			Array.takeWhile(line => Option.isSome(String.match(line, HEADER_LINE)))
		)
	]
	const head = `${Array.join(own, '\n')}\n`
	const added = pipe(
		[
			...Array.map(MATRICES, matrix => Tuple.make(matrix, `uniform mat4 ${matrix};\n`)),
			Tuple.make('cameraPosition', 'uniform vec3 cameraPosition;\n'),
			...Array.map(OWN, one => Tuple.make(one[0], `in ${one[1]} ${one[0]};\n`)),
			Tuple.make('attribute', '#define attribute in\n'),
			Tuple.make('varying', '#define varying out\n')
		],
		Array.filter(word => has(before, word[0]) && !has(head, word[0]) && !isTold(before, word[0])),
		Array.map(word => word[1]),
		Array.join('')
	)
	return `${head}${added}${before}${pipe(lines, Array.drop(own.length), Array.join('\n'))}`
}

// With `isCasting` the same program can also draw the thing as a flat mark with its depth, for the shadow picture: it does
// so while its uniform `uDark` is 1. So a shadow needs no program of its own.
export function raw<M extends ShaderMaterial>(material: M, options: {readonly isCasting?: boolean} = {}) {
	if (Predicate.hasProperty(material, 'isRawShaderMaterial')) {
		material.setValues({vertexShader: behindHeader(material.vertexShader)})
		return material
	}
	const uniforms = linesFor(material.vertexShader, [
		...Array.map(MATRICES, matrix => Tuple.make(matrix, `uniform mat4 ${matrix};\n`)),
		['cameraPosition', 'uniform vec3 cameraPosition;\n'],
		['instanceMatrix', 'in mat4 instanceMatrix;\n']
	])
	const words = linesFor(material.vertexShader, [
		['attribute', '#define attribute in\n'],
		['varying', '#define varying out\n'],
		['texture2D', '#define texture2D texture\n']
	])
	const own = pipe(
		OWN,
		Array.filter(one => has(material.vertexShader, one[0]) && !isTold(material.vertexShader, one[0])),
		Array.map(one => `in ${one[1]} ${one[0]};\n`),
		Array.join('')
	)
	const isCasting = options.isCasting ?? false
	material.setValues({
		fragmentShader: dotText(material.fragmentShader, {isCasting}),
		glslVersion: '300 es',
		uniforms: isCasting ? {...material.uniforms, uDark: {value: 0}} : material.uniforms,
		vertexShader: `${HEAD}${uniforms}${own}${words}${material.vertexShader}`
	})
	// oxlint-disable-next-line eslint/no-restricted-globals -- three.js asks the material itself for this flag, and its types hide it.
	Reflect.set(material, 'isRawShaderMaterial', true)
	return material
}
