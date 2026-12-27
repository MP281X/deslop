import {Array, Effect, FileSystem, Function, Option, Path, Predicate, Record, Schema, String} from 'effect'

import {APP_TINTS} from '@deslop/components/tokens'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'

import {ReleaseError} from './release-steps.ts'

const TARGETS = '.expo/targets'
const ICON = '.expo/app.icon'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
const VARIANT_CONFIG = 'src/push/iphone-config.ts'
const TEAM = '99K7MQUK7F'
const REACT_NATIVE = '.expo/react-native.js'
// `get Name() { … return require('./file').member; },`, whose member can stand on its own line, or be absent for the whole module.
const REACT_NATIVE_EXPORT =
	/^ {2}get (?<name>\w+)\(\)(?:(?!^ {2}\},$)[^])*?return require\('\.\/(?<file>[^']+)'\)(?:\s*\.(?<member>\w+))?;/gmu
// The frame around every app's Home Screen widget.
const WIDGET_SWIFT = ['AppInks', 'ShareUploads', 'widget/WidgetClient', 'widget/WidgetFrame'] as const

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
	// The Keychain group the app shares its session in with its extensions.
	readonly keychain: string
	// A share sheet queues in the app group what the app sends again.
	readonly share: boolean
	readonly variant: boolean
}

function expoConfig(slug: string, config: NativeManifest['config'], module: string, parts: Parts) {
	const bundle = bundleIds(slug).release
	const tint = Record.get<string, Readonly<Record<string, string>>>(APP_TINTS, slug)
	return `import type { ExpoConfig } from 'expo/config'
import { IPHONE_UPDATE_PATH, iphoneOrigins } from '@deslop/runtime/shared/origins'
${parts.variant ? `import { iphoneVariant } from './${VARIANT_CONFIG}'` : ''}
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
			${parts.share ? `'com.apple.security.application-groups': [${encode(`group.${bundle}`)}],` : ''}
			'keychain-access-groups': [${encode(parts.keychain)}],
			...${encode(config.iphone.ios['entitlements'] ?? {})},
			...variant.entitlements
		},
		infoPlist: {
			ITSAppUsesNonExemptEncryption: false,
			// A silent push takes back a notification that no longer holds.
			UIBackgroundModes: ['remote-notification'],
			// What the extensions read of the app: its server, the session they share, as expo-secure-store names it, and its colour.
			DeslopKeychainGroup: ${encode(parts.keychain)},
			DeslopServer: origins.appOrigin,
			DeslopSessionAccount: 'auth.session',
			DeslopSessionService: 'app:no-auth',
			${Option.match(tint, {onNone: Function.constant(''), onSome: found => `DeslopTint: ${encode(found)},`})}
			...${encode(config.iphone.ios['infoPlist'] ?? {})},
			...variant.infoPlist
		}
	},
	name: variant.name ?? ${encode(config.title)},
	orientation: 'default',
	platforms: ['ios'],
	plugins: [
		...${encode(Option.getOrElse(config.iphone.plugins, Array.empty))},
		['@bacons/apple-targets', { root: './${TARGETS}' }]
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

const projectTargets = Effect.fnUntraced(function* (options: {
	readonly keychain: string
	readonly module: string
	readonly sharedSwift: Option.Option.Value<NativeOptions['sharedSwift']>
	readonly targets: readonly string[]
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const components = 'node_modules/@deslop/components/ios'
	yield* fs.remove(TARGETS, {force: true, recursive: true})
	yield* fs.makeDirectory(TARGETS, {recursive: true})
	for (const target of options.targets) {
		const output = path.join(TARGETS, target)
		yield* fs.copy(path.join(TARGET_SOURCES, target), output)
		yield* fs.copy(path.join(options.module, target), output)
		const shared = Array.map(options.sharedSwift[target] ?? [], item => {
			// A package's file is named by its import, such as '@deslop/components/ios/ShareAndForget.swift'; any other is the module's own.
			const source = String.startsWith(item, '@')
				? path.join('node_modules', item)
				: path.join(options.module, 'ios', item)
			return {file: path.join(output, path.basename(item)), source}
		})
		for (const item of shared) yield* fs.copyFile(item.source, item.file)
	}
	// An app has one extension for what stands outside it, so its widget joins its Live Activity where it has one.
	const isActive = Array.contains(options.targets, 'activities')
	const widget = path.join(TARGETS, isActive ? 'activities' : 'widget')
	if (!isActive) {
		yield* fs.copy(path.join(import.meta.dirname, 'widget'), widget)
		const own = path.join(options.module, 'widget')
		yield* (yield* fs.exists(own))
			? fs.copy(own, widget)
			: fs.copyFile(path.join(components, 'widget/AppWidget.swift'), path.join(widget, 'AppWidget.swift'))
	}
	for (const name of WIDGET_SWIFT) {
		yield* fs.copyFile(path.join(components, `${name}.swift`), path.join(widget, `${path.basename(name)}.swift`))
	}
	yield* fs.copyFile('src/iphone/icon.png', path.join(widget, 'icon.png'))
	// A file of its own, as apple-targets adds the app's App Group to entitlements it is given, and the widget needs none.
	yield* fs.writeFileString(
		path.join(widget, 'widget.entitlements'),
		`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>keychain-access-groups</key>
    <array>
      <string>${options.keychain}</string>
    </array>
  </dict>
</plist>
`
	)
})

// React Native's index as named exports, so Expo can drop those no module imports. Its own is one CommonJS object, kept whole.
const projectReactNative = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const index = yield* fs.readFileString('node_modules/react-native/index.js')
	const getters = Array.fromIterable(String.matchAll(index, /^ {2}get \w+\(\)/gmu))
	const exported = Array.map(Array.fromIterable(String.matchAll(index, REACT_NATIVE_EXPORT)), match => {
		const found = match.groups ?? {}
		return `export ${Predicate.isUndefined(found['member']) ? `* as ${found['name']}` : `{${found['member']} as ${found['name']}}`} from '../node_modules/react-native/${found['file']}'\n`
	})
	if (Array.isArrayEmpty(getters) || exported.length !== getters.length) {
		return yield* ReleaseError.make({
			message: `Read ${exported.length} of the ${getters.length} exports in React Native's index`
		})
	}
	yield* fs.writeFileString(REACT_NATIVE, Array.join(exported, ''))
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
	// Where each app has kept its session since before it had extensions: another group would sign everybody out.
	const keychain = `${TEAM}.${share ? 'group.' : ''}${bundleIds(slug).release}`
	yield* projectTargets({
		keychain,
		module,
		sharedSwift: Option.getOrElse(manifest.config.iphone.sharedSwift, () => ({})),
		targets
	})
	// The app's picture on one ground for every app, with none of the glass iOS adds by itself.
	yield* fs.makeDirectory(path.join(ICON, 'Assets'), {recursive: true})
	yield* fs.copyFile(path.join(import.meta.dirname, 'app-icon.json'), path.join(ICON, 'icon.json'))
	yield* fs.copyFile('src/iphone/icon.png', path.join(ICON, 'Assets/icon.png'))
	yield* fs.writeFileString(
		'app.config.ts',
		expoConfig(slug, manifest.config, module, {inline, keychain, share, variant: yield* fs.exists(VARIANT_CONFIG)})
	)
	yield* projectReactNative
	// Expo substitutes EXPO_PUBLIC_* in the origins after Effect UI prebundles the rest, which leaves a module out only by its name: one name for them, however an import spells it.
	yield* fs.writeFileString(
		'metro.config.ts',
		`import { NativeMetro } from '@effect/ui-native/node'
import ExpoMetro from 'expo/metro-config'
import { join } from 'node:path'

// Expo reads these after this file, also when Xcode bundles.
process.env.EXPO_UNSTABLE_METRO_OPTIMIZE_GRAPH = '1'
process.env.EXPO_UNSTABLE_TREE_SHAKING = '1'

const ORIGINS = '@deslop/runtime/shared/origins'
const config = ExpoMetro.getDefaultConfig(import.meta.dirname)

export default NativeMetro.withEffectUi({
	...config,
	// Expo prints a cached module's comments again, so a second release would differ from the first.
	...(process.env.NODE_ENV === 'production' && { cacheStores: [] }),
	resolver: {
		...config.resolver,
		resolveRequest: (context, name, platform) => {
			if (!context.dev) {
				// Effect UI draws without React's renderer.
				if (name.endsWith('/Renderer/shims/ReactFabric')) return { type: 'empty' }
				// React Native's own packages keep its index: their imports would hold its lists and scroll views in the bundle.
				if (name === 'react-native' && !context.originModulePath.includes('/node_modules/@react-native/')) {
					return { filePath: join(import.meta.dirname, ${encode(REACT_NATIVE)}), type: 'sourceFile' }
				}
			}
			return context.resolveRequest(context, /^(\\.|.*[#/]shared)\\/origins(\\.ts)?$/.test(name) ? ORIGINS : name, platform)
		}
	}
}, {
	external: [ORIGINS],
	platforms: ['ios']
})
`
	)
	// Expo follows the app icon and plugin configs, not inline Swift or the generated extensions.
	const nativeSources = yield* Effect.filter([MODULE_SOURCES, TARGETS, '../../.github/iphone'], fs.exists)
	yield* fs.writeFileString(
		'fingerprint.config.js',
		`import { DEFAULT_SOURCE_SKIPS, SourceSkips } from 'expo/fingerprint'
const options = {
	extraSources: ${encode(Array.map(nativeSources, filePath => ({filePath, reasons: ['nativeSource'], type: 'dir'})))},
	hashAlgorithm: 'sha256',
	ignorePaths: ['ios/**'],
	sourceSkips: DEFAULT_SOURCE_SKIPS | SourceSkips.PackageJsonScriptsAll
}
export {options as 'module.exports'}
`
	)
})
