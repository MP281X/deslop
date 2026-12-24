import {Result, Array, Function, Schema, Struct, pipe, Option} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember, User, UserId} from '@deslop/runtime/shared/auth'
import {LocalCause} from '@deslop/runtime/shared/cause'

export class NotesError extends Schema.TaggedError<NotesError, {readonly brand: unique symbol}>()('NotesError', {
	cause: LocalCause,
	message: Schema.String,
	// Invalid, TooLarge and Removed are final answers to a capture, so a sender never queues it again. Unavailable is the AI's setup, not the model's answer.
	reason: Schema.OptionFromOptional(
		Schema.Literals([
			'Unreachable',
			'UnreadablePhoto',
			'Invalid',
			'TooLarge',
			'Removed',
			'ReaderPrivate',
			'Unconfirmed',
			'Model',
			'Unavailable'
		])
	)
}) {}

// A photo over the upload limit, said once for the drop and the server alike.
// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- A saved note's issue holds this exact text, and the screen matches it to show the reason.
export const PHOTO_TOO_LARGE = 'The photo is larger than 20 MB.'

// What a failed read can expect from asking again, decided where it failed: never a read again, once the AI is set up, or soon.
export type Failure = typeof Failure.Type
export const Failure = Schema.Literals(['Permanent', 'Unavailable', 'Transient'])

export function failureOf(error: NotesError): Failure {
	return Option.match(error.reason, {
		onNone: Function.constant('Transient'),
		onSome: reason => {
			if (reason === 'Unavailable') return 'Unavailable'
			// A private-looking link only stays unread while its site does not answer directly, and a photo may load on the next try.
			if (reason === 'Invalid' || reason === 'TooLarge' || reason === 'Removed' || reason === 'Unconfirmed') {
				return 'Permanent'
			}
			return 'Transient'
		}
	})
}

export type NoteId = typeof NoteId.Type
export const NoteId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('NoteId'))

export type CaptureOrder = typeof CaptureOrder.Type
export const CaptureOrder = Schema.Tuple([Schema.DateTimeUtcFromMillis, NoteId])
export class CaptureLocation extends Schema.Class<CaptureLocation, {readonly brand: unique symbol}>(
	'stash/CaptureLocation'
)({order: CaptureOrder, url: Schema.String}) {}

export type TagName = typeof TagName.Type
export const TagName = pipe(Schema.NonEmptyString.check(Schema.isMaxLength(40)), Schema.brand('TagName'))

export type Source = typeof Source.Type
export const Source = Schema.Literals(['TikTok', 'X', 'Website', 'Note'])

export type ImageType = typeof ImageType.Type
export const ImageType = Schema.Literals(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

// Only a photo arrives as a file; links, videos among them, arrive as text.
export type FileType = typeof FileType.Type
export const FileType = Schema.Literal('image/jpeg')

export const unsupportedUpload = NotesError.make({
	message: 'Share a link, text or a JPEG photo.',
	reason: Option.some('Invalid')
})

// A rule a note teaches, under the short heading a page groups it by.
export class Lesson extends Schema.Class<Lesson, {readonly brand: unique symbol}>('stash/Lesson')({
	heading: Schema.String,
	rule: Schema.String
}) {
	// A rule's words under its heading, equal by value, so pages and their changes compare rules without composed keys.
	static of(rule: {readonly heading: string; readonly rule: string}) {
		return Lesson.make({heading: rule.heading, rule: rule.rule})
	}
}

export type NoteStatus = typeof NoteStatus.Type
export const NoteStatus = Schema.Literals(['organizing', 'ready', 'failed'])

// One row of `notes`, and what the server, the web and the phone know a note by: absent is `Option.none()` in code, NULL in the row and a missing key on the wire.
export class Note extends Model.Class<Note>('Note')({
	author: Model.FieldOption(Schema.String),
	createdAt: Model.DateTimeInsertFromNumber,
	// The whole post as Markdown, its pictures inline as `picture:N`, and the pages it led to; absent until it is read.
	document: Model.FieldOption(Schema.String),
	// How a failed read's issue was classified, so retrying never guesses from its words.
	failure: Model.FieldOption(Failure),
	file: Model.FieldOption(FileType),
	// A capture brings the id its device made, so a retried upload saves one note.
	id: NoteId,
	// What makes a later capture this note, from `captureKey` or `imageKey`; only a new note writes it, and an older duplicate kept apart has none.
	identity: Model.Field({insert: Schema.String, select: Schema.OptionFromNullOr(Schema.String)}),
	issue: Model.FieldOption(Schema.String),
	// The rules the note teaches, which its tags' pages are distilled from.
	lessons: Lesson.pipe(Schema.Array, Schema.fromJsonString, Model.FieldOption),
	openUrl: Model.FieldOption(Schema.String),
	// Receipt time in milliseconds and the id that brought this URL, even if its note joined another.
	openUrlOrder: CaptureOrder.pipe(Schema.fromJsonString, Model.Sensitive, Model.FieldOption),
	// When the document was last read whole; the pages take every note read since they were last written.
	readAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	// Whose AI keys organize the note, so a restart resumes it on their behalf; it never leaves the server.
	requester: Model.Sensitive(User.fields.id),
	retries: Model.Field({select: Schema.Natural}),
	retryAt: Model.Field({select: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
	// The site its link is from, whose icon the list shows.
	site: Model.FieldOption(Schema.String),
	source: Source,
	status: NoteStatus,
	summary: Schema.String,
	text: Schema.String,
	title: Schema.String,
	url: Model.FieldOption(Schema.String)
}) {
	static readonly table = 'notes'
}

// What the list shows per note: the note without its long texts and requester, and its tags in the order the AI gave them.
export class NoteItem extends Model.Class<NoteItem>('NoteItem')({
	...Struct.omit(Model.fields(Note), [
		'document',
		'identity',
		'lessons',
		'openUrlOrder',
		'readAt',
		'requester',
		'retries',
		'retryAt',
		'site',
		'source',
		'status',
		'text'
	]),
	// The address of its site's own icon, once Stash has it.
	icon: Model.FieldOption(Schema.String),
	// The first picture of the document, or the photo saved; a new read gives it a new address.
	picture: Model.FieldOption(Schema.String),
	// How many pictures it has, each at its place in the document.
	pictures: Schema.Int,
	// The scheduler alone decides whether another attempt is due.
	retryAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	status: NoteStatus,
	tags: Model.Field({json: Schema.Array(TagName), select: Schema.fromJsonString(Schema.Array(TagName))})
}) {}

// A note as the wall shows it: its picture, or its title where it has none, and why it failed, in Stash's own words.
export class NoteTile extends Schema.Class<NoteTile, {readonly brand: unique symbol}>('stash/NoteTile')({
	...Struct.pick(NoteItem.json.fields, [
		'createdAt',
		'icon',
		'id',
		'picture',
		'pictures',
		'retryAt',
		'status',
		'title'
	]),
	// The post as it was shared, which Open post opens.
	link: Schema.OptionFromOptionalKey(Schema.String),
	photo: Schema.Boolean,
	reason: Schema.OptionFromOptionalKey(Schema.String)
}) {
	// Whether it waits for its owner: it could not be read, and Stash does not read it again by itself.
	static isStuck(tile: NoteTile) {
		return tile.status === 'failed' && Option.isNone(tile.retryAt)
	}
}

export type NoteDestination = typeof NoteDestination.Type
export const NoteDestination = Schema.TaggedUnion({Joined: {into: NoteId}, Missing: {}, Removed: {}})

// How far a reader has heard the list. It counts only while the server that gave it runs, since a restart may follow a restored backup whose versions name other changes.
export class ListVersion extends Schema.Class<ListVersion, {readonly brand: unique symbol}>('stash/ListVersion')({
	epoch: Schema.String,
	version: Schema.Int
}) {}

// What changed in the list, up to a version a reader sends back when it opens again, so it hears only what it missed.
export class NotesEvent extends Schema.Class<NotesEvent, {readonly brand: unique symbol}>('stash/NotesEvent')({
	removed: Schema.Array(NoteId),
	reset: Schema.Boolean,
	upserted: Schema.Array(NoteTile),
	version: ListVersion
}) {}

export class Capture extends Schema.Class<Capture, {readonly brand: unique symbol}>('stash/Capture')({
	id: NoteId,
	text: Schema.NonEmptyString.check(Schema.isMaxLength(20_000))
}) {}

// Latest committed change per id, including tombstones, for incremental list readers.
export class NoteChangeVersion extends Model.Class<NoteChangeVersion>('NoteChangeVersion')({
	id: NoteId,
	version: Schema.Int
}) {
	static readonly table = 'note_changes'
}

// A site's icon, or none where it could not be had.
export class SiteIcon extends Model.Class<SiteIcon>('SiteIcon')({
	checkedAt: Schema.DateTimeUtcFromMillis,
	hash: Model.FieldOption(Schema.String),
	icon: Model.FieldOption(Schema.Uint8Array),
	site: Schema.String
}) {
	static readonly table = 'site_icons'
}

// A capture id whose note was deleted, or joined another note; a resend of it never brings the note back.
export class RetiredNote extends Model.Class<RetiredNote>('RetiredNote')({
	id: NoteId,
	mergedInto: Model.FieldOption(NoteId)
}) {
	static readonly table = 'retired_notes'
}

// A tag and what belongs under it, as the AI defines it.
export class TagDefinition extends Schema.Class<TagDefinition, {readonly brand: unique symbol}>('stash/TagDefinition')({
	definition: Schema.NonEmptyString.check(Schema.isMaxLength(240)),
	tag: TagName
}) {}

export class Image extends Schema.Class<Image, {readonly brand: unique symbol}>('stash/Image')({
	bytes: Schema.Uint8Array,
	type: ImageType
}) {}

export class Picture extends Image.extend<Picture>('stash/Picture')({label: Schema.String}) {}

export type NoteChangeResult = typeof NoteChangeResult.Type
export const NoteChangeResult = Schema.TaggedUnion({
	Changed: {note: Schema.Struct(Note.fields)},
	Removed: {},
	Unchanged: {}
})

// A tag and what belongs under it, so the AI reuses tags by meaning; the definition is the first one the tag was given.
export class Tag extends Model.Class<Tag>('Tag')({
	// When the tag was made, which its grace before folding counts from.
	createdAt: Schema.DateTimeUtcFromMillis,
	definition: Model.FieldOption(TagDefinition.fields.definition),
	name: TagName,
	// The read time of the newest note its page has taken.
	// Drawn by nothing now. The column stays while a release that still reads it can come back.
	symbol: Model.FieldOption(Schema.String),
	writtenAt: Model.FieldOption(Schema.DateTimeUtcFromMillis)
}) {
	static readonly table = 'tags'
}

// A tag as the organizer names and defines it.
export class NamedTag extends Schema.Class<NamedTag, {readonly brand: unique symbol}>('stash/NamedTag')(
	Struct.pick(Tag.fields, ['definition', 'name'])
) {}

// A picture of a note's document, by its place there.
export class NotePicture extends Model.Class<NotePicture>('NotePicture')({
	fingerprint: Model.FieldOption(Schema.String),
	folder: Model.FieldOption(Schema.String),
	noteId: NoteId,
	position: Schema.Int,
	type: ImageType
}) {
	static readonly table = 'note_pictures'
}

// A note's tag, at the place the AI gave it.
export class NoteTag extends Model.Class<NoteTag>('NoteTag')({noteId: NoteId, position: Schema.Int, tag: TagName}) {
	static readonly table = 'note_tags'
}

// Where a page of notes, newest first, continues.
export class NotesCursor extends Schema.Class<NotesCursor, {readonly brand: unique symbol}>('stash/NotesCursor')(
	Struct.pick(Note.json.fields, ['createdAt', 'id'])
) {}

// What a link holds, as Markdown with its pictures inline at their web addresses.
export class Extraction extends Schema.Class<Extraction, {readonly brand: unique symbol}>('stash/Extraction')({
	author: Schema.Option(Schema.String),
	// The picture that stands for the post where its Markdown holds none.
	image: Schema.Option(Schema.String),
	text: Schema.String,
	title: Schema.String,
	url: Schema.String,
	video: Schema.OptionFromOptionalKey(Schema.String)
}) {}

// A tag in use and how many notes carry it, so the AI reuses tags by meaning instead of by name.
export class TagEntry extends NamedTag.extend<TagEntry>('stash/TagEntry')({count: Schema.Int}) {}

export class Organization extends Schema.Class<Organization, {readonly brand: unique symbol}>('stash/Organization')({
	definitions: Schema.Array(TagDefinition),
	lessons: Schema.Array(Lesson).check(Schema.isMaxLength(6)),
	summary: Schema.String.check(Schema.isMaxLength(400)),
	tags: Schema.Array(TagName).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
	title: Schema.NonEmptyString.check(Schema.isMaxLength(90))
}) {}

export type NoteChange = typeof NoteChange.Type
export const NoteChange = Schema.TaggedUnion({
	fail: {failure: Failure, issue: Schema.String},
	// The note read whole.
	read: {
		author: Schema.Option(Schema.String),
		document: Schema.String,
		lessons: Schema.Array(Lesson),
		readAt: Schema.DateTimeUtc,
		summary: Schema.String,
		title: Schema.String
	},
	remove: {into: Schema.Option(NoteId)},
	// Organizing again on behalf of whoever asked, whose keys pay for it.
	retry: {requester: UserId},
	share: {capture: Capture, location: Schema.OptionFromOptional(CaptureLocation)},
	stop: {}
})

// One rule of a tag's page, and the notes it was distilled from.
export class Rule extends Schema.Class<Rule, {readonly brand: unique symbol}>('stash/Rule')({
	heading: Schema.String,
	notes: Schema.Array(NoteId),
	rule: Schema.String
}) {
	static citing(rule: {readonly heading: string; readonly rule: string}, notes: readonly NoteId[]) {
		return Array.isReadonlyArrayNonEmpty(notes)
			? Result.succeed(Rule.make({heading: rule.heading, notes, rule: rule.rule}))
			: Result.failVoid
	}
}

// The rules on a tag's page, as they were last written.
export class WrittenPage extends Model.Class<WrittenPage>('WrittenPage')({
	rules: Schema.fromJsonString(Schema.Array(Rule)),
	tag: TagName
}) {
	static readonly table = 'pages'
}

export const NotesRpcs = RpcGroup.make(
	Rpc.make('notes.events', {
		error: NotesError,
		payload: {version: Schema.OptionFromOptional(ListVersion)},
		stream: true,
		success: NotesEvent
	}),
	Rpc.make('notes.capture', {error: NotesError, payload: Capture, success: NoteId}),
	Rpc.make('notes.retry', {error: NotesError, payload: {id: NoteId}, success: Schema.Void}),
	// Deletes the note for good; one already gone fails.
	Rpc.make('notes.remove', {error: NotesError, payload: {id: NoteId}, success: Schema.Void})
).middleware(RpcMember)
