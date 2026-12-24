import {Option, Schema} from 'effect'

import {UiSchema} from 'effect/ui'

import {couldNotLoad, updateToRead} from './format.ts'

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, ready, failed with nothing to show, or out of the app's reach until it is updated. A failed refresh that keeps its content is Ready, under the split's notice.
export type PaneRead = typeof PaneRead.Type
export const PaneRead = UiSchema.TaggedEnum({
	// Titled by what the pane lists, “Couldn’t load notes”, with why under it, as `paneRead` in the runtime words it, and Retry always beside it. A refusal or a sign-in replaces the whole screen instead.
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
