import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Predicate, String, Struct, pipe} from 'effect'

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
	rereadingNotes,
	settle,
	shownNotes,
	shownShares,
	tagMatches,
	unseenRetries,
	unstuck,
	valueOf,
	Waiting,
	waitingNotes,
	withTag,
	withoutRemoved,
	writing
} from './screen.ts'
import type {Model} from './screen.ts'
import {matchText, savedMatches} from './shared.ts'

import {NoteId, NoteItem, TagName} from '#notes/contract.ts'
import {libraryRow} from '#notes/screen.ts'
import {homeOf, reading, showing, shownArticle} from '#saved/screen.ts'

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

function listing(notes: Model['notes']) {
	return {...initialModel(StashRoute.Home({search: {}})), notes} satisfies Model
}

function asked(model: Model, action: Action) {
	return Option.getOrThrow(begin(model, action))
}

// The reply to the write asked last.
function answer(model: Model, action: Action, problem: Option.Option<string>) {
	return settle(model, {action, attempt: model.asked, problem})
}

it('takes a deleted note out of every list as it is asked, until the server stops listing it', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const shown = AsyncResult.success([note('ready')])
	const sent = asked(listing(shown), remove)
	assert.deepStrictEqual(shownNotes(sent), [])
	assert.isTrue(writing(sent))
	assert.deepStrictEqual(shownNotes(landed(sent, shown)), [])
	const answered = answer(sent, remove, Option.none())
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
	const answered = answer(sent, discard, Option.none())
	assert.deepStrictEqual(shownShares(landedShares(answered, [share])), [])
	assert.deepStrictEqual(landedShares(answered, []).discarding, [])
	assert.deepStrictEqual(shownShares(answer(sent, discard, Option.some('The file is busy.'))), [share])
})

it('hides a save being deleted from search results too, and shows it again where it stood if the delete fails', () => {
	const remove = Action.cases.Remove.make({id: ID})
	const other = NoteItem.make({...note('ready'), id: NoteId.make('00000000-0000-4000-8000-000000000002')})
	const found = AsyncResult.success([NoteItem.make(note('ready')), other])
	const sent = asked(listing(found), remove)
	assert.deepStrictEqual(Array.map(valueOf(withoutRemoved(found, sent.waiting)), Struct.get('id')), [other.id])
	const failed = answer(sent, remove, Option.some('Stash did not answer in time.'))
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

	const answered = answer(
		asked(listing(AsyncResult.success([newer, NoteItem.make(note('ready')), older])), remove),
		remove,
		Option.some('Stash did not answer in time.')
	)
	assert.deepStrictEqual(Array.map(shownNotes(answered), Struct.get('id')), [newer.id, ID, older.id])
	assert.deepStrictEqual(waitingNotes(answered), [])
	assert.deepStrictEqual(answered.problem, Option.some('Stash did not answer in time.'))
})

it('wakes a retried note at once when its write fails, and says why', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const answered = answer(
		asked(listing(AsyncResult.success([note('failed')])), retry),
		retry,
		Option.some('Stash did not answer in time.')
	)
	assert.deepStrictEqual(waitingNotes(answered), [])
	assert.deepStrictEqual(answered.problem, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(answered.writes, {count: 1, feedback: 'error'})
})

// What needs a look, by id and by the state word each row says.
function lookIds(model: Model) {
	return Array.map(homeOf(model, DateTime.makeUnsafe(0)).look.notes, Struct.get('id'))
}

function states(model: Model) {
	return Array.map(homeOf(model, DateTime.makeUnsafe(0)).look.notes, Struct.get('state'))
}

it('keeps a retried note reading in its place under the verdict, undimmed, from the tap until its read lands', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const failed = AsyncResult.success([NoteItem.make(note('failed'))])
	const sent = asked(listing(failed), retry)
	assert.deepStrictEqual(waitingNotes(sent), [])
	assert.deepStrictEqual(rereadingNotes(sent), [ID])
	// The write answers before the server shows the read: the row still reads Reading, in the same place.
	const answered = answer(sent, retry, Option.none())
	assert.deepStrictEqual(lookIds(answered), [ID])
	assert.deepStrictEqual(states(answered), ['Reading'])
	// The server reads it: still in place.
	const read = landed(answered, AsyncResult.success([NoteItem.make(note('organizing'))]))
	assert.deepStrictEqual(lookIds(read), [ID])
	assert.deepStrictEqual(states(read), ['Reading'])
	// It fails again, even exactly as before: the row says so where it stood.
	const again = landed(read, failed)
	assert.deepStrictEqual(rereadingNotes(again), [])
	assert.deepStrictEqual(lookIds(again), [ID])
	assert.deepStrictEqual(states(again), ['Failed'])
	// A success takes it out of what needs a look.
	assert.deepStrictEqual(lookIds(landed(read, AsyncResult.success([NoteItem.make(note('ready'))]))), [])
})

it('ends a retry whose read already landed when the write answers, and one never seen reading once it is unstuck', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const sent = asked(listing(AsyncResult.success([note('failed')])), retry)
	const done = landed(landed(sent, AsyncResult.success([note('organizing')])), AsyncResult.success([note('ready')]))
	assert.deepStrictEqual(rereadingNotes(answer(done, retry, Option.none())), [])
	const quiet = answer(sent, retry, Option.none())
	assert.deepStrictEqual(unseenRetries(quiet), [ID])
	assert.deepStrictEqual(unstuck(quiet, ID), [])
	// A read the server shows is never cut short.
	const shown = landed(quiet, AsyncResult.success([note('organizing')]))
	assert.deepStrictEqual(unseenRetries(shown), [])
	assert.strictEqual(unstuck(shown, ID).length, 1)
})

it('lets a delete take over a note being read again', () => {
	const removing = asked(
		asked(listing(AsyncResult.success([note('failed')])), Action.cases.Retry.make({id: ID})),
		Action.cases.Remove.make({id: ID})
	)
	assert.deepStrictEqual(rereadingNotes(removing), [])
	assert.deepStrictEqual(waitingNotes(removing), [ID])
	assert.isTrue(Option.isNone(begin(removing, Action.cases.Retry.make({id: ID}))))
	// The read's late failure answers nothing: the note stays gone, and the delete's own answer still governs.
	const late = settle(removing, {
		action: Action.cases.Retry.make({id: ID}),
		attempt: 1,
		problem: Option.some('Stash did not answer in time.')
	})
	assert.deepStrictEqual(shownNotes(late), [])
	assert.deepStrictEqual(late.problem, Option.none())
	assert.deepStrictEqual(
		shownNotes(settle(late, {action: Action.cases.Remove.make({id: ID}), attempt: 2, problem: Option.none()})),
		[]
	)
	// The delete fails and the note is read again: the first read's late failure still answers nothing.

	const again = asked(
		settle(removing, {
			action: Action.cases.Remove.make({id: ID}),
			attempt: 2,
			problem: Option.some('The file is busy.')
		}),
		Action.cases.Retry.make({id: ID})
	)
	const stale = settle(again, {
		action: Action.cases.Retry.make({id: ID}),
		attempt: 1,
		problem: Option.some('Stash did not answer in time.')
	})
	assert.deepStrictEqual(rereadingNotes(stale), [ID])
	assert.deepStrictEqual(stale.writes, again.writes)
	assert.deepStrictEqual(stale.problem, again.problem)
})

it('lets a read the server showed decide its row when the write fails afterwards, and ignores a moved link', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const failed = AsyncResult.success([NoteItem.make(note('failed'))])

	const dropped = answer(
		landed(asked(listing(failed), retry), AsyncResult.success([NoteItem.make(note('organizing'))])),
		retry,
		Option.some('Stash did not answer in time.')
	)
	assert.deepStrictEqual(rereadingNotes(dropped), [ID])
	assert.deepStrictEqual(lookIds(dropped), [ID])
	assert.deepStrictEqual(dropped.problem, Option.none())
	// A repeat share moves only the original link: the read is still under way.
	const moved = AsyncResult.success([
		NoteItem.make({...note('failed'), openUrl: Option.some('https://example.com/again')})
	])
	const quiet = answer(asked(listing(failed), retry), retry, Option.none())
	assert.deepStrictEqual(rereadingNotes(landed(quiet, moved)), [ID])
	// Tags rebalanced apart from any read are no read either.
	const retagged = AsyncResult.success([NoteItem.make({...note('failed'), tags: [TRAVEL]})])
	assert.deepStrictEqual(rereadingNotes(landed(quiet, retagged)), [ID])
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
		assert.strictEqual(row.reason, 'Check your AI key in Gateway.')
		assert.strictEqual(row.line, 'Failed · Check your AI key in Gateway.')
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
		['Transient', 'The account of sam@example.com is suspended.', 'Stash could not organize this note.'],
		['Transient', 'InsufficientPermissions: HTTP 403 (POST https://example.com)', 'The organizer was denied access.'],
		['Transient', 'The provider said: https://example.com', 'Stash could not organize this note.']
	] as const) {
		const [failure, issue, reason] = scenario
		const row = libraryRow(
			NoteItem.make({...post, failure: Option.some(failure), issue: Option.some(issue)}),
			post.createdAt
		)
		assert.deepStrictEqual(row.indicator, {label: 'Failed', state: 'error'})
		assert.strictEqual(row.reason, reason)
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
	assert.strictEqual(row.line, 'Failed · The link could not be loaded.')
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
	assert.strictEqual(row.title, 'youtu.be/abcd')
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

it('opens the home on the newest note that opens and keeps its body when that note is chosen', () => {
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const tagged = {...note('ready'), id: second, tags: [TagName.make('cooking')]}
	const home = listing(AsyncResult.success([note('failed'), tagged]))
	assert.deepStrictEqual(shownArticle(home), Option.some(second))
	assert.isFalse(reading(home, tagged.createdAt).articleOpen)
	const read = {...home, article: AsyncResult.success('The body')}
	const chosen = showing(read, {...read, route: StashRoute.Article({params: {id: second}, search: {}})})
	assert.strictEqual(Option.getOrThrow(reading(chosen, tagged.createdAt).article).body, 'The body')
	const unread = listing(AsyncResult.success([note('failed')]))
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

it('keeps the summary and selection through a dropped article read and recovers the body in place', () => {
	const post = NoteItem.make({...note('ready'), summary: 'From the window'})
	const model = listing(AsyncResult.success([post]))
	const dropped: Model['article'] = AsyncResult.failure(
		Cause.fail(RpcClientError.RpcClientError.make({reason: Socket.SocketReadError.make({cause: 'offline'})}))
	)
	assert.deepStrictEqual(paneOf(dropped), PaneRead.Failed({cause: 'Reconnecting…', noun: 'notes'}))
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

function searched(model: Model, found: readonly NoteItem[]) {
	return {
		...model,
		search: {...model.search, result: AsyncResult.success(Array.map(found, Struct.get('id'))), text: 'paella'}
	}
}

it('narrows the detail to what a search found: its first note, nothing when it found nothing, an empty pane for an open note it leaves out, and a quiet not-found for one that is gone', () => {
	const ready = NoteItem.make(note('ready'))
	const home = listing(AsyncResult.success([ready]))
	assert.deepStrictEqual(shownArticle(home), Option.some(ID))
	assert.deepStrictEqual(shownArticle(searched(home, [])), Option.none())
	assert.deepStrictEqual(shownArticle(searched(home, [ready])), Option.some(ID))
	const open = {...home, route: StashRoute.Article({params: {id: ID}, search: {}})}
	const hidden = reading(searched(open, []), ready.createdAt)
	assert.isTrue(PaneRead.is('Ready')(hidden.articleRead))
	assert.isFalse(hidden.articleMissing)
	const gone = reading({...open, notes: AsyncResult.success([])}, ready.createdAt)
	assert.isTrue(PaneRead.is('Ready')(gone.articleRead))
	assert.isTrue(gone.articleMissing)
})

it('keeps the note opened last shown on the home while the list or a search still holds it', () => {
	const ready = NoteItem.make(note('ready'))
	const other = NoteItem.make({...note('ready'), id: NoteId.make('00000000-0000-4000-8000-000000000002')})
	const home = {...listing(AsyncResult.success([ready, other])), lastOpen: Option.some(other.id)}
	assert.deepStrictEqual(shownArticle(home), Option.some(other.id))
	assert.deepStrictEqual(shownArticle(searched(home, [ready, other])), Option.some(other.id))
	assert.deepStrictEqual(shownArticle(searched(home, [ready])), Option.some(ID))
	assert.deepStrictEqual(shownArticle({...home, lastOpen: Option.none()}), Option.some(ID))
})

it('keeps the bodies read last for notes that still exist, newest first, within the budget', () => {
	const ready = note('ready')
	const other = NoteId.make('00000000-0000-4000-8000-000000000002')
	const first = SavedStash.keep(
		{article: Option.some(SavedArticle.make({body: 'Old body', id: ID})), notes: [ready]},
		Option.none()
	)
	const next = SavedStash.keep(
		{article: Option.some(SavedArticle.make({body: 'New body', id: other})), notes: [ready, {...ready, id: other}]},
		Option.some(first)
	)
	assert.deepStrictEqual(Array.map(next.articles, Struct.get('body')), ['New body', 'Old body'])
	// A deleted note lets go of its body, and one body past the budget is never kept.
	const pruned = SavedStash.keep(
		{
			article: Option.some(SavedArticle.make({body: String.repeat('x', 400_001), id: other})),
			notes: [{...ready, id: other}]
		},
		Option.some(next)
	)
	assert.deepStrictEqual(pruned.articles, [])
})

it('keeps an older note opened lately beside the newest ones, so its article opens offline', () => {
	const notes = Array.makeBy(1001, index => ({
		...note('ready'),
		id: NoteId.make(`00000000-0000-4000-8000-${String.padStart(`${index}`, 12, '0')}`)
	}))
	const oldest = Array.lastNonEmpty(notes).id
	const copy = SavedStash.keep(
		{article: Option.some(SavedArticle.make({body: 'Old body', id: oldest})), notes},
		Option.none()
	)
	assert.isTrue(Array.some(copy.notes, kept => kept.id === oldest))
	assert.strictEqual(SavedStash.keep({article: Option.none(), notes}, Option.none()).notes.length, 1000)
})

it('returns from an open note to the list, keeping the search', () => {
	const open = Option.getOrThrow(StashRoute.parse(`/notes/${ID}?q=bread`))
	assert.strictEqual(StashRoute.print(parentOf(open)), '/?q=bread')
	assert.isTrue(
		Option.isNone(Option.filter(StashRoute.parse(`/saves/${ID}`), route => Predicate.isTagged(route, 'Article')))
	)
})

it('offers the tags the word being typed names, never one already filtering, and makes a chosen one the filter', () => {
	const tagged = NoteItem.make({...note('ready'), tags: [TagName.make('engineering'), TagName.make('english')]})
	assert.deepStrictEqual(tagMatches([tagged], 'bread eng'), ['engineering', 'english'])
	assert.deepStrictEqual(tagMatches([tagged], '#engineering eng'), ['english'])
	assert.deepStrictEqual(tagMatches([tagged], 'eng #engineering'), [])
	assert.deepStrictEqual(tagMatches([tagged], 'from:eng'), [])
	assert.strictEqual(withTag('bread eng', TagName.make('engineering')), 'bread #engineering')
	assert.strictEqual(withTag('bread #engineering', TagName.make('engineering')), 'bread #engineering')
	assert.strictEqual(withTag('', TagName.make('engineering')), '#engineering')
	// A `#` word still being spelled completes to its tag; a whole one stays beside another.
	assert.deepStrictEqual(tagMatches([tagged], '#eng'), ['engineering', 'english'])
	assert.strictEqual(withTag('bread #eng', TagName.make('engineering')), 'bread #engineering')
	assert.strictEqual(withTag('#english', TagName.make('engineering')), '#english #engineering')
})

it('searches offline by where a note comes from', () => {
	const tiktok = NoteItem.make({...note('ready'), url: Option.some('https://www.tiktok.com/@cook/video/1')})
	const site = NoteItem.make({...note('ready'), id: NoteId.make('00000000-0000-4000-8000-000000000002')})
	assert.deepStrictEqual(savedMatches([tiktok, site], 'from:tiktok'), [tiktok])
	assert.deepStrictEqual(savedMatches([tiktok, site], 'from:example'), [site])
})

it('leads the home with its verdict over failed reads and refused shares, the rest newest first, and its line counting only reads while live', () => {
	const now = DateTime.makeUnsafe(60_000)
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const third = NoteId.make('00000000-0000-4000-8000-000000000003')
	const failed = {...note('failed'), issue: Option.some('The link could not be loaded.'), title: 'Broken'}
	const inRead = {...note('organizing'), id: second, title: 'Still reading'}
	const ready = {...note('ready'), id: third, tags: [TRAVEL], title: 'Kept'}
	const model = {
		...listing(AsyncResult.success([failed, inRead, ready])),
		refused: [
			Refused.make({
				id: ShareId.make('a'),
				refusal: Option.some('Too large'),
				sending: Option.none(),
				text: 'Big file'
			}),
			Refused.make({id: ShareId.make('b'), refusal: Option.none(), sending: Option.some('true'), text: 'On its way'})
		]
	}
	const home = homeOf(model, now)
	assert.strictEqual(home.verdict.title, '2 need a look')
	assert.strictEqual(home.verdict.line, 'Broken and Big file')
	assert.deepStrictEqual(Array.map(home.look.notes, Struct.get('id')), [ID])
	assert.deepStrictEqual(Array.map(home.look.shares, Struct.get('title')), ['Big file'])
	assert.deepStrictEqual(Array.map(home.sending, Struct.get('title')), ['On its way'])
	assert.deepStrictEqual(Array.map(home.rows, Struct.get('line')), ['Reading · example.com', 'example.com'])
	assert.strictEqual(home.headLine, '1 reading')
	assert.strictEqual(homeOf(listing(AsyncResult.success([ready])), now).headLine, '')
	assert.isTrue(homeOf(listing(AsyncResult.success([ready])), now).verdict.ok)
	// A link dropped again says so on its row, where it stands, until the next drop.
	assert.deepStrictEqual(Array.map(homeOf({...model, duplicate: Option.some(third)}, now).rows, Struct.get('line')), [
		'Reading · example.com',
		'Already saved · example.com'
	])
	// Read again keeps the note under the verdict, saying Reading, until the read lands.
	const retried = homeOf(
		{
			...model,
			waiting: [
				Waiting.make({
					attempt: 1,
					before: Option.none(),
					id: ID,
					removal: false,
					retry: false,
					seen: false,
					settled: false
				})
			]
		},
		now
	)
	assert.deepStrictEqual(Array.map(retried.look.notes, Struct.get('line')), ['Reading · example.com'])
})

it('narrows the home to the tag its rail chose, on the device, the most used tags first', () => {
	const now = DateTime.makeUnsafe(60_000)
	const DESIGN = TagName.make('design')
	const trip = {...note('ready'), tags: [TRAVEL]}
	const both = {...note('ready'), id: NoteId.make('00000000-0000-4000-8000-000000000002'), tags: [DESIGN, TRAVEL]}
	const model = listing(AsyncResult.success([trip, both]))
	const all = homeOf(model, now)
	assert.deepStrictEqual(Array.map(all.rail.tags, Struct.get('tag')), [TRAVEL, DESIGN])
	assert.isTrue(Option.isNone(all.rail.chosen))
	const chosen = {...model, route: StashRoute.Home({search: {q: Option.none(), tag: Option.some(DESIGN)}})}
	const tagged = homeOf(chosen, now)
	assert.deepStrictEqual(tagged.rail.chosen, Option.some(DESIGN))
	assert.deepStrictEqual(Array.map(tagged.rows, Struct.get('id')), [both.id])
	// The tag lists in place, with no search to wait for or open; the open note is the first it keeps.
	assert.isTrue(Option.isNone(tagged.results))
	assert.deepStrictEqual(shownArticle(chosen), Option.some(both.id))
	// A search looks through every note: it hides the rail and sets the tag aside.
	const lookedUp = homeOf({...chosen, search: {...chosen.search, text: 'post'}}, now)
	assert.deepStrictEqual(lookedUp.rail.tags, [])
	assert.isTrue(Option.isNone(lookedUp.rail.chosen))
	// A note opened by name shows whatever the tag, and a tag no note carries narrows nothing, All in reach.
	assert.deepStrictEqual(
		shownArticle({
			...model,
			route: StashRoute.Article({params: {id: trip.id}, search: {q: Option.none(), tag: Option.some(DESIGN)}})
		}),
		Option.some(trip.id)
	)
	const gone = homeOf(
		{...model, route: StashRoute.Home({search: {q: Option.none(), tag: Option.some(TagName.make('cooking'))}})},
		now
	)
	assert.isTrue(Option.isNone(gone.rail.chosen))
	assert.strictEqual(gone.rows.length, 2)
	const lone = listing(
		AsyncResult.success([trip, {...note('ready'), id: NoteId.make('00000000-0000-4000-8000-000000000003')}])
	)
	assert.deepStrictEqual(
		Array.map(
			homeOf({...lone, route: StashRoute.Home({search: {q: Option.none(), tag: Option.some(TRAVEL)}})}, now).rail.tags,
			Struct.get('tag')
		),
		[TRAVEL]
	)
	// A note saved within the day carries the new mark.
	assert.isTrue(libraryRow(NoteItem.make(trip), now).fresh)
	assert.isFalse(libraryRow(NoteItem.make(trip), DateTime.makeUnsafe(2 * 86_400_000)).fresh)
})
