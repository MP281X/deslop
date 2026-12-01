import type {View} from '@effect/ui'
import {Button} from '@effect/ui-kit'
import type {Html} from '@effect/ui/html'

import {Boolean, Function, Option} from 'effect'

import {FIGURES, FONT, MONO, Menu, TRUNCATE, webStyle} from './design.ts'
import {NavigateMenu} from './layout.ts'

import {overlineLogoSize} from '#src/shared/components.ts'
import type {RowOptions} from '#src/shared/model.ts'
import {RowModel} from '#src/shared/model.ts'
import {colors, styles} from '#src/shared/styles.ts'

// A row, and for one with actions the menu a right click or key opens beside it.
export function Row<M, R>(h: Html.H<M>, options: RowOptions<View.Input<M, R>>, hue = colors.ink) {
	const element = Option.match(Option.fromUndefinedOr(options.select), {
		onNone: () => h.div,
		onSome: select => select(Button(h), 'click', options.item.id)
	})
	const title = {
		...webStyle(styles.title),
		...TRUNCATE,
		color: Boolean.match(options.muted === true, {
			onFalse: Function.constant(colors.ink),
			onTrue: Function.constant(styles.line.color)
		})
	}
	const line = {
		...webStyle(styles.line),
		...TRUNCATE,
		fontFamily: Boolean.match(options.mono === true, {
			onFalse: Function.constUndefined,
			onTrue: Function.constant(MONO)
		})
	}
	return RowModel(h, {
		key: options.item.id,
		props: options.item,
		view: row => {
			const target = Boolean.match(options.actions === undefined, {
				onFalse: () => row.contextMenu(row.contextKey(element, 'keydown'), 'contextmenu'),
				onTrue: () => element
			})
			const drawn = target
				.attr(
					'aria-current',
					Boolean.match(options.active, {onFalse: Function.constUndefined, onTrue: Function.constant('true')})
				)
				.attr(
					'data-interactive',
					Boolean.match(options.select !== undefined, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
				)
				.attr(
					'data-menu-open',
					Boolean.match(row.menuOpen, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
				)
				.attr(
					'data-menu-keyed',
					Boolean.match(row.menuOpen && row.menuX === undefined, {
						onFalse: Function.constUndefined,
						onTrue: Function.constant('')
					})
				)
				.class('design-row')
				.style({
					...webStyle(styles.row),
					'--design-row-hue': hue,
					backgroundColor: 'var(--design-row-background)',
					border: '0',
					boxSizing: 'border-box',
					cursor: options.select !== undefined && 'pointer',
					fontFamily: FONT,
					textAlign: 'start',
					touchAction: 'pan-y',
					userSelect: 'none',
					webkitUserSelect: 'none',
					width: '100%'
				})
				.children(
					options.cover,
					// The hairline is clear beside a selected row.
					h.span
						.style({...webStyle(styles.rowBody), borderTop: `.5px solid var(--design-row-rule, ${colors.rule})`})
						.children(
							h.span
								.style(webStyle(styles.lead))
								.children(
									row.overline !== undefined &&
										h.span
											.style(webStyle(styles.overlineLine))
											.children(
												h.span
													.style({alignItems: 'center', display: 'flex', flexShrink: '1', gap: '6px', minWidth: '0'})
													.children(
														options.logo !== undefined &&
															h.img
																.attrs({alt: '', src: options.logo})
																.style({
																	display: 'block',
																	flexShrink: '0',
																	height: `${overlineLogoSize}px`,
																	objectFit: 'contain',
																	width: `${overlineLogoSize}px`
																}),
														h.span.style({...webStyle(styles.overline), ...TRUNCATE}).children(row.overline.text)
													),
												row.overline.time !== undefined &&
													h.span
														.style({...webStyle(styles.summary), ...FIGURES, flexShrink: '0', whiteSpace: 'nowrap'})
														.children(row.overline.time)
											),
									h.span
										.style(webStyle(styles.titleLine))
										.children(
											row.status !== undefined &&
												h.span.style({...webStyle(styles.dot), backgroundColor: colors[row.status]}),
											h.span.style(title).children(row.title)
										),
									row.line !== '' &&
										h.span
											.style({
												...line,
												color: Boolean.match(row.status === 'error', {
													onFalse: Function.constant(line.color),
													onTrue: Function.constant(colors.error)
												})
											})
											.children(row.line),
									row.summary !== undefined &&
										h.span
											.style({
												...webStyle(styles.summary),
												display: '-webkit-box',
												overflow: 'hidden',
												webkitBoxOrient: 'vertical',
												webkitLineClamp: '2'
											})
											.children(row.summary)
								),
							options.trailing ??
								(row.trailing !== undefined &&
									// A long value wraps past 60% of the row, so the title beside it keeps its words.
									h.span
										.style({
											...webStyle(styles.figure),
											...FIGURES,
											maxWidth: '60%',
											overflowWrap: 'anywhere',
											textAlign: 'right'
										})
										.children(row.trailing))
						)
				)
			if (options.actions === undefined) return drawn
			// The menu opens beside the pointer, or under the row when a key opened it, and flips to stay inside the viewport.
			return h.div.style({display: 'contents'}).children(
				row.menuX !== undefined &&
					row.menuY !== undefined &&
					h.span
						.attr('aria-hidden', 'true')
						.class('design-menu-point')
						.style({left: `${row.menuX}px`, top: `${row.menuY}px`}),
				drawn,
				row.toggleMenu(
					Menu(h, {
						choose: options.actions.choose,
						focusFirst: true,
						id: `design-row-menu-${encodeURIComponent(options.item.id)}`,
						items: options.actions.items,
						label: row.title,
						style: {minWidth: '200px'}
					})
						.class('design-menu design-context-menu')
						.popover('auto', row.menuOpen)
						.onMount(NavigateMenu({})),
					'toggle'
				)
			)
		}
	})
}
