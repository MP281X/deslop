import {Array, Function, Option, Struct, pipe} from 'effect'

import {failureAlert, DELETE} from '@deslop/components/components'
import {noneYetOf} from '@deslop/components/format'
import {MASONRY_BONES} from '@deslop/components/masonry'
import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {IconButton} from '@deslop/components/web/controls'
import {Empty, Question} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Lightbox, LightboxLink} from '@deslop/components/web/photos'
import {Screen, Shell} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {TileBones, Tiles, masonryLayout} from '@deslop/components/web/tiles'

import type {StashScreen} from '#app.ts'

import {SAVES, kindPath, wallPicture} from './screen.ts'
import type {Save} from './screen.ts'

const components = webComponents<never>()

// Its site's own icon, or the symbol of what it is.
function saveMark(h: WebHost, screen: StashScreen, save: Save, options: {readonly large: boolean}) {
	const icon = Option.filter(save.icon, key => !screen.isLost(key))
	return Mark(h, {
		large: options.large,
		...Option.match(icon, {
			onNone: () => ({symbol: save.mark.symbol}),
			onSome: picture => ({lost: (image, event) => screen.pictureFailed(image, event, picture), picture})
		})
	})
}

// Its picture small, as a tile draws it.
function pictureOf(screen: StashScreen, save: Save) {
	return pipe(
		save.picture,
		Option.filter(key => !screen.isLost(key)),
		Option.map(wallPicture)
	)
}

function wall(h: WebHost, screen: StashScreen) {
	if (Array.isReadonlyArrayEmpty(screen.saves)) {
		return Empty(h, {
			cause: 'Drop a link anywhere on this page, or share a link or photo to Stash from your iPhone.',
			symbol: SAVES.symbol,
			title: noneYetOf('saves')
		})
	}
	return Tiles(h, {
		key: screen.kind,
		label: SAVES.label,
		layout: masonryLayout(Array.map(screen.saves, Struct.get('shape'))),
		rows: screen.saves,
		tile: save => ({
			badge: Option.getOrUndefined(save.badge),
			dimmed: screen.isWaiting(save.id),
			href: kindPath(screen.kind, Option.some(save.id)),
			label: save.spoken,
			// A picture that would not load stands aside until it is tried again.
			lost: (picture, event) =>
				screen.pictureFailed(picture, event, Option.getOrElse(save.picture, Function.constant(''))),
			mark: saveMark(h, screen, save, {large: true}),
			open: link => screen.selection.select(link, ROW_OPEN, save.id),
			src: pictureOf(screen, save),
			title: save.title
		})
	})
}

// The whole of Stash: a wall of what was saved, and the save opened over it.
export function Stash(h: WebHost, screen: StashScreen) {
	const toasts = [
		...Option.toArray(
			Option.map(screen.problemText, cause => failureToast(h, failureAlert({cause, dismiss: screen.dismissProblem})))
		),
		...Option.toArray(accountNotice(h, screen.accountSignOut))
	]
	return Option.getOrElse(shellProblem(h, components, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: 'stash',
				list: {
					content: () => wall(h, screen),
					filters:
						Array.isReadonlyArrayNonEmpty(screen.kinds) &&
						TagRail(h, 'Tags').children(
							Array.map(screen.kinds, kind =>
								screen
									.choose(
										TagLink(h, {
											...Struct.pick(kind, ['label', 'symbol']),
											current: screen.kind === kind.id,
											href: kindPath(kind.id)
										}),
										ROW_OPEN,
										kind.id
									)
									.key(kind.id)
							)
						),
					read: screen.read,
					title: 'Stash',
					waiting: () => TileBones(h, masonryLayout(MASONRY_BONES))
				},
				// Remembers how far down each kind was.
				listKey: screen.kind,
				name: 'Stash',
				notice: screen.notice,
				retry: screen.retry
			}),
			// A save opened: its pictures over everything with what it is, and at the foot its post, its delete and, while it is stuck, another try.
			...Option.toArray(
				Option.map(screen.opened, save =>
					Lightbox(h, {
						actions: [
							...Option.toArray(
								Option.map(save.retries, action =>
									screen
										.run(
											IconButton(h, {
												disabled: !screen.canWrite || screen.isWaiting(save.id),
												label: 'Try again',
												symbol: 'arrow.clockwise'
											}).attr('data-variant', 'primary'),
											'click',
											action
										)
										.key('retry')
								)
							),
							...Option.toArray(
								Option.map(save.link, href =>
									LightboxLink(h, {href, label: 'Open post', symbol: 'arrow.up.right'}).key('open')
								)
							),
							...Option.toArray(
								Option.map(save.deletes, action =>
									screen
										.ask(
											IconButton(h, {danger: true, disabled: !screen.canWrite, label: DELETE.label, symbol: 'trash'}),
											'click',
											action
										)
										.key('delete')
								)
							)
						],
						app: 'stash',
						connected: screen.canWrite,
						dismiss: screen.selection.back,
						href: kindPath(screen.kind, Option.some(save.id)),
						index: save.opens,
						label: save.title,
						mark: saveMark(h, screen, save, {large: false}),
						note: Option.getOrUndefined(save.reason),
						origin: save.origin,
						over: toasts,
						pictures: save.pictures,
						site: save.site,
						small: pictureOf(screen, save),
						summary: save.summary,
						tags: save.tags,
						thumbnail: wallPicture,
						words: {read: save.read, retry: screen.retry, shapes: save.page.shapes, text: save.page.note}
					}).key(save.id)
				)
			),
			Question(h, screen.question),
			...(Option.isNone(screen.opened) ? toasts : [])
		)
	)
}
