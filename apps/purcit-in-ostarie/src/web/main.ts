import {String} from 'effect'

import {isPlainClick, keepReading} from '@deslop/components/web/layout'

keepReading(document.documentElement)
// Back walks festival sections, not the menu opened to get there.
addEventListener('click', event => {
	if (!(event.target instanceof Element) || !isPlainClick(event)) return
	const link = event.target.closest<HTMLAnchorElement>('header a')
	if (link?.hasAttribute('aria-expanded') === true) {
		event.preventDefault()
		location.replace(link.href)
	} else if (link instanceof HTMLAnchorElement && String.startsWith(location.hash, '#nav-')) {
		history.replaceState(history.state, '', String.replace(location.hash, '#nav-', '#read-'))
	}
})
addEventListener('keydown', event => {
	if (event.key !== 'Escape') return
	for (const close of document.querySelectorAll<HTMLElement>('a[aria-expanded="true"]')) {
		if (close.checkVisibility()) close.click()
	}
})
