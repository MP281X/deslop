import {Context, Effect, Schema} from 'effect'

// What a launch has come to show: its first frame, which may still be a wait; what it was opened for, and whether that is a saved copy; or a sign-in or a refusal in its place.
export type LaunchShown = typeof LaunchShown.Type
export const LaunchShown = Schema.TaggedUnion({Content: {kept: Schema.Boolean}, Frame: {}, Problem: {}})

// Only an iPhone app measures its launch.
export const LaunchSink = Context.Reference<(shown: LaunchShown) => Effect.Effect<void>>(
	'@deslop/runtime/client/launch/LaunchSink',
	{defaultValue: () => () => Effect.void}
)
