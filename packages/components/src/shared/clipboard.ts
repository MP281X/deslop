import {Effect, Option, Schema} from 'effect'

export type ClipboardKind = typeof ClipboardKind.Type
const ClipboardKind = Schema.Literals(['image', 'link', 'text'])

// The id iOS gives one copy on the clipboard, which changes with each new copy.
export type CopyId = typeof CopyId.Type
export const CopyId = Schema.String.pipe(Schema.brand('CopyId'))

export type ClipboardMetadata = typeof ClipboardMetadata.Type
export const ClipboardMetadata = Schema.Struct({
	answered: Schema.Boolean,
	id: CopyId,
	kind: Schema.OptionFromOptionalKey(ClipboardKind)
})

export type ClipboardRevision = (
	classify: boolean,
	answered: Option.Option<CopyId>
) => Effect.Effect<ClipboardMetadata, ClipboardCheckError>

export class ClipboardCheckError extends Schema.TaggedError<ClipboardCheckError>()('ClipboardCheckError', {
	cause: Schema.OptionFromOptional(Schema.Unknown),
	message: Schema.String
}) {}

export type ClipboardOffer<A, E> = {
	readonly ask: (kind: ClipboardKind) => Effect.Effect<boolean>
	readonly read: (kind: ClipboardKind) => Effect.Effect<Option.Option<A>, E>
	readonly revision: ClipboardRevision
}

const readApprovedCopy = Effect.fnUntraced(function* <A, E>(
	offer: ClipboardOffer<A, E>,
	active: () => boolean,
	id: CopyId,
	kind: ClipboardKind
) {
	if (!active()) return {changed: false}
	if ((yield* offer.revision(false, Option.none())).id !== id) return {changed: true}
	if (!active()) return {changed: false}
	const result = yield* Effect.result(Effect.uninterruptible(offer.read(kind)))
	if ((yield* offer.revision(false, Option.some(id))).id !== id) return {changed: true}
	if (!active()) return {changed: false}
	return {changed: false, result: Effect.fromResult(result)}
})

export const inspectClipboard = Effect.fn('Clipboard.inspectClipboard')(function* <A, E>(
	offer: ClipboardOffer<A, E>,
	active: () => boolean,
	options: {accountChanged: boolean}
) {
	if (!active()) return {changed: false}
	const copy = yield* offer.revision(true, Option.none())
	if (!active()) return {changed: false}
	if (options.accountChanged) {
		if (!copy.answered) yield* offer.revision(false, Option.some(copy.id))
		return {changed: false}
	}
	if (copy.answered) return {changed: false}
	// The alert's wording describes this revision; a newer copy needs its own approval.
	if ((yield* offer.revision(false, Option.none())).id !== copy.id) return {changed: true}
	if (Option.isNone(copy.kind) || !active()) return {changed: false}
	if (!(yield* offer.ask(copy.kind.value))) {
		return {changed: (yield* offer.revision(false, Option.some(copy.id))).id !== copy.id}
	}
	return yield* readApprovedCopy(offer, active, copy.id, copy.kind.value)
})
