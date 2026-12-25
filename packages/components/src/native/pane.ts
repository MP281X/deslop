import type {Native} from '@effect/ui-native'

export type Content<M> = Native.NoTextInput<M>
export type Leaf<M> = Exclude<Content<M>, readonly unknown[]>
export type PhoneHost = Native.H<never>
