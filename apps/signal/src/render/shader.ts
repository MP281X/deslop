// Every program is given only the shader text it uses. Safari works through the whole text again for each program,
// and a program whose text an update left alone is still in the browser. So nothing else here makes a shader module.
import {Array, MutableHashMap, MutableHashSet, Number, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {FRAME} from './frame.ts'
import {LOOK, MATERIAL_WGSL} from './materials.ts'
import {MOOD} from './mood.ts'

const NOTE_RE = /\/\/[^\n]*|\/\*[\s\S]*?\*\//gu
const EDGE_RE = /[(){};]/gu
const NAMED_RE = /^\s*(?:@\w+(?:\([^)]*\))?\s*)*(?<kind>[a-z]+)\b(?:<[^>]*>)?\s*(?<name>\w*)/u
const STAGE_RE = /@(?:vertex|fragment|compute)\b/u
// Not what comes after a dot: that is a field. With its bracket it may be a function, without it never is.
const WORD_RE = /(?<![.\w])(?<name>[A-Za-z_]\w*)(?<call>\s*\()?/gu

// What a program sets by name has to be there, and what turns something on has no name.
const ALWAYS = ['diagnostic', 'enable', 'override', 'requires']

type Part = {
	// What a text that uses it writes.
	readonly key: string
	readonly name: string
	readonly nth: number
	readonly text: string
	readonly words: MutableHashSet.MutableHashSet<string>
}

export class ShaderText {
	private readonly parts: readonly Part[]
	// No text can call an entry point, but a value inside may well have the name of one.
	private readonly named: Readonly<Record<string, Part>>

	constructor(code: string) {
		// One part for each thing the text declares: it ends where every bracket is closed again.
		const text = String.replaceAll(code, NOTE_RE, ' ')
		const [, closed] = pipe(
			text,
			String.matchAll(EDGE_RE),
			Array.mapAccum(0, (depth, edge) => {
				const [mark] = edge
				const opens = mark === '(' || mark === '{' ? 1 : -1
				const next = mark === ';' ? depth : depth + opens
				return [next, next === 0 && mark !== ')' ? [Number.increment(edge.index ?? 0)] : []]
			})
		)
		const ends = Array.flatten(closed)
		this.parts = Array.map(ends, (end, nth) =>
			pipe(text, String.slice(ends[Number.decrement(nth)] ?? 0, end), part => {
				const named = Option.getOrUndefined(String.match(part, NAMED_RE))?.groups
				const name = Array.contains(ALWAYS, named?.['kind']) ? '' : (named?.['name'] ?? '')
				return {
					key: named?.['kind'] === 'fn' ? `${name}(` : name,
					name,
					nth,
					text: part,
					words: pipe(
						Array.fromIterable(String.matchAll(part, WORD_RE)),
						Array.flatMap(word => {
							const used = word.groups?.['name'] ?? ''
							return Predicate.isUndefined(word.groups?.['call']) ? [used] : [used, `${used}(`]
						}),
						MutableHashSet.fromIterable
					)
				} satisfies Part
			})
		)
		this.named = pipe(
			this.parts,
			Array.filter(part => !STAGE_RE.test(part.text)),
			Record.fromIterableBy(Struct.get('key'))
		)
	}

	// The text of one entry point and of what it calls, in the order it was written.
	of(entry: string) {
		const kept = MutableHashSet.empty<number>()
		const keep = (part: Part) => {
			if (MutableHashSet.has(kept, part.nth)) return
			MutableHashSet.add(kept, part.nth)
			for (const word of part.words) {
				pipe(this.named, Record.get(word), Option.map(keep))
			}
		}
		for (const part of this.parts) {
			if (Array.contains(['', entry], part.name)) keep(part)
		}
		return pipe(
			this.parts,
			Array.filter(part => MutableHashSet.has(kept, part.nth)),
			Array.map(Struct.get('text')),
			Array.join('')
		)
	}
}

export class Shader {
	private readonly made = MutableHashMap.empty<string, GPUShaderModule>()
	private readonly device: GPUDevice
	private readonly label: string
	private readonly text: ShaderText

	constructor(device: GPUDevice, label: string, code: string) {
		this.device = device
		this.label = label
		// Every text may read the picture's own numbers.
		this.text = new ShaderText(
			`diagnostic(off, derivative_uniformity);${LOOK.wgsl}${MOOD.wgsl}${FRAME.wgsl}${MATERIAL_WGSL}${code}`
		)
	}

	stage(entryPoint: string) {
		return {
			entryPoint,
			module: pipe(
				this.made,
				MutableHashMap.get(entryPoint),
				Option.getOrElse(() => {
					const made = this.device.createShaderModule({
						code: this.text.of(entryPoint),
						label: `${this.label}: ${entryPoint}`
					})
					MutableHashMap.set(this.made, entryPoint, made)
					return made
				})
			)
		}
	}
}
