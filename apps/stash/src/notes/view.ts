import {Array, Option, String, pipe} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, PaneContent, PaneLeaf} from '@deslop/components/model'

import type {Reader, StashScreen} from '#app'

// The parts of a note the hosts draw differently.
export type ReaderUi<H, C> = {
	article?: (
		host: H,
		title: string,
		body: readonly PaneLeaf<C>[],
		pictures: PaneLeaf<C> | Absent,
		related: PaneLeaf<C> | Absent
	) => PaneLeaf<C>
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

// An open note: its source and time, takeaway, tags and body, then the notes that share a tag.
export function readerOf<H, C>(
	host: H,
	screen: StashScreen,
	ui: ReaderUi<H, C>,
	note: Reader,
	related: PaneLeaf<C> | Absent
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
	const details = [
		pipe(
			note,
			Option.liftPredicate(item => Array.isReadonlyArrayNonEmpty(item.tags)),
			Option.map(item => ui.tags(host, screen, item.tags))
		),
		Option.map(Option.fromUndefinedOr(note.body), raw => ui.body(host, screen, raw)),
		pipe(
			note,
			Option.liftPredicate(item => item.loading),
			Option.map(() => ui.loadingNote(host))
		),
		Option.map(Option.fromUndefinedOr(note.retry), text => ui.retry(host, screen, text))
	]
	if (ui.article !== undefined) {
		return ui.article(
			host,
			note.title,
			Array.getSomes([status, summary, ...details]),
			Option.getOrUndefined(pictures),
			related
		)
	}
	return Array.getSomes([
		Option.some(ui.meta(host, note)),
		...Option.match(summary, {onNone: () => [pictures, status], onSome: () => [status, summary, pictures]}),
		...details,
		Option.fromUndefinedOr(related)
	])
}
