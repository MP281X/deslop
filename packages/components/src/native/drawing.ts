import {palettes} from '#src/shared/styles.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

// The tints a chart's bars carry: its app's for the upward half and the scheme's error colour for the downward half. Each app draws one screen at a time, and `nativeComponents` sets these on every render of it.
export const chartInk: {current: string; error: string} = {
	current: palettes.dark.accent.auth,
	error: palettes.dark.error
}

export function drawAs(hue: Hue, scheme: Scheme) {
	chartInk.current = palettes[scheme].accent[hue]
	chartInk.error = palettes[scheme].error
}
