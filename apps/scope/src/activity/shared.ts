import {Option, Record, Schema, String} from 'effect'

import {APP_TITLES} from '@deslop/components/apps'
import {appMarks} from '@deslop/components/marks'
import type {SymbolName} from '@deslop/components/model'
import {sections, STATE_SYMBOLS} from '@deslop/components/sections'
import type {Section as SectionOptions} from '@deslop/components/sections'
import type {Tone} from '@deslop/components/tokens'

import type {OperationState} from '#telemetry/contract.ts'

// Accessible labels, icons and tones for every health state across web and iPhone.
export const STATE_INFO = {
	failing: {label: 'Failing', symbol: 'xmark.octagon', tone: 'error'},
	healthy: {label: 'Healthy', symbol: STATE_SYMBOLS.ok, tone: 'healthy'},
	partial: {label: 'Partial failure', symbol: 'exclamationmark.circle', tone: 'warning'},
	recovered: {label: 'Recovered', symbol: 'arrow.clockwise', tone: 'warning'},
	slow: {label: 'Slower than usual', symbol: 'clock', tone: 'warning'}
} as const satisfies Record<OperationState, {readonly label: string; readonly symbol: SymbolName; readonly tone: Tone}>

export function sourceMark(app: string) {
	return Option.getOrUndefined(
		Record.get<string, string>(appMarks, String.replace(app, /-(?:server|web|iphone)$/u, ''))
	)
}

// An app's name as its own title writes it, such as OPM.
export function appTitle(app: string) {
	return Option.getOrUndefined(Record.get<string, string>(APP_TITLES, app)) ?? String.capitalize(app)
}

export type Section = typeof Section.Type
export const Section = Schema.Literal('overview')
export const SECTIONS = sections([
	{id: 'overview', key: 'o', label: 'Scope', symbol: 'waveform.path.ecg'}
] as const satisfies readonly SectionOptions<Section>[])
