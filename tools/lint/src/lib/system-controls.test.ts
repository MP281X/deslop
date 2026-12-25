import {assert, it} from '@effect/vitest'

import {Array, String} from 'effect'

import {
	LOOSE_STYLE_MESSAGE,
	SYMBOL_ONLY_MESSAGE,
	swiftCorner,
	swiftMotion,
	swiftScenePhase,
	swiftSymbolOnly
} from '#lib/system-controls.ts'

function linesOf(text: string, message: string) {
	return Array.flatMap(swiftSymbolOnly('View.swift', text), finding =>
		String.endsWith(finding, message) ? [String.split(finding, ':')[1]] : []
	)
}

it('refuses a Swift control that draws an action symbol alone', () => {
	const rejected = [
		'Button("Runs", systemImage: "list.bullet") { open() }',
		'  .labelStyle(.iconOnly)',
		'Button(action: refresh) {',
		'  Image(systemName: "arrow.clockwise").accessibilityLabel(Text("Refresh"))',
		'}',
		'Menu {',
		'  Button("Newest", systemImage: "arrow.down") { sort() }',
		'} label: {',
		'  Label("Sort", systemImage: "arrow.up.arrow.down").labelStyle(.iconOnly)',
		'}',
		'Button { close() } label: { Image(systemName: symbol) }',
		'HStack { Button("Share", systemImage: "square.and.arrow.up") { share() } }.labelStyle(.iconOnly)'
	]
	assert.deepStrictEqual(linesOf(Array.join(rejected, '\n'), SYMBOL_ONLY_MESSAGE), ['1', '3', '6', '11'])
	assert.deepStrictEqual(linesOf(Array.join(rejected, '\n'), LOOSE_STYLE_MESSAGE), ['12'])
})

it('accepts a Swift control with its word, or a standard system control drawn as its symbol', () => {
	const accepted = [
		'Button("Back to rules", systemImage: "chevron.backward") { back() }.labelStyle(.iconOnly)',
		'Button(action: lowerKeyboard) { Image(systemName: "keyboard.chevron.compact.down") }',
		'Button("Close", systemImage: "xmark", action: close)',
		'  .labelStyle(.iconOnly) // a comment naming Image(systemName: "list.bullet")',
		'Button("Delete", systemImage: "trash", role: .destructive) { remove() }.labelStyle(.iconOnly)',
		'Button(action: allow) { Image(systemName: "checkmark") }',
		'Button { open() } label: { HStack { Image(systemName: "arrow.up.right"); Text("Open") } }',
		'Button("Retry", systemImage: "arrow.clockwise") { retry() }',
		'Menu { Button("Newest") { sort() } } label: { Image(uiImage: picture) }',
		'let title = "Image(systemName: \\"list.bullet\\") \\(count > 1 ? "items" : "item")"',
		'Label("Seat", systemImage: "chair").labelStyle(.iconOnly)'
	]
	assert.deepStrictEqual(swiftSymbolOnly('View.swift', Array.join(accepted, '\n')), [])
})

it('refuses a Swift view that waits for the scene phase', () => {
	assert.lengthOf(swiftScenePhase('View.swift', '\n  @Environment(\\.scenePhase) private var phase\n'), 1)
	assert.deepStrictEqual(swiftScenePhase('View.swift', '// The phase of the scene'), [])
})

it('refuses a Swift view that moves with a curve of its own', () => {
	const own =
		'withAnimation(.spring(duration: 0.55)) { open() }\n.animation(Motion.press, value: pressed)\n.animation(.smooth, value: open)\nwithAnimation { open() }\n// .easeOut(duration: 1)'
	assert.lengthOf(swiftMotion('ios/View.swift', own), 3)
	assert.deepStrictEqual(swiftMotion('ios/Motion.swift', own), [])
})

it('takes every corner from the one file of shapes', () => {
	const own =
		'.clipShape(.rect(cornerRadius: open ? 32 : 20))\n.clipShape(.tile) // cornerRadius: 20\nPath(roundedRect: rect, cornerRadius: radius)\nlayer.cornerRadius = 12\n.rect(topLeadingRadius: 8)'
	assert.lengthOf(swiftCorner('ios/View.swift', own), 3)
	assert.deepStrictEqual(swiftCorner('ios/Shape.swift', own), [])
})
