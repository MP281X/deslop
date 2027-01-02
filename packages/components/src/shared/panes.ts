import {Option, Schema} from 'effect'

import {UiSchema} from 'effect/ui'

import {VERSION_MISMATCH, couldNotLoad} from './format.ts'
import {SymbolName} from './model.ts'

// The one thing that can help where something is not there; `busy` while it is under way, which its label then says.
export class Act extends Schema.Class<Act, {readonly brand: unique symbol}>('@deslop/components/panes/Act')({
	busy: Schema.Boolean,
	label: Schema.String,
	symbol: SymbolName
}) {}
export const RETRY = Act.make({busy: false, label: 'Retry', symbol: 'arrow.clockwise'})

// Why what a page still shows may not be current, and what can help: Retry, or Update once the app and its server are different versions. The shell's `retry` does either.
export type Notice = {readonly act: Option.Option<Act>; readonly text: string}

// The version mismatch in a notice, as an iPhone page's own bar takes it.
export class MismatchBar extends Schema.Class<MismatchBar, {readonly brand: unique symbol}>(
	'@deslop/components/panes/MismatchBar'
)({act: Schema.OptionFromOptionalKey(Act), text: Schema.String}) {}

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, ready, failed with nothing to show, or out of the app's reach until it is updated. A failed refresh that keeps its content is Ready, under the split's notice.
export type PaneRead = typeof PaneRead.Type
export const PaneRead = UiSchema.TaggedEnum({
	// Titled by what the pane lists, “Couldn’t load notes”, with why under it, as `paneRead` in the runtime words it, and Retry always beside it. A refusal or a sign-in replaces the whole screen instead.
	Failed: {cause: Schema.String, noun: Schema.String},
	Loading: {},
	// The app and its server are different versions: Update stands beside it, or nothing while the update is on its way.
	Outdated: {act: Schema.OptionFromOptionalKey(Act), cause: Schema.OptionFromOptionalKey(Schema.String)},
	Ready: {}
})

export const READY = PaneRead.Ready()
export const LOADING = PaneRead.Loading()

// What a pane with nothing to show says, and what can help.
export function paneProblem(read: PaneRead) {
	return PaneRead.match(read, {
		Failed: failed => Option.some({act: Option.some(RETRY), cause: failed.cause, title: couldNotLoad(failed.noun)}),
		Loading: () => Option.none(),
		Outdated: outdated =>
			Option.some({act: outdated.act, cause: Option.getOrUndefined(outdated.cause), title: VERSION_MISMATCH}),
		Ready: () => Option.none()
	})
}
