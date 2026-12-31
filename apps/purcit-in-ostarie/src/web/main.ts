import {String} from 'effect'

import {isPlainClick, keepReading} from '@deslop/components/web/layout'

function toggleMenu(link: HTMLAnchorElement, event: MouseEvent) {
	event.preventDefault()
	location.replace(link.hash)
	if (event.detail !== 0) return
	const next = link.ariaExpanded === 'true' ? link.previousElementSibling : document.querySelector('nav a')
	if (next instanceof HTMLElement) next.focus({preventScroll: true})
}

keepReading(document.documentElement)
// Back walks festival sections, not the menu opened to get there.
addEventListener('click', event => {
	if (!(event.target instanceof Element) || !isPlainClick(event)) return
	const link = event.target.closest<HTMLAnchorElement>('header a')
	if (!(link instanceof HTMLAnchorElement)) return
	const reading = String.replace(location.hash, '#nav-', '#read-')
	const menu = String.startsWith(location.hash, '#nav-')
	if (link.hasAttribute('aria-expanded')) {
		toggleMenu(link, event)
	} else if (reading === `#read-${String.slice(link.hash, 1)}`) {
		event.preventDefault()
		location.replace(menu ? reading : link.hash)
	} else if (menu) {
		history.replaceState(history.state, '', reading)
	}
})
addEventListener('keydown', event => {
	if (event.key !== 'Escape') return
	for (const close of document.querySelectorAll<HTMLElement>('a[aria-expanded="true"]')) {
		if (close.checkVisibility()) close.click()
	}
})
