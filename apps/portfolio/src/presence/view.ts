import {Array, DateTime, Effect, Function, Option, Predicate, Schema, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component, Mount} from 'effect/ui'

import type {WebVocabulary, WebHost} from '@deslop/components/web/page'
import {truncate, visuallyHidden} from '@deslop/components/web/styles'

import {Visitor, VisitorId} from './contract.ts'
import {PresenceMessage, PresenceModel, initialPresence, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'

import {Cursor, Name, PresenceLayer} from '#cursors/view.ts'
import {ProfileScreen} from '#profile/shared.ts'
import {Icon, ReadingSections} from '#profile/view.ts'

// Italian law asks a VAT holder's website to show the number on its home page.
const YEAR = DateTime.getPartUtc(DateTime.nowUnsafe(), 'year')
const LEGAL_LINE = `© ${YEAR} ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`
const LEGAL_LINE_NARROW = `© ${YEAR} · VAT ${ProfileScreen.profile.vat}`

export type Visibility = typeof Visibility.Type
export const Visibility = Schema.Literals(['closed', 'peek', 'pinned'])
// Hover and keyboard focus preview the list. A press keeps it open while the pointer moves away.
const Roster = Mount.make('Portfolio/Roster', {}, (root: HTMLElement) =>
	Effect.as(
		Effect.scoped(
			Effect.gen(function* () {
				const button = root.querySelector('button')
				const list = root.querySelector('ul')
				if (Predicate.isNull(button) || Predicate.isNull(list)) return
				const options = {signal: yield* Effect.abortSignal}
				function reveal(mode: Visibility) {
					root.toggleAttribute('data-pinned', mode === 'pinned')
					button?.setAttribute('aria-expanded', mode === 'closed' ? 'false' : 'true')
					list?.toggleAttribute('hidden', mode === 'closed')
				}
				root.addEventListener(
					'pointerenter',
					event => {
						if (event.pointerType === 'mouse' && !root.hasAttribute('data-pinned')) reveal('peek')
					},
					options
				)
				root.addEventListener(
					'pointerleave',
					event => {
						if (event.pointerType === 'mouse' && !root.hasAttribute('data-pinned') && !root.matches(':focus-within')) {
							reveal('closed')
						}
					},
					options
				)
				button.addEventListener(
					'focus',
					() => {
						if (button.matches(':focus-visible')) reveal('peek')
					},
					options
				)
				button.addEventListener(
					'click',
					() => {
						reveal(root.hasAttribute('data-pinned') ? 'closed' : 'pinned')
					},
					options
				)
				root.addEventListener(
					'focusout',
					event => {
						if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) reveal('closed')
					},
					options
				)
				root.ownerDocument.addEventListener(
					'pointerdown',
					event => {
						if (event.target instanceof Node && !root.contains(event.target)) reveal('closed')
					},
					options
				)
				root.ownerDocument.addEventListener(
					'keydown',
					event => {
						if (event.key === 'Escape') {
							if (list.contains(root.ownerDocument.activeElement)) button.focus()
							reveal('closed')
						}
					},
					options
				)
				return yield* Effect.never
			})
		),
		Component.noop
	)
)

function Footer<M>(h: WebHost<M>, roster: PresenceModel['roster'], color: PresenceModel['color']) {
	const visitors = Option.getOrUndefined(AsyncResult.value(roster))
	const legal = h.span
		.class('portfolio-legal')
		.children(h.span.children(LEGAL_LINE), h.span.children(LEGAL_LINE_NARROW))
	if (Predicate.isUndefined(visitors)) {
		return h.footer.children(
			h.div.children(
				h.span.style(truncate).children(AsyncResult.isFailure(roster) ? 'presence unavailable' : 'presence connecting'),
				legal
			)
		)
	}
	return h.footer.children(
		h.div
			.class('portfolio-strip')
			.attrs({'aria-hidden': 'true', tabindex: '-1'})
			.children(
				Array.map(visitors, person =>
					h.div.key(person.id).style({'--cursor-color': person.color}).children(Icon(h, 'cursor'), Name(h, person))
				)
			),
		h.div.children(
			h.div
				.class('portfolio-presence')
				.onMount(Roster({}))
				.children(
					h.button
						.attrs({'aria-controls': 'portfolio-roster', 'aria-expanded': 'false', type: 'button'})
						.style({'--identity-color': color})
						.children(h.span.children(visitors.length.toString()), visitors.length === 1 ? ' visitor' : ' visitors'),
					h.ul
						.id('portfolio-roster')
						.attrs({'aria-label': 'Visitors', hidden: '', tabindex: '0'})
						.children(
							Array.map(visitors, person =>
								h.li
									.key(person.id)
									.style({'--cursor-color': person.color})
									.children(
										Icon(h, 'cursor'),
										person.github && h.span.style(visuallyHidden).children('GitHub '),
										Name(h, person)
									)
							)
						)
				),
			legal
		)
	)
}

export function ProfilePage(
	elements: WebVocabulary,
	host: PresenceHost,
	keepContactCvVisible: Mount.Issued<never, never, HTMLElement>
) {
	return pipe(
		Component.withElements(elements)({message: PresenceMessage, model: PresenceModel, name: 'Portfolio'}).make({
			init: () => initialPresence(host),
			subscriptions: () => presenceSubscriptions(host),
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				CursorMoved: ($, message) => $.evolve({cursor: Option.some(message.cursor)}),
				Resized: ($, message) => $.evolve({viewport: message.viewport}),
				RosterChanged: ($, message) => $.evolve({roster: message.roster}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) =>
				h.main
					.id('portfolio-page')
					.attrs({'aria-label': 'Portfolio', tabindex: '0'})
					.onMount(keepContactCvVisible)
					.class('portfolio-page', Option.isSome(model.cursor) && 'portfolio-drawn-cursor')
					.children(
						h.lazy(PresenceLayer, model.scene, model.viewport),
						h.lazy(ReadingSections),
						Option.match(model.cursor, {
							onNone: Function.constUndefined,
							onSome: cursor =>
								h.div
									.class('portfolio-pointer')
									.children(
										Cursor(
											h,
											Visitor.make({
												color: model.color,
												github: false,
												id: VisitorId.make('own'),
												name: 'You',
												x: cursor.x,
												y: cursor.y
											}),
											'own',
											model.viewport
										)
									)
						}),
						h.lazy(Footer, model.roster, model.color)
					)
		}),
		Component.provide(AtomRegistry.layer)
	)
}
