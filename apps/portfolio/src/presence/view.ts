import {Command, Component, UiSchema} from '@effect/ui'
import type {View} from '@effect/ui'
import {Html, HtmlCommand, HtmlSubscription} from '@effect/ui/html'

import {Array, Boolean, Function, Layer, Option, Schema, String, pipe} from 'effect'

import {AsyncResult, AtomRegistry} from 'effect/reactivity'

import {VisitorId} from './contract.ts'
import {PresenceModel, Recolor, initialPresence, presenceMessages, presenceSubscriptions} from './screen.ts'
import type {PresenceHost} from './screen.ts'

import {Cursor, PresenceLayer} from '#cursors/view.ts'
import {ProfileScreen, SectionName} from '#profile/screen.ts'
import {ReadingSections, sectionTargets} from '#profile/view.ts'

// Italian law asks a VAT holder's website to show the number on its home page.
const LEGAL_LINE = `© 2026 ${ProfileScreen.name} · VAT ${ProfileScreen.profile.vat}`
const LEGAL_LINE_NARROW = `© 2026 · VAT ${ProfileScreen.profile.vat}`

type Model = typeof Model.Type
const Model = Schema.Struct({...PresenceModel.fields, shortcutsOpen: Schema.Boolean})

const Message = UiSchema.TaggedEnum({
	...presenceMessages,
	JumpedToSection: {section: SectionName},
	ShortcutsClosed: {},
	ShortcutsToggled: {}
})

type H = Html.H<typeof Message.Type>

function ShortcutRow(h: H, label: string, keys: View.Input<typeof Message.Type>, title?: string) {
	return h.div
		.class('flex min-h-9 items-center justify-between gap-6 py-2')
		.children(h.span.class('text-sm').attr('title', title).children(label), keys)
}

export function ProfilePage(host: PresenceHost) {
	return pipe(
		Html.component({message: Message, model: Model, name: 'Portfolio'}).make({
			init: () => ({...initialPresence(host), shortcutsOpen: false}),
			subscriptions: () => [
				...presenceSubscriptions(host),
				HtmlSubscription.shortcuts([
					...Array.map(SectionName.literals, (section, index) => ({
						key: `${index + 1}`,
						message: Message.JumpedToSection({section})
					})),
					{key: 'r', message: Message.Recolored()},
					{key: '?', message: Message.ShortcutsToggled(), shift: true}
				])
			],
			update: {
				ColorChanged: ($, message) => $.evolve({color: message.color}),
				CursorMoved: ($, message) => $.evolve({cursor: message.cursor}),
				JumpedToSection: ($, message) =>
					$.run(
						Command.asNoop(
							HtmlCommand.ScrollIntoView.make({
								options: {behavior: 'auto', block: 'start'},
								ref: sectionTargets[message.section]
							})
						)
					),
				Recolored: $ => $.run(Command.asNoop(Recolor.make({}))),
				Resized: ($, message) => $.evolve({viewport: message.viewport}),
				SceneChanged: ($, message) => $.evolve({scene: message.scene}),
				ShortcutsClosed: $ => $.evolve({shortcutsOpen: false}),
				ShortcutsToggled: $ => $.evolve({shortcutsOpen: !$.model.shortcutsOpen})
			},
			view: (h, model) => {
				const key = h.kbd.class(
					'pointer-events-none inline-flex h-5 w-fit min-w-5 items-center justify-center gap-1 bg-muted px-1 font-sans text-xs font-medium text-muted-foreground select-none'
				)
				const visitors = Option.getOrUndefined(
					Option.map(AsyncResult.value(model.scene), scene => scene.visitors.length)
				)
				const presence = h.span
					.class('flex min-w-0 items-center gap-2')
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
					.class(
						'portfolio-page focus-visible:ring-border mouse:cursor-none relative min-h-0 flex-1 overflow-x-hidden overflow-y-scroll overscroll-contain focus-visible:ring-1 focus-visible:ring-inset print:h-auto print:overflow-visible'
					)
					.children(
						h.header.class('portfolio-bar max-sm:hidden').children(
							h.strong.children(ProfileScreen.name),
							h.nav.attr('aria-label', 'Sections').children(
								pipe(
									SectionName.literals,
									Array.filter(section => section !== 'profile'),
									Array.map(section =>
										h.button
											.key(section)
											.attr('type', 'button')
											.on('click', Message.JumpedToSection({section}))
											.children(String.capitalize(section))
									)
								)
							),
							h.span.class('ml-auto').children(presence),
							h.a.attr('href', ProfileScreen.cvPath).class('portfolio-button').children('CV')
						),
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
						h.div
							.class(
								'border-border bg-background/95 pr-safe-right pb-safe-bottom pl-safe-left pointer-events-none fixed inset-x-0 bottom-0 z-50 border-t text-xs backdrop-blur print:hidden'
							)
							.children(
								h.div.class('relative flex min-h-10 items-center justify-between gap-3 px-3 sm:px-4').children(
									h.span.class('sm:hidden').children(presence),
									h.span
										.class(
											'text-muted-foreground absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap max-sm:static max-sm:translate-x-0 max-sm:translate-y-0 pointer-coarse:static pointer-coarse:translate-x-0 pointer-coarse:translate-y-0'
										)
										.children(
											h.span.class('hidden sm:inline').children(LEGAL_LINE),
											h.span.class('sm:hidden').children(LEGAL_LINE_NARROW)
										),
									h.span.class('pointer-events-auto ml-auto flex pointer-coarse:hidden').children(
										h.button
											.class('portfolio-button portfolio-ghost h-6 px-2')
											.attrs({
												'aria-expanded': `${model.shortcutsOpen}`,
												'aria-haspopup': 'dialog',
												'aria-label': 'Toggle keyboard shortcuts',
												type: 'button'
											})
											.on('click', Message.ShortcutsToggled())
											.children('Shortcuts')
									)
								)
							),
						model.shortcutsOpen &&
							h.dialog
								.class('portfolio-shortcuts')
								.attrs({'aria-labelledby': 'shortcuts-title', closedby: 'any'})
								.modal(true)
								.on('cancel', Message.ShortcutsClosed(), {preventDefault: true})
								.on('close', Message.ShortcutsClosed())
								.children(
									h.h2.id('shortcuts-title').class('text-sm font-medium').children('Shortcuts'),
									h.div.class('flex flex-col').children(
										ShortcutRow(
											h,
											'Jump to a section',
											h.span
												.class('inline-flex items-center gap-1')
												.children(key.children('1'), '–', key.children('6')),
											pipe(
												SectionName.literals,
												Array.map((name, index) => `${index + 1} ${name}`),
												Array.join(' · ')
											)
										),
										ShortcutRow(h, 'Change cursor color', key.children('r')),
										ShortcutRow(h, 'Toggle this panel', key.children('?')),
										ShortcutRow(h, 'Close this panel', key.children('Esc'))
									),
									h.button
										.class('portfolio-button portfolio-ghost absolute top-2 right-2 px-2')
										.attrs({'aria-label': 'Done', autofocus: '', type: 'button'})
										.on('click', Message.ShortcutsClosed())
										.children('Done')
								)
					)
			}
		}),
		Component.provide(Layer.provideMerge(Recolor.layer, AtomRegistry.layer))
	)
}
