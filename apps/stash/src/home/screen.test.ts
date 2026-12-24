import {assert, it} from '@effect/vitest'

import {Array, Cause, DateTime, Option, Predicate, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {RpcClientError} from 'effect/rpc'
import {Socket} from 'effect/socket'

import {dayOf, inZone} from '@deslop/components/format'
import {PaneRead} from '@deslop/components/panes'
import {deleteAnswered, deleteRow, undoAnswered, undoDelete, undoExpired} from '@deslop/components/undo'

import {Action, Refused, SavedArticle, SavedStash, ShareId, StashRoute, parentOf} from '#reads'

import {
	availablePicture,
	begin,
	initialModel,
	landed,
	landedShares,
	noteRow,
	paneOf,
	rereadingNotes,
	searchMatches,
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
	writing
} from './screen.ts'
import type {Model} from './screen.ts'
import {matchText, savedMatches} from './shared.ts'

import {NoteId, NoteItem, TagName} from '#notes/contract.ts'
import {libraryRow} from '#notes/screen.ts'
import {homeOf, leftOpen, listedNotes, reading, showing, shownArticle} from '#saved/screen.ts'

const ID = NoteId.make('00000000-0000-4000-8000-000000000001')

function note(status: NoteItem['status']) {
	return {
		author: Option.none(),
		createdAt: DateTime.makeUnsafe(0),
		failure: Option.none(),
		file: Option.none(),
		icon: Option.none(),
		id: ID,
		issue: Option.none(),
		openUrl: Option.none(),
		picture: Option.none(),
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

function searched(model: Model, found: readonly NoteItem[]) {
	return {
		...model,
		search: {...model.search, result: AsyncResult.success(Array.map(found, Struct.get('id'))), text: 'paella'}
	}
}

// A delete asked from the list, where `shownArticle` is the note beside it.
function removed(model: Model, id: NoteId) {
	const gone = Option.getOrThrow(
		deleteRow(model.deletions, {id, open: shownArticle(model), rows: listedNotes(model, DateTime.makeUnsafe(0))})
	)
	return {model: {...model, deletions: gone.deletions} satisfies Model, opens: gone.opens}
}

it('takes a deleted note out of every list as it is asked, until the server stops listing it', () => {
	const shown = AsyncResult.success([note('ready')])
	const sent = removed(listing(shown), ID).model
	assert.deepStrictEqual(shownNotes(sent), [])
	assert.isTrue(writing(sent))
	assert.deepStrictEqual(shownNotes(landed(sent, shown)), [])
	const answered = {...sent, deletions: deleteAnswered(sent.deletions, {attempt: 1, failure: Option.none()}).deletions}
	assert.isFalse(writing(answered))
	// A list read before the delete landed still names the note: it stays out until a list omits it.
	const late = landed(answered, shown)
	assert.deepStrictEqual(shownNotes(late), [])
	assert.deepStrictEqual(shownNotes(landed(late, AsyncResult.success([]))), [])
	// A copy that has not loaded lists nothing yet, and says nothing about the note.
	assert.strictEqual(landed(answered, AsyncResult.initial()).deletions.items.length, 1)
})

it('shows a note saved again elsewhere once Undo of its delete is over, though no list ever left it out', () => {
	const again = AsyncResult.success([
		NoteItem.make({...note('ready'), createdAt: DateTime.add(note('ready').createdAt, {minutes: 1})})
	])
	const sent = landed(removed(listing(AsyncResult.success([note('ready')])), ID).model, again)
	const answered = deleteAnswered(sent.deletions, {attempt: 1, failure: Option.none()}).deletions
	assert.deepStrictEqual(shownNotes({...sent, deletions: answered}), [])
	assert.deepStrictEqual(shownNotes({...sent, deletions: undoExpired(answered, 1)}), valueOf(again))
})

it('gives the page of a note whose Undo failed to the note after it', () => {
	const now = DateTime.makeUnsafe(0)
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const kept = NoteItem.make({...note('ready'), id: second})
	const undone = pipe(
		{
			...listing(AsyncResult.success([NoteItem.make(note('ready')), kept])),
			route: StashRoute.Article({params: {id: ID}, search: {}})
		},
		open => removed(open, ID).model,
		gone => ({...gone, deletions: Option.getOrThrow(undoDelete(gone.deletions, 1)).deletions})
	)
	function answered(failure: Parameters<typeof undoAnswered>[1]['failure'], listed: readonly NoteItem[]) {
		return {
			...undone,
			deletions: undoAnswered(undone.deletions, {attempt: 1, failure, listed}).deletions,
			notes: AsyncResult.success(listed)
		}
	}
	const none = {gone: Option.none(), now}
	const next = Option.some(Option.some(second))
	assert.deepStrictEqual(leftOpen(undone, answered(Option.some('unsent'), [kept]), none), next)
	assert.deepStrictEqual(leftOpen(undone, answered(Option.some('refused'), [kept]), none), next)
	// The server brought it back: it stays open.
	assert.isTrue(Option.isNone(leftOpen(undone, answered(Option.none(), [kept]), none)))
	// Refused, it is gone for good, also while a list read earlier still has it.
	const stale = answered(Option.some('refused'), [NoteItem.make(note('ready')), kept])
	assert.isTrue(Option.isNone(leftOpen(undone, stale, none)))
	assert.deepStrictEqual(leftOpen(undone, stale, {gone: Option.some(ID), now}), next)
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

it('lists every note newest first, a failed one in its place, and opens the one that follows a deleted one, also in a search', () => {
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const third = NoteId.make('00000000-0000-4000-8000-000000000003')
	const kept = NoteItem.make(note('ready'))
	const other = NoteItem.make({...note('ready'), id: second})
	const home = listing(AsyncResult.success([kept, other, NoteItem.make({...note('failed'), id: third})]))
	assert.deepStrictEqual(Array.map(listedNotes(home, DateTime.makeUnsafe(0)), Struct.get('id')), [ID, second, third])
	assert.deepStrictEqual(Option.map(Option.flatten(removed(home, ID).opens), Struct.get('id')), Option.some(second))
	// The last of a search goes back to the one before it, and leaves the results at once.

	const gone = removed(searched({...home, lastOpen: Option.some(second)}, [kept, other]), second)
	assert.deepStrictEqual(Option.map(Option.flatten(gone.opens), Struct.get('id')), Option.some(ID))
	assert.deepStrictEqual(Array.map(valueOf(searchMatches(gone.model)), Struct.get('id')), [ID])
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

// The notes the home lists, by id and by the state word each row says.
function listedIds(model: Model) {
	return Array.map(homeOf(model, DateTime.makeUnsafe(0)).listed, Struct.get('id'))
}

function states(model: Model) {
	return Array.map(homeOf(model, DateTime.makeUnsafe(0)).listed, Struct.get('state'))
}

it('keeps a retried note reading in its place, undimmed, from the tap until its read lands', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const failed = AsyncResult.success([NoteItem.make(note('failed'))])
	const sent = asked(listing(failed), retry)
	assert.deepStrictEqual(waitingNotes(sent), [])
	assert.deepStrictEqual(rereadingNotes(sent), [ID])
	// The write answers before the server shows the read: the row still reads Reading, in the same place.
	const answered = answer(sent, retry, Option.none())
	assert.deepStrictEqual(listedIds(answered), [ID])
	assert.deepStrictEqual(states(answered), ['Reading'])
	// The server reads it: still in place.
	const read = landed(answered, AsyncResult.success([NoteItem.make(note('organizing'))]))
	assert.deepStrictEqual(listedIds(read), [ID])
	assert.deepStrictEqual(states(read), ['Reading'])
	// It fails again, even exactly as before: the row says so where it stood.
	const again = landed(read, failed)
	assert.deepStrictEqual(rereadingNotes(again), [])
	assert.deepStrictEqual(listedIds(again), [ID])
	assert.deepStrictEqual(states(again), ['Failed'])
	assert.deepStrictEqual(states(landed(read, AsyncResult.success([NoteItem.make(note('ready'))]))), [''])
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

it('ignores the late reply of a read again whose note was deleted meanwhile', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const reread = asked(listing(AsyncResult.success([note('failed')])), retry)
	const late = answer({...removed(reread, ID).model, waiting: []}, retry, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(shownNotes(late), [])
	assert.deepStrictEqual(late.problem, Option.none())
	assert.deepStrictEqual(late.writes, reread.writes)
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
	assert.deepStrictEqual(listedIds(dropped), [ID])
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
	const retry = Action.cases.Retry.make({id: ID})
	const sent = asked(listing(AsyncResult.success([note('failed')])), retry)
	assert.isTrue(Option.isNone(begin(sent, retry)))
})

it('identifies a saved photo even when the organizer was unavailable', () => {
	const photo = {
		...note('failed'),
		file: Option.some('image/jpeg' as const),
		picture: Option.some(`/api/notes/${ID}/pictures/0?v=.read-new`),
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
		assert.deepStrictEqual(row.picture, photo.picture)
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

it('names who posted a note by its site’s icon, or in words without one, and asks only for icons Stash keeps', () => {
	const post = {...note('ready'), author: Option.some('lena.makes'), url: Option.some('https://x.com/lena/status/1')}
	const kept = `/api/icons/x.com?v=${String.repeat('0a', 32)}`
	const row = noteRow(NoteItem.make({...post, icon: Option.some(kept)}), post.createdAt)
	assert.deepStrictEqual([row.icon, row.facts, row.from], [Option.some(kept), 'lena.makes', 'lena.makes on X'])
	assert.strictEqual(noteRow(NoteItem.make(post), post.createdAt).facts, 'lena.makes on X')
	const elsewhere = noteRow(NoteItem.make({...post, icon: Option.some('https://x.com/favicon.ico')}), post.createdAt)
	assert.deepStrictEqual(elsewhere.icon, Option.none())
})

it('retains the original target when a title or byline is an address', () => {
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

it('shows no picture once it would not load, and a new read shows its own', () => {
	const path = `/api/notes/${ID}/pictures/0?v=.read-new`
	const row = noteRow(NoteItem.make({...note('ready'), picture: Option.some(path)}), note('ready').createdAt)
	const warm = {[`/api/notes/${ID}/pictures/0?v=.read-old`]: 'failed' as const}
	assert.deepStrictEqual(availablePicture(warm, row), Option.some(path))
	assert.deepStrictEqual(availablePicture({...warm, [path]: 'failed'}, row), Option.none())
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
	assert.deepStrictEqual(shownArticle(unread), Option.some(ID))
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
	assert.strictEqual(row('2026-12-14T02:00:00Z').from, 'Lena Ruiz on TikTok')
})

it('keeps the summary and selection through a dropped article read and recovers the body in place', () => {
	const post = NoteItem.make({...note('ready'), summary: 'From the window'})
	const model = listing(AsyncResult.success([post]))
	const dropped: Model['article'] = AsyncResult.failure(
		Cause.fail(RpcClientError.RpcClientError.make({reason: Socket.SocketReadError.make({cause: 'offline'})}))
	)
	assert.deepStrictEqual(paneOf(dropped), PaneRead.Failed({cause: 'Stash can’t be reached.', noun: 'notes'}))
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

it('lists the notes newest first, a failed one in its place, apart from the shares not taken yet', () => {
	const now = DateTime.makeUnsafe(60_000)
	const second = NoteId.make('00000000-0000-4000-8000-000000000002')
	const third = NoteId.make('00000000-0000-4000-8000-000000000003')
	const ready = {...note('ready'), id: third, tags: [TRAVEL], title: 'Kept'}
	const model = {
		...listing(
			AsyncResult.success([
				{...note('failed'), issue: Option.some('The link could not be loaded.'), title: 'Broken'},
				{...note('organizing'), id: second, title: 'Still reading'},
				ready
			])
		),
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
	// One list, a failed note in its place; the shares Stash could not take stand apart from it.
	assert.deepStrictEqual(Array.map(home.listed, Struct.get('id')), [ID, second, third])
	assert.deepStrictEqual(Array.map(home.refused, Struct.get('title')), ['Big file'])
	assert.deepStrictEqual(Array.map(home.sending, Struct.get('title')), ['On its way'])
	assert.deepStrictEqual(Array.map(home.listed, Struct.get('line')), [
		'Failed · The link could not be loaded.',
		'Reading · example.com',
		'example.com'
	])
	// A link dropped again says so on its row, where it stands, until the next drop.
	assert.deepStrictEqual(Array.map(homeOf({...model, duplicate: Option.some(third)}, now).listed, Struct.get('line')), [
		'Failed · The link could not be loaded.',
		'Reading · example.com',
		'Already saved · example.com'
	])
	// Read again keeps the note in its place, saying Reading, until the read lands.
	const retried = homeOf(
		{
			...model,
			waiting: [Waiting.make({attempt: 1, before: Option.none(), id: ID, retry: true, seen: false, settled: false})]
		},
		now
	)
	assert.deepStrictEqual(Array.map(retried.listed, Struct.get('line')), [
		'Reading · example.com',
		'Reading · example.com',
		'example.com'
	])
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
	assert.deepStrictEqual(Array.map(tagged.listed, Struct.get('id')), [both.id])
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
	assert.strictEqual(gone.listed.length, 2)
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

it('says when a note was saved by its age within a day, then as yesterday, then by its day', () => {
	const saved = DateTime.makeUnsafe('2026-12-20T12:00:00Z')
	const after = [0, 24 / 60, 2.9, 23.5, 25, 60]
	assert.deepStrictEqual(
		Array.map(after, hours =>
			String.replaceAll(
				noteRow(NoteItem.make({...note('ready'), createdAt: saved}), DateTime.add(saved, {hours})).since,
				'\u00a0',
				' '
			)
		),
		['now', '24 min', '2 h', '23 h', 'Yesterday', dayOf(DateTime.setZone(saved, DateTime.zoneMakeLocal()), saved)]
	)
})
