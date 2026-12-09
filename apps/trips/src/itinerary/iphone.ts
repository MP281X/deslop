import type {Native} from '@effect/ui-native'

import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'

export type PhoneHost = Native.H<never>
export type PhoneLeaf = PaneLeaf<Native.NoTextInput<never>>
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>>
