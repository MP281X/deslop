import {Context, Effect, Number, Option, Schema, Stream, SubscriptionRef} from 'effect'

import {UiSchema} from 'effect/ui'

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, ready, or failed with nothing to show. A failed refresh that keeps its content is Ready, under the split's notice.
export type PaneRead = typeof PaneRead.Type
export const PaneRead = UiSchema.TaggedEnum({
	Failed: {
		message: Schema.String,
		// Whether asking again can help; a refusal or a sign-in in progress cannot.
		retry: Schema.Boolean
	},
	Loading: {},
	Ready: {}
})

export const READY = PaneRead.Ready()
export const LOADING = PaneRead.Loading()

// The row the list selects: the one chosen, else, while the detail stands beside the list, the one it opens on, such as the first, so the open Duo never starts on a blank detail with nothing selected. Folded, nothing is selected until a tap.
export function shownItem<Id>(options: {
	readonly beside: boolean
	readonly chosen: Option.Option<Id>
	readonly opensOn: Option.Option<Id>
}) {
	return Option.orElse(options.chosen, () => Option.filter(options.opensOn, () => options.beside))
}

export class DetailPane extends Context.Service<DetailPane, SubscriptionRef.SubscriptionRef<number>>()(
	'@deslop/components/shared/panes/DetailPane'
) {}

// Scope the signal to the split that can draw an implicit detail.
export const reportDetailPane = DetailPane.pipe(
	Effect.serviceOption,
	Effect.map(
		Option.match({
			onNone: () => Stream.empty,
			onSome: pane =>
				Effect.acquireRelease(SubscriptionRef.update(pane, Number.increment), () =>
					SubscriptionRef.update(pane, Number.decrement)
				).pipe(Effect.andThen(Effect.never), Stream.fromEffectDrain, Stream.scoped)
		})
	),
	Stream.unwrap
)
