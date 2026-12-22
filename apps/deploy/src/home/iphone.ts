import {Array, Option, Predicate, Struct, pipe} from 'effect'

import {text} from '@deslop/components/native/grouped'
import type {ItemMarkOptions} from '@deslop/components/native/mark'
import {Modifier, SECONDARY} from '@deslop/components/native/modifiers'
import type {RowOptions, RowSectionOptions} from '@deslop/components/native/rows'

import type {DeployScreen} from '#app'

import type {AppEntry, Overview} from '#overview/screen.ts'

export function markOf(entry: AppEntry) {
	if (Predicate.isUndefined(entry.cover.mark)) {
		return {kind: 'symbol', symbol: entry.cover.symbol} satisfies ItemMarkOptions
	}
	return {
		kind: 'logo',
		pale: entry.cover.mark.pale,
		source: entry.cover.mark.source,
		symbol: entry.cover.symbol
	} satisfies ItemMarkOptions
}

export function spokenOf(entry: AppEntry) {
	return Array.join([entry.title, ...Option.toArray(entry.line)], ', ')
}

function appRow(entry: AppEntry) {
	return {
		acts: Array.map(entry.app.sites, site => ({id: site.url, label: `Open ${site.label}`, symbol: 'safari' as const})),
		chart: Option.getOrUndefined(
			Option.map(entry.spark, points => ({
				points: Array.map(points, Option.getOrUndefined),
				tone: entry.needs ? entry.tone : undefined
			}))
		),
		id: entry.id,
		label: spokenOf(entry),
		// A calm app is its name and its graph; only what needs the person says why.
		line: entry.needs ? Option.getOrUndefined(entry.line) : undefined,
		lineTone: entry.needs ? entry.tone : undefined,
		lines: 2,
		mark: markOf(entry),
		title: entry.title,
		value: Option.isNone(entry.spark) && !entry.needs ? Option.getOrUndefined(entry.next) : undefined
	} satisfies RowOptions
}

// Every app with its graph: what needs the person leads, whatever it is.
export function appSections(overview: Overview) {
	function rows(shown: Predicate.Predicate<AppEntry>) {
		return pipe(overview.apps, Array.filter(shown), Array.map(appRow))
	}
	function calm(group: AppEntry['group']) {
		return rows(entry => !entry.needs && entry.group === group)
	}
	return [
		{id: 'apps', rows: [...rows(Struct.get('needs')), ...calm('services')]},
		{id: 'jobs', note: 'Next run', rows: calm('jobs'), title: 'Jobs'},
		{id: 'addresses', rows: calm('exposures'), title: 'Addresses'}
	] satisfies readonly RowSectionOptions<never>[]
}

// Where the figures are no longer live, said once above everything they stand for.
export function noticeSection(screen: DeployScreen) {
	return pipe(
		Option.fromUndefinedOr(screen.notice),
		Option.map(words => ({
			bare: true,
			content: text(words, [
				Modifier.cases.font.make({textStyle: Option.some('footnote')}),
				SECONDARY,
				Modifier.cases.padding.make({bottom: Option.some(8), leading: Option.some(12)})
			]).key('notice'),
			id: 'notice'
		})),
		Option.toArray
	)
}
