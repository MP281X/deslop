import {Effect, MutableRef, Option} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {ControlButton, Notice} from './controls.ts'
import {Layout} from './pane.ts'
import {actionLabel} from './status.ts'
import {webStyle} from './style.ts'

import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf} from '#src/shared/model.ts'

// A log's own box grows with its text; the nearest box that scrolls it is the one to keep at the end.
function scrollerOf(box: HTMLElement): HTMLElement {
	if (box.parentElement === null) return box
	const overflow = getComputedStyle(box.parentElement).overflowY
	if (overflow === 'auto' || overflow === 'scroll') return box.parentElement
	return scrollerOf(box.parentElement)
}

// A log opens at its newest line and follows new ones until the reader scrolls away from the end.
const FollowLogs = Mount.make('FollowDesignLogs', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const element = node
				const follow = MutableRef.make(true)
				const scroller = scrollerOf(element)
				function end() {
					scroller.scrollTop = scroller.scrollHeight
				}
				function scrolled() {
					MutableRef.set(follow, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 8)
				}
				const observer = new MutationObserver(() => {
					if (MutableRef.get(follow)) end()
				})
				observer.observe(element, {characterData: true, childList: true, subtree: true})
				scroller.addEventListener('scroll', scrolled, {passive: true})
				end()
				return () => {
					observer.disconnect()
					scroller.removeEventListener('scroll', scrolled)
				}
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

// The drawing for one app on the web.
export function webComponents<M>(): Components<Html.H<M>, PaneLeaf<View.Input<M>>, View.Content<M>> {
	return {
		button: (h, options) =>
			options
				.press(ControlButton(h, {destructive: options.destructive, disabled: options.disabled}), 'click')
				.children(actionLabel(options.label)),
		caption: (h, text) => h.p.class('design-caption').children(text),
		layout: (h, options) => Layout(h, {content: options.content, title: document.title}),
		logs: (h, text) => h.pre.class('design-logs').attr('tabindex', '0').onMount(FollowLogs({})).children(text),
		// A message with nothing to press is one the screen waits on, such as a sign-in; failed and empty states sit centred in their pane.
		message: (h, options, actions) =>
			h.div
				.class('design-message')
				.style({
					alignItems: 'center',
					boxSizing: 'border-box',
					display: 'flex',
					flex: '1',
					flexDirection: 'column',
					gap: '8px',
					justifyContent: 'center',
					minHeight: '100%',
					padding: '20px',
					textAlign: 'center'
				})
				.children(
					h.p.attr('role', 'status').style({fontWeight: '600', margin: '0'}).children(options.title),
					options.cause !== undefined && h.p.style({margin: '0'}).children(options.cause),
					options.kind === 'busy' && h.progress.attr('aria-label', options.title),
					...actions
				),
		notice: Notice,
		paragraph: (h, text, alert) => h.p.attr('role', alert ? 'alert' : undefined).children(text),
		view: (h, options, children) => {
			const element = Option.match(Option.fromUndefinedOr(options.key), {
				onNone: () => h.div,
				onSome: key => h.div.key(key)
			}).attr('aria-hidden', options.decorative === true ? 'true' : undefined)
			return Option.match(Option.fromUndefinedOr(options.style), {
				onNone: () => element.children(...children),
				onSome: style => element.style(webStyle(style)).children(...children)
			})
		}
	}
}
