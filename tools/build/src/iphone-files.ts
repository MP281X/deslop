import {Array, Effect, FileSystem, Function, Option, Path, Schema, String, pipe} from 'effect'

import {bundleIds} from '@deslop/runtime/shared/bundle-id'

const TARGETS = '.expo/targets'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
const VARIANT_CONFIG = 'src/push/iphone-config.ts'
export type JsonValue = typeof JsonValue.Type
export const JsonValue = Schema.fromJsonString(Schema.Unknown)

function encode(value: JsonValue) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- The Expo config template interpolates values decoded from manifest JSON and generated strings only.
	return Schema.encodeSync(JsonValue)(value)
}

export type NativeManifest = typeof NativeManifest.Type
export const NativeManifest = Schema.fromJsonString(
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
		bundleIdentifier: ${encode(bundleIds(slug).release)},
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
	scheme: variant.scheme ?? origins.scheme,
	slug: ${encode(slug)},
	userInterfaceStyle: '${Option.getOrElse(options.style, Function.constant('automatic'))}'
} satisfies ExpoConfig
`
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
	// Expo substitutes EXPO_PUBLIC_* in the origins after Effect UI prebundles the rest.
	yield* fs.writeFileString(
		'metro.config.ts',
		`import { NativeMetro } from '@effect/ui-native/node'
import ExpoMetro from 'expo/metro-config'

export default NativeMetro.withEffectUi(ExpoMetro.getDefaultConfig(import.meta.dirname), {
	external: ['@deslop/runtime/shared/origins'],
	platforms: ['ios']
})
`
	)
	yield* fs.writeFileString(
		'fingerprint.config.js',
		`const options = ${encode({
			extraSources: [
				...Array.map(nativeSources, filePath => ({filePath, reasons: ['nativeSource'], type: 'dir'})),
				{filePath: path.relative(process.cwd(), import.meta.filename), reasons: ['nativeGenerator'], type: 'file'},
				...pipe(
					manifest.config.iphone.shareIcon,
					Option.map(filePath => ({filePath, reasons: ['nativeTargetIcon'], type: 'file'})),
					Option.toArray
				)
			],
			ignorePaths: [`${TARGETS}/**`, 'ios/**']
		})}\nexport {options as 'module.exports'}\n`
	)
})
