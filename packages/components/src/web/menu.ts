import type {Component, View} from '@effect/ui'
import {Button} from '@effect/ui-kit'
import type {Html} from '@effect/ui/html'

import {Boolean, Function, Option} from 'effect'

import {FIGURES, FONT, Icon, MONO, Menu, webStyle} from './design.ts'

import {overlineLogoSize} from '#src/shared/components.ts'
import type {RowActions, RowOptions, StatusOptions} from '#src/shared/model.ts'
import {ROW_DEPTH_STEP, RowModel} from '#src/shared/model.ts'
import {colors, styles} from '#src/shared/styles.ts'

function rowMenu<M, R>(
	h: Html.H<M>,
	row: Component.Headless.Parts<typeof RowModel>,
	actions: RowActions,
	drawn: View.Input<M, R>
) {
	const label = actions.label ?? row.title
	return h.div.class('design-action-row').children(
		row.menuX !== undefined &&
			row.menuY !== undefined &&
			h.span
				.attr('aria-hidden', 'true')
				.class('design-menu-point')
				.style({left: `${row.menuX}px`, top: `${row.menuY}px`}),
		drawn,
		row
			.contextKey(row.contextMenu(row.openMenu(Button(h), 'click'), 'contextmenu'), 'keydown')
			.class('design-control design-icon-control design-row-menu-trigger')
			.attrs({'aria-expanded': `${row.menuOpen}`, 'aria-label': `Actions for ${label}`})
			.children(Icon(h, 'ellipsis', 18)),
		row.toggleMenu(
			Menu(h, {choose: actions.choose, items: actions.items, label})
				.class('design-menu design-context-menu')
				.popover('auto', row.menuOpen),
			'toggle'
		)
	)
}

// A row, and for one with actions the menu a right click or key opens beside it.
export function Row<M, R>(
	h: Html.H<M>,
	options: RowOptions<View.Input<M, R>>,
	hue: string,
	status: (h: Html.H<M>, options: StatusOptions) => View.Input<M>
) {
	const element = Option.match(Option.fromUndefinedOr(options.select), {
		onNone: () => h.div,
		onSome: select => select(Button(h), 'click', options.item.id)
	})
	const indent = options.depth !== undefined && {
		paddingInlineStart: `${styles.row.paddingInline + options.depth * ROW_DEPTH_STEP}px`
	}
	const title = {
		...webStyle(styles.title),
		color: Boolean.match(options.muted === true, {
			onFalse: Function.constant(colors.ink),
			onTrue: Function.constant(styles.line.color)
		})
	}
	const line = {
		...webStyle(styles.line),
		fontFamily: Boolean.match(options.mono === true, {
			onFalse: Function.constUndefined,
			onTrue: Function.constant(MONO)
		})
	}
	return RowModel(h, {
		key: options.item.id,
		props: options.item,
		view: row => {
			const target = Boolean.match(options.actions === undefined || options.select === undefined, {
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
				.attr('data-motion-key', options.motionKey)
				.class('design-row')
				.style({
					...webStyle(styles.row),
					'--design-row-hue': hue,
					backgroundColor: 'var(--design-row-background)',
					border: '0',
					boxSizing: 'border-box',
					cursor: options.select !== undefined && 'pointer',
					fontFamily: FONT,
					...indent,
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
						.class('design-row-body')
						.style(webStyle(styles.rowBody))
						.children(
							h.span.style(webStyle(styles.lead)).children(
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
													h.span.class('design-row-text').style(webStyle(styles.overline)).children(row.overline.text)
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
											options.status === undefined &&
											h.span.style({...webStyle(styles.dot), backgroundColor: colors[row.status]}),
										h.span.class('design-row-text').style(title).children(row.title)
									),
								row.line !== '' &&
									h.span
										.class('design-row-text')
										.style({
											...line,
											color: Boolean.match(row.status === 'error', {
												onFalse: Function.constant(styles.line.color),
												onTrue: Function.constant(colors.error)
											})
										})
										.children(row.line),
								options.status !== undefined && status(h, options.status),
								row.summary !== undefined &&
									h.span
										.style({...webStyle(styles.summary), overflowWrap: 'anywhere', whiteSpace: 'pre-line'})
										.children(row.summary)
							),
							(options.trailing !== undefined || row.trailing !== undefined) &&
								h.span
									.class('design-row-trailing')
									.children(
										options.trailing ?? h.span.style({...webStyle(styles.figure), ...FIGURES}).children(row.trailing)
									),
							options.chevron === true && options.select !== undefined && Icon(h, 'chevron.right', 14)
						)
				)
			if (options.actions === undefined) return drawn
			return rowMenu(h, row, options.actions, drawn)
		}
	})
}
