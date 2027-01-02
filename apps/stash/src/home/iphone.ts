import {Array, Equal, Function, MutableRef, Option, Predicate, Schema, Struct, pipe} from 'effect'

import {DELETE, deleteTitle} from '@deslop/components/components'
import {noneYetOf} from '@deslop/components/format'
import {MASONRY_BONES} from '@deslop/components/masonry'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert, systemFailure, systemQuestion} from '@deslop/components/native/confirmation'
import {markdown, markdownBones} from '@deslop/components/native/markdown'
import type {PhoneHost} from '@deslop/components/native/pane'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {partView, unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {encodeJson, tileList, tileBones, tilesOf, wallsOf} from '@deslop/components/native/tiles'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import type {StashScreen} from '#app.ts'
import {Action} from '#reads.ts'

import {Asked, SAVES, noteOf, savePath, wallPicture} from './screen.ts'
import type {Save} from './screen.ts'

import type {NotePage} from '#notes/contract.ts'

type SavesEncoded = {
	readonly accent: string
	readonly failure: string
	readonly near: string
	readonly opened: string
	readonly order: string
}

const savesView = packageView<SavesEncoded>('SavesView', ['act', 'choose', 'dismiss'], 'StashNative')
// The wall, or what one save says.
const notePart = packageView<{readonly save: string}>('NotePartView', [], 'StashNative')
const notePicture = packageView<{
	readonly label: string
	readonly picture: string
	readonly shape: number
	readonly small: boolean
}>('NotePictureView', [], 'StashNative')

const APP_ORIGIN = iphoneOrigins('stash').appOrigin

// A share still on the phone has no address.
function copyLink(save: Save) {
	return Option.isSome(noteOf(save)) ? APP_ORIGIN + savePath(save) : undefined
}

// A save's own picture, else its site's icon or the symbol of what it is over its title.
const tile = tilesOf((save: Save, look: {readonly waits: boolean}) => ({
	acts: Array.map(Option.toArray(save.deletes), () => ({
		destructive: true,
		disabled: look.waits,
		id: save.id,
		label: DELETE.label,
		symbol: DELETE.symbol
	})),
	copyLink: copyLink(save),
	id: save.id,
	label: save.spoken,
	mark: Option.match(save.picture, {
		onNone: () => ({kind: 'logo' as const, source: Option.getOrUndefined(save.icon), symbol: save.mark.symbol}),
		onSome: key => ({kind: 'picture' as const, source: wallPicture(key), symbol: save.mark.symbol})
	}),
	title: save.title,
	...Option.getOrUndefined(
		Option.map(save.badge, badge => ({...Struct.pick(badge, ['symbol', 'tone']), value: badge.label}))
	)
}))

// While Stash cannot be written to; a share only the phone holds goes without it.
function waits(save: Save) {
	return !Option.exists(save.deletes, Action.isAnyOf(['Discard']))
}

// The wall's data, made once for a list of saves whatever else of the screen is drawn again; identical picture shapes reuse the previous masonry layout even if a title or badge changed.
const lastShapes = MutableRef.make<{
	readonly shape: {readonly walls: ReturnType<typeof wallsOf>}
	readonly shapes: readonly Option.Option<number>[]
}>({shape: {walls: []}, shapes: []})

const shapeOf = Function.memoize((saves: readonly Save[]) => {
	const shapes = Array.map(saves, Struct.get('shape'))
	const previous = MutableRef.get(lastShapes)
	if (
		shapes.length === previous.shapes.length &&
		Array.every(shapes, (item, at) => Equal.equals(item, previous.shapes[at]))
	) {
		return previous.shape
	}
	return MutableRef.setAndGet(lastShapes, {shape: {walls: wallsOf(shapes)}, shapes}).shape
})
const writable = Function.memoize((saves: readonly Save[]) => Array.map(saves, save => tile(save, {waits: false})))
const waiting = Function.memoize((saves: readonly Save[]) => Array.map(saves, save => tile(save, {waits: waits(save)})))
const bones = {shape: {walls: wallsOf(MASONRY_BONES)}, tiles: tileBones(MASONRY_BONES.length)}

function grid(
	screen: StashScreen,
	theme: Theme,
	held: Pick<Parameters<typeof tileList>[0], 'tiles'> & {readonly shape: typeof bones.shape}
) {
	return tileList<never>({
		accent: APP_TINTS.stash[theme.scheme],
		choose: screen.askNamed,
		// A wall of its own for each kind starts at its own top, however far down the other was.
		key: screen.kind,
		open: screen.chosen,
		...held
	})
}

function wall(screen: StashScreen, theme: Theme) {
	if (Array.isReadonlyArrayEmpty(screen.saves)) {
		return unavailable<never>(system, {
			cause: 'Share a post or photo to Stash.',
			symbol: SAVES.symbol,
			title: noneYetOf('saves')
		})
	}
	return grid(screen, theme, {
		shape: shapeOf(screen.saves),
		tiles: screen.canWrite ? writable(screen.saves) : waiting(screen.saves)
	})
}

// What a save says, its pictures among the words.
function noteWords(_: PhoneHost, page: NotePage, pictures: readonly string[]) {
	return markdown<never>({
		picture: (picture, placed) =>
			notePicture<never>()
				.prop('label', picture.label)
				.prop('picture', pictures[picture.position] ?? '')
				.prop('shape', page.shapes[picture.position] ?? 1)
				.prop('small', placed.small),
		text: page.note
	})
}

// The whole of Stash on the iPhone: a wall of what was saved, and the save opened over it.
export function StashPhone(h: PhoneHost, screen: StashScreen) {
	// An alert of the page would stand under the save open over it, so its own viewer says why a write failed.
	const isOver = Option.isSome(screen.opened)
	const failure = pipe(
		screen.failure,
		Option.filter(() => isOver),
		Option.map(failed => `${failed.label}${Predicate.isUndefined(failed.cause) ? '' : `. ${failed.cause}`}`),
		Option.getOrElse(Function.constant(''))
	)
	// As its Swift viewer reads them.
	const near = Array.map(screen.near, save => ({
		...Struct.pick(save, ['id', 'opens', 'origin', 'pictures', 'site', 'summary', 'tags', 'title']),
		copyLink: copyLink(save),
		deletes: Option.isSome(save.deletes),
		icon: Option.getOrUndefined(save.icon),
		link: Option.getOrUndefined(save.link),
		question: deleteTitle(save.title),
		reason: Option.getOrUndefined(save.reason),
		retries: Option.isSome(save.retries),
		shape: Option.getOrUndefined(save.shape),
		symbol: save.mark.symbol,
		waits: !screen.canWrite && waits(save)
	}))
	const notes = Array.map(screen.near, save =>
		notePart<never>()
			.key(save.id)
			.prop('save', save.id)
			.children(
				partView<never>(system, {
					// Drawn again only when it says something else, not at each turn or minute.
					content: () =>
						system
							.Column<never>()
							.children(
								Array.filter([h.lazy(noteWords, save.page, save.pictures)], node => !Predicate.isTagged(node, 'Text'))
							),
					read: save.read,
					retry: screen.retry,
					waiting: markdownBones
				})
			)
	)
	const opened = Array.findFirst(near, save => Option.exists(screen.opened, shown => shown.id === save.id))
	return NativeTheme(h, theme =>
		Option.getOrElse(shellProblem(h, nativeComponents(theme.scheme), screen), () =>
			h.view.style(frame(theme)).children(
				sidebarPage<never>({
					accent: APP_TINTS.stash[theme.scheme],
					// Sign out waits for a pending write.
					account: {...screen.accountSignOut, pending: screen.writing || screen.accountSignOut.pending},
					main: screen.chosen(
						screen.runAsked(
							screen.dismissFailure(
								savesView<never>()
									.key('wall')
									// The viewer is dark in both schemes.
									.prop('accent', APP_TINTS.stash.dark)
									.prop('failure', failure)
									.prop('near', encodeJson(near))
									.prop('order', isOver ? encodeJson(Array.map(screen.saves, Struct.get('id'))) : '')
									.prop('opened', Option.match(opened, {onNone: Function.constant(''), onSome: encodeJson}))
									.children(
										notePart<never>()
											.key('wall')
											.children(
												partView(system, {
													content: () => wall(screen, theme),
													read: screen.read,
													retry: screen.retry,
													waiting: () => grid(screen, theme, bones)
												})
											),
										...notes
									),
								'dismiss'
							),
							'act',
							Schema.decodeUnknownOption(Asked)
						),
						'choose'
					),
					notice: screen.notice,
					over:
						Option.getOrUndefined(
							Option.map(isOver ? Option.none() : screen.failure, failed => systemFailure<never>(system, failed))
						) ??
						Option.getOrUndefined(Option.map(screen.question, question => systemQuestion(system, question))) ??
						accountAlert(system, screen.accountSignOut),
					retry: screen.retry,
					sidebar: {
						items: Array.map(screen.kinds, kind => ({count: 0, id: kind.id, symbol: kind.symbol, title: kind.label})),
						open: screen.chooseKind,
						selected: screen.kind
					},
					writes: screen.writes
				})
			)
		)
	)
}
