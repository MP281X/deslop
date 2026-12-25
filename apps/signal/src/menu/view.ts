// The dev menu everybody in the room shares: what one person changes plays for all.
import {Array, Effect, Equal, Number, Option, Schema, Stream, String, pipe} from 'effect'

import {Command, Component, Head, Subscription, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'

import type {WebHost, WebVocabulary} from '@deslop/components/web/page'

import {ICONS} from './icons.ts'

import {BOSSES} from '#bosses/list.ts'
import {LOOKS, SKIES} from '#looks/list.ts'
import {PLACES_LIST} from '#places/list.ts'
import {Change, Choice, SLIDERS, Slider, TODAY, VariantId} from '#room/contract.ts'
import type {One} from '#room/contract.ts'

type Variant = {readonly id: VariantId; readonly name: string}

const BOSS_VARIANTS: readonly Variant[] = Array.map(BOSSES, b => ({id: VariantId.make(b.id), name: b.name}))
const PLACE_VARIANTS: readonly Variant[] = Array.map(PLACES_LIST, p => ({id: VariantId.make(p.id), name: p.name}))

type Axis = typeof Axis.Type
const Axis = Schema.Literals(['boss', 'place', 'look', 'feel'])

type MenuMessage = typeof MenuMessage.Type
const MenuMessage = UiSchema.TaggedEnum({
	AxisChosen: {axis: Axis},
	ChoiceChanged: {choice: Choice},
	GearPressed: {},
	Left: {},
	Touched: {change: Change}
})

// oxlint-disable-next-line @deslop/lint/schema-class -- an Effect UI model is a plain struct that $.evolve copies field by field.
const MENU_MODEL = Schema.Struct({axis: Axis, choice: Choice, isOpen: Schema.Boolean})

export type MenuHost = {
	readonly changes: () => Stream.Stream<Choice>
	// Something else on the page was touched, or Escape.
	readonly leaves: () => Stream.Stream<unknown>
	readonly touch: (change: Change) => void
}

function icon(h: WebHost<MenuMessage>, path: string) {
	return h
		.el('svg')
		.attrs({'aria-hidden': 'true', class: 'menu-icon', viewBox: '0 0 24 24'})
		.children(h.el('path').attrs({d: path}))
}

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

const OFFERS: Readonly<Record<Axis, (h: WebHost<MenuMessage>, choice: Choice) => readonly View.Input<MenuMessage>[]>> =
	{
		boss: (h, choice) => one(h, choice, 'boss', BOSS_VARIANTS),
		feel: (h, choice) => [
			...Array.map(Slider.literals, slider => {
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
			h.button
				.key('restart')
				.class('menu-chip')
				.attrs({'aria-pressed': 'false', type: 'button'})
				.on('click', () => MenuMessage.Touched({change: Change.cases.Restart.make({})}))
				.children('Restart fight')
		],
		look: (h, choice) => [...one(h, choice, 'sky', SKIES), ...one(h, choice, 'look', LOOKS)],
		place: (h, choice) => one(h, choice, 'place', PLACE_VARIANTS)
	}

export function Menu(elements: WebVocabulary, host: MenuHost) {
	const Touch = Command.make('Signal/Touch', {args: {change: Change}}, request =>
		Effect.sync(() => {
			host.touch(request.change)
			return Component.noop
		})
	)
	return Component.withElements(elements)({message: MenuMessage, model: MENU_MODEL, name: 'Signal'}).make({
		head: () => [Head.title('Signal')],
		init: () => ({axis: 'feel' as const, choice: TODAY, isOpen: false}),
		subscriptions: () => [
			Subscription.make(
				'choice',
				Stream.map(
					Stream.suspend(() => host.changes()),
					choice => MenuMessage.ChoiceChanged({choice})
				)
			),
			Subscription.make(
				'left',
				Stream.map(
					Stream.suspend(() => host.leaves()),
					() => MenuMessage.Left()
				)
			)
		],
		update: {
			AxisChosen: ($, message) => $.evolve({axis: message.axis}),
			ChoiceChanged: ($, message) => $.evolve({choice: message.choice}),
			GearPressed: $ => $.evolve({isOpen: !$.model.isOpen}),
			Left: $ => $.evolve({isOpen: false}),
			Touched: ($, message) => $.run(Touch.make({change: message.change}))
		},
		view: (h, model) =>
			h.div.class('menu').children(
				model.isOpen &&
					!Equal.equals(model.choice, TODAY) &&
					h.button
						.key('start')
						.class('menu-corner', 'menu-start')
						.attrs({'aria-label': 'Reset defaults', type: 'button'})
						.on('click', () => MenuMessage.Touched({change: Change.cases.Reset.make({})}))
						.children(icon(h, ICONS.start)),
				h.button
					.key('gear')
					.class('menu-corner')
					.attrs({
						'aria-controls': 'menu-panel',
						'aria-expanded': model.isOpen ? 'true' : 'false',
						'aria-label': 'Game menu',
						type: 'button'
					})
					.on('click', () => MenuMessage.GearPressed())
					.children(icon(h, ICONS.gear)),
				model.isOpen &&
					h.div
						.key('panel')
						.id('menu-panel')
						.class('menu-panel')
						.attrs({'aria-label': 'Game menu', role: 'group'})
						.children(
							h.div
								.key(model.axis)
								.class('menu-variants')
								.attr('data-axis', model.axis)
								.children(...OFFERS[model.axis](h, model.choice)),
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
