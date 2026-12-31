import {String} from 'effect'

import {isPlainClick, keepReading} from '@deslop/components/web/layout'

keepReading(document.documentElement)
// Back walks festival sections, not the menu opened to get there.
addEventListener('click', event => {
	if (!(event.target instanceof Element) || !isPlainClick(event)) return
	const link = event.target.closest<HTMLAnchorElement>('header a')
	if (!(link instanceof HTMLAnchorElement)) return
	const reading = String.replace(location.hash, '#nav-', '#read-')
	const same = location.hash === `#nav-${String.slice(link.hash, 1)}`
	if (link.hasAttribute('aria-expanded') || same) {
		event.preventDefault()
		location.replace(same ? reading : link.href)
	} else if (String.startsWith(location.hash, '#nav-')) {
		history.replaceState(history.state, '', reading)
	}
})
addEventListener('keydown', event => {
	if (event.key !== 'Escape') return
	for (const close of document.querySelectorAll<HTMLElement>('a[aria-expanded="true"]')) {
		if (close.checkVisibility()) close.click()
	}
})
