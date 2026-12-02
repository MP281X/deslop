import {Array, Boolean, Function, Option} from 'effect'

import {Mount} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import type {TabsOptions} from './design.ts'
import {focusedIndex, watch} from './layout.ts'

import type {Absent} from '#src/shared/model.ts'
import {colors} from '#src/shared/styles.ts'

function tabId(tabs: TabsOptions, index: number) {
	return `${tabs.id}-tab-${index}`
}

function activeTab(tabs: TabsOptions) {
	return Array.findFirstIndex(tabs.items, item => item.active)
}

export function tabPanel(tabs: TabsOptions | Absent) {
	if (tabs === undefined) return {}
	return {
		'aria-labelledby': Option.getOrUndefined(Option.map(activeTab(tabs), index => tabId(tabs, index))),
		id: tabs.id,
		role: 'tabpanel' as const
	}
}

function revealTab(strip: HTMLElement, tab: HTMLElement) {
	const bounds = strip.getBoundingClientRect()
	const item = tab.getBoundingClientRect()
	if (item.left < bounds.left) strip.scrollBy({left: item.left - bounds.left})
	else if (item.right > bounds.right) strip.scrollBy({left: item.right - bounds.right})
}

const WatchTabs = Mount.makeStream('WatchDesignTabs', {args: {}}, (strip: HTMLElement) =>
	watch<never>(() => {
		function reveal() {
			const tab = strip.querySelector<HTMLElement>('[aria-selected="true"]')
			if (tab !== null) revealTab(strip, tab)
		}
		function onKey(event: KeyboardEvent) {
			if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
			const tabs = Array.fromIterable(strip.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
			const at = Option.getOrUndefined(Array.findFirstIndex(tabs, tab => tab === event.target))
			if (at === undefined) return
			const index = focusedIndex(event.key, false, at, tabs.length - 1)
			if (index === undefined) return
			const next = tabs[index]
			if (next === undefined) return
			event.preventDefault()
			next.focus({preventScroll: true})
			revealTab(strip, next)
			next.click()
		}

		strip.addEventListener('keydown', onKey)
		const changes = new MutationObserver(reveal)
		changes.observe(strip, {attributeFilter: ['aria-selected'], childList: true, subtree: true})
		const sizes = new ResizeObserver(reveal)
		sizes.observe(strip)
		return () => {
			strip.removeEventListener('keydown', onKey)
			changes.disconnect()
			sizes.disconnect()
		}
	})
)

export function Tabs<M>(h: Html.H<M>, tabs: TabsOptions) {
	const current = Option.getOrElse(activeTab(tabs), Function.constant(0))
	return h.div
		.key(tabs.id)
		.class('design-tabs')
		.attrs({'aria-label': tabs.label, role: 'tablist'})
		.onMount(WatchTabs({}))
		.style({
			alignItems: 'center',
			borderBottom: `1px solid ${colors.rule}`,
			boxSizing: 'border-box',
			display: 'flex',
			flexShrink: '0',
			gap: '4px',
			maxWidth: '100%',
			overflowX: 'auto',
			overscrollBehaviorX: 'contain',
			padding: '4px 16px',
			scrollbarWidth: 'thin'
		})
		.children(
			Array.map(tabs.items, (item, index) =>
				tabs
					.select(Button(h), 'click', item.id)
					.key(item.id)
					.class('design-control')
					.attrs({
						'aria-controls': tabs.id,
						'aria-label': item.label,
						'aria-selected': `${item.active}`,
						id: tabId(tabs, index),
						role: 'tab',
						tabindex: Boolean.match(index === current, {
							onFalse: Function.constant('-1'),
							onTrue: Function.constant('0')
						}),
						title: item.label
					})
					.style({
						backgroundColor: Boolean.match(item.active, {
							onFalse: Function.constant('transparent'),
							onTrue: Function.constant(colors.control)
						}),
						border: '0',
						borderRadius: '12px',
						color: Boolean.match(item.active, {onFalse: () => colors.secondary, onTrue: () => colors.ink}),
						cursor: 'pointer',
						flexShrink: '0',
						fontFamily: 'inherit',
						fontSize: '13px',
						fontWeight: '600',
						maxWidth: 'min(240px, 85%)',
						minHeight: '40px',
						overflow: 'hidden',
						paddingInline: '12px',
						textOverflow: 'ellipsis',
						whiteSpace: 'nowrap'
					})
					.children(item.label)
			)
		)
}
