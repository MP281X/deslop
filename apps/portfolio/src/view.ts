import {PortfolioRoute} from '#app'

// The public profile is the start screen; the printable CV does not mount presence.
export function portfolioView<A>(route: PortfolioRoute, draw: {cv: () => A; profile: () => A}) {
	return PortfolioRoute.isAnyOf(['Cv'])(route) ? draw.cv() : draw.profile()
}
