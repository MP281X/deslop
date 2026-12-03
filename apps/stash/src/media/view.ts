import type {Native} from '@effect/ui-native'

import {Array, Layer, pipe} from 'effect'

import type {Component} from 'effect/ui'
import {requireNativeModule} from 'expo'

import type {PaneLeaf, Press} from '@deslop/components/model'
import type {DetailScroll} from '@deslop/components/native/detail-scroll'
import {neutralTint} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {spotlight} from '@deslop/components/native/spotlight'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {Shell} from '@deslop/runtime/client/shell'
import {iphoneOrigins} from '@deslop/runtime/shared/origins'

import type {Reader, StashScreen} from '#app'
import {StashRoute, StashReads, layerStash} from '#reads'

import type {NoteId} from '#notes/contract.ts'

const FILL_PANE = {$type: 'frame', maxHeight: 10_000, maxWidth: 10_000}
const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}

// The native module that holds the session and the draft for the app and its share extension, and reads what the share extension queued.
// oxlint-disable typescript/no-restricted-types -- Expo turns each native AsyncFunction into a Promise.
export const StashNative = requireNativeModule<{
	clipboardMetadata: (classify: boolean, answered?: string) => Promise<unknown>
	image: (path: string) => Promise<{data: string; type: string}>
	paste: () => Promise<{image?: string; text?: string}>
	readDraft: () => string
	readSession: () => string | null
	saveImage: (id: NoteId, data: string) => Promise<boolean>
	settleShares: () => Promise<readonly string[]>
	writeDraft: (text: string) => void
	writeSession: (secret?: string) => void
}>('StashNative')
// oxlint-enable typescript/no-restricted-types

export function handoff(stash: StashScreen) {
	return pipe(
		Array.fromNullishOr(stash.detail),
		Array.filter(
			note => !note.denied && !stash.composing && stash.deletion === undefined && stash.selection.id === note.id
		),
		Array.map(note => ({
			$type: 'handoffItem',
			title: note.title,
			url: iphoneOrigins('stash').appOrigin + StashRoute.print(StashRoute.Home({search: {note: note.id}}))
		}))
	)
}

export const indexed = Layer.provideMerge(
	spotlight(
		StashRoute,
		Shell,
		isDeniedCause,
		StashReads.useSync(reads => get => get(reads.liveNotes)),
		notes =>
			Array.map(notes, note => ({id: StashRoute.print(StashRoute.Home({search: {note: note.id}})), title: note.title}))
	),
	layerStash
)

export function readingState(ui: ExpoUi, symbol: string, title: string, action?: Press, label = 'Retry') {
	return ui
		.Column<never>()
		.prop('spacing', 10)
		.prop('modifiers', [{$type: 'padding', all: 16}, FILL_PANE])
		.children(
			ui
				.Image<never>()
				.prop('systemName', symbol)
				.prop('modifiers', [
					{$type: 'font', textStyle: 'title2'},
					SECONDARY,
					{$type: 'accessibilityHidden', hidden: true}
				]),
			ui
				.Text<never>()
				.prop('text', title)
				.prop('modifiers', [
					{$type: 'font', textStyle: 'headline'},
					{$type: 'multilineTextAlignment', alignment: 'center'}
				]),
			action?.(
				ui
					.Button<never>()
					.prop('label', label)
					.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}, neutralTint]),
				'buttonPress'
			)
		)
}

export function readingSkeleton(ui: ExpoUi, color: string) {
	function block(width: number, height: number) {
		return ui.Spacer<never>().prop('modifiers', [
			{$type: 'frame', height, width},
			{$type: 'background', cornerRadius: 3, shape: 'roundedRectangle', style: {color, type: 'color'}}
		])
	}
	return ui
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 7)
		.prop('modifiers', [
			FILL_PANE,
			{$type: 'accessibilityElement', children: 'ignore'},
			{$type: 'accessibilityLabel', label: 'Loading note'}
		])
		.children(block(146, 44), block(112, 7), block(146, 5), block(82, 5))
}

export function readingPane(
	ui: ExpoUi,
	note: Reader,
	memory: Component.Headless.Parts<typeof DetailScroll>,
	meta: Native.NoTextInput<never>,
	body: readonly PaneLeaf<Native.NoTextInput<never>>[],
	clipping: Native.NoTextInput<never>
) {
	return memory
		.watch(ui.Scroll<never>().key(note.id).prop('modifiers', memory.modifiers(note.id)), note.id, true)
		.children(
			ui
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 10)
				.prop('modifiers', [
					{$type: 'frame', alignment: 'leading', maxWidth: 620},
					{$type: 'padding', all: 16},
					{$type: 'fixedSize', horizontal: false, vertical: true}
				])
				.children(
					clipping !== undefined &&
						ui
							.Column<never>()
							.prop('modifiers', [
								{$type: 'frame', height: 156},
								{$type: 'clipped'},
								{$type: 'cornerRadius', radius: 6}
							])
							.children(clipping),
					meta,
					ui
						.Text<never>()
						.prop('text', note.title)
						.prop('modifiers', [
							{$type: 'font', textStyle: 'title', weight: 'bold'},
							{$type: 'accessibilityAddTraits', traits: ['isHeader']}
						]),
					body
				)
		)
}
