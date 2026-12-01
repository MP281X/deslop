import {Boolean} from 'effect'

declare const process: {readonly env: {readonly EXPO_PUBLIC_OPM_DEVELOPMENT?: string}}

// Expo reads the development variant when it generates the iPhone app.
export const development = process.env.EXPO_PUBLIC_OPM_DEVELOPMENT === '1'

// The link scheme a bundle's Live Activity opens.
export function schemeOf(bundle: string) {
	if (bundle === 'xyz.mp281x.opm') return 'opm'
	return 'opm-dev'
}

export const variant = Boolean.match(development, {
	onFalse: () => ({bundle: 'xyz.mp281x.opm', scheme: 'opm'}) as const,
	onTrue: () => ({bundle: 'xyz.mp281x.opm.dev', scheme: 'opm-dev'}) as const
})
