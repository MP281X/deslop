import {Array, Function, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {noneYetOf} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {IconButton} from '@deslop/components/web/controls'
import {Empty, Question} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Lightbox, LightboxButton, LightboxLink} from '@deslop/components/web/photos'
import {Screen, Shell} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Tiles} from '@deslop/components/web/tiles'
import {TroubleFace} from '@deslop/components/web/wall'

import type {StashScreen} from '#app.ts'

import {SAVES, SAVE_WORDS, TILE_SHAPE, wallPicture} from './screen.ts'
import type {Save} from './screen.ts'

const components = webComponents<never>()

// Its site's own icon, or the symbol of what it is.
function saveMark(h: WebHost, save: Save, options: {readonly large: boolean}) {
	return Mark(h, {
		large: options.large,
		...Option.match(save.icon, {onNone: () => ({symbol: save.mark.symbol}), onSome: picture => ({picture})})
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

// A picture that would not load stands aside until it is tried again.
function lostOf(screen: StashScreen, save: Save) {
	return ((picture, event) =>
		screen.pictureFailed(picture, event, Option.getOrElse(save.picture, Function.constant('')))) satisfies Press
}

function wall(h: WebHost, screen: StashScreen) {
	if (Array.isReadonlyArrayEmpty(screen.saves)) {
		return Empty(h, {
			cause: 'Drop a link anywhere on this page, or share a link or photo to Stash from your iPhone.',
			symbol: SAVES.symbol,
			title: noneYetOf('saves')
		})
	}
	const leads = Option.exists(Array.head(screen.saves), save => Option.isSome(save.trouble))
	return Tiles(h, {
		key: 'saves',
		label: SAVES.label,
		leads,
		// The large one stands beside a third column.
		narrow: leads ? 3 : 2,
		rows: screen.saves,
		shape: TILE_SHAPE,
		tile: save => ({
			badge: Option.getOrUndefined(Option.map(save.state, label => ({label}))),
			content: Option.getOrUndefined(
				Option.map(save.trouble, trouble =>
					TroubleFace(h, trouble, {lost: lostOf(screen, save), picture: Option.getOrUndefined(pictureOf(screen, save))})
				)
			),
			dimmed: screen.isWaiting(save.id),
			href: save.href,
			label: save.spoken,
			lost: lostOf(screen, save),
			mark: saveMark(h, save, {large: true}),
			open: link => screen.selection.select(link, ROW_OPEN, save.id),
			src: pictureOf(screen, save),
			title: save.title
		})
	})
}

// The whole of Stash: a wall of what was saved, and the save opened over it.
export function Stash(h: WebHost, screen: StashScreen) {
	return Option.getOrElse(shellProblem(h, components, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: screen.accountSignOut,
				app: 'stash',
				list: {
					content: () => wall(h, screen),
					read: screen.read,
					title: 'Stash',
					waiting: {leads: false, narrow: 2, rows: 120, shape: TILE_SHAPE}
				},
				listKey: 'saves',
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
											LightboxButton(h, {
												disabled: !screen.canWrite || screen.isWaiting(save.id),
												label: SAVE_WORDS.retry,
												symbol: 'arrow.clockwise'
											}),
											'click',
											action
										)
										.key('retry')
								)
							),
							...Option.toArray(
								Option.map(save.link, href =>
									LightboxLink(h, {href, label: SAVE_WORDS.open, symbol: 'arrow.up.right'}).key('open')
								)
							),
							...Option.toArray(
								Option.map(save.deletes, action =>
									screen
										.ask(
											IconButton(h, {
												danger: true,
												disabled: !screen.canWrite,
												label: SAVE_WORDS.delete,
												symbol: 'trash'
											}),
											'click',
											action
										)
										.key('delete')
								)
							)
						],
						app: 'stash',
						dismiss: screen.selection.back,
						index: save.opens,
						label: save.title,
						lessons: save.lessons,
						mark: saveMark(h, save, {large: false}),
						note: Option.getOrUndefined(save.reason),
						origin: save.origin,
						pictures: save.pictures,
						small: pictureOf(screen, save),
						summary: save.summary,
						tags: save.tags,
						thumbnail: wallPicture
					}).key(save.id)
				)
			),
			Question(h, screen.question),
			...Option.toArray(
				Option.map(screen.problemText, cause => failureToast(h, failureAlert({cause, dismiss: screen.dismissProblem})))
			),
			...Option.toArray(accountNotice(h, screen.accountSignOut))
		)
	)
}
