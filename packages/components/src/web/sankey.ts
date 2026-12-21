import './system.css'

import {Array, Number, String} from 'effect'

import type {View} from 'effect/ui'

import type {WebHost} from './page.ts'
import {Mark} from './status.ts'

import type {Press} from '#src/shared/model.ts'

export type Node = {readonly id: string; readonly mark: string; readonly title: string; readonly value: string}
export type Band = {
	readonly active: boolean
	readonly end: number
	readonly start: number
	readonly tint: {readonly dark: string; readonly light: string}
	readonly width: number
}

function ribbons(h: WebHost, links: readonly Band[], rows: number) {
	const height = rows * 76
	return h
		.el('svg')
		.attr('class', 'ui-sankey-links')
		.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: `0 0 100 ${String.String(height)}`})
		.children(
			Array.map(links, (band, index) => {
				const a = band.start * height
				const b = band.end * height
				const w = Number.max(1, band.width * height)
				return h
					.el('g')
					.key(String.String(index))
					.attrs({fill: `light-dark(${band.tint.light}, ${band.tint.dark})`, opacity: band.active ? '1' : '0.16'})
					.children(
						h
							.el('path')
							.attrs({
								d: `M0 ${a} C50 ${a} 50 ${b} 100 ${b} V${b + w} C50 ${b + w} 50 ${a + w} 0 ${a + w} Z`,
								opacity: '0.45'
							}),
						h
							.el('path')
							.attrs({
								d: `M0 ${a} V${a + w} M100 ${b} V${b + w}`,
								stroke: `light-dark(${band.tint.light}, ${band.tint.dark})`,
								'stroke-width': '6',
								'vector-effect': 'non-scaling-stroke'
							})
					)
			})
		)
}

export function Sankey(
	h: WebHost,
	options: {
		readonly apps: readonly (Node & {readonly path: string})[]
		readonly href: (path: string) => string
		readonly left: readonly Band[]
		readonly manage: (id: string) => Press
		readonly model: (id: string) => Press
		readonly models: readonly Node[]
		readonly right: readonly Band[]
		readonly rows: number
		readonly selected: string
		readonly targets: readonly Node[]
		readonly writable: boolean
	}
) {
	function label(node: Node) {
		return [
			Mark(h, String.isEmpty(node.mark) ? {symbol: 'sparkles'} : {source: node.mark}),
			h.span.children(node.title),
			h.small.children(node.value)
		]
	}
	function button(node: Node, press: Press, kind: {readonly key: boolean}) {
		const pressed = options.selected === node.id ? 'true' : 'false'
		return press(
			h.button
				.key(node.id)
				.attrs({
					'aria-label': kind.key
						? `Manage your ${node.title} key, ${node.value}`
						: `Highlight ${node.title}, ${node.value}`,
					'aria-pressed': kind.key ? undefined : pressed,
					disabled: String.isEmpty(node.id) || (kind.key && !options.writable) ? '' : undefined,
					title: node.title,
					type: 'button'
				}),
			'click'
		).children(...label(node))
	}
	return h.div
		.class('ui-sankey')
		.attrs({'aria-label': 'AI spend by app, model and provider. Manage your own keys.', role: 'group'})
		.style({'--rows': String.String(options.rows)})
		.children(
			h.span.children('App'),
			h.span.children('Model'),
			h.span.children('Key provider'),
			h.div.children(
				Array.map(options.apps, node =>
					h.a
						.key(node.id)
						.attrs({
							href: String.isEmpty(node.path) ? undefined : options.href(node.path),
							title: String.isEmpty(node.path) ? node.title : `Open ${node.title} traces in Scope`
						})
						.children(...label(node))
				)
			),
			ribbons(h, options.left, options.rows),
			h.div.children(Array.map(options.models, node => button(node, options.model(node.id), {key: false}))),
			ribbons(h, options.right, options.rows),
			h.div.children(Array.map(options.targets, node => button(node, options.manage(node.id), {key: true})))
		)
}

// Give the flow and its details their own columns when both fit.
export function SankeyPanel(
	h: WebHost,
	options: {readonly chart: View.Input<never>; readonly details: View.Input<never>}
) {
	return h.div.class('ui-sankey-panel').children(h.div.children(options.chart), h.div.children(options.details))
}
