import {Array, Effect, FileSystem, Function, Option, Path, Schema, String, pipe} from 'effect'

const TARGETS = '.expo/targets'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
const VARIANT_CONFIG = 'src/push/iphone-config.ts'
type JsonValue = typeof JsonValue.Type
const JsonValue = Schema.fromJsonString(Schema.Unknown)

function encode(value: JsonValue) {
	return Schema.encodeSync(JsonValue)(value)
}

type NativeManifest = typeof NativeManifest.Type
const NativeManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({
			iphone: Schema.Struct({
				auth: Schema.OptionFromOptional(Schema.Boolean),
				icon: Schema.OptionFromOptional(Schema.String),
				inlineModule: Schema.OptionFromOptional(Schema.Boolean),
				ios: Schema.Record(Schema.String, Schema.Unknown),
				name: Schema.String,
				plugins: Schema.OptionFromOptional(Schema.Array(Schema.String)),
				serverPlist: Schema.OptionFromOptional(Schema.Boolean),
				shareIcon: Schema.OptionFromOptional(Schema.String),
				sharedSwift: Schema.OptionFromOptional(Schema.Record(Schema.String, Schema.Array(Schema.String))),
				style: Schema.OptionFromOptional(Schema.Literal('dark'))
			})
		}),
		name: Schema.String
	})
)
type NativeOptions = NativeManifest['config']['iphone']

function expoConfig(
	slug: string,
	options: NativeOptions,
	module: string,
	present: {readonly targets: boolean; readonly variant: boolean}
) {
	const targetsPlugin = present.targets ? `[appleTargets, { root: './${TARGETS}' }],` : ''
	return `import type { ExpoConfig } from 'expo/config'
import { IPHONE_UPDATE_PATH } from '@deslop/runtime/shared/iphone-update-path'
import { iphoneOrigins } from '@deslop/runtime/shared/origins'
${present.variant ? `import { iphoneVariant } from './${VARIANT_CONFIG}'` : ''}
${present.targets ? `import { appleTargets } from './${module}/plugins.ts'` : ''}
const origins = iphoneOrigins(${encode(slug)})
const variant: { ios?: NonNullable<ExpoConfig['ios']>; infoPlist?: Record<string, unknown>; name?: string; plugins?: NonNullable<ExpoConfig['plugins']>; scheme?: string } = ${present.variant ? `iphoneVariant(${encode(options.name)})` : '{}'}
const ios = ${encode(options.ios)}

export default {
	${Option.contains(options.inlineModule, true) ? `experiments: { inlineModules: { watchedDirectories: ['${module}/ios'] } },` : ''}
	${Option.match(options.icon, {onNone: Function.constant(''), onSome: icon => `icon: ${encode(icon)},`})}
	ios: {
		${Option.contains(options.auth, true) ? 'associatedDomains: [`webcredentials:${new URL(origins.authOrigin).hostname}`],' : ''}
		...ios,
		...variant.ios,
		infoPlist: {
			ITSAppUsesNonExemptEncryption: false,
			...${encode(options.ios['infoPlist'] ?? {})},
			${Option.contains(options.serverPlist, true) ? 'DeslopServer: origins.appOrigin,' : ''}
			...variant.infoPlist
		}
	},
	name: variant.name ?? ${encode(options.name)},
	orientation: 'default',
	platforms: ['ios'],
	${
		Option.isSome(options.plugins) || present.targets || present.variant
			? `plugins: [
		...${encode(Option.getOrElse(options.plugins, Array.empty))},
		...(variant.plugins ?? []),
		${targetsPlugin}
	],`
			: ''
	}
	runtimeVersion: { policy: 'fingerprint' },
	scheme: variant.scheme ?? origins.scheme,
	slug: ${encode(slug)},
	updates: { checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 3000, url: new URL(IPHONE_UPDATE_PATH, origins.appOrigin).href },
	userInterfaceStyle: '${Option.getOrElse(options.style, Function.constant('automatic'))}'
} satisfies ExpoConfig
`
}

function iphoneFingerprint(native: readonly string[], tools: string, shareIcon: Option.Option<string>) {
	// Both ios/ and the target projection are generated, even in a source archive without the root Git ignore.
	const extraSources = [
		...Array.map(native, filePath => ({filePath, reasons: ['nativeSource'], type: 'dir'})),
		{filePath: tools, reasons: ['nativeGenerator'], type: 'file'},
		...pipe(
			shareIcon,
			Option.map(filePath => ({filePath, reasons: ['nativeTargetIcon'], type: 'file'})),
			Option.toArray
		)
	]
	return `const options = ${encode({extraSources, ignorePaths: [`${TARGETS}/**`, 'ios/**']})}\nexport {options as 'module.exports'}\n`
}

const projectTargets = Effect.fnUntraced(function* (
	targets: readonly string[],
	module: string,
	sharedSwift: Option.Option.Value<NativeOptions['sharedSwift']>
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
	const targets = yield* Array.contains(nativeSources, TARGET_SOURCES)
		? fs.readDirectory(TARGET_SOURCES)
		: Effect.succeed([])
	yield* projectTargets(
		targets,
		module,
		Option.getOrElse(manifest.config.iphone.sharedSwift, () => ({}))
	)
	yield* fs.writeFileString(
		'app.config.ts',
		expoConfig(slug, manifest.config.iphone, module, {
			targets: Array.isArrayNonEmpty(targets),
			variant: yield* fs.exists(VARIANT_CONFIG)
		})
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
