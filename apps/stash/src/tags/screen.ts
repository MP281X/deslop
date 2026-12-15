import {Option, Schema, pipe} from 'effect'

import type {SymbolName} from '@deslop/components/model'
import type {Tone} from '@deslop/components/tokens'

import {TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'

// Each mark's tone, shared by the web and the iPhone so a tag reads as the same colour on both, and the web's nearest glyph where its set lacks the symbol. Tones group kin topics: blue for software and machines, violet for AI and words, teal for interface craft, green for growth and habits, orange for making by hand.
const TAG_MARKS = {
	'book.closed': {tone: 'scheduled', web: 'book.closed.fill'},
	'brain.head.profile': {tone: 'new', web: 'magnifyingglass'},
	'bubble.left.and.bubble.right': {tone: 'new', web: 'ellipsis'},
	'chart.line.uptrend.xyaxis': {tone: 'healthy', web: 'waveform.path.ecg'},
	checklist: {tone: 'healthy', web: 'list.bullet'},
	cpu: {tone: 'progress', web: 'cpu'},
	cube: {tone: 'progress', web: 'cube'},
	desktopcomputer: {tone: 'progress', web: 'desktopcomputer'},
	film: {tone: 'warning', web: 'play'},
	gamecontroller: {tone: 'healthy', web: 'app'},
	'gearshape.2': {tone: 'progress', web: 'server.rack'},
	globe: {tone: 'progress', web: 'globe'},
	graduationcap: {tone: 'scheduled', web: 'book.closed.fill'},
	hammer: {tone: 'warning', web: 'bolt'},
	lightbulb: {tone: 'warning', web: 'bolt'},
	link: {tone: 'progress', web: 'link'},
	'music.note': {tone: 'new', web: 'play'},
	'paintbrush.pointed': {tone: 'warning', web: 'photo'},
	paintpalette: {tone: 'warning', web: 'photo'},
	'pencil.and.ruler': {tone: 'scheduled', web: 'rectangle.on.rectangle'},
	photo: {tone: 'warning', web: 'photo'},
	'puzzlepiece.extension': {tone: 'warning', web: 'cube'},
	shippingbox: {tone: 'warning', web: 'cube'},
	sparkles: {tone: 'new', web: 'bolt'},
	'square.grid.2x2': {tone: 'scheduled', web: 'square.grid.2x2'},
	steeringwheel: {tone: 'scheduled', web: 'point.topleft.down.to.point.bottomright.curvepath'},
	swift: {tone: 'warning', web: 'terminal'},
	tag: {tone: 'inactive', web: 'tag'},
	terminal: {tone: 'progress', web: 'terminal'},
	'text.bubble': {tone: 'new', web: 'ellipsis'},
	textformat: {tone: 'scheduled', web: 'doc.text'},
	theatermasks: {tone: 'new', web: 'photo'},
	'wand.and.stars': {tone: 'new', web: 'bolt'},
	'wrench.and.screwdriver': {tone: 'warning', web: 'cube'}
} as const satisfies Record<TagSymbol, {readonly tone: Tone; readonly web: SymbolName}>

// A tag's mark: the symbol stored for it when the app draws it, else the topic its name says, with its tone and the web's glyph.
export function tagMarkOf(tag: TagName, stored: Option.Option<string>) {
	const symbol = pipe(
		stored,
		Option.filter(Schema.is(TagSymbol)),
		Option.getOrElse(() => tagSymbolOf(tag))
	)
	return {symbol, ...TAG_MARKS[symbol]}
}
