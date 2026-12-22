import {
	Array,
	Context,
	Effect,
	Number,
	Option,
	Order,
	Record,
	Schema,
	Stream,
	Struct,
	SubscriptionRef,
	Tuple,
	pipe
} from 'effect'

import {UiSchema} from 'effect/ui'

import {couldNotLoad, updateToRead} from './format.ts'

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, ready, failed with nothing to show, or out of the app's reach until it is updated. A failed refresh that keeps its content is Ready, under the split's notice.
export type PaneRead = typeof PaneRead.Type
export const PaneRead = UiSchema.TaggedEnum({
	// Titled by what the pane lists, “Couldn’t load notes”, with why under it, such as `RECONNECTING`, and Retry always beside it. A refusal or a sign-in replaces the whole screen instead.
	Failed: {cause: Schema.String, noun: Schema.String},
	Loading: {},
	// The app no longer reads what its server sends, which only its update mends: no Retry stands beside it.
	Outdated: {app: Schema.String, noun: Schema.String},
	Ready: {}
})

export const READY = PaneRead.Ready()
export const LOADING = PaneRead.Loading()

// What a pane with nothing to show says, and whether asking again can help.
export function paneProblem(read: PaneRead) {
	return PaneRead.match(read, {
		Failed: failed => Option.some({cause: failed.cause, retry: true, title: couldNotLoad(failed.noun)}),
		Loading: () => Option.none(),
		Outdated: outdated =>
			Option.some({cause: updateToRead(outdated.app), retry: false, title: couldNotLoad(outdated.noun)}),
		Ready: () => Option.none()
	})
}

// The row the list selects: the one chosen, else, while the detail stands beside the list, the one it opens on, such as the first, so the open Duo never starts on a blank detail with nothing selected. Folded, nothing is selected until a tap.
export function shownItem<Id>(options: {
	readonly beside: boolean
	readonly chosen: Option.Option<Id>
	readonly opensOn: Option.Option<Id>
}) {
	return Option.orElse(options.chosen, () => Option.filter(options.opensOn, () => options.beside))
}

// Rows in the order the person last saw while they hold the list, a row open or chosen or the pointer over it: a live re-sort waits until they let go. Rows still there keep their places, new ones join at the end in their new order, and gone ones leave.
export function stableOrder<A>(
	rows: readonly A[],
	options: {readonly held: boolean; readonly id: (row: A) => string; readonly shown: readonly string[]}
) {
	if (!options.held) return rows
	const places = Record.fromEntries(Array.map(options.shown, (id, index) => Tuple.make(id, index)))
	return pipe(
		rows,
		Array.map((row, index) => ({
			place: pipe(
				places,
				Record.get(options.id(row)),
				Option.getOrElse(() => options.shown.length + index)
			),
			row
		})),
		Array.sortWith(Struct.get('place'), Order.Number),
		Array.map(Struct.get('row'))
	)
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
