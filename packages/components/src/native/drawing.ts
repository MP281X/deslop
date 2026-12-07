import {palettes} from '#src/shared/styles.ts'
import type {Hue, Scheme} from '#src/shared/styles.ts'

// The one tint a chart's bars carry: its app's, never a series' own. Each app draws one screen at a time, and `nativeComponents` sets this on every render of it.
export const chartInk: {current: string} = {current: palettes.dark.accent.auth}

export function drawAs(hue: Hue, scheme: Scheme) {
	chartInk.current = palettes[scheme].accent[hue]
}
