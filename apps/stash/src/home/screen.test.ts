import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Record, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'

import {dayOf, inZone} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'

import {Action, Refused, SavedArticle, SavedStash, ShareId, StashRoute, parentOf} from '#reads'

import {
	availablePicture,
	begin,
	initialModel,
	keptFile,
	landed,
	landedShares,
	noteRow,
	paneOf,
	settle,
	shownNotes,
	shownShares,
	stackedPictures,
	tagMatches,
	tagPreviews,
	valueOf,
	viewOf,
	waitingNotes,
	withoutRemoved,
	writing
} from './screen.ts'
import type {Model} from './screen.ts'
import {matchText, savedMatches} from './shared.ts'

import {NoteId, NoteItem, Page, Rule, TagItem, TagName} from '#notes/contract.ts'
import {libraryRow} from '#notes/screen.ts'
import {ruleSections} from '#rules/screen.ts'
import {reading, showing, shownArticle, shownTag} from '#saved/screen.ts'

const ID = NoteId.make('00000000-0000-4000-8000-000000000001')

function note(status: NoteItem['status']) {
	return {
		author: Option.none(),
		coverRevision: Option.none(),
		createdAt: DateTime.makeUnsafe(0),
		failure: Option.none(),
		file: Option.none(),
		id: ID,
		issue: Option.none(),
		openUrl: Option.none(),
		picture: Option.none(),
		pictures: 0,
		reread: 'none',
		retryAt: Option.none(),
		status,
		summary: '',
		tags: [],
		title: 'A post',
		url: Option.some('https://example.com/post')
	} satisfies typeof NoteItem.json.Type
}

const TRAVEL = TagName.make('travel')

function saved(id: string, options: {readonly picture: boolean; readonly tags: readonly TagName[]}) {
	const found = NoteId.make(`00000000-0000-4000-8000-00000000000${id}`)
	return NoteItem.make({
		...note('ready'),
		id: found,
		picture: options.picture ? Option.some(`/api/notes/${found}/pictures/0`) : Option.none(),
		tags: options.tags
	})
}

function listing(notes: Model['notes']) {
	return {...initialModel(StashRoute.Home({search: {range: Option.none()}})), notes} satisfies Model
}

function asked(model: Model, action: Action) {
	return Option.getOrThrow(begin(model, action))
}

it('takes a deleted note out of every list as it is asked, until the server stops listing it', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const shown = AsyncResult.success([note('ready')])
	const sent = asked(listing(shown), remove)
	assert.deepStrictEqual(shownNotes(sent), [])
	assert.isTrue(writing(sent))
	assert.deepStrictEqual(shownNotes(landed(sent, shown)), [])
	const answered = settle(sent, remove, Option.none())
	assert.deepStrictEqual(waitingNotes(answered), [ID])
	assert.deepStrictEqual(answered.writes, {count: 1, feedback: 'success'})
	// A list read before the delete landed still names the note: it stays out until a list omits it.
	const late = landed(answered, shown)
	assert.deepStrictEqual(shownNotes(late), [])
	const gone = landed(late, AsyncResult.success([]))
	assert.deepStrictEqual(shownNotes(gone), [])
	assert.deepStrictEqual(waitingNotes(gone), [])
})

it('keeps a deleted share hidden until a read of the shares omits it, and shows it again if the delete fails', () => {
	const share = Refused.make({
		id: ShareId.make('share-1'),
		refusal: Option.none(),
		sending: Option.none(),
		text: 'https://example.com'
	})
	const discard = Action.cases.Discard.make({id: share.id})
	const sent = asked({...listing(AsyncResult.success([])), refused: [share]}, discard)
	assert.deepStrictEqual(shownShares(sent), [])
	assert.isTrue(Option.isNone(begin(sent, discard)))
	const answered = settle(sent, discard, Option.none())
	assert.deepStrictEqual(shownShares(landedShares(answered, [share])), [])
	assert.deepStrictEqual(landedShares(answered, []).discarding, [])
	assert.deepStrictEqual(shownShares(settle(sent, discard, Option.some('The file is busy.'))), [share])
})

it('hides a save being deleted from search results too, and shows it again where it stood if the delete fails', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const other = NoteItem.make({...note('ready'), id: NoteId.make('00000000-0000-4000-8000-000000000002')})
	const found = AsyncResult.success([NoteItem.make(note('ready')), other])
	const sent = asked(listing(found), remove)
	assert.deepStrictEqual(Array.map(valueOf(withoutRemoved(found, sent.waiting)), Struct.get('id')), [other.id])
	const failed = settle(sent, remove, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(Array.map(valueOf(withoutRemoved(found, failed.waiting)), Struct.get('id')), [ID, other.id])
})

it('puts a note back where it stood when its delete fails, and says why', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const newer = NoteItem.make({
		...note('ready'),
		createdAt: DateTime.makeUnsafe(2),
		id: NoteId.make('00000000-0000-4000-8000-000000000002')
	})
	const older = NoteItem.make({
		...note('ready'),
		createdAt: DateTime.makeUnsafe(-1),
		id: NoteId.make('00000000-0000-4000-8000-000000000003')
	})
	const sent = asked(listing(AsyncResult.success([newer, NoteItem.make(note('ready')), older])), remove)
	const answered = settle(sent, remove, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(Array.map(shownNotes(answered), Struct.get('id')), [newer.id, ID, older.id])
	assert.deepStrictEqual(waitingNotes(answered), [])
	assert.deepStrictEqual(answered.problem, Option.some('Stash did not answer in time.'))
})

it('wakes a retried note at once when its write fails, and says why', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const answered = settle(
		asked(listing(AsyncResult.success([note('failed')])), retry),
		retry,
		Option.some('Stash did not answer in time.')
	)
	assert.deepStrictEqual(waitingNotes(answered), [])
	assert.deepStrictEqual(answered.problem, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(answered.writes, {count: 1, feedback: 'error'})
})

it('stops waiting when the note already changed before the write answered', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const sent = asked(listing(AsyncResult.success([note('failed')])), retry)
	const updating = landed(sent, AsyncResult.success([note('organizing')]))
	assert.deepStrictEqual(waitingNotes(updating), [ID])
	assert.deepStrictEqual(waitingNotes(settle(updating, retry, Option.none())), [])
})

it('sends no second write on a note that is still waiting', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const sent = asked(listing(AsyncResult.success([note('ready')])), remove)
	assert.isTrue(Option.isNone(begin(sent, remove)))
})

it('identifies a saved photo even when the organizer was unavailable', () => {
	const photo = {
		...note('failed'),
		coverRevision: Option.some('original'),
		file: Option.some('image/jpeg' as const),
		title: 'photo',
		url: Option.none<string>()
	}
	const now = DateTime.makeUnsafe(1000)
	for (const issue of ['Start the app with --domain', 'AI processing is unavailable.']) {
		const row = libraryRow(
			NoteItem.make({...photo, failure: Option.some('Unavailable' as const), issue: Option.some(issue)}),
			now
		)
		assert.strictEqual(row.title, `Photo · ${dayOf(photo.createdAt, now)} ${inZone(photo.createdAt, 'second')}`)
		assert.deepStrictEqual(row.picture, Option.some(`/api/images/${ID}/original`))
		assert.strictEqual(row.line, 'Check your AI key in Gateway.')
	}
})

it('shows scheduled reads as pending until they finish or exhaust the schedule', () => {
	const post = note('failed')
	const scheduled = libraryRow(
		NoteItem.make({...post, failure: Option.some('Transient' as const), retryAt: Option.some(post.createdAt)}),
		post.createdAt
	)
	assert.deepStrictEqual(scheduled.indicator, {label: 'Waiting to read', state: 'progress'})
})

it('shows a readable reason for permanent or exhausted failures', () => {
	const post = note('failed')
	for (const scenario of [
		['Permanent', 'The link points to a private network.', 'The link points to a private network.'],
		// An older save's provider sentence passes for one of Stash's own, but names a person.
		['Transient', 'The account of sam@example.com is suspended.', 'Stash could not organize this save.'],
		['Transient', 'InsufficientPermissions: HTTP 403 (POST https://example.com)', 'The organizer was denied access.'],
		['Transient', 'The provider said: https://example.com', 'Stash could not organize this save.']
	] as const) {
		const [failure, issue, reason] = scenario
		const row = libraryRow(
			NoteItem.make({...post, failure: Option.some(failure), issue: Option.some(issue)}),
			post.createdAt
		)
		assert.deepStrictEqual(row.indicator, {label: 'Failed', state: 'error'})
		assert.strictEqual(row.line, reason)
	}
})

it('finds no tag for lone punctuation, as the search finds no note', () => {
	const tagged = {...note('ready'), tags: [TagName.make('ai-coding')]}
	assert.deepStrictEqual(tagMatches([NoteItem.make(tagged)], '-'), [])
	assert.strictEqual(tagMatches([NoteItem.make(tagged)], 'coding').length, 1)
})

it('preserves the link and offers another read when its site did not answer', () => {
	const post = {...note('failed'), issue: Option.some('The link could not be loaded.')}
	const row = libraryRow(NoteItem.make(post), post.createdAt)
	assert.deepStrictEqual(row.link, post.url)
	assert.strictEqual(row.line, 'The link could not be loaded.')
})

it('withdraws a delete question if another read starts or the save disappears', () => {
	const failed = AsyncResult.success([note('failed')])
	const asking = {...listing(failed), deleting: Option.some(ID)}
	assert.deepStrictEqual(landed(asking, failed).deleting, Option.some(ID))
	assert.deepStrictEqual(landed(asking, AsyncResult.success([note('organizing')])).deleting, Option.none())
	assert.deepStrictEqual(landed(asking, AsyncResult.success([])).deleting, Option.none())
})

it('drops the previous article body before showing the next title', () => {
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const first = note('ready')
	const model = {
		...listing(AsyncResult.success([first, {...first, id: second, summary: 'Second summary', title: 'Second'}])),
		article: AsyncResult.success('First article'),
		route: StashRoute.Article({params: {id: ID}, search: {}})
	}
	const next = showing(model, {...model, route: StashRoute.Article({params: {id: second}, search: {}})})
	assert.isTrue(AsyncResult.isInitial(next.article))
	assert.strictEqual(Option.getOrThrow(reading(next, first.createdAt).article).body, '')
	assert.strictEqual(Option.getOrThrow(reading(next, first.createdAt).article).note.description, 'Second summary')
})

it('uses only bundled marks and retains the original target when a title or byline is an address', () => {
	const post = note('organizing')
	const title = 'https://youtu.be/abcd?secret=value'
	const row = noteRow(
		NoteItem.make({...post, author: Option.some('youtu.be'), title, url: Option.some(title)}),
		post.createdAt
	)
	assert.strictEqual(row.mark.label, 'YouTube')
	assert.strictEqual(row.title, 'Saved link')
	assert.deepStrictEqual(row.link, Option.some(title))
	assert.deepStrictEqual(row.author, Option.none())
	const other = noteRow(
		NoteItem.make({...post, picture: Option.some(title), url: Option.some('https://youtube.com.example.org/test')}),
		post.createdAt
	)
	assert.deepStrictEqual(other.picture, Option.none())
	assert.deepStrictEqual(other.mark, {label: 'youtube.com.example.org', symbol: 'link'})
})

it('tries the saved cover when a picture fails and keeps a fresh revision independent of stale files', () => {
	const post = note('ready')
	const path = `/api/notes/${ID}/pictures/0?v=.read-new`
	const row = noteRow(
		NoteItem.make({...post, coverRevision: Option.some('original'), picture: Option.some(path)}),
		post.createdAt
	)
	const cover = `/api/images/${ID}/original`
	const warm = {
		[`/api/notes/${ID}/pictures/0?v=.read-old`]: {file: 'file:///old.jpg'},
		[cover]: {file: 'file:///original.jpg'}
	}
	assert.deepStrictEqual(availablePicture(warm, row), Option.some(path))
	assert.deepStrictEqual(availablePicture({...warm, [path]: 'failed'}, row), Option.some(cover))
	assert.deepStrictEqual(keptFile(warm, cover), Option.some('file:///original.jpg'))
	assert.deepStrictEqual(availablePicture({[cover]: 'failed', [path]: 'failed'}, row), Option.none())
})

it('stacks a save’s first three pictures of its read, says how many it has, and falls back to its cover', () => {
	const post = note('ready')
	const first = `/api/notes/${ID}/pictures/1?v=.read-A1`
	const row = noteRow(
		NoteItem.make({...post, coverRevision: Option.some('original'), picture: Option.some(first), pictures: 5}),
		post.createdAt
	)
	assert.deepStrictEqual(row.pictures, [
		first,
		`/api/notes/${ID}/pictures/2?v=.read-A1`,
		`/api/notes/${ID}/pictures/3?v=.read-A1`
	])
	assert.strictEqual(row.pictureCount, '5 pictures')
	assert.deepStrictEqual(stackedPictures({[first]: 'failed'}, row), Array.drop(row.pictures, 1))
	assert.deepStrictEqual(
		stackedPictures(
			Record.fromIterableWith(row.pictures, key => [key, 'failed' as const]),
			row
		),
		[`/api/images/${ID}/original`]
	)
	const single = noteRow(
		NoteItem.make({...post, picture: Option.some(`/api/notes/${ID}/pictures/0`), pictures: 1}),
		post.createdAt
	)
	assert.deepStrictEqual(single.pictures, [`/api/notes/${ID}/pictures/0`])
	assert.strictEqual(single.pictureCount, '')
})

it('opens the home on the newest save that opens, keeps its body when that save is chosen, and shows no tag beside it', () => {
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const tagged = {...note('ready'), id: second, tags: [TagName.make('cooking')]}
	const home = {...listing(AsyncResult.success([note('failed'), tagged])), feed: AsyncResult.success([])}
	assert.deepStrictEqual(shownArticle(home), Option.some(second))
	assert.deepStrictEqual(shownTag(home), Option.none())
	assert.isFalse(reading(home, tagged.createdAt).articleOpen)
	const read = {...home, article: AsyncResult.success('The body')}
	const chosen = showing(read, {...read, route: StashRoute.Article({params: {id: second}, search: {}})})
	assert.strictEqual(Option.getOrThrow(reading(chosen, tagged.createdAt).article).body, 'The body')
	const unread = {...listing(AsyncResult.success([note('failed')])), feed: AsyncResult.success([])}
	assert.deepStrictEqual(shownArticle(unread), Option.none())
})

it('shows the summary while the body loads, and calls it a summary only when the body will not come', () => {
	const ready = {...note('ready'), summary: 'The summary'}
	const model = {...listing(AsyncResult.success([ready])), route: StashRoute.Article({params: {id: ID}, search: {}})}
	const loading = reading(model, ready.createdAt)
	assert.strictEqual(loading.articleRead._tag, 'Ready')
	assert.strictEqual(Option.getOrThrow(loading.article).body, '')
	assert.isFalse(Option.getOrThrow(loading.article).summaryOnly)
	const shown = reading({...model, article: AsyncResult.success('The body')}, ready.createdAt)
	assert.strictEqual(Option.getOrThrow(shown.article).body, 'The body')
	assert.strictEqual(Option.getOrThrow(shown.article).note.description, 'The summary')
	assert.strictEqual(Option.getOrThrow(loading.article).note.description, 'The summary')
	const same = reading({...model, article: AsyncResult.success(' The summary ')}, ready.createdAt)
	assert.strictEqual(Option.getOrThrow(same.article).note.description, 'The summary')
	assert.strictEqual(Option.getOrThrow(same.article).body, '')
})

it('keeps the bodies and pages read last for saves and tags that still exist, newest first', () => {
	const ready = note('ready')
	const other = NoteId.make('00000000-0000-4000-8000-000000000002')
	const tag = TagName.make('Design')
	const page = Page.make({definition: Option.none(), revision: 1, rules: [], tag, updatedAt: Option.none()})
	const first = SavedStash.keep(
		{
			article: Option.some(SavedArticle.make({body: 'Old body', id: ID})),
			feed: Option.some([]),
			notes: [ready],
			page: Option.some(page),
			tags: [TagItem.make({count: 1, name: tag, symbol: Option.none()})]
		},
		Option.none()
	)
	// The next read is of another save, while the feed and page are still loading.
	const next = SavedStash.keep(
		{
			article: Option.some(SavedArticle.make({body: 'New body', id: other})),
			feed: Option.none(),
			notes: [ready, {...ready, id: other}],
			page: Option.none(),
			tags: first.tags
		},
		Option.some(first)
	)
	assert.deepStrictEqual(Array.map(next.articles, Struct.get('body')), ['New body', 'Old body'])
	assert.deepStrictEqual(next.feed, Option.some([]))
	assert.deepStrictEqual(next.pages, [page])
	// A deleted save and tag let go of what was kept for them, and one body past the budget is never kept.
	const pruned = SavedStash.keep(
		{
			article: Option.some(SavedArticle.make({body: String.repeat('x', 400_001), id: other})),
			feed: Option.none(),
			notes: [{...ready, id: other}],
			page: Option.none(),
			tags: []
		},
		Option.some(next)
	)
	assert.deepStrictEqual(pruned.articles, [])
	assert.deepStrictEqual(pruned.pages, [])
})

it('stacks a tag over its newest saves that still have a picture, newest first', () => {
	const now = DateTime.makeUnsafe('2026-12-14T12:00:00Z')
	const notes = [
		saved('1', {picture: true, tags: [TRAVEL]}),
		saved('2', {picture: false, tags: [TRAVEL]}),
		saved('3', {picture: true, tags: [TagName.make('design')]}),
		saved('4', {picture: true, tags: [TRAVEL]}),
		saved('5', {picture: true, tags: [TRAVEL]}),
		saved('6', {picture: true, tags: [TRAVEL]})
	]
	function ids(thumbnails: Model['thumbnails']) {
		return Array.map(tagPreviews(notes, thumbnails, {count: 3, now, tag: TRAVEL}), row => String.slice(row.id, -1))
	}
	assert.deepStrictEqual(ids({}), ['1', '4', '5'])
	assert.deepStrictEqual(ids({[`/api/notes/${notes[3]?.id}/pictures/0`]: 'failed'}), ['1', '5', '6'])
})

it('names the author without a status on completed saves', () => {
	const now = DateTime.makeUnsafe('2026-12-14T12:00:00Z')
	function row(at: string) {
		return libraryRow(
			NoteItem.make({
				...note('ready'),
				author: Option.some('Lena Ruiz'),
				createdAt: DateTime.makeUnsafe(at),
				url: Option.some('https://www.tiktok.com/@lena.makes/video/1')
			}),
			now
		)
	}
	assert.isUndefined(row('2026-12-14T02:00:00Z').indicator)
	assert.isUndefined(row('2026-12-13T11:00:00Z').indicator)
	assert.strictEqual(row('2026-12-14T02:00:00Z').byline, 'Lena Ruiz')
})

it('restores a source’s tag and range from its address, then returns to the list', () => {
	const source = Option.getOrThrow(StashRoute.parse(`/saves/${ID}?tag=Travel&range=24h`))
	const parent = parentOf(source)
	assert.strictEqual(viewOf(source), 'tags')
	assert.strictEqual(viewOf(parent), 'tags')
	assert.strictEqual(StashRoute.print(parent), '/tags/Travel?range=24h')
	assert.strictEqual(StashRoute.print(parentOf(parent)), '/?range=24h&view=tags')
	assert.strictEqual(viewOf(parentOf(parent)), 'tags')
})

it('keeps the summary and selection through a dropped article read and recovers the body in place', () => {
	const post = NoteItem.make({...note('ready'), summary: 'From the window'})
	const model = listing(AsyncResult.success([post]))
	const dropped: Model['article'] = AsyncResult.failure(
		Cause.fail(RpcClientError.RpcClientError.make({reason: Socket.SocketReadError.make({cause: 'offline'})}))
	)
	assert.deepStrictEqual(paneOf(dropped), PaneRead.Failed({message: 'Reconnecting…', retry: false}))
	const prior = Option.getOrThrow(reading({...model, article: dropped}, post.createdAt).article)
	const recovered = Option.getOrThrow(
		reading({...model, article: AsyncResult.success('## Marseille')}, post.createdAt).article
	)
	assert.isTrue(prior.summaryOnly)
	assert.deepStrictEqual(
		[prior.note.id, prior.note.description, recovered.note.id, recovered.note.description, recovered.body],
		[ID, post.summary, ID, post.summary, '## Marseille']
	)
})

it('highlights literal search terms and tag names without changing the saved spelling', () => {
	const parts = matchText('c++ #performance lat latency')('C++ Performance · LATENCY latency')
	assert.deepStrictEqual(pipe(parts, Array.filter(Struct.get('match')), Array.map(Struct.get('text'))), [
		'C++',
		'Performance',
		'LATENCY',
		'latency'
	])
	assert.strictEqual(pipe(parts, Array.map(Struct.get('text')), Array.join('')), 'C++ Performance · LATENCY latency')
})

it('searches offline summaries and requires every requested tag', () => {
	const row = NoteItem.make({...note('ready'), summary: 'Lower latency', tags: [TRAVEL]})
	assert.deepStrictEqual(savedMatches([row], '#travel LAT'), [row])
	const accented = NoteItem.make(Struct.assign(row, {title: 'Café concatenate'}))
	assert.deepStrictEqual(savedMatches([accented], 'cafe'), [accented])
	assert.deepStrictEqual(savedMatches([accented], 'cat'), [])
	assert.deepStrictEqual(matchText('cafe')('Café'), [{match: true, text: 'Café'}])
	assert.deepStrictEqual(savedMatches([row], '#travel #other LAT'), [])
})

it('keeps the expanded rule page while reading its source and drops it on a different tag', () => {
	const page = Page.make({definition: Option.none(), revision: 2, rules: [], tag: TRAVEL, updatedAt: Option.none()})
	const parent = StashRoute.Tag({params: {tag: TRAVEL}, search: {}})
	const model = {
		...initialModel(parent),
		excerpts: {[ID]: 'Words'},
		expanded: {source: ID},
		page: AsyncResult.success(page)
	}
	const opened = showing(model, {
		...model,
		route: StashRoute.Article({params: {id: ID}, search: {tag: Option.some(TRAVEL)}})
	})
	const returned = showing(opened, {...opened, route: parentOf(opened.route)})
	assert.strictEqual(returned.page, model.page)
	assert.deepStrictEqual(returned.expanded, model.expanded)
	assert.deepStrictEqual(returned.excerpts, model.excerpts)
	const another = showing(returned, {
		...returned,
		route: StashRoute.Tag({params: {tag: TagName.make('another')}, search: {}})
	})
	assert.deepStrictEqual(another.expanded, {})
	assert.deepStrictEqual(another.excerpts, {})
})

it('expands one citation without expanding another rule that cites the same save', () => {
	const savedNote = NoteItem.make({...note('ready'), tags: [TRAVEL]})
	const page = Page.make({
		definition: Option.none(),
		revision: 1,
		rules: Array.map(['First', 'Second'], heading => Rule.make({heading, notes: [ID], rule: 'Use the timetable'})),
		tag: TRAVEL,
		updatedAt: Option.none()
	})
	function citations(expanded: Model['expanded']) {
		return Array.flatMap(
			ruleSections(Option.some(page), [], [savedNote], TRAVEL, '24h', {
				excerpts: {[ID]: 'A departure at noon.'},
				expanded,
				now: savedNote.createdAt
			}).rest,
			Struct.get('cited')
		)
	}
	const second = Option.getOrThrow(Array.last(citations({})))
	const opened = citations({[second.key]: ID})
	assert.deepStrictEqual(Array.map(opened, Struct.get('expanded')), [false, true])
	assert.strictEqual(Option.getOrThrow(Array.last(opened)).text, 'A departure at noon.')
})

function searched(model: Model, found: readonly NoteItem[]) {
	return {...model, search: {...model.search, result: AsyncResult.success(found), text: 'paella'}}
}

it('narrows the detail to what a search found: the tag it names, else its first match’s tag, nothing when it found nothing, an empty pane for an open save it leaves out, and a quiet not-found for one that is gone', () => {
	const cooking = TagName.make('cooking')
	const tagged = {...note('ready'), tags: [cooking]}
	const tags = {
		...listing(AsyncResult.success([tagged])),
		feed: AsyncResult.success([]),
		route: StashRoute.Home({search: {range: Option.none(), view: Option.some('tags' as const)}})
	}
	assert.deepStrictEqual(shownTag(tags), Option.some(cooking))
	assert.deepStrictEqual(shownTag(searched(tags, [])), Option.none())
	const named = searched(tags, [])
	assert.deepStrictEqual(shownTag({...named, search: {...named.search, text: 'cook'}}), Option.some(cooking))
	assert.deepStrictEqual(shownTag(searched(tags, [NoteItem.make({...tagged, tags: [TRAVEL]})])), Option.some(TRAVEL))
	const open = {...tags, route: StashRoute.Article({params: {id: ID}, search: {}})}
	const hidden = reading(searched(open, []), tagged.createdAt)
	assert.isTrue(PaneRead.is('Ready')(hidden.articleRead))
	assert.isFalse(hidden.articleMissing)
	const gone = reading({...open, notes: AsyncResult.success([])}, tagged.createdAt)
	assert.isTrue(PaneRead.is('Ready')(gone.articleRead))
	assert.isTrue(gone.articleMissing)
})
