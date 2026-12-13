import {Array, Option, pipe} from 'effect'

import {PlatformColor} from 'react-native'

import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, row} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {StashScreen} from '#app'

import type {failedNote} from './screen.ts'

import type {noteRow, shareRow} from '#home/screen.ts'

// Every note's mark is one size, its picture or what it is on a tile, so no row changes height and every title starts at one edge.
const FRAME = Modifier.cases.frame.make({height: Option.some(40), width: Option.some(40)})
// The neutral tile the marks stand on, in each scheme.
const TILE = Modifier.cases.background.make({
	cornerRadius: Option.some(10),
	shape: Option.some('roundedRectangle'),
	style: PlatformColor('systemGray5')
})
// The row already names the note; its mark is decoration to VoiceOver.
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

function tile(child: Leaf<never>) {
	return system.Stack<never>().prop('modifiers', [FRAME, TILE, HIDDEN]).children(child)
}

function symbolTile(scheme: Scheme, symbol: SFSymbol) {
	return tile(
		system.Image<never>().prop('color', palettes[scheme].secondary).prop('size', 18).prop('systemName', symbol)
	)
}

// What a note is, where its picture is not kept yet or it has none: a photo, a note without a link, or its site's initial, drawn here and never fetched from another site.
function fallbackMark(scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return Option.match(note.fallback.initial, {
		onNone: () => symbolTile(scheme, note.fallback.symbol),
		onSome: initial =>
			tile(
				system
					.Text<never>()
					.prop('text', initial)
					.prop('modifiers', [
						Modifier.cases.font.make({textStyle: Option.some('headline')}),
						Modifier.cases.foregroundStyle.make({style: palettes[scheme].secondary})
					])
			)
	})
}

// A note's mark: its picture kept on the iPhone, else what it is, each 40 pt. The picture view cannot send the session Stash's pictures need, so it only ever draws the kept file.
function noteMark(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return pipe(
		note.picture,
		Option.flatMap(screen.thumbnail),
		Option.match({
			onNone: () => fallbackMark(scheme, note),
			onSome: file =>
				system
					.Overlay<never>()
					.prop('modifiers', [HIDDEN])
					.children(
						fallbackMark(scheme, note),
						system.sourceImage<never>(file, [FRAME, Modifier.cases.cornerRadius.make({radius: 10})], {fill: true})
					)
		})
	)
}

// A note's row: the whole row opens its post when it has one, its ↗ trailing.
function opening(
	screen: StashScreen,
	note: ReturnType<typeof noteRow>,
	options: Omit<Parameters<typeof row<never>>[1], 'action'>
) {
	return Option.match(note.link, {
		onNone: () => row<never>(system, options),
		onSome: () =>
			linkRow<never>(system, {...options, opens: 'outside'}, el => screen.openNote(el, 'buttonPress', note.id))
	})
}

// A saved note: the whole row opens its original post, `site · age` under its title; a swipe or a long press deletes it, and the row waits in place until it goes.
export function noteLink(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>, key: string) {
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: [{destructive: true, id: `remove:${note.id}`, label: 'Delete', symbol: 'trash'}],
		choose: screen.rowChoice,
		content: opening(screen, note, {
			id: key,
			mark: noteMark(screen, scheme, note),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending
	})
}

// When Retry is unavailable a full swipe reaches Delete first, so it must ask before removing the save.
export function failedRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof failedNote>) {
	const key = `failed:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: [
			...(note.canRetry ? [{id: `retry:${note.id}`, label: 'Retry', symbol: 'arrow.clockwise' as const}] : []),
			{destructive: true, id: `ask:${note.id}`, label: 'Delete', symbol: 'trash'}
		],
		choose: screen.rowChoice,
		confirmation: {
			action: 'Delete',
			asked: Option.contains(screen.deleting, note.id),
			confirm: (el, event) => screen.confirmDelete(el, event, note.id),
			dismiss: screen.dismissDelete,
			title: `Delete ${note.title}?`
		},
		content: opening(screen, note, {
			color: palettes[scheme].error,
			id: key,
			mark: noteMark(screen, scheme, note),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending,
		tint: palettes[scheme].accent.stash
	})
}

// A note still being read: its title quiet, its site under it, and the system's spinner where its ↗ will be.
export function readingRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return row<never>(system, {
		action: system.Progress<never>().key('reading'),
		color: palettes[scheme].secondary,
		id: `reading:${note.id}`,
		mark: noteMark(screen, scheme, note),
		name: note.title,
		subtitle: Option.getOrUndefined(note.host)
	})
}

// A share Stash has not taken: its link in red, that it is sent again by itself, and Delete under a swipe or a long press. One whose first upload is under way is quiet with a spinner, and has no Delete, since iOS may still deliver it.
export function unsentRow(screen: StashScreen, scheme: Scheme, share: ReturnType<typeof shareRow>) {
	const key = `share:${share.id}`
	if (share.sending) {
		return row<never>(system, {
			action: system.Progress<never>().key('sending'),
			color: palettes[scheme].secondary,
			id: key,
			mark: symbolTile(scheme, 'square.and.arrow.up'),
			name: share.title,
			subtitle: share.line
		})
	}
	return swipeRow<never>(system, {
		actions: [{destructive: true, id: `discard:${share.id}`, label: 'Delete', symbol: 'trash'}],
		choose: screen.rowChoice,
		content: row<never>(system, {
			color: palettes[scheme].error,
			id: key,
			mark: symbolTile(scheme, 'square.and.arrow.up'),
			name: share.title,
			subtitle: share.line
		}),
		id: key
	})
}
