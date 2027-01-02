import {Effect, Function, Schema, Struct, pipe, Option} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcUser} from '@deslop/runtime/shared/auth'
import {LocalCause} from '@deslop/runtime/shared/cause'

export class NotesError extends Schema.TaggedError<NotesError, {readonly brand: unique symbol}>()('NotesError', {
	cause: LocalCause,
	message: Schema.String,
	// Invalid and Removed are final answers to a capture, so a sender never queues it again. Unavailable is the AI's setup.
	reason: Schema.OptionFromOptional(
		Schema.Literals(['Unreachable', 'UnreadablePhoto', 'Invalid', 'Removed', 'ReaderPrivate', 'Unavailable'])
	).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}) {}

// What a failed read can expect from asking again, decided where it failed: never a read again, once the AI is set up, or soon.
export type Failure = typeof Failure.Type
export const Failure = Schema.Literals(['Permanent', 'Unavailable', 'Transient'])

export function failureOf(error: NotesError): Failure {
	return Option.match(error.reason, {
		onNone: Function.constant('Transient'),
		onSome: reason => {
			if (reason === 'Unavailable') return 'Unavailable'
			// A private-looking link only stays unread while its site does not answer directly, and a photo may load on the next try.
			return reason === 'Invalid' || reason === 'Removed' ? 'Permanent' : 'Transient'
		}
	})
}

export type NoteId = typeof NoteId.Type
export const NoteId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('NoteId'))

export type TagName = typeof TagName.Type
// Lowercase, one word or some joined by hyphens, as `#tag` finds it.
export const TagName = pipe(
	Schema.String.check(Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u), Schema.isMaxLength(40)),
	Schema.brand('TagName')
)

export type Source = typeof Source.Type
export const Source = Schema.Literals(['TikTok', 'X', 'YouTube', 'Website', 'Note'])

export type ImageType = typeof ImageType.Type
export const ImageType = Schema.Literals(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

// Only a photo arrives as a file; links, videos among them, arrive as text.
export type FileType = typeof FileType.Type
export const FileType = Schema.Literal('image/jpeg')

// A rule a note teaches, under the short heading a page groups it by.
export class Lesson extends Schema.Class<Lesson, {readonly brand: unique symbol}>('stash/Lesson')({
	heading: Schema.String,
	rule: Schema.String
}) {}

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
	issue: Model.FieldOption(Schema.String),
	// The rules the note teaches, which its tags' pages are distilled from.
	lessons: Lesson.pipe(Schema.Array, Schema.fromJsonString, Model.FieldOption),
	// Everything in the post worth coming back for, written by the AI as Markdown, with the pictures it needs as `picture:N`; absent until it is written.
	note: Model.FieldOption(Schema.String),
	openUrl: Model.FieldOption(Schema.String),
	retries: Model.Field({select: Schema.Natural}),
	retryAt: Model.Field({select: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
	// The site its link is from, whose icon the list shows.
	site: Model.FieldOption(Schema.String),
	source: Source,
	// Saved before a post had one name, so it never joins another note.
	standsAlone: Model.Field({select: Schema.BooleanFromBit}),
	status: NoteStatus,
	summary: Schema.String,
	text: Schema.String,
	title: Schema.String,
	url: Model.FieldOption(Schema.String)
}) {
	static readonly table = 'notes'
}

// What the list shows per note: the note without its long texts, and its tags in the order the AI gave them.
export class NoteItem extends Model.Class<NoteItem>('NoteItem')({
	...Struct.omit(Model.fields(Note), [
		'document',
		'note',
		'retries',
		'retryAt',
		'site',
		'source',
		'standsAlone',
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
	// Of the tile's own picture.
	shape: Model.FieldOption(Schema.Finite),
	tags: Model.Field({json: Schema.Array(TagName), select: Schema.fromJsonString(Schema.Array(TagName))})
}) {}

// A note as the wall shows it and as it opens: its pictures, what it is, and why it failed, in Stash's own words.
export class NoteTile extends Schema.Class<NoteTile, {readonly brand: unique symbol}>('stash/NoteTile')({
	...Struct.pick(NoteItem.json.fields, [
		'createdAt',
		'icon',
		'id',
		'picture',
		'pictures',
		'retryAt',
		'shape',
		'status',
		'summary',
		'tags',
		'title'
	]),
	// The post as it was shared, which its arrow opens.
	link: Schema.OptionFromOptionalKey(Schema.String),
	photo: Schema.Boolean,
	reason: Schema.OptionFromOptionalKey(Schema.String)
}) {
	// Whether it waits for its owner: it could not be read, and Stash does not read it again by itself.
	static isStuck(tile: NoteTile) {
		return tile.status === 'failed' && Option.isNone(tile.retryAt)
	}
}

// The icons a tag can have: the first are those of the tags Stash starts with, the others wait for one the AI adds.
export const TagSymbol = Schema.Literals([
	'sparkles',
	'macwindow',
	'photo.on.rectangle.angled',
	'paintpalette',
	'chevron.left.forwardslash.chevron.right',
	'chart.line.uptrend.xyaxis',
	'airplane',
	'banknote',
	'book.closed.fill',
	'cpu',
	'film',
	'fork.knife',
	'gamecontroller',
	'globe',
	'heart',
	'house',
	'leaf',
	'lock',
	'music.note'
])

// A tag and what belongs under it. None is ever split, joined or renamed.
export class Tag extends Model.Class<Tag>('Tag')({
	definition: Schema.NonEmptyString.check(Schema.isMaxLength(240)),
	name: TagName,
	symbol: TagSymbol
}) {
	static readonly table = 'tags'
}

// A tag as the wall's bar shows it.
export class TagMark extends Schema.Class<TagMark, {readonly brand: unique symbol}>('stash/TagMark')(
	Struct.pick(Tag.fields, ['name', 'symbol'])
) {}

// A revision covers the entire wall, including the tag bar. A match needs neither.
export class WallList extends Schema.Class<WallList, {readonly brand: unique symbol}>('stash/WallList')({
	notes: Schema.Array(NoteTile),
	tags: Schema.Array(TagMark)
}) {}

export class NotesEvent extends Schema.Class<NotesEvent, {readonly brand: unique symbol}>('stash/NotesEvent')({
	list: Schema.OptionFromNullOr(WallList),
	revision: Schema.String
}) {}

// What a note says once it is opened, and the shape of each of its pictures, by their place.
export class NotePage extends Schema.Class<NotePage, {readonly brand: unique symbol}>('stash/NotePage')({
	note: Schema.String,
	shapes: Schema.Record(Schema.String, Schema.Finite)
}) {}

export class Capture extends Schema.Class<Capture, {readonly brand: unique symbol}>('stash/Capture')({
	id: NoteId,
	text: Schema.NonEmptyString.check(Schema.isMaxLength(20_000))
}) {}

// What a step of a note's read was answered, kept until the note is saved so that asking again costs nothing.
export class NoteAnswer extends Model.Class<NoteAnswer>('NoteAnswer')({
	answer: Schema.String,
	noteId: NoteId,
	question: Schema.String,
	step: Schema.String
}) {
	static readonly table = 'note_answers'
}

// The unstemmed words a note can be found by. Its tags can change without another read.
export class NoteWord extends Model.Class<NoteWord>('NoteWord')({
	hit: Schema.Int,
	tagged: Schema.BooleanFromBit,
	word: Schema.String
}) {
	static readonly table = 'note_words'
}

// A spelling suggested by a shared fragment.
export class NoteGuess extends Model.Class<NoteGuess>('NoteGuess')({
	fragment: Schema.String,
	word: NoteWord.fields.word
}) {
	static readonly table = 'note_guesses'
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

// What makes a later capture a note, from `captureKey` or `imageKey`: its own link, text or photo, and the post its short link led to. Two notes saved before a post had one name share it.
export class NoteIdentity extends Model.Class<NoteIdentity>('NoteIdentity')({identity: Schema.String, noteId: NoteId}) {
	static readonly table = 'note_identities'
}

// A capture id whose note was deleted, or joined another note; a resend of it never brings the note back.
export class RetiredNote extends Model.Class<RetiredNote>('RetiredNote')({
	id: NoteId,
	mergedInto: Model.FieldOption(NoteId)
}) {
	static readonly table = 'retired_notes'
}

export class Image extends Schema.Class<Image, {readonly brand: unique symbol}>('stash/Image')({
	bytes: Schema.Uint8Array,
	type: ImageType
}) {}

// A picture as the AI sees it, by its place in the document.
export class Picture extends Image.extend<Picture>('stash/Picture')({position: Schema.Int}) {}

// Old documents own their note id's directory. New ones own a fresh directory per read.
export type Folder = typeof Folder.Type
export const Folder = Schema.String.check(Schema.isPattern(/^(?:[a-fA-F0-9-]+|\.read-[a-zA-Z0-9]+)$/u))

// A picture of a note's document, by its place there.
export class NotePicture extends Model.Class<NotePicture>('NotePicture')({
	fingerprint: Model.FieldOption(Schema.String),
	folder: Model.FieldOption(Folder),
	noteId: NoteId,
	position: Schema.Int,
	// Its width over its height, upright: none where its header says no size.
	shape: Model.FieldOption(Schema.Finite),
	type: ImageType
}) {
	static readonly table = 'note_pictures'
}

// A note's tag, at the place the AI gave it.
export class NoteTag extends Model.Class<NoteTag>('NoteTag')({noteId: NoteId, position: Schema.Int, tag: TagName}) {
	static readonly table = 'note_tags'
}

// What a link holds, as Markdown with its pictures inline at their web addresses.
export class Extraction extends Schema.Class<Extraction, {readonly brand: unique symbol}>('stash/Extraction')({
	author: Schema.Option(Schema.String),
	// The picture that stands for the post where its Markdown holds none.
	image: Schema.Option(Schema.String),
	// The post's own words, where its title only says who posted it.
	opening: Schema.Option(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeedNone)),
	text: Schema.String,
	title: Schema.String,
	url: Schema.String,
	video: Schema.OptionFromOptionalKey(Schema.String)
}) {}

export const TITLE_LIMIT = 90
export const SUMMARY_LIMIT = 400

export class Organization extends Schema.Class<Organization, {readonly brand: unique symbol}>('stash/Organization')({
	lessons: Schema.Array(Lesson).check(Schema.isMaxLength(6)),
	note: Schema.String,
	summary: Schema.String.check(Schema.isMaxLength(SUMMARY_LIMIT)),
	// None where no tag's definition covers the post.
	tags: Schema.Array(TagName).check(Schema.isMaxLength(2)),
	title: Schema.NonEmptyString.check(Schema.isMaxLength(TITLE_LIMIT))
}) {}

// One rule of a tag's page, in the words it was read in, and the notes it was drawn from. It has no heading until the AI has placed it.
export class Rule extends Schema.Class<Rule, {readonly brand: unique symbol}>('stash/Rule')({
	heading: Schema.String,
	key: Schema.String,
	notes: Schema.Array(NoteId),
	rule: Schema.String
}) {}

// A digest names the words, so reordering or replacing a note never assigns its old heading to another rule.
export class PageOrder extends Model.Class<PageOrder>('PageOrder')({
	places: Schema.fromJsonString(Schema.Array(Schema.Struct({heading: Schema.String, key: Schema.String}))),
	tag: TagName
}) {
	static readonly table = 'page_order'
}

export const NotesRpcs = RpcGroup.make(
	Rpc.make('notes.events', {
		error: NotesError,
		payload: {held: Schema.OptionFromOptional(Schema.String)},
		stream: true,
		success: NotesEvent
	}),
	// What one note says, again whenever it changes.
	Rpc.make('notes.page', {error: NotesError, payload: {id: NoteId}, stream: true, success: NotePage}),
	Rpc.make('notes.capture', {error: NotesError, payload: Capture, success: NoteId}),
	Rpc.make('notes.retry', {error: NotesError, payload: {id: NoteId}, success: Schema.Void}),
	// Deletes the note for good; one already gone fails, and one yet to arrive is refused then.
	Rpc.make('notes.remove', {error: NotesError, payload: {id: NoteId}, success: Schema.Void})
).middleware(RpcUser)
