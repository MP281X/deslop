import {Array, Effect, FileSystem, Path, Schema, String} from 'effect'

import {iphoneConfig} from './iphone-config.ts'

const COMPONENTS = 'node_modules/@deslop/components/ios'
const SHARE = 'node_modules/@deslop/share/ios'
const TARGETS = '.expo/targets'
const ICON = '.expo/app.icon'
const TARGET_SOURCES = 'src/targets'
const MODULE_SOURCES = 'src/modules'
// The frame around every app's Home Screen widget.
const WIDGET_SWIFT = Array.map(
	['AppInks', 'KeychainSession', 'widget/WidgetClient', 'widget/WidgetFrame'],
	name => `${COMPONENTS}/${name}.swift`
)
// What a share sheet runs. Only the apps with one depend on it, so a change here builds only theirs.
const SHARE_SWIFT = [
	`${COMPONENTS}/KeychainSession.swift`,
	`${SHARE}/ShareAndForget.swift`,
	`${SHARE}/ShareUploads.swift`
]

export const NativeManifest = Schema.fromJsonString(
	Schema.Struct({config: Schema.Struct({port: Schema.Int, title: Schema.String}), name: Schema.String})
)

const copySwift = Effect.fnUntraced(function* (target: string, files: readonly string[]) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	for (const file of files) yield* fs.copyFile(file, path.join(target, path.basename(file)))
})

const projectTargets = Effect.fnUntraced(function* (options: {
	readonly keychain: string
	readonly module: string
	readonly targets: readonly string[]
}) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	yield* fs.remove(TARGETS, {force: true, recursive: true})
	yield* fs.makeDirectory(TARGETS, {recursive: true})
	for (const target of options.targets) {
		const output = path.join(TARGETS, target)
		yield* fs.copy(path.join(TARGET_SOURCES, target), output)
		yield* fs.copy(path.join(options.module, target), output)
		// Expo compiles ios recursively. A folder named for an extension also joins that target.
		const shared = path.join(options.module, 'ios', target)
		if (yield* fs.exists(shared)) yield* fs.copy(shared, output)
	}
	if (Array.contains(options.targets, 'share')) {
		yield* copySwift(path.join(TARGETS, 'share'), SHARE_SWIFT)
	}
	// An app has one extension for what stands outside it, so its widget joins its Live Activity where it has one.
	const isActive = Array.contains(options.targets, 'activities')
	const widget = path.join(TARGETS, isActive ? 'activities' : 'widget')
	if (!isActive) {
		yield* fs.copy(path.join(import.meta.dirname, 'widget'), widget)
		const own = path.join(options.module, 'widget')
		yield* (yield* fs.exists(own))
			? fs.copy(own, widget)
			: fs.copyFile(path.join(COMPONENTS, 'widget/AppWidget.swift'), path.join(widget, 'AppWidget.swift'))
	}
	yield* copySwift(widget, WIDGET_SWIFT)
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
	yield* projectTargets({keychain: iphoneConfig(manifest).ios.infoPlist.DeslopKeychainGroup, module, targets})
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
