import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {defaultSystem} from './expo-ui.ts'

// SwiftUI at the components package's own @expo/ui, for an app that lays out a native document of its own.
export const documentSystem = defaultSystem(expoUiPackage)
