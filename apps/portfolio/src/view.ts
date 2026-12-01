import {Boolean} from 'effect'

import {PortfolioRoute} from '#app'

// The public profile is the start screen; the printable CV does not mount presence.
export function portfolioView<A>(route: PortfolioRoute, draw: {cv: () => A; profile: () => A}) {
	return Boolean.match(PortfolioRoute.isAnyOf(['Cv'])(route), {onFalse: draw.profile, onTrue: draw.cv})
}
