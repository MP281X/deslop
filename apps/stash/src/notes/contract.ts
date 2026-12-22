import {Result, Array, Effect, Function, HashSet, Schema, String, Struct, pipe, Option} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember, User, UserId} from '@deslop/runtime/shared/auth'
import {LocalCause} from '@deslop/runtime/shared/cause'

// The words that name a topic, most specific first, so `agent-steering` wears the wheel and `design-trends` the sparkles before a broader word decides.
const TOPIC_WORDS: readonly (readonly [TagSymbol, readonly string[]])[] = [
	['textformat', ['font', 'fonts', 'lettering', 'type', 'typeface', 'typefaces', 'typography']],
	['paintpalette', ['color', 'colors', 'colour', 'colours', 'palette', 'palettes']],
	['steeringwheel', ['guardrails', 'steer', 'steering']],
	['text.bubble', ['prompt', 'prompting', 'prompts']],
	['wrench.and.screwdriver', ['integrations', 'mcp', 'plugin', 'plugins', 'tool', 'tooling', 'tools']],
	['sparkles', ['fashion', 'trend', 'trending', 'trends']],
	['pencil.and.ruler', ['figma', 'handoff', 'mockup', 'mockups', 'process', 'workflow', 'workflows']],
	['wand.and.stars', ['art', 'generative', 'illustration', 'illustrations']],
	[
		'square.grid.2x2',
		['component', 'components', 'interface', 'interfaces', 'layout', 'pattern', 'patterns', 'ui', 'ux']
	],
	['globe', ['browser', 'inspiration', 'showcase', 'sites', 'web', 'website', 'websites']],
	['chart.line.uptrend.xyaxis', ['business', 'growth', 'income', 'marketing', 'revenue', 'sales', 'seo', 'startup']],
	['checklist', ['effort', 'focus', 'habit', 'habits', 'motivation', 'productivity']],
	['graduationcap', ['course', 'courses', 'education', 'learn', 'learning', 'tutorial', 'tutorials']],
	['book.closed', ['book', 'books', 'reading', 'writing']],
	['swift', ['apple', 'ios', 'iphone', 'swift', 'swiftui']],
	['terminal', ['code', 'coding', 'programming', 'terminal']],
	['gearshape.2', ['backend', 'databases', 'engineering', 'hosting', 'performance', 'security', 'software', 'testing']],
	['brain.head.profile', ['agent', 'agents', 'thinking']],
	['cpu', ['ai', 'llm', 'llms', 'ml', 'model', 'models']],
	['cube', ['3d', 'webgl', 'webgpu']],
	['desktopcomputer', ['computer', 'computers', 'devices', 'hardware', 'mac']],
	['film', ['film', 'films', 'movie', 'movies', 'video', 'videos']],
	['music.note', ['audio', 'music', 'podcast', 'podcasts', 'sound']],
	['gamecontroller', ['game', 'games', 'gaming']],
	['photo', ['camera', 'image', 'images', 'photo', 'photography', 'photos']],
	['paintbrush.pointed', ['brand', 'branding', 'design', 'visual']],
	['lightbulb', ['idea', 'ideas', 'insight', 'insights', 'tips']],
	['link', ['links', 'resources']],
	['theatermasks', ['culture', 'entertainment', 'fun', 'humor', 'humour']]
]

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

export type CoverRevision = typeof CoverRevision.Type
export const CoverRevision = Schema.String.check(Schema.isPattern(/^(?:original|[a-f0-9]{64})$/u))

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
	body: Model.FieldOption(Schema.String),
	content: Schema.String,
	coverRevision: Model.FieldOption(CoverRevision),
	createdAt: Model.DateTimeInsertFromNumber,
	// When a deleted note goes for good; until then Undo, or saving it again, brings it back.
	deleteAt: Model.Field({select: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
	// The whole post as Markdown, its pictures inline as `picture:N`, and the pages it led to; absent until read the new way.
	document: Model.FieldOption(Schema.String),
	// How a failed read's issue was classified, so retrying never guesses from its words.
	failure: Model.FieldOption(Failure),
	file: Model.FieldOption(FileType),
	// A capture brings the id its device made, so a retried upload saves one note.
	id: NoteId,
	// What makes a later capture this note, from `captureKey` or `imageKey`; only a new note writes it, and an older duplicate kept apart has none.
	identity: Model.Field({insert: Schema.String, select: Schema.OptionFromNullOr(Schema.String)}),
	image: Model.FieldOption(ImageType),
	issue: Model.FieldOption(Schema.String),
	// The rules the note teaches, which its tags' pages are distilled from.
	lessons: Lesson.pipe(Schema.Array, Schema.fromJsonString, Model.FieldOption),
	openUrl: Model.FieldOption(Schema.String),
	// Receipt time in milliseconds and the id that brought this URL, even if its note joined another.
	openUrlOrder: CaptureOrder.pipe(Schema.fromJsonString, Model.Sensitive, Model.FieldOption),
	// When the document was last read whole; the pages take every note read since their last revision.
	readAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	// Whose AI keys organize the note, so a restart resumes it on their behalf; it never leaves the server.
	requester: Model.Sensitive(User.fields.id),
	// Why reading a note saved before documents again found nothing, such as a post that is gone; it keeps what it had.
	rereadIssue: Model.FieldOption(Schema.String),
	retries: Model.Field({select: Schema.Natural}),
	retryAt: Model.Field({select: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)}),
	// The share that saved the note again after it was deleted: Undo in the share sheet belongs to that share alone from then on.
	savedAgainAs: Model.Field({select: Schema.OptionFromNullOr(NoteId)}),
	screenText: Model.FieldOption(Schema.String),
	source: Source,
	status: NoteStatus,
	summary: Schema.String,
	text: Schema.String,
	title: Schema.String,
	topics: Model.FieldOption(Schema.String),
	transcript: Model.FieldOption(Schema.String),
	url: Model.FieldOption(Schema.String)
}) {
	static readonly table = 'notes'
}

// What the list shows per note: the note without its long texts and requester, and its tags in the order the AI gave them.
export class NoteItem extends Model.Class<NoteItem>('NoteItem')({
	...Struct.omit(Model.fields(Note), [
		'body',
		'content',
		'deleteAt',
		'document',
		'identity',
		'image',
		'lessons',
		'openUrlOrder',
		'readAt',
		'requester',
		'rereadIssue',
		'retries',
		'retryAt',
		'savedAgainAs',
		'screenText',
		'source',
		'status',
		'text',
		'topics',
		'transcript'
	]),
	// The first picture of the document, the cover of a note not read whole yet.
	picture: Model.FieldOption(Schema.String),
	// How many pictures the read document keeps, counted from its pictures; none before it is read whole. A copy saved before the count was sent reads as none, so it still opens offline.
	pictures: Schema.Int.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(0))),
	// Only the state of a saved copy's update goes over the wire. The provider's message stays private.
	reread: Schema.Literals(['none', 'reading', 'failed']),
	// The scheduler alone decides whether another attempt is due.
	retryAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	status: NoteStatus,
	tags: Model.Field({json: Schema.Array(TagName), select: Schema.fromJsonString(Schema.Array(TagName))})
}) {}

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
	upserted: Schema.Array(NoteItem.json),
	version: ListVersion
}) {}

// The notes a search matches, by id alone: the reader already holds every note, and shows these of them.
export class MatchesEvent extends Schema.Class<MatchesEvent, {readonly brand: unique symbol}>('stash/MatchesEvent')({
	removed: Schema.Array(NoteId),
	reset: Schema.Boolean,
	upserted: Schema.Array(NoteId)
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

// A capture id whose note was deleted, or joined another note; a resend of it never brings the note back.
export class RetiredNote extends Model.Class<RetiredNote>('RetiredNote')({
	id: NoteId,
	mergedInto: Model.FieldOption(NoteId)
}) {
	static readonly table = 'retired_notes'
}

// The SF Symbols a tag may wear, the one mark the app draws for it in every list.
export const TAG_SYMBOLS = [
	'book.closed',
	'brain.head.profile',
	'bubble.left.and.bubble.right',
	'chart.line.uptrend.xyaxis',
	'checklist',
	'cpu',
	'cube',
	'desktopcomputer',
	'film',
	'gamecontroller',
	'gearshape.2',
	'globe',
	'graduationcap',
	'hammer',
	'lightbulb',
	'link',
	'music.note',
	'paintbrush.pointed',
	'paintpalette',
	'pencil.and.ruler',
	'photo',
	'puzzlepiece.extension',
	'shippingbox',
	'sparkles',
	'square.grid.2x2',
	'steeringwheel',
	'swift',
	'tag',
	'terminal',
	'text.bubble',
	'textformat',
	'theatermasks',
	'wand.and.stars',
	'wrench.and.screwdriver'
] as const

export type TagSymbol = typeof TagSymbol.Type
export const TagSymbol = Schema.Literals(TAG_SYMBOLS)

function topicOf(text: string) {
	const words = pipe(text, String.toLowerCase, String.split(/[^\p{L}\p{N}]+/u), HashSet.fromIterable)
	return Array.findFirst(TOPIC_WORDS, entry => Array.some(entry[1], word => HashSet.has(words, word)))
}

// A tag's mark when the organizer named none it can draw: the topic its name says, else the one its definition says, else a plain tag.
export function tagSymbolOf(name: string, definition = ''): TagSymbol {
	return pipe(
		topicOf(name),
		Option.orElse(() => topicOf(definition)),
		Option.match({onNone: Function.constant('tag' as const), onSome: entry => entry[0]})
	)
}

// A tag and what belongs under it, as the AI defines it, and the symbol it wears.
export class TagDefinition extends Schema.Class<TagDefinition, {readonly brand: unique symbol}>('stash/TagDefinition')({
	definition: Schema.NonEmptyString.check(Schema.isMaxLength(240)),
	symbol: TagSymbol,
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
	// The one symbol the organizer chose for it; a tag made before symbols has none and the app derives one.
	symbol: Model.FieldOption(TagDefinition.fields.symbol),
	// The read time of the newest note its page has taken.
	writtenAt: Model.FieldOption(Schema.DateTimeUtcFromMillis)
}) {
	static readonly table = 'tags'
}

// A tag as the organizer names and defines it.
export class NamedTag extends Schema.Class<NamedTag, {readonly brand: unique symbol}>('stash/NamedTag')(
	Struct.pick(Tag.fields, ['definition', 'name', 'symbol'])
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
	// The note read whole: its document replaces what an older read left, which it keeps until then.
	read: {
		author: Schema.Option(Schema.String),
		document: Schema.String,
		lessons: Schema.Array(Lesson),
		readAt: Schema.DateTimeUtc,
		summary: Schema.String,
		title: Schema.String
	},
	remove: {into: Schema.Option(NoteId)},
	// A note saved before documents whose post could not be read again.
	reread: {issue: Schema.String},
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

// Every revision of a tag's page stays.
export class PageRevision extends Model.Class<PageRevision>('PageRevision')({
	createdAt: Schema.DateTimeUtcFromMillis,
	revision: Schema.Int,
	rules: Schema.fromJsonString(Schema.Array(Rule)),
	tag: TagName
}) {
	static readonly table = 'page_revisions'
}

// A tag's page as it stands: its rules, newest revision first kept in `page_revisions`.
export class Page extends Schema.Class<Page, {readonly brand: unique symbol}>('stash/Page')({
	definition: Schema.Option(Schema.String),
	revision: Schema.Int,
	rules: Schema.Array(Rule),
	tag: TagName,
	updatedAt: Schema.Option(Schema.DateTimeUtcFromMillis)
}) {}

export const NotesRpcs = RpcGroup.make(
	Rpc.make('notes.article', {error: NotesError, payload: {id: NoteId}, stream: true, success: Schema.String}),
	Rpc.make('notes.events', {
		error: NotesError,
		payload: {version: Schema.OptionFromOptional(ListVersion)},
		stream: true,
		success: NotesEvent
	}),
	Rpc.make('notes.search', {error: NotesError, payload: {query: Schema.String}, stream: true, success: MatchesEvent}),
	Rpc.make('notes.capture', {error: NotesError, payload: Capture, success: NoteId}),
	Rpc.make('notes.retry', {error: NotesError, payload: {id: NoteId}, success: Schema.Void}),
	// Hides the note at once and deletes it for good once its time to undo is over; false when it was already deleted.
	Rpc.make('notes.remove', {error: NotesError, payload: {id: NoteId}, success: Schema.Boolean}),
	// Undoes a removal; false when the note is gone for good.
	Rpc.make('notes.restore', {error: NotesError, payload: {id: NoteId}, success: Schema.Boolean})
).middleware(RpcMember)
