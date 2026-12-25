// The menu everybody in the game shares: what is touched here plays on every phone a moment later. It stays low and short, so the ride goes on above it and the same thumb reaches both.
import {Array, Effect, Equal, HashSet, Number, Option, Schema, Stream, String, Struct, pipe} from 'effect'

import {Command, Component, Head, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {WebHost, WebVocabulary} from '@deslop/components/web/page'

import {ICONS} from './icons.ts'

import type {Variant} from '#game/variant.ts'
import {GIANTS} from '#giants/list.ts'
import {GIFTS} from '#gifts/list.ts'
import {LAND} from '#land/list.ts'
import {LOOKS} from '#looks/list.ts'
import {SCARVES} from '#rig/colours.ts'
import {Change, Choice, NO_GIFT, PLACES, Place, SLIDERS, Slider, TODAY, VariantId} from '#room/contract.ts'
import type {One, Several} from '#room/contract.ts'
import {STEERINGS} from '#steering/list.ts'
import {TOGETHER} from '#together/list.ts'

const ALL: Variant = {id: VariantId.make('all'), name: 'All in turn'}

// The axes along the foot, the most changed first.
type Axis = typeof Axis.Type
const Axis = Schema.Literals(['steering', 'giants', 'gifts', 'land', 'together', 'look', 'feel'])

type MenuMessage = typeof MenuMessage.Type
const MenuMessage = UiSchema.TaggedEnum({
	AxisChosen: {axis: Axis},
	ChoiceChanged: {choice: Choice},
	GearPressed: {},
	RiderChosen: {rider: Place},
	Touched: {change: Change}
})

// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
const MENU_MODEL = Schema.Struct({axis: Axis, choice: Choice, isOpen: Schema.Boolean, rider: Place})

export type MenuHost = {
	readonly changes: () => Stream.Stream<Choice>
	readonly touch: (change: Change) => void
	readonly you: () => Place
}

// The colour of a rider's scarf.
function scarf(place: Place) {
	const [red, green, blue] = Array.map(SCARVES[place] ?? [1, 1, 1], share => Number.round(share * 255, 0))
	return `rgb(${red} ${green} ${blue})`
}

function icon(h: WebHost<MenuMessage>, path: string) {
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', class: 'menu-icon', viewBox: '0 0 24 24'})
		.children(h.el('path').attrs({d: path}))
}

// One variant of an axis: pressed while it is on.
function chip(h: WebHost<MenuMessage>, variant: Variant, state: {readonly change: Change; readonly isOn: boolean}) {
	return h.button
		.key(variant.id)
		.class('menu-chip')
		.attrs({'aria-pressed': state.isOn ? 'true' : 'false', type: 'button'})
		.on('click', () => MenuMessage.Touched({change: state.change}))
		.children(variant.name)
}

function one(h: WebHost<MenuMessage>, choice: Choice, axis: One, list: readonly Variant[]) {
	return Array.map(list, variant =>
		chip(h, variant, {
			change: Change.cases.Picked.make({axis, variant: variant.id}),
			isOn: choice.one[axis] === variant.id
		})
	)
}

function several(h: WebHost<MenuMessage>, choice: Choice, axis: Several, list: readonly Variant[]) {
	const on = HashSet.fromIterable(choice.several[axis])
	return Array.map(list, variant => {
		const isOn = HashSet.has(on, variant.id)
		return chip(h, variant, {change: Change.cases.Turned.make({axis, isOn: !isOn, variant: variant.id}), isOn})
	})
}

// What an axis offers. A variant shows up here by standing in its axis' list.
const OFFERS: Readonly<
	Record<Axis, (h: WebHost<MenuMessage>, choice: Choice, rider: Place) => readonly View.Input<MenuMessage>[]>
> = {
	feel: (h, choice) =>
		Array.map(Slider.literals, slider => {
			const range = SLIDERS[slider]
			return h.label
				.key(slider)
				.class('menu-slider')
				.children(
					h.span.children(range.name),
					h.span.class('menu-value').children(`${Number.round(choice.sliders[slider], 2)}`),
					h.input
						.attrs({max: `${range.high}`, min: `${range.low}`, step: `${range.step}`, type: 'range'})
						.value(`${choice.sliders[slider]}`)
						.on('input', input =>
							pipe(
								Number.parse(input.value),
								Option.map(value => MenuMessage.Touched({change: Change.cases.Slid.make({slider, value})})),
								Option.getOrUndefined
							)
						)
				)
		}),
	// All in turn, or those you pick: the first one you touch comes alone.
	giants: (h, choice) => {
		const all = Array.map(GIANTS, Struct.get('id'))
		const isAll = Array.isReadonlyArrayEmpty(Array.difference(all, choice.several.giants))
		return [
			chip(h, ALL, {change: Change.cases.Lined.make({axis: 'giants', variants: all}), isOn: isAll}),
			...(isAll
				? Array.map(GIANTS, kind =>
						chip(h, kind, {change: Change.cases.Lined.make({axis: 'giants', variants: [kind.id]}), isOn: false})
					)
				: several(h, choice, 'giants', GIANTS))
		]
	},
	// First whose, then which.
	gifts: (h, choice, rider) => {
		const none: Variant = {id: NO_GIFT, name: 'None'}
		return [
			// Nobody to pick while there is nothing to give.
			Array.isReadonlyArrayNonEmpty(GIFTS) &&
				h.div
					.key('riders')
					.class('menu-riders')
					.children(
						Array.map(PLACES, place =>
							h.button
								.key(`${place}`)
								.class('menu-rider')
								.style({'--scarf': scarf(place)})
								.attrs({
									'aria-label': `Rider ${Number.increment(place)}`,
									'aria-pressed': place === rider ? 'true' : 'false',
									type: 'button'
								})
								.on('click', () => MenuMessage.RiderChosen({rider: place}))
						)
					),
			...Array.map([none, ...GIFTS], gift =>
				chip(h, gift, {
					change: Change.cases.Gave.make({gift: gift.id, place: rider}),
					isOn: choice.gifts[rider] === gift.id
				})
			)
		]
	},
	land: (h, choice) => several(h, choice, 'land', LAND),
	look: (h, choice) => one(h, choice, 'look', LOOKS),
	steering: (h, choice) => one(h, choice, 'steering', STEERINGS),
	together: (h, choice) => several(h, choice, 'together', TOGETHER)
}

export function Menu(elements: WebVocabulary, host: MenuHost) {
	const Touch = Command.make('Ride/Touch', {args: {change: Change}}, request =>
		Effect.sync(() => {
			host.touch(request.change)
			return Component.noop
		})
	)
	return Component.withElements(elements)({message: MenuMessage, model: MENU_MODEL, name: 'Ride'}).make({
		head: () => [Head.title('Ride')],
		init: () => ({axis: 'steering' as const, choice: TODAY, isOpen: false, rider: PLACES[0]}),
		subscriptions: () => [
			Subscription.make(
				'choice',
				Stream.map(
					Stream.suspend(() => host.changes()),
					choice => MenuMessage.ChoiceChanged({choice})
				)
			)
		],
		update: {
			AxisChosen: ($, message) => $.evolve({axis: message.axis}),
			ChoiceChanged: ($, message) => $.evolve({choice: message.choice}),
			// It opens on your own rider.
			GearPressed: $ => $.evolve({isOpen: !$.model.isOpen, rider: host.you()}),
			RiderChosen: ($, message) => $.evolve({rider: message.rider}),
			Touched: ($, message) => $.run(Touch.make({change: message.change}))
		},
		view: (h, model) =>
			h.div.class('menu').children(
				model.isOpen &&
					!Equal.equals(model.choice, TODAY) &&
					h.button
						.key('start')
						.class('menu-corner', 'menu-start')
						.attrs({'aria-label': 'Everything back to today', type: 'button'})
						.on('click', () => MenuMessage.Touched({change: Change.cases.Reset.make({})}))
						.children(icon(h, ICONS.start)),
				h.button
					.key('gear')
					.class('menu-corner')
					.attrs({
						'aria-controls': 'menu-panel',
						'aria-expanded': model.isOpen ? 'true' : 'false',
						'aria-label': 'Ways to play',
						type: 'button'
					})
					.on('click', () => MenuMessage.GearPressed())
					.children(icon(h, ICONS.gear)),
				model.isOpen &&
					h.div
						.key('panel')
						.id('menu-panel')
						.class('menu-panel')
						.attrs({'aria-label': 'Ways to play', role: 'group'})
						.children(
							h.div
								.key(model.axis)
								.class('menu-variants')
								.attr('data-axis', model.axis)
								.children(...OFFERS[model.axis](h, model.choice, model.rider)),
							h.div.class('menu-axes').children(
								Array.map(Axis.literals, axis =>
									h.button
										.key(axis)
										.class('menu-axis')
										.attrs({'aria-pressed': model.axis === axis ? 'true' : 'false', type: 'button'})
										.on('click', () => MenuMessage.AxisChosen({axis}))
										.children(icon(h, ICONS[axis]), String.capitalize(axis))
								)
							)
						)
			)
	})
}
