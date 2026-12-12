import {Array, Option, String} from 'effect'

import {PlatformColor} from 'react-native'

import type {SFSymbol} from '@deslop/components/model'
import {swipeRow} from '@deslop/components/native/commands'
import {Modifier} from '@deslop/components/native/modifiers'
import {linkRow, row} from '@deslop/components/native/pane'
import type {Leaf} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import type {StashScreen} from '#app'

import type {noteRow, shareRow} from '#home/screen.ts'

const ORIGIN = iphoneOrigins('stash').appOrigin
// Every note's mark is one size, its picture or its site's icon on a tile, so no row changes height and every title starts at one edge.
const FRAME = Modifier.cases.frame.make({height: Option.some(40), width: Option.some(40)})
// The neutral tile the tag marks stand on, in each scheme.
const TILE = Modifier.cases.background.make({
	cornerRadius: Option.some(10),
	shape: Option.some('roundedRectangle'),
	style: PlatformColor('systemGray5')
})

function tile(child: Leaf<never>) {
	return system.Stack<never>().prop('modifiers', [FRAME, TILE]).children(child)
}

function symbolTile(scheme: Scheme, symbol: SFSymbol) {
	return tile(
		system.Image<never>().prop('color', palettes[scheme].secondary).prop('size', 18).prop('systemName', symbol)
	)
}

// A note's mark: its picture, else its site's icon, else a link glyph, each 40 pt and drawn at that size.
function noteMark(scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return Option.match(note.picture, {
		onNone: () =>
			Option.match(note.host, {
				onNone: () => symbolTile(scheme, 'link'),
				onSome: host =>
					tile(
						system.sourceImage<never>(`https://www.google.com/s2/favicons?domain=${host}&sz=128`, [
							Modifier.cases.aspectRatio.make({contentMode: 'fit'}),
							Modifier.cases.frame.make({height: Option.some(24), width: Option.some(24)})
						])
					)
			}),
		onSome: found =>
			system
				.sourceImage<never>(
					String.startsWith(found, '/') ? `${ORIGIN}${found}` : found,
					[FRAME, Modifier.cases.cornerRadius.make({radius: 10})],
					{fill: true}
				)
				.prop('placeholder', 'photo')
	})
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
			mark: noteMark(scheme, note),
			name: note.title,
			pending,
			subtitle: note.line
		}),
		id: key,
		pending
	})
}

// A note whose read failed, in red with why under it: a tap opens its post, a full swipe retries it, and Delete sits beside Retry under the swipe and the long press.
export function failedRow(screen: StashScreen, scheme: Scheme, note: ReturnType<typeof noteRow>) {
	const key = `failed:${note.id}`
	const pending = Array.contains(screen.waiting, note.id)
	return swipeRow<never>(system, {
		actions: [
			{id: `retry:${note.id}`, label: 'Retry', symbol: 'arrow.clockwise'},
			{destructive: true, id: `remove:${note.id}`, label: 'Delete', symbol: 'trash'}
		],
		choose: screen.rowChoice,
		content: opening(screen, note, {
			color: palettes[scheme].error,
			id: key,
			mark: noteMark(scheme, note),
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
export function readingRow(scheme: Scheme, note: ReturnType<typeof noteRow>) {
	return row<never>(system, {
		action: system.Progress<never>().key('reading'),
		color: palettes[scheme].secondary,
		id: `reading:${note.id}`,
		mark: noteMark(scheme, note),
		name: note.title,
		subtitle: Option.getOrUndefined(note.host)
	})
}

// A share Stash has not taken: its link in red, that it is sent again by itself, and Delete under a swipe or a long press.
export function unsentRow(screen: StashScreen, scheme: Scheme, share: ReturnType<typeof shareRow>) {
	const key = `share:${share.id}`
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
