import {bundleIds} from '@deslop/runtime/shared/bundle-id'

declare const process: {readonly env: {readonly EXPO_PUBLIC_OPM_DEVELOPMENT?: string}}

// Expo reads the development variant when it generates the iPhone app.
export const development = process.env.EXPO_PUBLIC_OPM_DEVELOPMENT === '1'

// The link scheme a bundle's Live Activity opens: the development variant runs on the Simulator, which adds `.dev` to its bundle id.
export function schemeOf(bundle: string) {
	if (bundle === bundleIds('opm').devDev) return 'opm-dev'
	return 'opm'
}

export const variant = development
	? ({bundle: bundleIds('opm').dev, scheme: 'opm-dev'} as const)
	: ({bundle: bundleIds('opm').release, scheme: 'opm'} as const)
