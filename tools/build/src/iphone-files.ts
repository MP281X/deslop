import {Array, Effect, FileSystem, Option, Path, Schema, String} from 'effect'

import {keychainGroup} from './iphone-config.ts'

const TARGETS = '.expo/targets'
const ICON = '.expo/app.icon'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
// The frame around every app's Home Screen widget.
const WIDGET_SWIFT = ['AppInks', 'ShareUploads', 'widget/WidgetClient', 'widget/WidgetFrame'] as const

type NativeManifest = typeof NativeManifest.Type
export const NativeManifest = Schema.fromJsonString(
	Schema.Struct({
		config: Schema.Struct({
			iphone: Schema.Struct({
				sharedSwift: Schema.OptionFromOptional(Schema.Record(Schema.String, Schema.Array(Schema.String)))
			}),
			title: Schema.String
		}),
		name: Schema.String
	})
)
type NativeOptions = NativeManifest['config']['iphone']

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

export const configureIPhone = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const manifest = yield* Schema.decodeEffect(NativeManifest)(yield* fs.readFileString('package.json'))
	const slug = String.replace(manifest.name, /^@[^/]+\//u, '')
	const module = path.join(MODULE_SOURCES, `${slug}-native`)
	const targets = yield* (yield* fs.exists(TARGET_SOURCES)) ? fs.readDirectory(TARGET_SOURCES) : Effect.succeed([])
	yield* projectTargets({
		keychain: keychainGroup(slug, {share: Array.contains(targets, 'share')}),
		module,
		sharedSwift: Option.getOrElse(manifest.config.iphone.sharedSwift, () => ({})),
		targets
	})
	// The app's picture on one ground for every app, with none of the glass iOS adds by itself.
	yield* fs.makeDirectory(path.join(ICON, 'Assets'), {recursive: true})
	yield* fs.copyFile(path.join(import.meta.dirname, 'app-icon.json'), path.join(ICON, 'icon.json'))
	yield* fs.copyFile('src/iphone/icon.png', path.join(ICON, 'Assets/icon.png'))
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
	// Expo follows the app icon and plugin configs, not inline Swift or the generated extensions.
	const nativeSources = yield* Effect.filter([MODULE_SOURCES, TARGETS, '../../.github/iphone'], fs.exists)
	yield* fs.writeFileString(
		'fingerprint.config.js',
		`import { DEFAULT_SOURCE_SKIPS, SourceSkips } from 'expo/fingerprint'
const options = {
	extraSources: ${yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(Array.map(nativeSources, filePath => ({filePath, reasons: ['nativeSource'], type: 'dir'})))},
	hashAlgorithm: 'sha256',
	ignorePaths: ['ios/**'],
	sourceSkips: DEFAULT_SOURCE_SKIPS | SourceSkips.PackageJsonScriptsAll
}
export {options as 'module.exports'}
`
	)
})
