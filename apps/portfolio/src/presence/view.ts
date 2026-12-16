import {DateTime, Function, Option, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component} from 'effect/ui'
import type {Mount} from 'effect/ui'

import type {WebVocabulary} from '@deslop/components/web/page'
import {row, truncate} from '@deslop/components/web/styles'

import {Visitor, VisitorId} from './contract.ts'
import {PresenceMessage, PresenceModel, initialPresence, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'

import {Cursor, PresenceLayer} from '#cursors/view.ts'
import {ProfileScreen} from '#profile/shared.ts'
import {Icon, ReadingSections} from '#profile/view.ts'

// Italian law asks a VAT holder's website to show the number on its home page.
const YEAR = DateTime.getPartUtc(DateTime.nowUnsafe(), 'year')
const LEGAL_LINE = `© ${YEAR} ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`
const LEGAL_LINE_NARROW = `© ${YEAR} · VAT ${ProfileScreen.profile.vat}`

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
				CountChanged: ($, message) => $.evolve({count: message.count}),
				CursorMoved: ($, message) => $.evolve({cursor: Option.some(message.cursor)}),
				Resized: ($, message) => $.evolve({viewport: message.viewport}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) => {
				const visitors = Option.getOrUndefined(AsyncResult.value(model.count))
				const connecting = AsyncResult.isFailure(model.count) ? 'presence unavailable' : 'presence connecting'
				const noun = visitors === 1 ? 'visitor' : 'visitors'
				const presence = h.span
					.class('portfolio-presence')
					.style({...row, gap: '0.5rem'})
					.children(
						AsyncResult.isSuccess(model.count)
							? [
									h.span.style({
										'--identity-color': model.color,
										background: 'var(--identity-color, color-mix(in oklab, var(--muted-foreground) 50%, transparent))',
										borderRadius: '50%',
										height: '0.375rem',
										width: '0.375rem'
									}),
									h.span
										.style({
											color: 'var(--foreground)',
											fontFamily: 'var(--font-mono)',
											fontVariantNumeric: 'tabular-nums'
										})
										.children(`${visitors}`),
									h.span.children(noun)
								]
							: [
									h.span.style({
										background: 'var(--identity-color, color-mix(in oklab, var(--muted-foreground) 50%, transparent))',
										borderRadius: '50%',
										height: '0.375rem',
										width: '0.375rem'
									}),
									h.span.style(truncate).children(connecting)
								]
					)
				return h.main
					.id('portfolio-page')
					.attrs({'aria-label': 'Portfolio', tabindex: '0'})
					.onMount(keepContactCvVisible)
					.class('portfolio-page', Option.isSome(model.cursor) && 'portfolio-drawn-cursor')
					.children(
						h.lazy(PresenceLayer, model.scene, model.viewport),
						h.lazy(ReadingSections),
						// The masthead's Print, where an installed page has the Duo's system column to hold it.
						h.a
							.class('portfolio-print', 'portfolio-system-print')
							.attrs({'aria-label': 'Printable CV', href: ProfileScreen.cvPath})
							.children(Icon(h, 'printer')),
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
						h.footer.children(
							h.div.children(
								presence,
								h.span
									.class('portfolio-legal')
									.style({whiteSpace: 'nowrap'})
									.children(h.span.children(LEGAL_LINE), h.span.children(LEGAL_LINE_NARROW))
							)
						)
					)
			}
		}),
		Component.provide(AtomRegistry.layer)
	)
}
