import {Array, Function, Option, pipe} from 'effect'

import type {Html} from 'effect/ui/html'

import type {Press} from '@deslop/components/model'
import {systemColor, systemTextColor} from '@deslop/components/system-colors'
import {BoardCell, BoardCells, BoardNote, BoardPage, BoardPanel} from '@deslop/components/web/board'
import {Notice} from '@deslop/components/web/controls'
import {HardHeader} from '@deslop/components/web/header'
import {BoardState, MirrorChart} from '@deslop/components/web/mirror'
import {PersonBand} from '@deslop/components/web/person'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import {TIME_FRAME_LABELS} from '@deslop/runtime/shared/time'

import {
	DENIED_COLOR,
	RANGES,
	barsOf,
	bucketOf,
	figureOf,
	indexOf,
	momentAt,
	momentLabel,
	shareLabel,
	ticksOf,
	totalOf
} from './screen.ts'
import type {HomeScreen} from './screen.ts'

import {marks} from '#identity/shared.ts'
import {SessionTile} from '#sessions/web.ts'

const NONE = [
	{label: 'Requests', value: '—'},
	{label: 'Denied', value: '—'},
	{label: 'Share', value: '—'}
]

const NO_REQUESTS = {allowed: 0, denied: 0}

function colorOf(index: number) {
	return `light-dark(${systemColor('light', index)}, ${systemColor('dark', index)})`
}

// Where the home leads: the header's logo opens every person and session.
function Header<M>(h: Html.H<M>, screen: HomeScreen, shown: readonly {label: string; value: string}[]) {
	return HardHeader(h, {
		figures: shown,
		leading: screen.toolbar
			.choose(h.button.attr('type', 'button'), 'click', Function.constant(Option.some('list')))
			.attr('aria-label', 'People and sessions')
			.children(h.img.attrs({alt: '', 'data-pixel': '', src: marks.auth}), h.span.children('Auth')),
		range: {
			choose: screen.toolbar.choose,
			items: Array.map(RANGES, range => ({checked: range === screen.home.range, id: range, label: range})),
			label: 'Range'
		},
		toolbar: screen.toolbar
	})
}

// Requests over time across the person's sessions, and one row per session under it: what the iPhone's home draws, in one page.
export function AuthHome<M>(h: Html.H<M>, screen: HomeScreen) {
	const home = screen.home
	const notices = Array.map(home.notices, notice =>
		Notice(
			h,
			notice.text,
			Option.map(notice.retry, target => ((el, event) => screen.reload(el, event, target)) satisfies Press)
		)
	)
	return Option.match(home.board, {
		onNone: () =>
			BoardPage(h, Header(h, screen, NONE), [
				home.loading &&
					Array.isReadonlyArrayEmpty(notices) &&
					h.progress.key('loading').attr('aria-label', 'Loading requests'),
				...notices
			]),
		onSome: board => {
			const chart = barsOf(board, colorOf, colorOf(DENIED_COLOR))
			const ticks = ticksOf(board, home.range)
			const bucket = bucketOf(home.range)
			return BoardState(h, {
				props: {first: board.first, range: home.range},
				view: state => {
					const index = pipe(
						Option.fromUndefinedOr(state.slot),
						Option.flatMap(slot => indexOf(board, slot)),
						Option.getOrElse(() => board.peak)
					)
					const moment = momentAt(board, index)
					const shown = home.requested
						? [
								{label: 'Requests', value: figureOf(totalOf(moment))},
								{label: 'Denied', value: figureOf(moment.denied)},
								{label: 'Share', value: shareLabel(moment)}
							]
						: NONE
					return BoardPage(h, Header(h, screen, shown), [
						Option.match(home.profile, {
							onNone: Function.constUndefined,
							onSome: profile =>
								PersonBand(h, {
									initial: profile.initial,
									line: profile.line,
									name: profile.name,
									...Option.match(profile.url, {onNone: () => ({}), onSome: url => ({url})})
								})
						}),
						...notices,
						BoardPanel(
							h,
							'requests',
							MirrorChart(h, {
								down: chart.all.down,
								height: 'clamp(200px, 30dvh, 520px)',
								label: `Allowed and denied requests per ${bucket.words}, last ${home.range}`,
								moment: {
									index,
									text: `${momentLabel(board, home.range, index)}, per ${bucket.words}: ${pipe(
										shown,
										Array.map(figure => `${figure.label} ${figure.value}`),
										Array.join(', ')
									)}`
								},
								scale: {
									down: {name: `Denied / ${bucket.short}`, scale: compactCountFormat.format(chart.all.downScale)},
									up: {name: `Allowed / ${bucket.short}`, scale: compactCountFormat.format(chart.all.upScale)}
								},
								slots: board.slots,
								ticks,
								up: chart.all.up,
								watch: state.watch
							})
						),
						!home.requested && h.progress.key('requests-loading').attr('aria-label', 'Loading requests'),
						home.empty && BoardNote(h, 'empty', `No requests in the ${TIME_FRAME_LABELS[home.range]}`),
						Array.isReadonlyArrayEmpty(board.rows) && BoardNote(h, 'sessions', 'No browser sessions'),
						BoardCells(
							h,
							Array.map(board.rows, row => {
								const color = colorOf(row.color)
								const count = row.counts[index] ?? NO_REQUESTS
								return BoardCell(h, {
									chart: MirrorChart(h, {
										down: chart.rows[row.id]?.down ?? [],
										height: '48px',
										label: `${row.device} ${row.address} requests`,
										slots: board.slots,
										ticks: [],
										up: chart.rows[row.id]?.up ?? [],
										watch: state.watch
									}),
									figures: [
										h.b
											.key('requests')
											.style({
												'--tint': `light-dark(${systemTextColor('light', row.color)}, ${systemTextColor('dark', row.color)})`
											})
											.children(home.requested ? countFormat.format(totalOf(count)) : '—'),
										h.span.key('seen').children(Option.getOrElse(row.seen, Function.constant('—')))
									],
									key: row.id,
									name: h.span
										.attr('title', `${row.device} · ${row.address}`)
										.children(`${row.device} · ${row.address}`),
									tile: SessionTile(h, row, color)
								})
							})
						)
					])
				}
			})
		}
	})
}
