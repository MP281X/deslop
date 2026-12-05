import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Number, Option, String, pipe} from 'effect'

import type {Absent} from '@deslop/components/model'
import {neutralTint} from '@deslop/components/native/expo-ui'
import type {ExpoUi} from '@deslop/components/native/expo-ui'
import {systemText} from '@deslop/components/native/recycled'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import {Mark, firstRequest, waitingLast} from './screen.ts'
import type {AuthRow, Detail, Entry, Group, Notice} from './screen.ts'

import type {DirectoryScreen, ListedScreen} from '#identity/screen.ts'
import {SessionRow, SessionsHeading} from '#sessions/iphone.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const ONE_LINE = {$type: 'lineLimit', limit: 1, reservesSpace: false}
const PORTRAITS = {dark: '#2c2c2e', light: '#e5e5ea'}
const COVER = 36

export type Drawing = {readonly h: Native.H<never>; readonly scheme: Scheme; readonly system: ExpoUi}

// Someone's picture in a circle, or their initial where they have none.
export function Portrait(
	system: ExpoUi,
	scheme: Scheme,
	person: {readonly initial: string; readonly url?: string | Absent},
	size: number
) {
	return system
		.Group<never>()
		.prop('modifiers', [
			{$type: 'frame', height: size, width: size},
			{$type: 'background', style: {color: PORTRAITS[scheme], type: 'color'}},
			{$type: 'clipShape', shape: 'circle'}
		])
		.children(
			Option.match(Option.fromUndefinedOr(person.url), {
				onNone: () =>
					system
						.Text<never>()
						.prop('text', person.initial)
						.prop('modifiers', [{$type: 'font', size: Number.round(size * 0.4, 0), weight: 'bold'}]),
				onSome: url => system.sourceImage<never>(url, [{$type: 'aspectRatio', contentMode: 'fill'}])
			})
		)
}

function Cover(drawing: Drawing, mark: Mark, size: number) {
	return Mark.match(mark, {
		Avatar: avatar => Portrait(drawing.system, drawing.scheme, avatar, size),
		Device: () => Portrait(drawing.system, drawing.scheme, {initial: ''}, size),
		Glyph: glyph =>
			drawing.system
				.Group<never>()
				.prop('modifiers', [
					{$type: 'frame', height: size, width: size},
					{$type: 'background', style: {color: PORTRAITS[drawing.scheme], type: 'color'}},
					{$type: 'clipShape', shape: 'circle'}
				])
				.children(
					drawing.system
						.Image<never>()
						.prop('systemName', glyph.symbol)
						.prop('modifiers', [{$type: 'font', size: size * 0.4}, SECONDARY])
				)
	})
}

// The picture beside a title, sized to its own frame.
export function Leading(drawing: Drawing, mark: Mark, size: number) {
	return drawing.system
		.Host<never>()
		.style({height: size, width: size})
		.children(Cover(drawing, mark, size))
}

// What is not a row: a read still arriving, a line that says there is nothing, or a notice to retry.
export function Line(
	drawing: Drawing,
	reload: ListedScreen['reload'],
	entry: Exclude<Entry, {kind: 'row'}>,
	after?: Native.NoTextInput<never>
) {
	if (entry.kind === 'skeleton') {
		return drawing.system.Host<never>().prop('matchContentsVertical', true).children(drawing.system.Progress<never>())
	}
	const retry = pipe(
		entry,
		Option.liftPredicate((found): found is Notice => found.kind === 'notice'),
		Option.flatMapNullishOr(found => found.retry)
	)
	return drawing.system
		.Host<never>()
		.key(entry.text)
		.prop('matchContentsVertical', true)
		.children(
			drawing.system
				.Column<never>()
				.prop('alignment', 'leading')
				.prop('spacing', 4)
				.children(
					systemText<never>(drawing.system, entry.text, 'callout'),
					Option.match(retry, {
						onNone: Function.constUndefined,
						onSome: target => reload(drawing.system.Button<never>().prop('label', 'Retry'), 'buttonPress', target)
					}),
					after
				)
		)
}

function GroupRows(
	drawing: Drawing,
	group: Group,
	draw: {
		line: (entry: Exclude<Entry, {kind: 'row'}>) => Native.NoTextInput<never>
		row: (item: AuthRow) => Native.NoTextInput<never> | Absent
	}
) {
	const title = Boolean.match(group.title === 'Sessions', {onFalse: () => group.title, onTrue: Function.constant('')})
	// A row left out draws nothing, not an empty row of the list.
	return Array.filter(
		[
			group.title === 'Sessions' && SessionsHeading(drawing.system),
			String.isNonEmpty(title) &&
				drawing.system
					.Host<never>()
					.prop('matchContentsVertical', true)
					.children(systemText<never>(drawing.system, title, 'headline')),
			...Array.map(group.entries, entry => {
				if (entry.kind === 'row') return draw.row(entry.row)
				return draw.line(entry)
			})
		],
		(child): child is Native.NoTextInput<never> => child !== false && child !== undefined
	)
}

// The people an admin lists: those waiting for approval last, each with the answers to their request beside them.
export function PeopleRows(drawing: Drawing, screen: DirectoryScreen, roomy: boolean) {
	return [
		...Array.flatMap(waitingLast(screen.groups), group =>
			GroupRows(drawing, group, {
				line: entry =>
					Line(
						drawing,
						screen.reload,
						entry,
						Boolean.match(entry.kind === 'empty' && entry.filtered === true, {
							onFalse: Function.constUndefined,
							onTrue: () =>
								screen.chooseRow(
									drawing.system.Button<never>().prop('label', 'Clear filter'),
									'buttonPress',
									Function.constant('all')
								)
						})
					),
				row: item => {
					const tap = screen.selection
						.select(
							drawing.system
								.Stack<never>()
								.prop('spacing', 10)
								.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
							'globalEvent',
							item.item.id
						)
						.children(
							Cover(
								drawing,
								Boolean.match(item.answers === undefined, {
									onFalse: () => Mark.cases.Glyph.make({symbol: 'clock'}),
									onTrue: () => item.mark
								}),
								COVER
							),
							drawing.system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									drawing.system
										.Text<never>()
										.prop('text', item.item.title)
										.prop('modifiers', [
											{$type: 'font', textStyle: 'headline'},
											ONE_LINE,
											...Boolean.match(item.item.id === (screen.selection.id ?? screen.id), {
												onFalse: Array.empty,
												onTrue: () => [
													{
														$type: 'foregroundStyle',
														style: {color: palettes[drawing.scheme].accent.auth, type: 'color'}
													}
												]
											})
										]),
									drawing.system
										.Text<never>()
										.prop('text', item.item.problem?.reason ?? item.item.line)
										.prop('modifiers', [{$type: 'font', textStyle: 'subheadline'}, SECONDARY, ONE_LINE])
								),
							drawing.system.Spacer<never>(),
							roomy &&
								item.answers === undefined &&
								item.item.trailing !== undefined &&
								systemText<never>(drawing.system, item.item.trailing, 'subheadline')
						)
					const answers = Array.map(Array.reverse(item.answers ?? []), answer =>
						screen.chooseRow(
							drawing.system
								.Button<never>()
								.prop('label', answer.label)
								.prop('systemImage', answer.symbol)
								.prop('modifiers', [
									{$type: 'buttonStyle', style: 'glass'},
									{$type: 'labelStyle', style: 'iconOnly'},
									{$type: 'accessibilityLabel', label: answer.label},
									{$type: 'disabled', disabled: answer.disabled === true},
									neutralTint
								]),
							'buttonPress',
							Function.constant(answer.id)
						)
					)
					return drawing.system
						.Host<never>()
						.key(item.item.id)
						.prop('matchContentsVertical', true)
						.children(
							Boolean.match(roomy, {
								// A narrow list puts the answers under the name, which would otherwise have no room.
								onFalse: () =>
									drawing.system
										.Column<never>()
										.prop('alignment', 'leading')
										.prop('spacing', 8)
										.prop('modifiers', [{$type: 'padding', bottom: 5, top: 5}])
										.children(tap, drawing.system.Stack<never>().prop('spacing', 8).children(answers)),
								onTrue: () =>
									drawing.system
										.Stack<never>()
										.prop('spacing', 8)
										.prop('modifiers', [{$type: 'padding', bottom: 5, top: 5}])
										.children(tap, answers)
							})
						)
				}
			})
		),
		...Array.map(screen.accountNotes, note => Line(drawing, screen.reload, note))
	]
}

// A person's sessions and the notices under them; `headline` also draws their picture and name, centred.
export function DetailRows(drawing: Drawing, listing: ListedScreen, detail: Detail, headline: boolean) {
	return [
		...Array.fromOption(
			pipe(
				Option.fromUndefinedOr(detail.person),
				Option.map(person =>
					drawing.system
						.Host<never>()
						.key('headline')
						.prop('matchContentsVertical', true)
						.children(
							drawing.system.Stack<never>().children(
								drawing.system.Spacer<never>(),
								drawing.system
									.Column<never>()
									.prop('spacing', 5)
									.children(
										Cover(drawing, person.mark, 56),
										systemText<never>(drawing.system, person.item.title, 'title2'),
										systemText<never>(drawing.system, person.item.line, 'subheadline')
									),
								drawing.system.Spacer<never>()
							)
						)
				),
				Option.filter(Function.constant(headline))
			)
		),
		...Array.flatMap(detail.groups, group =>
			GroupRows(drawing, group, {
				line: entry => Line(drawing, listing.reload, entry),
				row: item =>
					Option.getOrUndefined(
						Option.map(Option.fromUndefinedOr(item.session), session =>
							SessionRow(drawing.h, drawing.system, {
								current: item.current === true,
								end: (el, event) => listing.endSession(el, event, item.item.id),
								id: item.item.id,
								scheme: drawing.scheme,
								session
							})
						)
					)
			})
		),
		...Array.flatMap(detail.notes, note => {
			if (note.kind === 'row') return []
			return [Line(drawing, listing.reload, note)]
		})
	]
}

// The question before a waiting person is turned away, as the system's own alert.
export function DenySheet(drawing: Drawing, screen: DirectoryScreen) {
	if (screen.deny?.prompt === undefined) return undefined
	return {
		body: systemText<never>(drawing.system, 'Their request for access is declined.', 'body'),
		confirmation: {action: 'Deny', confirm: screen.deny.confirm, message: 'Their request for access is declined.'},
		dismiss: screen.deny.cancel,
		label: screen.deny.prompt.label,
		open: true
	}
}

// The first request waiting, as a row to open from the top of the list.
export function Request(drawing: Drawing, screen: DirectoryScreen) {
	return pipe(
		firstRequest(screen.groups),
		Option.map(entry =>
			drawing.system
				.Host<never>()
				.key('access-request')
				.prop('matchContentsVertical', true)
				.children(
					screen.selection
						.select(
							drawing.system
								.Stack<never>()
								.prop('spacing', 10)
								.prop('modifiers', [{$type: 'contentShape', shape: 'rectangle'}, {$type: 'onTapGesture'}]),
							'globalEvent',
							entry.row.item.id
						)
						.children(
							drawing.system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									systemText<never>(drawing.system, 'Waiting for approval', 'headline'),
									drawing.system
										.Text<never>()
										.prop('text', 'Review request')
										.prop('modifiers', [{$type: 'font', textStyle: 'subheadline'}, SECONDARY])
								),
							drawing.system.Spacer<never>(),
							drawing.system
								.Image<never>()
								.prop('systemName', 'chevron.right')
								.prop('modifiers', [{$type: 'font', textStyle: 'footnote', weight: 'semibold'}, SECONDARY])
						)
				)
		),
		Option.getOrUndefined
	)
}
