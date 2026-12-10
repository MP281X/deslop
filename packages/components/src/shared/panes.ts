import {Context, Effect, Option, Stream, SubscriptionRef} from 'effect'

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, failed with nothing to show, or ready.
export type PaneRead = {
	readonly loading: boolean
	readonly problem: Option.Option<string>
	// Whether asking again can help; a refusal cannot.
	readonly retry: boolean
}

export const READY: PaneRead = {loading: false, problem: Option.none(), retry: false}

export function isWide(size: {height: number; width: number}) {
	return size.width >= 640 && (size.width >= 800 || size.height >= 600)
}

export class DetailPane extends Context.Service<DetailPane, SubscriptionRef.SubscriptionRef<boolean>>()(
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
							Effect.acquireRelease(SubscriptionRef.set(pane, true), () => SubscriptionRef.set(pane, false)),
							Effect.never
						)
					)
				)
		})
	)
)
