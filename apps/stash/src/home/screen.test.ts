import {assert, it} from '@effect/vitest'

import {Array, DateTime, Function, Option, Struct} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {TileId} from '@deslop/components/wall'
import {WallRoute} from '@deslop/runtime/shared/wall'

import {Action, Refused, ShareId} from '#reads.ts'

import {
	Asked,
	askedAction,
	begin,
	fetchedPictures,
	initialModel,
	landed,
	lostKey,
	savesOf,
	settle,
	troubleOf
} from './screen.ts'
import type {Model} from './screen.ts'

import {NoteId, NoteTile} from '#notes/contract.ts'

const ID = NoteId.make('00000000-0000-4000-8000-000000000001')
const TILE = TileId.make(ID)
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
		status: 'ready',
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
		notes: AsyncResult.success(notes),
		refused
	} satisfies Model
}

function asked(model: Model, action: Action) {
	return Option.getOrThrow(begin(model, action))
}

function waits(model: Model) {
	return Array.map(model.waiting, Struct.get('id'))
}

it('keeps a deleted save waiting until it is gone, and wakes it when the delete fails', () => {
	const remove = Action.cases.Delete.make({id: ID})
	const sent = asked(holding([note()]), remove)
	assert.isTrue(Option.isNone(begin(sent, remove)))
	// Notes read before the delete landed still list it.
	const late = landed(settle(sent, remove, Option.none()), {notes: AsyncResult.success([note()]), refused: []})
	assert.deepStrictEqual(waits(late), [TILE])
	assert.deepStrictEqual(waits(landed(late, {notes: AsyncResult.success([]), refused: []})), [])
	const failed = settle(sent, remove, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(waits(failed), [])
	assert.deepStrictEqual(failed.problem, Option.some('Stash did not answer in time.'))
	assert.deepStrictEqual(failed.writes, {count: 1, feedback: 'error'})
})

it('lets a save tried again wait until it is read anew, also when it fails the same way', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const failed = note({status: 'failed'})
	const sent = asked(holding([failed]), retry)
	assert.isTrue(Option.isNone(begin(sent, retry)))
	assert.deepStrictEqual(waits(landed(sent, {notes: AsyncResult.success([failed]), refused: [share()]})), [TILE])
	assert.deepStrictEqual(waits(landed(sent, {notes: AsyncResult.success([note({status: 'failed'})]), refused: []})), [])
})

it('deletes a save being tried again, and the late failure of that try wakes nothing', () => {
	const retry = Action.cases.Retry.make({id: ID})
	const sent = asked(asked(holding([note({status: 'failed'})]), retry), Action.cases.Delete.make({id: ID}))
	assert.deepStrictEqual(waits(settle(sent, retry, Option.some('Stash did not answer in time.'))), [TILE])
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
		Array.map(saves, save => Option.getOrElse(save.state, Function.constant(''))),
		['', '', 'Not sent', '', 'Reading']
	)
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
	// The number alone fits beside a larger one, so its unit goes with it.
	assert.deepStrictEqual(
		Array.map(saves, save => Option.getOrUndefined(Option.map(save.trouble, Struct.get('figure')))),
		['5', '3h', undefined, undefined, undefined]
	)
	assert.strictEqual(saves[0]?.title, 'example.com/later')
	assert.strictEqual(saves[1]?.spoken, 'A post, 3 hours stuck')
})

function stuck(minutes: number) {
	return troubleOf({id: TILE, title: 'A post'}, DateTime.subtract(NOW, {minutes}), NOW)
}

it('says how long a save has been stuck in its largest whole unit, its last hours raised', () => {
	assert.deepStrictEqual(
		Array.map([0, 59, 60, 47 * 60, 48 * 60], minutes => `${stuck(minutes).figure} ${stuck(minutes).words}`),
		['1 minute stuck', '59 minutes stuck', '1 hour stuck', '47 hours stuck', '2 days stuck']
	)
	assert.strictEqual(Array.length(Array.filter(stuck(180).hours, hour => hour.health === 'broken')), 3)
})

it('turns through every picture of a save, each at the address of the tile’s own', () => {
	const picture = Option.some(`/api/notes/${ID}/pictures/0?v=.read-A1`)
	assert.deepStrictEqual(savesOf(holding([note({picture, pictures: 2})]), NOW)[0]?.pictures, [
		`/api/notes/${ID}/pictures/0?v=.read-A1`,
		`/api/notes/${ID}/pictures/1?v=.read-A1`
	])
})

it('finds a picture that would not draw by its key or by the file kept of it', () => {
	const kept = fetchedPictures({}, [{file: Option.some('file:///a.jpg'), key: '/a'}])
	assert.deepStrictEqual(lostKey(kept, 'file:///a.jpg'), Option.some('/a'))
	assert.deepStrictEqual(lostKey(kept, '/a'), Option.some('/a'))
	assert.deepStrictEqual(lostKey(kept, '/b'), Option.none())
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
	const waiting = note({reason: Option.some('Check your AI key in Gateway.'), status: 'organizing'})
	assert.deepStrictEqual(
		Array.map([reading, waiting], one => savesOf(holding([one]), NOW)[0]?.state),
		[Option.some('Reading'), Option.some('Waiting')]
	)
})
