import {Array, Boolean, Function} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {styles} from '@deslop/components/styles'

import type {AuthUi, Kind} from '#view'

import {entryView} from '#people/view.ts'

// What fills the screen when there is no list to show: one centred column.
const CENTERED = {
	...styles.frame,
	alignItems: 'center',
	flexDirection: 'column',
	gap: 8,
	justifyContent: 'center',
	padding: 20
} as const

export function notFound<H, C, S>(host: H, screen: Kind<'not-found'>, ui: AuthUi<H, C, S>) {
	return problemScreen(host, ui, {back: screen.back, text: 'Page not found'})
}

// Where someone who is not in yet starts: sign in, wait for an admin, or read why they were refused.
export function accessScreen<H, C, S>(host: H, screen: Kind<'access'>, ui: AuthUi<H, C, S>) {
	return ui.layout(host, {
		content: ui.view(host, {style: CENTERED}, [
			...Array.filter(
				[
					screen.state === 'waiting' && ui.line(host, 'Waiting for an admin', 'status'),
					screen.state === 'sign-in' && screen.startingSignIn && ui.line(host, 'Signing in…', 'status'),
					screen.state === 'sign-in' &&
						!screen.startingSignIn &&
						ui.signIn(host, {label: 'Continue with GitHub', press: screen.signIn}),
					screen.error !== undefined && ui.line(host, screen.error, 'alert')
				],
				(child): child is PaneLeaf<C> => child !== false
			),
			...Array.map(screen.entries, entry => entryView(host, ui, entry, screen.reload))
		]),
		// A toolbar with nothing to press takes no room.
		toolbar: Boolean.match(Array.isReadonlyArrayNonEmpty(screen.toolbar.actions), {
			onFalse: Function.constUndefined,
			onTrue: () => screen.toolbar
		})
	})
}

// Native-scale marks; Auth uses the transparent foreground from its app icon.
export const marks = {
	auth: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAAAJ1BMVEUAAABWWWHc3+bIy9a0uMSGipVDTWGyvtmcq8rJ0eVwfZkWFh2HlbJD1p+SAAAAAXRSTlMAQObYZgAAARFJREFUWMPt1ckSwiAMgGHpEln6/s9rIwKh4jTLjDqOuZTL/w3k0svlPz89DsfST9M8zwbCLcsyWwgELETuDUQFtAQC67oWYpqkQgfgSQk4M+CcEgAoGRKrVAC4XjEDgHYZWZ6B/QMgBXJeASQkQMkJkI9MoOZKAHwIoQodgOtkAo3oL8MhwPsRUV5zTiAwINo6zogMPBFknydEAQ4EBXaCBRyI2ocQI/CA0ToxFwBHIud8IKWOKDkbSOkuPIiWi4BUHxKjAdiJqAA8AbwW8J8FvBkg8z5g28zAmOACWdgMwP5fGBJ84AUhAYaEDBgQUuCJ6HoWcCBozux7guT8nhK6nBDavBHqvBCGPBOm/D9fPzdF8SjIr1jVIQAAAABJRU5ErkJggg==',
	github:
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADwAAAA8CAQAAACQ9RH5AAAFiElEQVRYw7WYbWzV1RnAf/d/21LbVdAWaK+AKwpoAlPnJjGYbdEs8YMxSzEaMUaNOElkuBGVJYgfpixbYtRoZBtmWciU+EFj2KIJGj+IQnwJERBssbPWoCg1jImUtvTl54f7wu295760/7vnfrrPc87zO895zv+c55wEVYqQoJ3lXEaKFO3MoZUExxnga77iKAd4j6NMJKr0V7GdAEku4CquZQUX0RTsI0N8xh7e5H2OMFaF40pY6/252/zUM1Yjo/a73V/aYHrI04RGXuFz/rcqZL78z21eZXIaaBEv9s9+OWVoVo75lJdMMW4xsstuJ6aNTct/XDWFuMVGf+fxmNDspG+0uQq0iG0+7VBNsKojPmd7hSkXsdMdjtcMqzrhTpeURYtt7qgpNCuv21ESLTb6dI2jPSt/L5FrMeH6Gua2UM74cP4KT2SxQBdbac0byzj/4BOWsIKFNEzhaxzjC/bwES38hpY8/Unu4/mCzVRc5McFYzzmMjFhypt8zeGq4hrzXe+206R4nh8UWPtcls10XSbeBKu5tGDk3fRBQo/yEjvpYh2XM8EJvuYoA5xgGJnBTGbTQYpWGujjr2xjABIIJ/iAn0zy2Mka1jGe/xH92C+KRr/l7DoU8QLv9VaX2maDCcn96p3lYm90nZcW9Li3yOc3rsi1EevcGpi2P8U4YdJ+VwW+ke3OEIgEuIaVgZ6jMahZD8Ujv4HrQCIgyV2cH+g2Nw5TgDkkiwwt3E0DRMA8VgT7LuEHMSNeGtQupzMN/ikLgg1mMCMWNklzUN/B1YC4JfhFHvfGOItLxGV2B33/0ySm3B80PmUUZ01n0KuDtdphF+KvPBUwHfFH8bAZdKu7A96HvD3ismAmdnEoNhfgOP8KaBu5IiIVHOpbuY0thiQAdnMyYEqFwYN8HLskz8pnDAS0HRHtAfUQJ2pDBQb5NqCdGzEnoB7lTM3AY4wEtG3RpKM/K+cGhzM9mRn0NSsKHgVNLKwZuIO20DxE9AfUEYuIdSTmSeek8icrRyIOB5svIorPNO0pGTD1RnQHQ+uMfTJlZXFQ2xNxOLiCU8HMTF2ag6tljJ6IvuDOMpvL42ZZgIVB8CC9OK+orE3Luy6IXXM1+0LQd58XY5NvlKiR/5Iuy6aNxfsdCXre7UwkWGGqDnrndGMW8ZqS7wnbjSJgfwnvTTzM1dPJtAA/5LHgAQSwnwnEBR60lPS7yflTiVvE8/21+0reO3tdZKbh+lyjcXvcNelxadyDrnV2NXARW7zFt8s+Tj2S8SWm/DCjPO3N1jvftfbnNR11r8+6xp+5wMbiIYgNdrjcO3zctzxtOem207xx3udYxrDP602Iv7C3oMuEpzzkdUHwUvd4sopL/YQb8vqLc30vZxzwNhG7Ak9r220yNMWRmytCVQ8434LcrHY0Z/7c5WLkWr+b1O07rw3nWlzi5xWx4/62oL/Y6jt5TV6xWaxzw6SM7bMtvMTEhiqebfbaYVFHXJVXYZ+2y/RzTJfbPGy/B33ZlaWKfBGfqIAd8p7AfIn1/t7BXLOdnpu5eCdNeaFt1pf+pETcWBY77B9sLPXu05CHHvYB66e0cTxQFvtoCWwu6g059Cn/6HyT1e1bZcEBbF3+nwSO8gTwCE1AMw9yM++zi29soYWZfMirZQr9UoYRHmczwxUuCAVRpz+CscwD8jNls/xQiWg3e05xr7pCRS7qTbnLXJRnLCch6whP8hhDxaa6UH9HeZIvWcuVBfZQvXhWCuvScQ6yhedD2HITjm2ucW9uD1f9W9mp3jgpPYdcX+bFtiK83fv9KLf5by0L3pRpNWGvG2NWbCLO8yF7HFc3lQXf5Zja76NeVBlaxfQL0MkNRLzIsUTpVrO4lRb+TQ/W6G79/5DvAcnuiMSekjAwAAAAAElFTkSuQmCC'
} as const
