// The dev menu everybody in the room shares: the world and the way it is drawn that one person picks open for all.
import {Array, Effect, Option, Schema, Stream, String} from 'effect'

import {Command, Component, Head, Subscription, UiSchema} from 'effect/ui'

import type {WebHost, WebVocabulary} from '@deslop/components/web/page'

import foundryUrl from './foundry.webp?url'
import gardenUrl from './garden.webp?url'
import harbourUrl from './harbour.webp?url'

import {WorldId} from '#places/list.ts'
import {Choice, StyleId} from '#room/contract.ts'
import type {Style} from '#stage/drawing.ts'

const WORLDS: Readonly<Record<WorldId, {readonly name: string; readonly picture: string}>> = {
	foundry: {name: 'Foundry', picture: foundryUrl},
	garden: {name: 'Garden', picture: gardenUrl},
	harbour: {name: 'Ink harbour', picture: harbourUrl}
}

// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
const MENU_MODEL = Schema.Struct({
	choice: Choice,
	isOpen: Schema.Boolean,
	// The ways the open world can be drawn, its own first.
	styles: Schema.Array(Schema.Struct({id: StyleId, picture: Schema.String}))
})

type MenuMessage = typeof MenuMessage.Type
const MenuMessage = UiSchema.TaggedEnum({
	GearPressed: {},
	Offered: {choice: Choice, styles: MENU_MODEL.fields.styles},
	Picked: {choice: Choice}
})

export type MenuHost = {
	// The menu closed: whatever has the focus gives the keys back to the game.
	readonly closed: () => void
	// What plays for everybody and how the open world can be drawn: now, and whenever it changes.
	readonly offers: () => Stream.Stream<{readonly choice: Choice; readonly styles: readonly Style[]}>
	readonly pick: (choice: Choice) => void
}

type Tile = {readonly choice: Choice; readonly isCurrent: boolean; readonly name: string; readonly picture: string}

function tile(h: WebHost<MenuMessage>, one: Tile) {
	return h.button
		.key(one.picture)
		.attrs({type: 'button', ...(one.isCurrent ? {'aria-current': 'true'} : {})})
		.on('click', () => MenuMessage.Picked({choice: one.choice}))
		.children(h.img.attrs({alt: '', src: one.picture}), one.name)
}

export function Menu(elements: WebVocabulary, host: MenuHost) {
	const Pick = Command.make('Signal/Pick', {args: {choice: Choice}}, request =>
		Effect.sync(() => {
			host.pick(request.choice)
			return Component.noop
		})
	)
	const Close = Command.make('Signal/Close', {}, () =>
		Effect.sync(() => {
			host.closed()
			return Component.noop
		})
	)
	return Component.withElements(elements)({message: MenuMessage, model: MENU_MODEL, name: 'Signal'}).make({
		head: () => [Head.title('Signal')],
		init: () => ({choice: Choice.make({style: Option.none(), world: 'foundry'}), isOpen: false, styles: []}),
		subscriptions: () => [
			Subscription.make(
				'offer',
				Stream.map(
					Stream.suspend(() => host.offers()),
					offer =>
						MenuMessage.Offered({
							choice: offer.choice,
							styles: Array.map(offer.styles, one => ({id: StyleId.make(one.id), picture: one.picture}))
						})
				)
			)
		],
		update: {
			GearPressed: $ => ($.model.isOpen ? $.evolve({isOpen: false}).run(Close.make({})) : $.evolve({isOpen: true})),
			Offered: ($, message) => $.evolve({choice: message.choice, styles: message.styles}),
			Picked: ($, message) => $.evolve({isOpen: false}).run(Pick.make({choice: message.choice}), Close.make({}))
		},
		view: (h, model) => {
			const choice = model.choice
			const style = Option.getOrElse(choice.style, () => model.styles[0]?.id)
			return h.div.class('menu').children(
				model.isOpen &&
					h.div
						.key('panel')
						.id('menu-panel')
						.class('menu-panel')
						.attrs({'aria-label': 'Maps', role: 'group'})
						.children(
							...Array.map(WorldId.literals, world =>
								tile(h, {
									...WORLDS[world],
									choice: Choice.make({style: Option.none(), world}),
									isCurrent: world === choice.world
								})
							),
							Array.isReadonlyArrayNonEmpty(model.styles) && h.hr.key('styles'),
							...Array.map(model.styles, one =>
								tile(h, {
									choice: Choice.make({style: Option.some(one.id), world: choice.world}),
									isCurrent: one.id === style,
									name: String.capitalize(one.id),
									picture: one.picture
								})
							)
						),
				h.button
					.key('gear')
					.class('menu-gear')
					.attrs({
						'aria-controls': 'menu-panel',
						'aria-expanded': model.isOpen ? 'true' : 'false',
						'aria-label': 'Maps',
						type: 'button'
					})
					.on('click', () => MenuMessage.GearPressed())
					.children(
						h
							.el('svg')
							.attrs({'aria-hidden': 'true', viewBox: '0 0 24 24'})
							.children(
								h.el('circle').attrs({cx: '12', cy: '12', r: '3.2'}),
								h
									.el('path')
									.attrs({
										d: 'M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M18.5 5.5l-1.8 1.8M7.3 16.7l-1.8 1.8'
									})
							)
					)
			)
		}
	})
}
