import {Array, Record, Schema} from 'effect'
import type {Option} from 'effect'

import {Command, Renderer} from 'effect/ui'
import type {Subscription} from 'effect/ui'
import {HtmlCommand, HtmlKeyboard, HtmlSubscription} from 'effect/ui/html'
import type {Html} from 'effect/ui/html'

export type KeyFields = typeof KeyFields.Type
// An element's handler is typed for any event, so it reads only what the web host reports for a key press.
// oxlint-disable-next-line @deslop/lint/schema-class -- Schema.is guards the host's plain event payload, which a class would never match
export const KeyFields = Schema.Struct({
	alt: Schema.Boolean,
	code: Schema.String,
	composing: Schema.Boolean,
	ctrl: Schema.Boolean,
	editable: Schema.Boolean,
	key: Schema.String,
	meta: Schema.Boolean,
	repeat: Schema.Boolean,
	shift: Schema.Boolean
})
export type KeyPress = typeof KeyPress.Type
export const KeyPress = Schema.declare((input: unknown): input is Html.KeyPayload => Schema.is(KeyFields)(input))

// A component's part attaches the ref, since a ref resolves only in the instance whose Command focuses it; the iPhone never issues it.
export function focusTarget(name: string) {
	const ref = Renderer.ref(name)
	return {focus: Command.asNoop(HtmlCommand.Focus.make({ref})), ref}
}

// Fields, composition, handled and repeated keys, sheets and open menus keep page keys; the iPhone has no document to hear them.
export function pageKeys<M>(messages: Readonly<Record<string, Option.Option<M>>>): Subscription.Subscription<M> {
	const rows: HtmlKeyboard.Shortcut<M>[] = Array.map(Record.toEntries(Record.getSomes(messages)), entry => ({
		key: entry[0],
		message: entry[1]
	}))
	return HtmlSubscription.shortcuts(rows)
}

// A key an element owns fires from its own field too, as Escape closes a search; composition keeps it.
export function ownKey<M>(key: string, message: M) {
	const match = HtmlKeyboard.shortcuts([{key, message, whileTyping: true}])
	return (payload: unknown) => (Schema.is(KeyPress)(payload) ? match(payload) : undefined)
}
