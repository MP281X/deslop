import {Native} from '@effect/ui-native'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {DuoDisplay} from '@deslop/components/native/duo'
import {expoUi} from '@deslop/components/native/expo-ui'
import {NativeTheme} from '@deslop/components/native/theme'

import {scopeApp} from '#app'

import {NativeWorkspace} from '#list/iphone.ts'
import {SourceBrowser} from '#search/screen.ts'

const system = expoUi(expoUiPackage.version)

export const ScopeIPhoneApp = scopeApp(true)(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme =>
		DuoDisplay(h, {
			key: 'inspector-pose',
			view: pose =>
				SourceBrowser(h, {
					key: `source:${screen.directorySource ?? ''}:${screen.range}`,
					props: {app: screen.directorySource, range: screen.range},
					view: filter => NativeWorkspace(h, screen, filter, pose, scheme, system)
				})
		})
	)
)
