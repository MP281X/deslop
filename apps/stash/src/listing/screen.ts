import {Array, Boolean, DateTime, Function, pipe} from 'effect'

import type {StackedOptions} from '@deslop/components/chart'
import {colors} from '@deslop/components/styles'
import {countOf, dayOf} from '@deslop/runtime/shared/format'

import type {NoteItem} from '#notes/contract.ts'
import {Kind} from '#notes/contract.ts'
import {kindOf, kinds, rowOf, savedDays} from '#notes/shared.ts'

const sourceColors = {
	file: colors.accent.deploy,
	note: colors.secondary,
	tiktok: colors.accent.scope,
	web: colors.accent.stash,
	x: colors.ink,
	youtube: colors.error
} satisfies Record<Kind, string>

function saves(total: number) {
	if (total === 1) return '1 save'
	return `${countOf(total)} saves`
}

export function queueDates(notes: readonly NoteItem[], now: DateTime.Utc, pending: boolean, pointKey: string) {
	const local = DateTime.setZone(now, DateTime.zoneMakeLocal())
	const today = DateTime.formatIsoDate(local)
	const days = savedDays(notes, local.zone)
	const groups = Array.flatMap(days, day => {
		const rows = Array.map(day.notes, note => rowOf(note, now, pending))
		const date = dayOf(day.date, local)
		if (day.key !== today) return [{key: day.key, rows, title: date}]
		return pipe(
			rows,
			Array.groupWith((left, right) => left.item.overline.time === right.item.overline.time),
			Array.map(entries => {
				const age = Array.headNonEmpty(entries).item.overline.time
				if (age === date) return {key: day.key, rows: entries, title: date}
				return {
					key: `${day.key}/${age}`,
					rows: entries,
					title: Boolean.match(age === 'now', {onFalse: () => `${age} ago`, onTrue: Function.constant('Now')})
				}
			})
		)
	})

	return {
		chart: Array.match(Array.reverse(Array.take(days, 8)), {
			onEmpty: Function.constUndefined,
			onNonEmpty: shown => {
				const counts = Array.map(shown, day => ({day, sources: Array.map(day.notes, kindOf)}))
				const sources = Array.filter(Kind.literals, kind =>
					Array.some(counts, bin => Array.contains(bin.sources, kind))
				)
				const first = dayOf(Array.headNonEmpty(shown).date, local)
				const last = dayOf(Array.lastNonEmpty(shown).date, local)
				const span = Boolean.match(first === last, {onFalse: () => `${first} – ${last}`, onTrue: () => first})
				return {
					bins: Array.map(counts, bin => ({
						at: DateTime.toEpochMillis(bin.day.date),
						label: dayOf(bin.day.date, bin.day.date),
						title: `${dayOf(bin.day.date, local)} · ${saves(bin.sources.length)}`,
						values: Array.map(sources, kind => Array.countBy(bin.sources, found => found === kind))
					})),
					label: 'Saves by date and source',
					pointKey,
					series: Array.map(sources, kind => ({color: sourceColors[kind], label: kinds[kind]})),
					summary: Boolean.match(days.length > shown.length, {onFalse: () => span, onTrue: () => `Recent: ${span}`}),
					title: saves(notes.length)
				} satisfies StackedOptions
			}
		}),
		groups
	}
}
