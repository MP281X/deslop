import {bundleIds} from '@deslop/runtime/shared/bundle-id'

declare const process: {readonly env: {readonly EXPO_PUBLIC_OPM_DEVELOPMENT?: string}}

// Expo reads the development variant when it generates the iPhone app.
export const development = process.env.EXPO_PUBLIC_OPM_DEVELOPMENT === '1'

export const variant = development
	? ({bundle: bundleIds('opm').dev, scheme: 'opm-dev'} as const)
	: ({bundle: bundleIds('opm').release, scheme: 'opm'} as const)
