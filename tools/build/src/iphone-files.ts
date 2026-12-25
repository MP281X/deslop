import {Array, Effect, FileSystem, Option, Path, Schema, String} from 'effect'

import {bundleIds} from '@deslop/runtime/shared/bundle-id'

const TARGETS = '.expo/targets'
const ICON = '.expo/app.icon'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
const VARIANT_CONFIG = 'src/push/iphone-config.ts'
const TEAM = '99K7MQUK7F'
type JsonValue = typeof JsonValue.Type
export const JsonValue = Schema.fromJsonString(Schema.Unknown)

function encode(value: JsonValue) {
	// oxlint-disable-next-line effecttsgo/schema-sync -- The Expo config template interpolates values decoded from manifest JSON and generated strings only.
	return Schema.encodeSync(JsonValue)(value)
}

type NativeManifest = typeof NativeManifest.Type
export const NativeManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({
			iphone: Schema.Struct({
				ios: Schema.Record(Schema.String, Schema.Unknown).pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
				plugins: Schema.OptionFromOptional(Schema.Array(Schema.String)),
				sharedSwift: Schema.OptionFromOptional(Schema.Record(Schema.String, Schema.Array(Schema.String)))
			}),
			title: Schema.String
		}),
		name: Schema.String
	})
)
type NativeOptions = NativeManifest['config']['iphone']

type Parts = {
	// The app's own Swift, beside its JavaScript rather than in a pod of its own.
	readonly inline: boolean
	// A share sheet queues in the app group what the app sends again, and signs in with the app's own session.
	readonly share: boolean
	readonly targets: boolean
	readonly variant: boolean
}

function expoConfig(slug: string, config: NativeManifest['config'], module: string, parts: Parts) {
	const bundle = bundleIds(slug).release
	const keychain = `${TEAM}.group.${bundle}`
	const targetsPlugin = parts.targets ? `[appleTargets, { root: './${TARGETS}' }],` : ''
	return `import type { ExpoConfig } from 'expo/config'
import { IPHONE_UPDATE_PATH, iphoneOrigins } from '@deslop/runtime/shared/origins'
${parts.variant ? `import { iphoneVariant } from './${VARIANT_CONFIG}'` : ''}
${parts.targets ? `import { appleTargets } from './${module}/plugins.ts'` : ''}
const origins = iphoneOrigins(${encode(slug)})
const variant: { entitlements?: Record<string, string>; infoPlist?: Record<string, unknown>; name?: string; scheme?: string } = ${parts.variant ? `iphoneVariant(${encode(config.title)})` : '{}'}
const ios = ${encode(config.iphone.ios)}

export default {
	${parts.inline ? `experiments: { inlineModules: { watchedDirectories: ['${module}/ios'] } },` : ''}
	ios: {
		appleTeamId: ${encode(TEAM)},
		associatedDomains: ['webcredentials:' + new URL(origins.gatewayOrigin).hostname],
		bundleIdentifier: ${encode(bundle)},
		deploymentTarget: '27.1',
		icon: './${ICON}',
		...ios,
		entitlements: {
			'aps-environment': 'production',
			${
				parts.share
					? `'com.apple.security.application-groups': [${encode(`group.${bundle}`)}],
			'keychain-access-groups': [${encode(keychain)}],`
					: ''
			}
			...${encode(config.iphone.ios['entitlements'] ?? {})},
			...variant.entitlements
		},
		infoPlist: {
			ITSAppUsesNonExemptEncryption: false,
			// A silent push takes back a notification that no longer holds.
			UIBackgroundModes: ['remote-notification'],
			${parts.share ? `DeslopKeychainGroup: ${encode(keychain)}, DeslopServer: origins.appOrigin,` : ''}
			...${encode(config.iphone.ios['infoPlist'] ?? {})},
			...variant.infoPlist
		}
	},
	name: variant.name ?? ${encode(config.title)},
	orientation: 'default',
	platforms: ['ios'],
	plugins: [
		...${encode(Option.getOrElse(config.iphone.plugins, Array.empty))},
		${targetsPlugin}
	],
	// The native key, once \`prepare\` knows it: the server's updates name it, and a phone takes no other.
	runtimeVersion: process.env.DESLOP_RUNTIME_VERSION ?? 'unprepared',
	scheme: variant.scheme ?? origins.scheme,
	slug: ${encode(slug)},
	// Opening never waits for an update. Expo looks for one behind it, so a version that hangs is replaced at the next start.
	updates: { checkAutomatically: 'ON_LOAD', fallbackToCacheTimeout: 0, url: new URL(IPHONE_UPDATE_PATH, origins.appOrigin).href },
	userInterfaceStyle: 'automatic'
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
			// A package's file is named by its import, such as '@deslop/components/ios/ShareAndForget.swift'; any other is the module's own.
			const source = String.startsWith(item, '@') ? path.join('node_modules', item) : path.join(module, 'ios', item)
			yield* fs.copyFile(source, path.join(output, path.basename(item)))
		}
	}
})

export const configureIPhone = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const manifest = yield* Schema.decodeEffect(NativeManifest)(yield* fs.readFileString('package.json'))
	const slug = String.replace(manifest.name, /^@[^/]+\//u, '')
	const module = path.join(MODULE_SOURCES, `${slug}-native`)
	const targets = yield* (yield* fs.exists(TARGET_SOURCES)) ? fs.readDirectory(TARGET_SOURCES) : Effect.succeed([])
	const share = Array.contains(targets, 'share')
	const inline =
		(yield* fs.exists(path.join(module, 'ios'))) && !(yield* fs.exists(path.join(module, 'expo-module.config.json')))
	yield* projectTargets(
		targets,
		module,
		Option.getOrElse(manifest.config.iphone.sharedSwift, () => ({}))
	)
	// The app's picture on one ground for every app, with none of the glass iOS adds by itself.
	yield* fs.makeDirectory(path.join(ICON, 'Assets'), {recursive: true})
	yield* fs.copyFile(path.join(import.meta.dirname, 'app-icon.json'), path.join(ICON, 'icon.json'))
	yield* fs.copyFile('src/iphone/icon.png', path.join(ICON, 'Assets/icon.png'))
	yield* fs.writeFileString(
		'app.config.ts',
		expoConfig(slug, manifest.config, module, {
			inline,
			share,
			targets: Array.isArrayNonEmpty(targets),
			variant: yield* fs.exists(VARIANT_CONFIG)
		})
	)
	// Expo substitutes EXPO_PUBLIC_* in the origins after Effect UI prebundles the rest, which leaves a module out only by its name: one name for them, however an import spells it.
	yield* fs.writeFileString(
		'metro.config.ts',
		`import { NativeMetro } from '@effect/ui-native/node'
import ExpoMetro from 'expo/metro-config'

const ORIGINS = '@deslop/runtime/shared/origins'
const config = ExpoMetro.getDefaultConfig(import.meta.dirname)

export default NativeMetro.withEffectUi({
	...config,
	resolver: {
		...config.resolver,
		resolveRequest: (context, name, platform) =>
			context.resolveRequest(context, /^(\\.|.*[#/]shared)\\/origins(\\.ts)?$/.test(name) ? ORIGINS : name, platform)
	}
}, {
	external: [ORIGINS],
	platforms: ['ios']
})
`
	)
	// Expo resolves app.config.ts. Fingerprint the generated extension files too, including the selected shared Swift.
	const nativeSources = yield* Effect.filter([MODULE_SOURCES, TARGETS], fs.exists)
	yield* fs.writeFileString(
		'fingerprint.config.js',
		`const options = ${encode({
			extraSources: [
				...Array.map(nativeSources, filePath => ({filePath, reasons: ['nativeSource'], type: 'dir'})),
				...(share ? [{filePath: 'src/iphone/icon.png', reasons: ['nativeTargetIcon'], type: 'file'}] : [])
			],
			ignorePaths: ['ios/**'],
			// Where pnpm keeps a package and what the app's scripts are called reach no phone. The runtime version is the fingerprint itself.
			sourceSkips: ['AutolinkingConfigPaths', 'ExpoConfigRuntimeVersionIfString', 'PackageJsonScriptsAll']
		})}\nexport {options as 'module.exports'}\n`
	)
})
