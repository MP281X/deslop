import {Array, Record, Schema} from 'effect'
import type {Option} from 'effect'

import {Command, Renderer} from 'effect/ui'
import type {Subscription} from 'effect/ui'
import {HtmlCommand, HtmlKeyboard, HtmlSubscription} from 'effect/ui/html'

export type Offset = typeof Offset.Type
// oxlint-disable-next-line @deslop/lint/absence-is-option -- HtmlKeyboard reads the host payload directly. Plain inputs report null selection offsets.
export const Offset = Schema.NullOr(Schema.Finite)

export type KeyPress = typeof KeyPress.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- The web host delivers a plain key payload, which Schema.is must accept without decoding.
export const KeyPress = Schema.Struct({
	alt: Schema.Boolean,
	code: Schema.String,
	composing: Schema.Boolean,
	ctrl: Schema.Boolean,
	editable: Schema.Boolean,
	key: Schema.String,
	meta: Schema.Boolean,
	repeat: Schema.Boolean,
	selectionEnd: Offset,
	selectionStart: Offset,
	shift: Schema.Boolean
})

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
