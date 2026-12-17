import {Array, DateTime, Effect, Function, Option, Predicate, Schema, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component, Mount} from 'effect/ui'

import {countFormat, nounOf} from '@deslop/components/format'
import type {WebVocabulary, WebHost} from '@deslop/components/web/page'

import {Visitor, VisitorId} from './contract.ts'
import {PresenceMessage, PresenceModel, initialPresence, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'

import {Arrow, Cursor, Name, PresenceLayer} from '#cursors/view.ts'
import {ProfileScreen} from '#profile/shared.ts'
import {ReadingSections} from '#profile/view.ts'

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
	// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
	const legal = h.span
		// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
		.class('portfolio-legal')
		// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
		.children(h.span.children(LEGAL_LINE), h.span.children(LEGAL_LINE_NARROW))
	if (Predicate.isUndefined(visitors)) {
		// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
		return h.footer.children(
			// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
			h.div.children(
				// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
				h.span
					// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
					.class('portfolio-status')
					.children(AsyncResult.isFailure(roster) ? 'presence unavailable' : 'presence connecting'),
				legal
			)
		)
	}
	// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
	return h.footer.children(
		// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
		h.div.children(
			// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
			h.div
				// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
				.class('portfolio-presence')
				.onMount(Roster({}))
				.children(
					// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
					h.button
						.attrs({'aria-controls': 'portfolio-roster', 'aria-expanded': 'false', type: 'button'})
						.style({'--identity-color': color})
						.children(
							// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
							h.span.children(countFormat.format(visitors.length)),
							` ${nounOf(visitors.length, 'visitor', 'visitors')}`
						),
					// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
					h.ul
						.id('portfolio-roster')
						.attrs({'aria-label': 'Visitors', hidden: '', tabindex: '0'})
						.children(
							Array.map(visitors, person =>
								// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
								h.li.key(person.id).style({'--cursor-color': person.color}).children(Arrow(h), Name(h, person))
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
				// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
				h.main
					.id('portfolio-page')
					.attrs({'aria-label': 'Portfolio', tabindex: '0'})
					.onMount(keepContactCvVisible)
					// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
					.class('portfolio-page', Option.isSome(model.cursor) && 'portfolio-drawn-cursor')
					.children(
						h.lazy(PresenceLayer, model.scene, model.viewport),
						h.lazy(ReadingSections),
						Option.match(model.cursor, {
							onNone: Function.constUndefined,
							onSome: cursor =>
								// oxlint-disable-next-line @deslop/lint/components-first -- the public page's stage draws visitors' presence over the document
								h.div
									// oxlint-disable-next-line @deslop/lint/app-styles -- Portfolio's public page lays itself out from the shared portfolio sheet, which keeps to the system tokens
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
