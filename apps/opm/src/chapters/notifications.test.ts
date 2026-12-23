import {assert, it} from '@effect/vitest'

import {Option, String, Struct} from 'effect'

import {NoticeId, noticePayload} from '@deslop/runtime/server/notifications'

import {Chapter, ChapterNumber} from './contract.ts'
import {chapterNotice} from './notifications.ts'

import {OpmRoute, targetOf} from '#library/screen.ts'

function chapter(title: string) {
	return Chapter.make({
		announcedAt: Option.none(),
		number: ChapterNumber.make(245.5),
		pages: ['https://example.com/page.png'],
		postedAt: Option.none(),
		revisedAt: Option.none(),
		series: 'manga',
		source: 'https://cubari.moe/read/imgchest/fixture/',
		title
	})
}

it('names the release as the app does, and its tap opens that chapter', () => {
	const notice = chapterNotice(chapter(' The Lantern Bridge '))
	assert.deepStrictEqual(noticePayload(notice), {
		aps: {
			alert: {body: 'The Lantern Bridge · 1 page', title: 'Manga · Chapter 245.5'},
			'interruption-level': 'active',
			sound: 'default',
			'thread-id': 'manga'
		},
		id: NoticeId.make('manga:245.5'),
		path: '/?chapter=245.5&series=manga'
	})
	const opened = Option.flatMap(notice.path, OpmRoute.parse)
	assert.deepStrictEqual(
		Option.map(opened, route => Struct.pick(targetOf(route) ?? {number: 0, series: ''}, ['number', 'series'])),
		Option.some({number: ChapterNumber.make(245.5), series: 'manga'})
	)
})

it('leaves out a name that is missing or too long for Apple', () => {
	for (const title of [' ', String.repeat('💥', 1200)]) {
		assert.strictEqual(chapterNotice(chapter(title)).body, 'New English chapter · 1 page')
	}
})
