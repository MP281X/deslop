import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Record, String, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {TileId} from '@deslop/components/wall'
import {Failure, answered, begun} from '@deslop/runtime/client/actions'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Copy, List, Refused, ShareId} from '#reads.ts'
import type {Wanted} from '#reads.ts'

import {
	Asked,
	askedAction,
	failedTitle,
	initialModel,
	isAwaited,
	isShareGone,
	kindOf,
	landed,
	originOf,
	savesOf,
	shownOf,
	stuckFor
} from './screen.ts'
import type {Model} from './screen.ts'

import {NoteId, NotePage, NoteTile, TagMark, TagName} from '#notes/contract.ts'

const ASKED = {answered: false, seen: false}
const NOTHING_READ: Wanted = {gathered: [], opened: Option.none()}
const ID = NoteId.make('00000000-0000-4000-8000-000000000001')
const TILE = TileId.make(ID)
const AI = TagName.make('ai')
const NOW = DateTime.makeUnsafe('2026-12-24T09:00:00Z')

function note(input: Partial<NoteTile> = {}) {
	return NoteTile.make({
		createdAt: DateTime.subtract(NOW, {hours: 3}),
		icon: Option.none(),
		id: ID,
		link: Option.some('https://example.com/post'),
		photo: false,
		picture: Option.none(),
		pictures: 0,
		reason: Option.none(),
		retryAt: Option.none(),
		shape: Option.none(),
		status: 'ready',
		summary: '',
		tags: [],
		title: 'A post',
		...input
	})
}

function share(input: Partial<Refused> = {}) {
	return Refused.make({
		id: ShareId.make('share-1'),
		queuedAt: DateTime.subtract(NOW, {hours: 5}),
		refusal: Option.none(),
		sending: Option.none(),
		text: 'https://www.example.com/later?utm_source=x',
		...input
	})
}

function holding(notes: readonly NoteTile[], refused: readonly Refused[] = []) {
	return {
		...initialModel(WallRoute.Home({search: {tile: Option.none()}})),
		notes: AsyncResult.success(List.make({notes, revision: '', tags: [TagMark.make({name: AI, symbol: 'sparkles'})]})),
		refused
	} satisfies Model
}

function asked(model: Model, action: Action) {
	return {...model, ...begun(model, action)}
}

it('shows what was asked as done until the server lists it, and takes back what it refuses', () => {
	const discard = Action.cases.Discard.make({id: ShareId.make('share-1')})
	const remove = Action.cases.Delete.make({id: ID})
	const retry = Action.cases.Retry.make({id: ID})
	const link = NoteId.make('00000000-0000-4000-8000-000000000004')
	const capture = Action.cases.Capture.make({at: NOW, id: link, link: 'https://example.com/new'})
	const stuck = holding([note({reason: Option.some('No.'), status: 'failed'})], [share()])
	assert.deepStrictEqual(Array.map(savesOf(asked(stuck, remove), NOW), Struct.get('id')), ['share:share-1'])
	assert.deepStrictEqual(Array.map(savesOf(asked(stuck, discard), NOW), Struct.get('id')), [TILE])
	assert.deepStrictEqual(Array.map(savesOf(asked(stuck, retry), NOW), Struct.get('state')), [
		Option.some('Not sent'),
		Option.some('Reading')
	])
	const dropped = asked(stuck, capture)
	assert.deepStrictEqual(
		Array.map(savesOf(dropped, NOW), save => [save.title, Option.getOrUndefined(save.state)]),
		[
			['A post', undefined],
			['example.com/new', 'Sending'],
			['example.com/later', 'Not sent']
		]
	)
	const failure = Option.some(Failure.make({cause: 'No.', title: Option.some(failedTitle(stuck, remove))}))
	const refused = answered(asked(stuck, remove), {action: remove, failure})
	assert.deepStrictEqual(refused.shown, [])
	assert.deepStrictEqual(Option.flatMap(refused.failure, Struct.get('title')), Option.some('Couldn’t delete A post'))
	// The answer may come before the list that has it.
	assert.isTrue(isAwaited(stuck, {...ASKED, action: remove}))
	assert.isFalse(isAwaited(holding([]), {...ASKED, action: remove}))
	assert.isTrue(isAwaited(stuck, {...ASKED, action: capture}))
	assert.isFalse(isAwaited(holding([note({id: link})]), {...ASKED, action: capture}))
	assert.isTrue(isAwaited(stuck, {...ASKED, action: discard}))
	assert.isFalse(isAwaited(holding([]), {...ASKED, action: discard}))
	// A list sent before the answer still says why it failed.
	assert.isTrue(isAwaited(stuck, {...ASKED, action: retry}))
	assert.isFalse(isAwaited(stuck, {...ASKED, action: retry, answered: true}))
})

it('leads with what is stuck, then the shares on their way, then the notes', () => {
	const failed = NoteId.make('00000000-0000-4000-8000-000000000002')
	const again = NoteId.make('00000000-0000-4000-8000-000000000003')
	const saves = savesOf(
		holding(
			[
				note(),
				note({id: again, retryAt: Option.some(NOW), status: 'failed'}),
				note({id: failed, reason: Option.some('The link could not be loaded.'), status: 'failed'})
			],
			[share(), share({id: ShareId.make('share-2'), refusal: Option.some('Too large.')})]
		),
		NOW
	)
	assert.deepStrictEqual(Array.map(saves, Struct.get('id')), ['share:share-2', failed, 'share:share-1', ID, again])
	assert.deepStrictEqual(
		Array.map(saves, save => Option.isSome(save.retries)),
		[false, true, false, false, false]
	)
	// A share on its way could still land after its delete, so it has none.
	const sending = savesOf(holding([], [share({sending: Option.some('true')}), share()]), NOW)
	assert.deepStrictEqual(
		Array.map(sending, save => Option.isSome(save.deletes)),
		[false, true]
	)
	assert.deepStrictEqual(
		Array.map(saves, save => Option.getOrUndefined(Option.map(save.badge, badge => [badge.label, badge.tone]))),
		[['5\u00A0h', 'error'], ['3\u00A0h', 'error'], ['Not sent', undefined], undefined, ['Reading', undefined]]
	)
	assert.strictEqual(saves[0]?.title, 'example.com/later')
	assert.strictEqual(saves[1]?.spoken, 'A post, 3 hours stuck')
})

it('says how long a save has been stuck in its largest whole unit', () => {
	assert.deepStrictEqual(
		Array.map([0, 59, 60, 47 * 60, 48 * 60], minutes => stuckFor(DateTime.subtract(NOW, {minutes}), NOW)),
		[
			{label: '1\u00A0min', spoken: '1 minute stuck'},
			{label: '59\u00A0min', spoken: '59 minutes stuck'},
			{label: '1\u00A0h', spoken: '1 hour stuck'},
			{label: '47\u00A0h', spoken: '47 hours stuck'},
			{label: '2\u00A0d', spoken: '2 days stuck'}
		]
	)
})

it('turns through every picture of a save, each at the address of the tile’s own', () => {
	const picture = Option.some(`/api/notes/${ID}/pictures/0?v=.read-A1`)
	assert.deepStrictEqual(savesOf(holding([note({picture, pictures: 2})]), NOW)[0]?.pictures, [
		`/api/notes/${ID}/pictures/0?v=.read-A1`,
		`/api/notes/${ID}/pictures/1?v=.read-A1`
	])
})

it('shows the shares newest first, and one Stash has taken only as its note', () => {
	const older = share({id: ShareId.make('share-2'), queuedAt: DateTime.subtract(NOW, {hours: 6})})
	const saves = savesOf(holding([note()], [older, share({id: ShareId.make(ID)}), share()]), NOW)
	assert.deepStrictEqual(Array.map(saves, Struct.get('id')), ['share:share-1', 'share:share-2', ID])
})

it('opens on the picture its tile shows, which a first one shared with another post is not', () => {
	const own = Option.some(`/api/notes/${ID}/pictures/1?v=.read-a`)
	const saves = savesOf(holding([note({picture: own, pictures: 3})]), NOW)
	assert.deepStrictEqual(
		Array.map(saves, save => [save.opens, save.pictures.length]),
		[[1, 3]]
	)
})

it('deletes the save the viewer asked about, whatever stands open since', () => {
	const other = NoteId.make('00000000-0000-4000-8000-000000000002')
	const saves = savesOf(holding([note({id: other}), note()]), NOW)
	assert.deepStrictEqual(
		askedAction(saves, Asked.make({act: 'delete', id: TILE})),
		Option.some(Action.cases.Delete.make({id: ID}))
	)
	// One that is ready has nothing to try again.
	assert.deepStrictEqual(askedAction(saves, Asked.make({act: 'retry', id: TILE})), Option.none())
})

it('says a save waits once it knows what for, such as an AI key', () => {
	const reading = note({status: 'organizing'})
	const waiting = note({reason: Option.some('Save your Anthropic key in Gateway'), status: 'organizing'})
	assert.deepStrictEqual(
		Array.map([reading, waiting], one => savesOf(holding([one]), NOW)[0]?.state),
		[Option.some('Reading'), Option.some('Waiting')]
	)
})

it('says where a save is from and how long ago, omitting the name once its site has a logo', () => {
	const saves = [
		note({link: Option.some('https://www.tiktok.com/@a/video/1')}),
		note({icon: Option.some('/api/icons/x.com?v=1'), link: Option.some('https://x.com/a/status/1')}),
		note({
			icon: Option.some('/api/icons/x.com?v=1'),
			link: Option.some('https://x.com/a/status/2'),
			status: 'organizing'
		})
	]
	assert.deepStrictEqual(
		Array.map(savesOf(holding(saves), NOW), save => originOf(save, NOW)),
		['TikTok · 3h ago', '3h ago', '3h ago · Reading']
	)
})

it('shows the saves of the tag in the address with the one open over them, and everything where there is no such tag', () => {
	const other = NoteId.make('00000000-0000-4000-8000-000000000002')
	const last = NoteId.make('00000000-0000-4000-8000-000000000003')
	const model = holding([note({tags: [AI]}), note({id: other}), note({id: last})])
	function shown(tag: string, tile: Option.Option<TileId> = Option.none()) {
		const found = {...model, route: WallRoute.Home({search: {tag: Option.some(tag), tile}})}
		return [kindOf(found), ...Array.map(shownOf(found, NOW), Struct.get('id'))]
	}
	assert.deepStrictEqual(shown('ai'), ['ai', ID])
	assert.deepStrictEqual(shown('ai', Option.some(TileId.make(last))), ['ai', ID, last])
	assert.deepStrictEqual(shown('gone'), ['everything', ID, other, last])
})

it('reserves offline words for tiles kept, without charging pages that do not fit', () => {
	const notes = Array.makeBy(1001, index =>
		note({id: NoteId.make(`00000000-0000-4000-8000-${String.padStart(`${index}`, 12, '0')}`)})
	)
	const list = List.make({notes, revision: 'all', tags: []})
	const page = NotePage.make({note: 'Small', shapes: {}})
	const tooLarge = NotePage.make({note: String.repeat('x', 500_001), shapes: {}})
	const saved = Copy.next(
		Option.some(
			Copy.make({
				list,
				opened: [],
				pages: {[ID]: tooLarge, [NoteId.make('00000000-0000-4000-8000-000000000999')]: page}
			})
		),
		list,
		{
			gathered: [{page, tile: note({id: NoteId.make('00000000-0000-4000-8000-000000001000')})}],
			opened: Option.some(NoteId.make('00000000-0000-4000-8000-000000001000'))
		}
	)
	assert.lengthOf(saved.list.notes, 1000)
	assert.deepStrictEqual(saved.pages, {[NoteId.make('00000000-0000-4000-8000-000000000999')]: page})
})

it('finds the note an open share has become, once the server lists it', () => {
	const open = {
		...holding([note({})]),
		route: WallRoute.Home({search: {tile: Option.some(TileId.make(`share:${ID}`))}})
	}
	assert.deepStrictEqual(landed(open), Option.some(TILE))
	assert.deepStrictEqual(landed({...open, notes: holding([]).notes}), Option.none())
	// Stash had its link already, so it became no save of its own.
	assert.isTrue(isShareGone({...open, notes: holding([]).notes}, NOW))
	assert.isFalse(isShareGone({...open, ...holding([], [share({id: ShareId.make(ID)})]), route: open.route}, NOW))
	assert.isFalse(isShareGone({...open, notes: AsyncResult.initial()}, NOW))
})

function missing(copy: Copy, read: Partial<Wanted> = {}) {
	return Array.map(Copy.missing(copy, {...NOTHING_READ, ...read}), Struct.get('id'))
}

it('asks for the open note and the newest ones it lacks, and again for one that changed', () => {
	const other = NoteId.make('00000000-0000-4000-8000-000000000002')
	const page = NotePage.make({note: 'Small', shapes: {}})
	const list = List.make({
		notes: [
			note({}),
			note({id: other}),
			note({id: NoteId.make('00000000-0000-4000-8000-000000000003'), status: 'organizing'})
		],
		revision: 'all',
		tags: []
	})
	const first = Copy.next(Option.none(), list, {...NOTHING_READ, gathered: [{page, tile: note({})}]})
	assert.deepStrictEqual(missing(first), [other])
	assert.deepStrictEqual(missing(Copy.next(Option.none(), list, {...NOTHING_READ, opened: Option.some(other)})), [
		other,
		ID
	])
	const whole = Copy.next(Option.some(first), list, {...NOTHING_READ, gathered: [{page, tile: note({id: other})}]})
	assert.deepStrictEqual(missing(whole), [])
	const changed = List.make({notes: [note({title: 'Another'})], revision: 'next', tags: []})
	// What it said before it changed is not what it says.
	const next = Copy.next(Option.some(whole), changed, {...NOTHING_READ, gathered: [{page, tile: note({})}]})
	assert.deepStrictEqual(next.pages, {})
	assert.deepStrictEqual(missing(next), [ID])
})

it('keeps the newest words first whichever came first, asks once for what does not fit, and lets one that was opened stay', () => {
	const older = NoteId.make('00000000-0000-4000-8000-000000000002')
	const list = List.make({notes: [note({}), note({id: older})], revision: 'all', tags: []})
	const page = NotePage.make({note: String.repeat('x', 300_000), shapes: {}})
	const newest = {page, tile: note({})}
	const late = {page, tile: note({id: older})}
	const before = Copy.next(Option.none(), list, {...NOTHING_READ, gathered: [late]})
	assert.deepStrictEqual(Record.keys(before.pages), [older])
	const both = {...NOTHING_READ, gathered: [late, newest]}
	const after = Copy.next(Option.some(before), list, both)
	assert.deepStrictEqual(Record.keys(after.pages), [ID])
	assert.deepStrictEqual(missing(after, both), [])
	const opened = Copy.next(Option.some(after), list, {...both, opened: Option.some(older)})
	assert.deepStrictEqual(Record.keys(opened.pages), [older])
	assert.deepStrictEqual(Record.keys(Copy.next(Option.some(opened), list, both).pages), [older])
})
