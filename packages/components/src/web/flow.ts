import './system.css'

import {Array, Function, Number, Option, Predicate, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import {Mark} from './status.ts'
import type {MarkTileOptions} from './status.ts'

import type {Press} from '#src/shared/model.ts'
import type {TextTone} from '#src/shared/tokens.ts'

// One name in a flow's column, `center` of the way down it. It leads to `href` or does what `press` says; with neither it only stands there. `label` says both, such as Manage your Anthropic key, refused.
export type FlowNodeOptions = {
	readonly center: number
	readonly href?: string | undefined
	readonly key: string
	readonly label: string
	readonly mark: MarkTileOptions
	readonly press?: Press | undefined
	// Whether the flow shows only what runs through it.
	readonly pressed?: boolean | undefined
	readonly title: string
	// What the figure reports, such as a refused key's error.
	readonly tone?: TextTone | undefined
	readonly value: string
}

// What runs between two columns: where it starts and ends, and how thick it is, all as shares of the height. One that is not `active` stands back.
export type FlowBand = {
	readonly active: boolean
	readonly end: number
	readonly start: number
	readonly tint: {readonly dark: string; readonly light: string}
	readonly width: number
}

// How much runs from each name in a column to each in the next, such as what every app spent on every model and whose key paid. It takes the height its pane has left, and the ribbons the width its names leave.
export function Flow<M>(
	h: Html.H<M>,
	options: {
		// What runs from each column to the next, one fewer than the columns.
		readonly bands: readonly (readonly FlowBand[])[]
		readonly columns: readonly (readonly FlowNodeOptions[])[]
		readonly label: string
	}
) {
	return h.div
		.class('ui-flow')
		.attrs({'aria-label': options.label, role: 'group'})
		.style({
			'--names': `${Array.reduce(options.columns, 1, (most, column) => Number.max(most, column.length))}`,
			'--tracks': pipe(
				options.columns,
				Array.map(Function.constant('fit-content(200px)')),
				Array.join(' minmax(12px, 1fr) ')
			)
		})
		.children(
			Array.flatMap(options.columns, (nodes, index) => [
				h.div
					.key(`names:${index}`)
					.class('ui-flow-names')
					.children(
						Array.map(nodes, node => {
							const told = {'aria-label': node.label, title: node.title}
							return Option.match(Option.fromUndefinedOr(node.press), {
								onNone: () =>
									Predicate.isUndefined(node.href) ? h.div.attrs(told) : h.a.attrs({...told, href: node.href}),
								onSome: press =>
									press(
										h.button.attrs({
											...told,
											'aria-pressed': Predicate.isUndefined(node.pressed) ? undefined : `${node.pressed}`,
											type: 'button'
										}),
										'click'
									)
							})
								.key(node.key)
								.style({'--center': `${node.center * 100}%`})
								.children(
									Mark(h, node.mark),
									h.span.children(
										h.span.children(node.title),
										h.small.attr('data-tone', node.tone).children(node.value)
									)
								)
						})
					),
				...pipe(
					options.bands,
					Array.get(index),
					Option.map(bands =>
						h
							.el('svg')
							.key(`bands:${index}`)
							.attrs({
								'aria-hidden': 'true',
								class: 'ui-flow-bands',
								preserveAspectRatio: 'none',
								viewBox: '0 0 100 100'
							})
							.children(
								// Drawn over a height of 100, whatever the chart's own is.
								Array.map(bands, (band, at) => {
									const from = band.start * 100
									const to = band.end * 100
									// A share too small to see still draws a line.
									const width = Number.max(0.3, band.width * 100)
									return h
										.el('path')
										.key(`${at}`)
										.attrs({
											d: `M0 ${from} C50 ${from} 50 ${to} 100 ${to} V${to + width} C50 ${to + width} 50 ${from + width} 0 ${from + width} Z`,
											fill: `light-dark(${band.tint.light}, ${band.tint.dark})`,
											opacity: band.active ? '0.5' : '0.08'
										})
								})
							)
					),
					Option.toArray
				)
			])
		)
}
