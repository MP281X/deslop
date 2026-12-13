import {Context, Effect, Number, Option, Stream, SubscriptionRef} from 'effect'

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, failed with nothing to show, or ready.
export type PaneRead = {
	readonly loading: boolean
	readonly problem: Option.Option<string>
	// Whether asking again can help; a refusal cannot.
	readonly retry: boolean
}

export const READY: PaneRead = {loading: false, problem: Option.none(), retry: false}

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
export const reportDetailPane = Stream.unwrap(
	Effect.map(
		Effect.serviceOption(DetailPane),
		Option.match({
			onNone: () => Stream.empty,
			onSome: pane =>
				Stream.scoped(
					Stream.fromEffectDrain(
						Effect.andThen(
							Effect.acquireRelease(SubscriptionRef.update(pane, Number.increment), () =>
								SubscriptionRef.update(pane, Number.decrement)
							),
							Effect.never
						)
					)
				)
		})
	)
)
