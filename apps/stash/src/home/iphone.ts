import {Array, Function, Option, Schema, Struct, pipe} from 'effect'

import {DELETE, deleteTitle, failureAlert} from '@deslop/components/components'
import {noneYetOf} from '@deslop/components/format'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert, systemFailure, systemQuestion} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {partView, unavailable} from '@deslop/components/native/states'
import {packageView, system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {encodeJson, tileData, tileList, tilesOf} from '@deslop/components/native/tiles'
import {shellProblem} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'

import type {StashScreen} from '#app.ts'
import {Action} from '#reads.ts'

import {Asked, SECTIONS, TILE_SHAPE} from './screen.ts'
import type {Save} from './screen.ts'

type SavesEncoded = {readonly accent: string; readonly opened: string}

const savesView = packageView<SavesEncoded>('SavesView', ['act', 'choose'], 'StashNative')

type Look = {
	readonly file: Option.Option<string>
	readonly lost: boolean
	readonly pending: boolean
	readonly waits: boolean
}

// A save's own picture, else its site's icon or the symbol of what it is over its title.
const tile = tilesOf((save: Save, look: Look) => {
	const drawn = {source: Option.getOrUndefined(look.file), symbol: save.mark.symbol}
	return {
		// Behind a long press, as in Photos. It is the tile's only act, so it goes by the save's own id.
		acts: Array.map(Option.toArray(save.deletes), () => ({
			destructive: true,
			disabled: look.waits,
			id: save.id,
			label: DELETE.label,
			symbol: DELETE.symbol
		})),
		id: save.id,
		label: save.spoken,
		mark: Option.match(save.picture, {
			onNone: () => ({...drawn, kind: 'logo' as const, wants: Option.getOrUndefined(save.icon)}),
			// One that would not load is not on its way: its tile says its title until Stash gets it.
			onSome: key => ({...drawn, kind: 'picture' as const, wants: look.lost ? undefined : key})
		}),
		pending: look.pending,
		title: save.title,
		trouble: Option.getOrUndefined(Option.map(save.trouble, tileData)),
		value: Option.getOrUndefined(save.state)
	}
})

// Another write on it runs, or Stash cannot be written to; a share only the phone holds goes without Stash.
function waitsFor(screen: StashScreen, save: Save) {
	return (!screen.canWrite && !Option.exists(save.deletes, Action.isAnyOf(['Discard']))) || screen.isWaiting(save.id)
}

function wall(screen: StashScreen, theme: Theme) {
	if (Array.isReadonlyArrayEmpty(screen.saves)) {
		return unavailable<never>(system, {
			cause: 'Share a post or photo to Stash.',
			symbol: SECTIONS[0].symbol,
			title: noneYetOf('saves')
		})
	}
	const leads = Option.exists(Array.head(screen.saves), save => Option.isSome(save.trouble))
	return tileList<never>({
		accent: APP_TINTS.stash[theme.scheme],
		choose: screen.askNamed,
		key: 'saves',
		lost: screen.lostPicture,
		open: screen.chosen,
		// The large one stands beside one more column, which also keeps it whole on the open screen.
		shape: {leads, narrow: leads ? 3 : 2, shape: TILE_SHAPE, wide: leads ? 5 : 4},
		tiles: Array.map(screen.saves, save =>
			tile(save, {
				file: pipe(
					save.picture,
					Option.orElse(() => save.icon),
					Option.flatMap(screen.file)
				),
				lost: Option.exists(save.picture, screen.isLost),
				pending: screen.isWaiting(save.id),
				waits: waitsFor(screen, save)
			})
		),
		title: screen.notice,
		wants: screen.wantPictures
	})
}

// The whole of Stash on the iPhone: a wall of what was saved, and the save opened over it.
export function StashPhone(h: PhoneHost, screen: StashScreen) {
	return NativeTheme(h, theme =>
		Option.getOrElse(shellProblem(h, nativeComponents<never>(theme.scheme), screen), () =>
			h.view.style(frame(theme)).children(
				sidebarPage<never>({
					accent: APP_TINTS.stash[theme.scheme],
					// Sign out waits for a pending write.
					account: {...screen.accountSignOut, pending: screen.writing || screen.accountSignOut.pending},
					main: screen.chosen(
						screen.runAsked(
							savesView<never>()
								.key('wall')
								// The viewer is dark in both schemes.
								.prop('accent', APP_TINTS.stash.dark)
								.prop(
									'opened',
									Option.match(screen.opened, {
										onNone: Function.constant(''),
										// As its Swift viewer reads it.
										onSome: save =>
											encodeJson({
												...Struct.pick(save, ['id', 'opens', 'pictures', 'title']),
												deletes: Option.isSome(save.deletes),
												link: Option.getOrUndefined(save.link),
												question: deleteTitle(save.title),
												reason: Option.getOrUndefined(save.reason),
												retries: Option.isSome(save.retries),
												symbol: save.mark.symbol,
												waits: waitsFor(screen, save)
											})
									})
								)
								.children(
									partView<never>(system, {content: () => wall(screen, theme), read: screen.read, retry: screen.retry})
								),
							'act',
							Schema.decodeUnknownOption(Asked)
						),
						'choose'
					),
					over:
						Option.getOrUndefined(
							Option.map(screen.problemText, cause =>
								systemFailure<never>(system, failureAlert({cause, dismiss: screen.dismissProblem}))
							)
						) ??
						Option.getOrUndefined(Option.map(screen.question, question => systemQuestion<never>(system, question))) ??
						accountAlert<never>(system, screen.accountSignOut),
					writes: screen.writes
				})
			)
		)
	)
}
