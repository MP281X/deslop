import {Array, Effect, Option, String, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {Menu} from './controls.ts'
import {FIGURES, FONT, Icon, MONO, webStyle} from './style.ts'

import {overlineLogoSize} from '#src/shared/components.ts'
import type {RowOptions, StatusOptions} from '#src/shared/model.ts'
import {ROW_DEPTH_STEP} from '#src/shared/model.ts'
import {RowModel} from '#src/shared/row.ts'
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
export function RowLink<M>(h: Html.H<M>, href: Option.Option<string>) {
	return h.a.attr('href', Option.getOrUndefined(href)).onMount(OpenRowLink({}))
}

// A selectable row with a chevron ends in it, pointing down where the row discloses in place.
function rowChevron<M, R>(h: Html.H<M>, options: RowOptions<View.Input<M, R>>) {
	if (options.chevron === undefined || options.chevron === false || options.select === undefined) return false
	return Icon(h, options.chevron === 'down' ? 'chevron.down' : 'chevron.right', 14)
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
			options.href === undefined
				? select(Button(h), 'click', options.item.id)
				: select(RowLink(h, Option.some(options.href)), ROW_OPEN, options.item.id)
	})
	const indent = options.depth !== undefined && {
		paddingInlineStart: `${workbenchStyles.row.paddingInline + options.depth * ROW_DEPTH_STEP}px`
	}
	const title = {
		...webStyle(workbenchStyles.title),
		color: options.muted === true ? workbenchStyles.line.color : colors.ink
	}
	const line = {...webStyle(workbenchStyles.line), fontFamily: options.mono === true ? MONO : undefined}
	const description = pipe(
		[Option.map(options.item.overline, overline => overline.text), options.item.summary],
		Array.getSomes,
		Array.join(' · ')
	)
	const date = pipe(
		options.item.overline,
		Option.flatMap(overline => overline.time),
		Option.map(time => h.time.class('design-row-date').children(time)),
		Option.getOrUndefined
	)
	const mark =
		options.status !== undefined &&
		!(options.status.tone === 'success' && options.status.presentation === 'led') &&
		status(h, options.status)
	const describe = description !== '' && h.span.class('design-row-text design-row-description').children(description)
	const current = options.active ? 'true' : undefined
	const interactive = options.select === undefined ? undefined : ''
	const cursor = options.select !== undefined && 'pointer'
	const dot = pipe(
		options.item.problem,
		Option.filter(() => options.status === undefined),
		Option.map(problem => h.span.style({...webStyle(workbenchStyles.dot), backgroundColor: colors[problem.status]})),
		Option.getOrUndefined
	)
	return RowModel(h, {
		key: options.item.id,
		props: options.item,
		view: row => {
			const drawn = (
				options.actions === undefined || options.select === undefined || options.href !== undefined
					? element
					: row.contextMenu(row.contextKey(element, 'keydown'), 'contextmenu')
			)
				.attr('aria-current', current)
				.attr('data-interactive', interactive)
				.attr('data-menu-open', row.menuOpen ? '' : undefined)
				.attr('data-menu-keyed', row.menuOpen && Option.isNone(row.menuX) ? '' : undefined)
				.attr('data-motion-key', options.motionKey)
				.class('design-row')
				.style({
					...webStyle(workbenchStyles.row),
					'--design-row-hue': hue,
					backgroundColor: 'var(--design-row-background)',
					border: '0',
					boxSizing: 'border-box',
					cursor,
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
					options.logo !== undefined &&
						h.img
							.class('design-source-mark')
							.attrs({alt: '', src: options.logo})
							.style({height: `${overlineLogoSize}px`, width: `${overlineLogoSize}px`}),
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
												color: Option.contains(row.status, 'error')
													? colors.error
													: colors[options.lineTone ?? 'secondary']
											})
											.children(row.line),
									mark,
									describe
								),
							(options.trailing !== undefined || Option.isSome(row.trailing)) &&
								h.span
									.class('design-row-trailing')
									.children(
										options.trailing ??
											h.span
												.style({...webStyle(workbenchStyles.figure), ...FIGURES})
												.children(Option.getOrUndefined(row.trailing))
									),
							date,
							rowChevron(h, options)
						)
				)
			if (options.actions === undefined) return drawn

			const label = options.actions.label ?? row.title
			return h.div.class('design-action-row').children(
				Option.getOrUndefined(
					Option.map(Option.all({x: row.menuX, y: row.menuY}), point =>
						h.span
							.attr('aria-hidden', 'true')
							.class('design-menu-point')
							.style({left: `${point.x}px`, top: `${point.y}px`})
					)
				),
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
