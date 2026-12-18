import {Array, Option, Schema, Struct, pipe} from 'effect'

import type {SymbolName} from '#src/shared/model.ts'

// One of an app's sections, declared once in its `SECTIONS`: the web's sidebar, the iPhone's section menu, the G jump and the section's empty states all read it, so one place names it, draws it and reaches it.
export type Section<Id extends string = string> = {
	readonly id: Id
	// The letter after G that jumps to it on the web, such as `m` for Machine; unique within the app.
	readonly key: string
	readonly label: string
	readonly symbol: SymbolName
}

// What a section says about itself while the app runs: its one live line, such as `20 running · 1 restarting`, under its label in the iPhone's menu, and its figure, such as `21` or `3 %`, after its label in the web's sidebar.
export type SectionLine = {readonly figure: Option.Option<string>; readonly summary: Option.Option<string>}

// The symbol a pane's own state draws where no section names it, the same on the web and the iPhone: a search that found nothing, a link to something gone, a read that needs the network, a read that failed, all well. Any other empty state draws its section's symbol.
export const STATE_SYMBOLS = {
	failed: 'exclamationmark.triangle',
	missing: 'questionmark.folder',
	offline: 'wifi.slash',
	ok: 'checkmark.circle',
	search: 'magnifyingglass'
} as const satisfies Record<string, SymbolName>

export const NO_LINE: SectionLine = {figure: Option.none(), summary: Option.none()}

export type Keys = typeof Keys.Type
// G-jump letters are single lowercase letters, never two sections on one.
export const Keys = Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z]$/u))).check(Schema.isUnique())
export type Ids = typeof Ids.Type
export const Ids = Schema.Array(Schema.NonEmptyString).check(Schema.isUnique())

// An app's sections, checked as the module loads: at least one, unique ids and unique jump letters. An app with one section still declares it, so its menu and sidebar stand where every other app's do.
export function sections<const S extends Array.NonEmptyReadonlyArray<Section>>(list: S): S {
	Ids.make(Array.map(list, Struct.get('id')))
	Keys.make(Array.map(list, Struct.get('key')))
	return list
}

// The section `id` names among `list`.
export function sectionOf<L extends Array.NonEmptyReadonlyArray<Section>>(list: L, id: L[number]['id']) {
	return pipe(
		list,
		Array.findFirst(section => section.id === id),
		Option.getOrElse(() => list[0])
	)
}
