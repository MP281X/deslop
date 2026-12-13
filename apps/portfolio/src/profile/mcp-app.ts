import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {ProfileScreen} from './shared.ts'

export const PROFILE: AppUri = 'ui://portfolio/profile'

export const profileResource = layerMcpView({
	name: 'Profile',
	read: 'profile_details',
	script: `
out.addEventListener('click', event => {
  const link = event.target.closest('a[href]')
  if (!link) return
  event.preventDefault()
  const url = new URL(link.getAttribute('href'), 'https://${ProfileScreen.profile.portfolio}')
  if (['https:', 'mailto:', 'tel:'].includes(url.protocol)) app.open(url.href).catch(error => failed(error.message))
})
`,
	tool: 'show_profile',
	uri: PROFILE
})
