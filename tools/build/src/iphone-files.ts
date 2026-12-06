import {Array, Boolean, Effect, FileSystem, Function, Path, Predicate, Schema, String, pipe} from 'effect'

const TARGETS = '.expo/targets'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
const VARIANT_CONFIG = 'src/push/iphone-config.ts'
type JsonValue = typeof JsonValue.Type
const JsonValue = Schema.fromJsonString(Schema.Unknown)

function encode(value: JsonValue) {
	return Schema.encodeSync(JsonValue)(value)
}

function when(condition: boolean, source: string) {
	if (condition) return source
	return ''
}

type NativeManifest = typeof NativeManifest.Type
const NativeManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({
			iphone: Schema.Struct({
				auth: Schema.optional(Schema.Boolean),
				icon: Schema.optional(Schema.String),
				inlineModule: Schema.optional(Schema.Boolean),
				ios: Schema.Record(Schema.String, Schema.Unknown),
				name: Schema.String,
				plugins: Schema.optional(Schema.Array(Schema.String)),
				serverPlist: Schema.optional(Schema.Boolean),
				shareIcon: Schema.optional(Schema.String),
				sharedSwift: Schema.optional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
				style: Schema.optional(Schema.Literal('dark'))
			})
		}),
		name: Schema.String
	})
)
type NativeOptions = NativeManifest['config']['iphone']

function expoConfig(slug: string, options: NativeOptions, module: string, hasTargets: boolean, hasVariant: boolean) {
	return `import type { ExpoConfig } from 'expo/config'
import { IPHONE_UPDATE_PATH } from '@deslop/runtime/shared/iphone-update-path'
import { iphoneOrigins } from '@deslop/runtime/shared/origins'
${when(hasVariant, `import { iphoneVariant } from './${VARIANT_CONFIG}'`)}
${when(hasTargets, `import { appleTargets } from './${module}/plugins.ts'`)}
const origins = iphoneOrigins(${encode(slug)})
const variant: { ios?: NonNullable<ExpoConfig['ios']>; infoPlist?: Record<string, unknown>; name?: string; plugins?: NonNullable<ExpoConfig['plugins']>; scheme?: string } = ${Boolean.match(hasVariant, {onFalse: Function.constant('{}'), onTrue: () => `iphoneVariant(${encode(options.name)})`})}
const ios = ${encode(options.ios)}

export default {
	${when(options.inlineModule === true, `experiments: { inlineModules: { watchedDirectories: ['${module}/ios'] } },`)}
	${when(options.icon !== undefined, `icon: ${encode(options.icon ?? '')},`)}
	ios: {
		${when(options.auth === true, 'associatedDomains: [`webcredentials:${new URL(origins.authOrigin).hostname}`],')}
		...ios,
		...variant.ios,
		infoPlist: {
			ITSAppUsesNonExemptEncryption: false,
			...${encode(options.ios['infoPlist'] ?? {})},
			${when(options.serverPlist === true, 'DeslopServer: origins.appOrigin,')}
			...variant.infoPlist
		}
	},
	name: variant.name ?? ${encode(options.name)},
	orientation: 'default',
	platforms: ['ios'],
	${when(
		options.plugins !== undefined || hasTargets || hasVariant,
		`plugins: [
		...${encode(options.plugins ?? [])},
		...(variant.plugins ?? []),
		${when(hasTargets, `[appleTargets, { root: './${TARGETS}' }],`)}
	],`
	)}
	runtimeVersion: { policy: 'fingerprint' },
	scheme: variant.scheme ?? origins.scheme,
	slug: ${encode(slug)},
	updates: { checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 3000, url: new URL(IPHONE_UPDATE_PATH, origins.appOrigin).href },
	userInterfaceStyle: '${options.style ?? 'automatic'}'
} satisfies ExpoConfig
`
}

function iphoneFingerprint(native: readonly string[], tools: string, shareIcon?: string) {
	// Both ios/ and the target projection are generated, even in a source archive without the root Git ignore.
	const extraSources = [
		...Array.map(native, filePath => ({filePath, reasons: ['nativeSource'], type: 'dir'})),
		{filePath: tools, reasons: ['nativeGenerator'], type: 'file'},
		...pipe(
			[shareIcon],
			Array.filter(Predicate.isNotUndefined),
			Array.map(filePath => ({filePath, reasons: ['nativeTargetIcon'], type: 'file'}))
		)
	]
	return `const options = ${encode({extraSources, ignorePaths: [`${TARGETS}/**`, 'ios/**']})}\nexport {options as 'module.exports'}\n`
}

const projectTargets = Effect.fnUntraced(function* (
	targets: readonly string[],
	module: string,
	sharedSwift: NonNullable<NativeOptions['sharedSwift']>
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	yield* fs.remove(TARGETS, {force: true, recursive: true})
	yield* fs.makeDirectory(TARGETS, {recursive: true})
	for (const target of targets) {
		const output = path.join(TARGETS, target)
		yield* fs.copy(path.join(TARGET_SOURCES, target), output)
		const swift = path.join(module, target)
		for (const item of yield* fs.readDirectory(swift)) {
			yield* fs.copy(path.join(swift, item), path.join(output, item))
		}
		for (const item of sharedSwift[target] ?? []) {
			yield* fs.copyFile(path.join(module, 'ios', item), path.join(output, item))
		}
	}
})

export const configureIPhone = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const manifest = yield* Schema.decodeEffect(NativeManifest)(yield* fs.readFileString('package.json'))
	const slug = String.replace(manifest.name, /^@[^/]+\//u, '')
	const module = path.join(MODULE_SOURCES, `${slug}-native`)
	const nativeSources = yield* Effect.filter([MODULE_SOURCES, TARGET_SOURCES], fs.exists)
	const targets = yield* pipe(
		nativeSources,
		Array.contains(TARGET_SOURCES),
		Boolean.match({onFalse: () => Effect.succeed([]), onTrue: () => fs.readDirectory(TARGET_SOURCES)})
	)
	yield* projectTargets(targets, module, manifest.config.iphone.sharedSwift ?? {})
	yield* fs.writeFileString(
		'app.config.ts',
		expoConfig(slug, manifest.config.iphone, module, Array.isArrayNonEmpty(targets), yield* fs.exists(VARIANT_CONFIG))
	)
	yield* fs.writeFileString(
		'metro.config.ts',
		`import ExpoMetro from 'expo/metro-config'

import { iphoneMetro } from '@deslop/build/metro'

export default iphoneMetro(ExpoMetro.getDefaultConfig(import.meta.dirname))
`
	)
	yield* fs.writeFileString('.expo/entry.ts', "import '../src/iphone/main.ts'\n")
	yield* fs.writeFileString(
		'fingerprint.config.js',
		iphoneFingerprint(
			nativeSources,
			path.relative(process.cwd(), import.meta.filename),
			manifest.config.iphone.shareIcon
		)
	)
})
