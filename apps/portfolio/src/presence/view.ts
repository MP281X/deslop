import {Boolean, Function, Option, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'
import {Component} from 'effect/ui'
import type {Mount} from 'effect/ui'
import {Html} from 'effect/ui/html'

import {VisitorId} from './contract.ts'
import {PresenceMessage, PresenceModel, initialPresence, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'

import {Cursor, PresenceLayer} from '#cursors/view.ts'
import {ProfileScreen} from '#profile/screen.ts'
import {ReadingSections} from '#profile/view.ts'

// Italian law asks a VAT holder's website to show the number on its home page.
const LEGAL_LINE = `© 2026 ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`
const LEGAL_LINE_NARROW = `© 2026 · VAT ${ProfileScreen.profile.vat}`

export function ProfilePage(host: PresenceHost, keepContactCvVisible: Mount.Issued<never, never, HTMLElement>) {
	return pipe(
		Html.component({message: PresenceMessage, model: PresenceModel, name: 'Portfolio'}).make({
			init: () => initialPresence(host),
			subscriptions: () => presenceSubscriptions(host),
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				CursorMoved: ($, message) => $.evolve({cursor: message.cursor}),
				Resized: ($, message) => $.evolve({viewport: message.viewport}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene})
			},
			view: (h, model) => {
				const visitors = Option.getOrUndefined(
					Option.map(AsyncResult.value(model.scene), scene => scene.visitors.length)
				)
				const presence = h.span
					.class('flex min-w-0 items-center gap-2 sm:order-last')
					.children(
						Boolean.match(AsyncResult.isSuccess(model.scene), {
							onFalse: () => [
								h.span.class('bg-muted-foreground/50 size-1.5 rounded-full'),
								h.span
									.class('text-muted-foreground truncate')
									.children(
										Boolean.match(AsyncResult.isFailure(model.scene), {
											onFalse: Function.constant('presence connecting'),
											onTrue: Function.constant('presence unavailable')
										})
									)
							],
							onTrue: () => [
								h.span.class('size-1.5 rounded-full bg-(--identity-color)').style({'--identity-color': model.color}),
								h.span.class('text-foreground font-mono tabular-nums').children(`${visitors}`),
								h.span
									.class('text-muted-foreground')
									.children(
										Boolean.match(visitors === 1, {
											onFalse: Function.constant('visitors'),
											onTrue: Function.constant('visitor')
										})
									)
							]
						})
					)
				return h.main
					.id('portfolio-page')
					.attrs({'aria-label': 'Portfolio', tabindex: '0'})
					.onMount(keepContactCvVisible)
					.class(
						'portfolio-page focus-visible:ring-border mouse:cursor-none relative min-h-0 flex-1 overflow-x-hidden overflow-y-scroll overscroll-contain focus-visible:ring-1 focus-visible:ring-inset print:h-auto print:overflow-visible'
					)
					.children(
						h.lazy(PresenceLayer, model.scene, model.viewport),
						h.lazy(
							ReadingSections,
							AsyncResult.isFailure(model.scene) && Option.isSome(AsyncResult.value(model.scene))
						),
						h.div
							.class('sm:mouse:contents hidden print:hidden')
							.children(
								Cursor(
									h,
									{...model.cursor, color: model.color, id: VisitorId.make('own'), name: 'You'},
									true,
									model.viewport
								)
							),
						h.footer
							.class(
								'border-border bg-background/95 pr-safe-right pb-safe-bottom pl-safe-left pointer-events-none fixed inset-x-0 bottom-0 z-50 border-t text-xs backdrop-blur print:hidden'
							)
							.children(
								h.div
									.class(
										'flex min-h-10 items-center justify-between gap-3 px-3 sm:justify-center sm:px-4 sm:pointer-coarse:justify-start'
									)
									.children(
										presence,
										h.span
											.class('text-muted-foreground whitespace-nowrap')
											.children(
												h.span.class('hidden sm:inline').children(LEGAL_LINE),
												h.span.class('sm:hidden').children(LEGAL_LINE_NARROW)
											)
									)
							)
					)
			}
		}),
		Component.provide(AtomRegistry.layer)
	)
}
