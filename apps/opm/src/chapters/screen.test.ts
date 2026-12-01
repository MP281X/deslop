import {assert, it} from '@effect/vitest'

import {Cause, HashMap, HashSet, Option} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {AuthError} from '@deslop/runtime/shared/auth'

import {OpmRoute} from '#reads'

import {ChapterNumber, ChaptersError} from './contract.ts'
import type {ChapterList, ReadingChapter} from './contract.ts'
import {catalogued, chapterView, initialReader, opened} from './screen.ts'
import type {ChaptersModel} from './screen.ts'

function chapter(number: number, pages: readonly string[]) {
	return {
		number: ChapterNumber.make(number),
		pages,
		postedAt: Option.none(),
		reading: Option.none(),
		series: 'manga',
		title: ''
	} satisfies ReadingChapter
}

const TARGET = {number: ChapterNumber.make(240), series: 'manga'} as const

function open(catalogue: ChapterList) {
	return opened<ChaptersModel>({
		catalogue: AsyncResult.success(catalogue),
		covers: HashSet.empty(),
		failed: HashSet.empty(),
		height: 951,
		listHidden: false,
		reader: initialReader,
		route: OpmRoute.Library({params: {}, search: {chapter: TARGET.number}}),
		shapes: HashMap.empty(),
		unsaved: HashMap.empty(),
		width: 669
	})
}

it('gives a reader at the end a next turn without changing its page or the chapters already shown', () => {
	const first = chapter(240, ['240/1', '240/2'])
	const last = chapter(241, ['241/1', '241/2'])
	const next = chapter(242, ['242/1'])
	const model = open([first, last])
	const incoming = [chapter(243, ['243/1']), next, last, chapter(240.5, ['240.5/1']), chapter(240, ['revised'])]
	const early = {...model, catalogue: AsyncResult.success(incoming)}
	assert.strictEqual(opened(early), early)
	assert.isDefined(model.reader)
	const atEnd = {...model, reader: {...model.reader, inView: Option.some(last.number), page: 3}}
	assert.deepStrictEqual(chapterView(atEnd, TARGET)?.turns, [[0], [1], [2], [3]])

	const extended = opened({...atEnd, catalogue: AsyncResult.success(incoming)})
	assert.deepStrictEqual(extended.reader, {...atEnd.reader, strip: [first, last, next]})
	const reading = chapterView(extended, TARGET)
	assert.strictEqual(reading?.turn, 3)
	assert.deepStrictEqual(reading?.turns[4], [4])
	assert.deepStrictEqual(reading?.pages, ['240/1', '240/2', '241/1', '241/2', '242/1'])
	assert.strictEqual(opened(extended), extended)
})

it('extends a one-chapter strip opened at its saved page before any turn', () => {
	const first = {...chapter(240, ['240/1', '240/2']), reading: Option.some({done: false, page: 1})}
	const next = chapter(241, ['241/1'])
	const extended = opened({...open([first]), catalogue: AsyncResult.success([next, first])})
	assert.strictEqual(extended.reader?.page, 1)
	assert.deepStrictEqual(extended.reader?.strip, [first, next])
})

it('keeps an open page through a catalogue outage but forgets it on refusal', () => {
	const model = open([{...chapter(240, ['240/1', '240/2']), reading: Option.some({done: false, page: 1})}])
	const outage = catalogued(
		model,
		AsyncResult.failureWithPrevious(Cause.fail(ChaptersError.make({message: 'Catalogue unavailable'})), {
			previous: Option.some(model.catalogue)
		})
	)
	assert.strictEqual(outage.reader, model.reader)
	assert.strictEqual(chapterView(outage, TARGET)?.turn, 1)

	const refused = catalogued(
		outage,
		AsyncResult.failure(Cause.fail(AuthError.make({error: 'access_denied', message: 'Refused'})))
	)
	assert.strictEqual(refused.reader, initialReader)
	assert.isUndefined(chapterView(refused, TARGET))
})
