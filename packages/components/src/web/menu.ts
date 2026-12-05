import {Array, Boolean, Effect, Function, Option, Predicate, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {FIGURES, FONT, Icon, MONO, Menu, optionalChild, webStyle} from './design.ts'

import {overlineLogoSize} from '#src/shared/components.ts'
import type {RowOptions, StatusOptions} from '#src/shared/model.ts'
import {ROW_DEPTH_STEP, RowModel} from '#src/shared/model.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

export const ROW_OPEN = 'design-open'

// A link row opens in place on a plain click, through its select; a modified or middle click and the browser's own menu keep the link's.
const OpenRowLink = Mount.make('OpenDesignRowLink', {}, (link: HTMLElement) =>
	Effect.as(
		Effect.acquireUseRelease(
			Effect.sync(() => {
				function open(event: MouseEvent) {
					if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
					event.preventDefault()
					link.dispatchEvent(new CustomEvent(ROW_OPEN))
				}
				link.addEventListener('click', open)
				return () => link.removeEventListener('click', open)
			}),
			() => Effect.never,
			cleanup => Effect.sync(cleanup)
		),
		Component.noop
	)
)

// A link that opens its place through a select on a plain click.
export function RowLink<M>(h: Html.H<M>, href?: string) {
	return h.a.attr('href', href).onMount(OpenRowLink({}))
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
		onSome: select =>
			Boolean.match(options.href === undefined, {
				onFalse: () => select(RowLink(h, options.href), ROW_OPEN, options.item.id),
				onTrue: () => select(Button(h), 'click', options.item.id)
			})
	})
	const indent = options.depth !== undefined && {
		paddingInlineStart: `${workbenchStyles.row.paddingInline + options.depth * ROW_DEPTH_STEP}px`
	}
	const title = {
		...webStyle(workbenchStyles.title),
		color: Boolean.match(options.muted === true, {
			onFalse: Function.constant(colors.ink),
			onTrue: Function.constant(workbenchStyles.line.color)
		})
	}
	const line = {
		...webStyle(workbenchStyles.line),
		fontFamily: Boolean.match(options.mono === true, {
			onFalse: Function.constUndefined,
			onTrue: Function.constant(MONO)
		})
	}
	const description = pipe(
		[options.item.overline?.text, options.item.summary],
		Array.filter(Predicate.isNotUndefined),
		Array.join(' · ')
	)
	const date = optionalChild(options.item.overline?.time, time => h.time.class('design-row-date').children(time))
	const mark = optionalChild(options.status, value => {
		if (value.tone === 'success' && value.presentation === 'led') return undefined
		return status(h, value)
	})
	const dot = optionalChild(
		options.item.problem,
		problem =>
			options.status === undefined &&
			h.span.style({...webStyle(workbenchStyles.dot), backgroundColor: colors[problem.status]})
	)
	return RowModel(h, {
		key: options.item.id,
		props: options.item,
		view: row => {
			const drawn = Boolean.match(
				options.actions === undefined || options.select === undefined || options.href !== undefined,
				{onFalse: () => row.contextMenu(row.contextKey(element, 'keydown'), 'contextmenu'), onTrue: () => element}
			)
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
					...webStyle(workbenchStyles.row),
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
					optionalChild(options.logo, logo =>
						h.img
							.class('design-source-mark')
							.attrs({alt: '', src: logo})
							.style({height: `${overlineLogoSize}px`, width: `${overlineLogoSize}px`})
					),
					// The hairline is clear beside a selected row.
					h.span
						.class('design-row-body')
						.style(webStyle(workbenchStyles.rowBody))
						.children(
							h.span
								.class('design-row-lead')
								.style(webStyle(workbenchStyles.lead))
								.children(
									h.span
										.style(webStyle(workbenchStyles.titleLine))
										.children(dot, h.span.class('design-row-text design-row-title').style(title).children(row.title)),
									row.line !== '' &&
										h.span
											.class(
												'design-row-text',
												hue === colors.accent.deploy &&
													Option.isSome(String.match(row.line, /^:\d+$/u)) &&
													'design-port'
											)
											.style({
												...line,
												color: Boolean.match(row.status === 'error', {
													onFalse: () => colors[options.lineTone ?? 'secondary'],
													onTrue: Function.constant(colors.error)
												})
											})
											.children(row.line),
									mark,
									description !== '' && h.span.class('design-row-text design-row-description').children(description)
								),
							(options.trailing !== undefined || row.trailing !== undefined) &&
								h.span
									.class('design-row-trailing')
									.children(
										options.trailing ??
											h.span.style({...webStyle(workbenchStyles.figure), ...FIGURES}).children(row.trailing)
									),
							date,
							options.chevron !== undefined &&
								options.chevron !== false &&
								options.select !== undefined &&
								Icon(
									h,
									Boolean.match(options.chevron === 'down', {
										onFalse: Function.constant('chevron.right'),
										onTrue: Function.constant('chevron.down')
									}),
									14
								)
						)
				)
			if (options.actions === undefined) return drawn

			const label = options.actions.label ?? row.title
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
					.class('design-row-menu-trigger')
					.attrs({'aria-expanded': `${row.menuOpen}`, 'aria-label': `Actions for ${label}`})
					.children(Icon(h, 'ellipsis', 16)),
				row.toggleMenu(
					Menu(h, {choose: options.actions.choose, items: options.actions.items, label})
						.class('design-menu design-context-menu')
						.popover('auto', row.menuOpen),
					'toggle'
				)
			)
		}
	})
}
