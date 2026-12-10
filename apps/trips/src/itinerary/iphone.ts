import type {View} from 'effect/ui'

import type {Components} from '@deslop/components/components'
import type {PaneLeaf} from '@deslop/components/model'
import type {PhoneHost} from '@deslop/components/native/grouped'
import type {Content} from '@deslop/components/native/pane'

export type PhoneLeaf = PaneLeaf<Content<never>>
export type PhoneUi = Components<PhoneHost, PhoneLeaf, View.Content<never>>
