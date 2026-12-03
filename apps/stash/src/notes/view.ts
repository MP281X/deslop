import {Array, Option, String, pipe} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, PaletteAction, PaneContent, PaneLeaf, ToolbarAction} from '@deslop/components/model'

import type {Reader, StashScreen} from '#app'

// The parts of a note the hosts draw differently.
export type ReaderUi<H, C> = {
	article: (host: H, note: Reader, body: readonly PaneLeaf<C>[], pictures: PaneLeaf<C> | Absent) => PaneLeaf<C>
	body: (host: H, screen: StashScreen, raw: string) => PaneLeaf<C>
	denied: (host: H) => PaneLeaf<C>
	loadingNote: (host: H) => PaneLeaf<C>
	meta: (host: H, note: Reader) => PaneLeaf<C>
	pictures: (host: H, note: Reader) => PaneLeaf<C>
	retry: (host: H, screen: StashScreen, text: string) => PaneLeaf<C>
	noteStatus: (host: H, text: string, failed: boolean) => PaneLeaf<C>
	summary: (host: H, text: string) => PaneLeaf<C>
	tags: (host: H, screen: StashScreen, tags: Reader['tags']) => PaneLeaf<C>
}

export function reportActions<H, C, S>(host: H, screen: StashScreen, ui: Pick<Components<H, C, S>, 'button'>) {
	return [
		screen.canRetryPaste && ui.button(host, {label: 'Retry', press: screen.retryPaste}),
		ui.button(host, {label: 'Dismiss', press: screen.dismissProblem})
	]
}

export function noteCommands(screen: StashScreen): readonly PaletteAction[] {
	const note = screen.detail
	if (note === undefined || note.denied || screen.composing || screen.pending || screen.deletion !== undefined) {
		return []
	}
	return pipe(
		screen.detailActions,
		Array.flatMap((action: ToolbarAction) => action.menu ?? [action]),
		Array.flatMap(action => {
			if (action.disabled === true || (action.id !== 'open-link' && action.id !== 'share')) return []
			const id = `${action.id}:${note.id}`
			return [
				{
					id,
					label: action.label,
					press: (element, event) => screen.choose(element, event, () => id)
				} satisfies PaletteAction
			]
		})
	)
}

// An open note: the original clipping, source and time, title, takeaway, body and tags.
export function readerOf<H, C>(
	host: H,
	screen: StashScreen,
	ui: ReaderUi<H, C>,
	note: Reader
): PaneContent<PaneLeaf<C>> {
	if (note.denied) return ui.denied(host)
	const pictures = pipe(
		note,
		Option.liftPredicate(item => Array.isReadonlyArrayNonEmpty(item.pictures)),
		Option.map(item => ui.pictures(host, item))
	)
	const status = Option.map(Option.fromUndefinedOr(note.status), text => ui.noteStatus(host, text, note.statusFailed))
	const summary = pipe(
		note.summary,
		Option.liftPredicate(String.isNonEmpty),
		Option.map(text => ui.summary(host, text))
	)
	const tags = pipe(
		note,
		Option.liftPredicate(item => Array.isReadonlyArrayNonEmpty(item.tags)),
		Option.map(item => ui.tags(host, screen, item.tags))
	)
	const details = [
		Option.map(Option.fromUndefinedOr(note.body), raw => ui.body(host, screen, raw)),
		pipe(
			note,
			Option.liftPredicate(item => item.loading),
			Option.map(() => ui.loadingNote(host))
		),
		Option.map(Option.fromUndefinedOr(note.retry), text => ui.retry(host, screen, text))
	]
	return ui.article(host, note, Array.getSomes([status, summary, ...details, tags]), Option.getOrUndefined(pictures))
}
