import {bundleIds} from '@deslop/runtime/shared/bundle-id'

// The link scheme a bundle's Live Activity opens: the Simulator build's is its own.
export function schemeOf(bundle: string) {
	if (bundle === bundleIds('trips').dev) return 'trips-dev'
	return 'trips'
}
