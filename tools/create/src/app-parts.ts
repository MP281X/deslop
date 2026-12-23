import {Array, Effect, Function, Option, Record, Schema, String, Struct, pipe} from 'effect'

// The template's files that belong to parts; any other is the server's.
const PART_FILES: readonly (readonly [files: RegExp, parts: readonly Part[]])[] = [
	[/^src\/iphone(?:\/|$)|\/iphone\.ts$/u, ['iphone']],
	[/^src\/web(?:\/|$)|\/web\.ts$/u, ['web']],
	[/\/mcp(?:-app)?\.ts$/u, ['mcp']],
	[/\/view\.ts$/u, ['web', 'mcp']],
	// The screen a page and an iPhone app share, and the calls it makes.
	[/^src\/(?:app|contracts|reads)\.ts$|\/(?:handlers|screen)\.ts$/u, ['web', 'iphone']]
]
// Lines inside a shared file that belong to parts, between `part: web, iphone` and `end part` comments.
const PART_LINES =
	/^[\t ]*(?:\/\/|<!--) part: (?<parts>[a-z, ]+?)(?: -->)?\n(?<lines>[\s\S]*?)^[\t ]*(?:\/\/|<!--) end part(?: -->)?\n/gmu
const NAMED_IMPORT = /^import (?:type )?\{(?<names>[^}]+)\} from '[^']+'\n/gmu
// What only an iPhone app installs.
const IPHONE_PACKAGE = /^(?:@effect\/ui-native|expo(?:-.+)?|react(?:-native)?)$/u

// What an app may have beside its server. The template holds them all, and a generated app keeps those asked for.
export type Part = typeof Part.Type
export const Part = Schema.Literals(['web', 'iphone', 'mcp'])

export function hasFile(file: string, parts: readonly Part[]) {
	return pipe(
		PART_FILES,
		Array.findFirst(entry => Option.isSome(String.match(file, entry[0]))),
		Option.match({
			onNone: Function.constTrue,
			onSome: entry => Array.isReadonlyArrayNonEmpty(Array.intersection(entry[1], parts))
		})
	)
}

// A shared file without the lines of the parts left out, and without the names only those lines imported.
export function partLines(content: string, parts: readonly Part[]) {
	const kept = Array.reduce(Array.fromIterable(String.matchAll(content, PART_LINES)), content, (text, found) =>
		pipe(
			text,
			String.split(found[0]),
			Array.join(
				Array.some(parts, part => String.includes(found.groups?.['parts'] ?? '', part))
					? (found.groups?.['lines'] ?? '')
					: ''
			)
		)
	)
	const body = String.replaceAll(kept, NAMED_IMPORT, '')
	return Array.reduce(Array.fromIterable(String.matchAll(kept, NAMED_IMPORT)), kept, (text, found) => {
		const names = pipe(found.groups?.['names'] ?? '', String.split(','), Array.map(String.trim))
		const used = Array.filter(names, name => Option.isSome(String.match(body, new RegExp(`\\b${name}\\b`, 'u'))))
		if (used.length === names.length) return text
		return String.replace(
			text,
			found[0],
			Array.isArrayNonEmpty(used) ? String.replace(found[0], /\{[^}]+\}/u, `{${Array.join(used, ', ')}}`) : ''
		)
	})
}

export type Manifest = typeof Manifest.Type
export const Manifest = Schema.fromJsonString(
	Schema.StructWithRest(
		Schema.Struct({
			config: Schema.Record(Schema.String, Schema.Unknown),
			devDependencies: Schema.Record(Schema.String, Schema.String),
			imports: Schema.Record(Schema.String, Schema.String),
			scripts: Schema.Record(Schema.String, Schema.String),
			sideEffects: Schema.Array(Schema.String)
		}),
		[Schema.Record(Schema.String, Schema.Unknown)]
	)
)

// The template's manifest without what only the parts left out need.
export const partManifest = Effect.fn('AppParts.partManifest')(function* (content: string, parts: readonly Part[]) {
	const manifest = yield* Schema.decodeEffect(Manifest)(content)
	const iphone = Array.contains(parts, 'iphone')
	return yield* Schema.encodeEffect(Manifest)({
		...(iphone ? manifest : Struct.omit(manifest, ['expo', 'main'])),
		config: iphone ? manifest.config : Record.remove(manifest.config, 'iphone'),
		devDependencies: iphone
			? manifest.devDependencies
			: Record.filter(manifest.devDependencies, (_, name) => Option.isNone(String.match(name, IPHONE_PACKAGE))),
		imports: Record.filter(manifest.imports, target => hasFile(String.replace(target, './', ''), parts)),
		scripts: iphone ? manifest.scripts : Record.map(manifest.scripts, String.replace(' && deslop-iphone', '')),
		sideEffects: Array.filter(manifest.sideEffects, entry =>
			String.startsWith(entry, './src/')
				? hasFile(String.replace(entry, './', ''), parts)
				: entry === './dist/server.js' || Array.contains(parts, 'web')
		)
	})
})
