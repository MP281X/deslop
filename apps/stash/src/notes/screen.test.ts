import {assert, it} from '@effect/vitest'

import {Array, DateTime, Option, Predicate, Result} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError} from '@deslop/runtime/shared/auth'

import {StashRoute} from '#reads'

import {NoteDetail, NoteId, NoteItem, NotesError, TagName} from './contract.ts'
import {changeSearch, detailRead, notesScreen, searchRead} from './screen.ts'
import type {NotesModel} from './screen.ts'
import {savedDays} from './shared.ts'

import {parseBody} from '#markdown/screen.ts'

const NOW = DateTime.makeUnsafe(0)
const ID = NoteId.make('6f1c9a52-8d0e-4c3b-9a51-2f6d7e8b9c01')
const MODEL: NotesModel = {
	account: AsyncResult.initial(),
	attempt: undefined,
	composing: false,
	detail: AsyncResult.initial(),
	draft: '',
	gallery: AsyncResult.initial(),
	generation: 1,
	kind: undefined,
	notes: AsyncResult.success([]),
	pending: false,
	problem: undefined,
	revision: 0,
	route: StashRoute.Home({search: {}}),
	save: undefined,
	search: {result: AsyncResult.initial(), revision: 0, text: ''},
	selectedId: undefined,
	tag: undefined
}

it('lifts the dated points without changing their inline content or the surrounding prose', () => {
	const before = '## Context\n\nThe 2025 retrospective.'
	const after = '## Details\n\n- Unrelated milestone (2010).\n- Another milestone (1990).'

	const pointBlock = `- ${Array.join(
		[
			'**Public release (2024):** The reader shipped.',
			'[First sketch](https://example.com/sketch) (1998): An early design.',
			'Draft reviewed (2020): See the [design review](https://example.com/2001).',
			'Spec approved (2020): The second 2020 point.'
		],
		'\n- '
	)}`
	const source = Result.getOrThrow(parseBody(pointBlock))
	const parsed = Result.getOrThrow(parseBody(`${before}\n\n## Key points\n\n${pointBlock}\n\n${after}`))
	const [list] = source.blocks
	if (!Predicate.isTagged(list, 'List')) return assert.fail('Expected a list in the source')
	assert.deepStrictEqual(parsed.blocks, [
		...Result.getOrThrow(parseBody('## Key points')).blocks,
		{
			...list,
			isOrdered: true,
			items: Array.map([1, 2, 3, 0] as const, position => Option.getOrThrow(Array.get(list.items, position))),
			startNumber: Option.some(1)
		},
		...Result.getOrThrow(parseBody(before)).blocks,
		...Result.getOrThrow(parseBody(after)).blocks
	])
})

it.each([
	['undated', '## Key points\n\n- Check the link.\n- Keep the annotations.'],
	['mixed', '## Key points\n\n- Release (2024).\n- Check the link.'],
	['malformed', '## Key points\n\n- Release (2024).\n- Draft (20X1): revised (2022).'],
	['a date only in a link URL', '## Key points\n\n- [Release](https://example.com/(2024)).'],
	['another heading', '## Key points in context\n\n- Release (2024).\n- Draft (2020).'],
	['nested notes', '## Key points\n\n- Release (2024).\n  - A qualification.\n- Draft (2020).'],
	['a fenced example', '```md\n## Key points\n\n- Release (2024).\n- Draft (2020).\n```']
])('leaves %s as unmodified Markdown', (_, section) => {
	const raw = `## Context\n\nA paragraph before.\n\n${section}`
	const prefix = Result.getOrThrow(parseBody('## Context\n\nA paragraph before.'))
	assert.deepStrictEqual(Array.take(Result.getOrThrow(parseBody(raw)).blocks, 2), prefix.blocks)
})

it('keeps the previous detail while a new version waits or reports an outage', () => {
	const read = AsyncResult.success('Saved body')
	const outage = AsyncResult.fail(NotesError.make({message: 'Storage did not answer'}))
	assert.strictEqual(detailRead(read, AsyncResult.initial(true)), read)
	assert.deepStrictEqual(AsyncResult.value(detailRead(read, outage)), Option.some('Saved body'))
	assert.isTrue(AsyncResult.isFailure(detailRead(AsyncResult.initial(), outage)))
})

it('drops refused detail and keeps it hidden until a version actually answers', () => {
	const refusal: AsyncResult.AsyncResult<string, AuthError | NotesError> = AsyncResult.fail(
		AuthError.make({error: 'access_denied', message: 'Not allowed'})
	)
	const denied = detailRead(AsyncResult.success('Protected body'), refusal)
	assert.isTrue(Option.isNone(AsyncResult.value(denied)))
	assert.strictEqual(detailRead(denied, AsyncResult.initial(true)), refusal)
	assert.strictEqual(detailRead(denied, AsyncResult.fail(NotesError.make({message: 'Unavailable'}))), refusal)
	assert.deepStrictEqual(
		AsyncResult.value(detailRead(denied, AsyncResult.success('New body'))),
		Option.some('New body')
	)
})

it('drops earlier query epochs and keeps the source and tag matches newest first by date', () => {
	const tag = TagName.make('topic')
	const fields = {
		author: Option.none(),
		coverRevision: Option.none(),
		createdAt: NOW,
		file: Option.none(),
		id: ID,
		image: Option.none(),
		issue: Option.none(),
		openUrl: Option.none(),
		source: 'Website',
		status: 'ready',
		summary: '',
		tags: [tag],
		title: 'Saved article',
		url: Option.some('https://example.com/article')
	} as const
	const web = NoteItem.make(fields)
	const other = NoteItem.make({...fields, id: NoteId.make('6293b164-09ba-46e8-9350-d2db6c531d42'), source: 'Note'})
	const untagged = NoteItem.make({...fields, id: NoteId.make('5f248a59-ea32-4e84-b248-2438bf3717f1'), tags: []})
	const earlier = NoteItem.make({
		...fields,
		coverRevision: Option.some('original'),
		createdAt: DateTime.makeUnsafe('1969-12-29T00:00:00Z'),
		id: NoteId.make('1c954962-b69c-4f3d-b65b-4ee03c1a8b80'),
		image: Option.some('image/png' as const),
		title: 'Earlier article'
	})
	const first = changeSearch({...MODEL, kind: 'web', tag}, 'word')
	const latest = changeSearch(changeSearch(first, 'other'), 'word')
	assert.strictEqual(searchRead(latest, first.search.revision, AsyncResult.success([other])), latest)
	assert.isTrue(notesScreen(latest, NOW).list.loading)
	assert.isUndefined(notesScreen(latest, NOW).queueNotice)
	const matched = searchRead(latest, latest.search.revision, AsyncResult.success([other, untagged, web, earlier]))
	const queue = notesScreen(matched, NOW).list
	assert.deepStrictEqual(
		Array.map(queue.dates, day =>
			Array.map(day.rows, row => [row.item.id, row.item.title, row.item.overline.text, row.picture])
		),
		[
			[[web.id, 'Saved article', 'example.com', undefined]],
			[[earlier.id, 'Earlier article', 'example.com', `/api/images/${earlier.id}/original`]]
		]
	)
	const unmatched = notesScreen({...matched, kind: 'x'}, NOW)
	assert.strictEqual(unmatched.queueNotice, 'no-match')
	assert.deepStrictEqual(unmatched.list.dates, [])
	assert.strictEqual(changeSearch(matched, ' word ').search.revision, matched.search.revision)
})

it('groups saves by their local date through the repeated daylight-saving hour', () => {
	const notes = Array.map(
		['2026-10-25T23:01:00Z', '2026-10-25T01:10:00Z', '2026-10-25T00:10:00Z', '2026-10-24T21:59:00Z'],
		at =>
			NoteItem.make({
				author: Option.none(),
				coverRevision: Option.none(),
				createdAt: DateTime.makeUnsafe(at),
				file: Option.none(),
				id: ID,
				image: Option.none(),
				issue: Option.none(),
				openUrl: Option.none(),
				source: 'Note',
				status: 'ready',
				summary: '',
				tags: [],
				title: 'Saved words',
				url: Option.none()
			})
	)
	assert.deepStrictEqual(
		Array.map(savedDays(notes, DateTime.zoneMakeNamedUnsafe('Europe/Paris')), day => [day.key, day.notes.length]),
		[
			['2026-10-26', 1],
			['2026-10-25', 2],
			['2026-10-24', 1]
		]
	)
})

it('shows a closed draft’s rejection in the queue without moving or clearing the draft', () => {
	const draft = 'A saved thought'
	const problem = 'This note was deleted after it was saved.'
	const model = {...MODEL, draft, save: {problem}}
	const closed = notesScreen(model, NOW)
	assert.deepStrictEqual([closed.report, closed.draft], [problem, draft])
	const reopened = notesScreen({...model, composing: true}, NOW)
	assert.deepStrictEqual([reopened.report, reopened.saveProblem, reopened.draft], [undefined, problem, draft])
})

it('uses the saved cover while waiting, then shows every slide of the current gallery in order', () => {
	const detail = AsyncResult.success(
		NoteDetail.cases.Present.make({
			body: Option.some('A body'),
			item: NoteItem.make({
				author: Option.none(),
				coverRevision: Option.some('original'),
				createdAt: NOW,
				file: Option.none(),
				id: ID,
				image: Option.some('image/png' as const),
				issue: Option.none(),
				openUrl: Option.none(),
				source: 'TikTok',
				status: 'ready',
				summary: '',
				tags: [],
				title: 'Saved photos',
				url: Option.some('https://www.tiktok.com/@fixture/photo/1')
			}),
			savedText: Option.none()
		})
	)
	const fallback = notesScreen({...MODEL, detail}, NOW).detail
	assert.deepStrictEqual(fallback?.pictures, [`/api/images/${ID}/original`])
	const gallery = [`/api/notes/${ID}/media/new/0`, `/api/notes/${ID}/media/new/1`, `/api/notes/${ID}/media/new/2`]
	const current = notesScreen({...MODEL, detail, gallery: AsyncResult.success(gallery)}, NOW).detail
	assert.deepStrictEqual(current?.pictures, gallery)
})
