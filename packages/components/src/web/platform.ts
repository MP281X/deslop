import {String} from 'effect'

// Apple devices write the command key as ⌘; Linux and Windows press Ctrl for the same chords.
export const APPLE = String.includes(navigator.platform, 'Mac') || String.startsWith(navigator.platform, 'iP')

// A key as this platform writes it, so ⌘K reads Ctrl K off Apple.
export function keyLabel(key: string) {
	return APPLE ? key : String.trim(String.replaceAll(key, /⌘\s*/gu, 'Ctrl '))
}

// The modifier as `aria-keyshortcuts` names it on this platform.
export const MOD_KEY = APPLE ? 'Meta' : 'Control'
