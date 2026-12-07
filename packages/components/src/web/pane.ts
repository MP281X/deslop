import {Array, Effect, Option, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {FocusNode, RestoreSheetFocus} from './focus.ts'
import {ReadStatus} from './status.ts'
import {FONT, ICON_SIZE, Icon, webStyle} from './style.ts'
import {Sheet, toolbarView} from './toolbar.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {LayoutOptions, PaneRailOptions, PaneTitleOptions} from '#src/shared/model.ts'
import type {ListParts} from '#src/shared/panes.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

export function sidebarToggle<M>(h: Html.H<M>, parts: ListParts, options: {readonly glyph: boolean}) {
	const toggle = parts
		.toggleList(Button(h), 'click')
		.class('design-control design-icon-control')
		.attrs({'aria-label': parts.listAction, 'aria-pressed': `${!parts.listHidden}`, title: parts.listAction})
		.children(Icon(h, 'sidebar.left', ICON_SIZE), options.glyph ? undefined : parts.listAction)
	// Pressing it moves it between the pane docks, so the new one takes focus.
	if (!parts.focusToggle) return toggle
	return toggle.onMount(FocusNode({}))
}

export function paneTitle<M, R>(
	h: Html.H<M>,
	heading: PaneTitleOptions<View.Input<M, R>>,
	options: {list: boolean; stale?: boolean}
) {
	const title = h.h1.class(options.list ? 'design-workspace-title' : 'design-detail-title').children(heading.title)
	return h.header
		.class('design-pane-title')
		.children(
			heading.leading,
			h.div
				.style({minWidth: '0'})
				.children(
					heading.badge === undefined
						? title
						: h.div
								.style({alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '8px'})
								.children(title, h.span.style({display: 'flex'}).children(heading.badge)),
					heading.subtitle !== undefined && h.p.class('design-caption').children(heading.subtitle)
				),
			options.stale !== undefined && ReadStatus(h, {props: {stale: options.stale}})
		)
}

export function frame<M>(h: Html.H<M>) {
	return h.main
		.onMount(RestoreSheetFocus({}))
		.style({
			...webStyle(workbenchStyles.frame),
			color: colors.ink,
			flexDirection: 'column',
			fontFamily: FONT,
			height: '100%',
			overflow: 'hidden'
		})
}

export function Layout<M, R>(
	h: Html.H<M>,
	options: LayoutOptions<View.Input<M, R>> & {content: View.Input<M, R>; stale?: boolean}
) {
	return frame(h).children(
		// A title takes the workspace's own header bar, with its padding and rule, over the content.
		options.title !== undefined &&
			h.div
				.class('design-dock design-list-dock design-workspace-bar')
				.children(paneTitle<M, R>(h, {title: options.title}, {list: true, stale: options.stale ?? false})),
		options.toolbar !== undefined &&
			(toolbarView(h, Option.some(options.toolbar), 'screen', 'Actions') ?? h.div.attr('hidden', '')),
		options.content,
		options.sheet !== undefined && Sheet<M, R>(h, options.sheet)
	)
}

// Placeholder bars are one neutral gray, with no sweep and no hue.
export function Bone<M>(h: Html.H<M>, width: string, height: string) {
	return h.span.style({...webStyle(workbenchStyles.bone), display: 'block', height, width})
}

// One live region outside the busy content, even when both panes show placeholders.
export const AnnounceLoading = Mount.make('AnnounceDesignLoading', {}, (node: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				const pane = Option.getOrThrowWith(
					Option.fromNullishOr(node.parentElement),
					() => new TypeError('The loading status needs a pane')
				)
				function update() {
					const text = pipe(
						pane.querySelectorAll('[data-design-pending] > .design-delayed'),
						Array.fromIterable,
						Array.some(placeholder => placeholder.checkVisibility({opacityProperty: true, visibilityProperty: true}))
					)
						? 'Loading…'
						: ''
					if (node.textContent !== text) node.replaceChildren(text)
				}

				function start(event: AnimationEvent) {
					if (event.animationName === 'design-fade-in') update()
				}

				// First load uses the shared deadline; later reads reveal after their own animation delay.
				pane.addEventListener('animationend', start)
				const observer = new MutationObserver(update)
				observer.observe(pane, {
					attributeFilter: ['data-design-first-pending', 'style'],
					childList: true,
					subtree: true
				})
				const page: HTMLElement = pane.ownerDocument.documentElement
				if (page.hasAttribute('data-design-first-load')) {
					observer.observe(page, {attributeFilter: ['data-design-first-load']})
				}
				update()
				return {observer, pane, start}
			}),
			() => Effect.never,
			listening =>
				Effect.sync(() => {
					listening.observer.disconnect()
					listening.pane.removeEventListener('animationend', listening.start)
				})
		),
		Component.noop
	)
)

export function pendingContent<M>(h: Html.H<M>, content: View.Input<M>) {
	return h.div.key('pending-content').attrs({'aria-busy': 'true', 'data-design-pending': ''}).children(content)
}

// A rounded card holding rows; its first row's hairline falls above the card and is clipped.
export function Card<M>(h: Html.H<M>, children: View.Input<M>) {
	return h.div.style(webStyle(workbenchStyles.card)).children(h.div.style({marginTop: '-1px'}).children(children))
}

// A title bar, a line and a chart-sized block; they appear after 300 ms of loading.
export function DetailSkeleton<M>(h: Html.H<M>) {
	return pendingContent(
		h,
		h.div
			.class('design-delayed')
			.attr('aria-hidden', 'true')
			.style({display: 'flex', flexDirection: 'column', gap: '10px'})
			.children(
				Bone(h, '40%', '26px'),
				Bone(h, '26%', '13px'),
				h.span.style({
					...webStyle(workbenchStyles.bone),
					borderRadius: '0',
					display: 'block',
					height: '200px',
					marginTop: '10px'
				})
			)
	)
}

export function railChildren<C>(rail: PaneRailOptions<C>, options: {readonly active: boolean}) {
	return paneChildren(
		Option.orElse(Option.fromUndefinedOr(rail.content), () =>
			Option.filter(Option.fromUndefinedOr(rail.empty), () => options.active)
		)
	)
}
