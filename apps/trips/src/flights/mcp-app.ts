import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const ITINERARY: AppUri = 'ui://trips/itinerary'

// Draw the exact summary the model received. Only an explicit expansion asks for the private live board.
const SCRIPT = `
function render({coming, next, changed}) {
  const view = document.createDocumentFragment()
  if (!coming) {
    view.append('No upcoming trips')
    return view
  }
  const route = document.createElement('b')
  route.textContent = next.route
  view.append(route, ' · ' + next.date + ' · ' + next.departs + ' · ' + next.mode)
  for (const leg of changed) {
    const row = document.createElement('div')
    row.textContent = leg.date + ' · ' + leg.route + ' · ' + leg.changes.join(' · ')
    view.append(row)
  }
  const days = document.createElement('details')
  const heading = document.createElement('summary')
  const label = 'live itinerary · ' + coming + (coming === 1 ? ' leg' : ' legs')
  heading.textContent = 'Show ' + label
  days.append(heading)
  days.ontoggle = async () => {
    if (!days.open && days.childElementCount === 1) return
    heading.textContent = (days.open ? 'Hide ' : 'Show ') + label
    if (!days.open || days.childElementCount > 1) return
    const board = document.createElement('div')
    board.textContent = 'Loading…'
    days.append(board)
    try {
      const result = await app.latest(app.call('itinerary_legs', {}))
      if (typeof result?.html !== 'string') throw new Error()
      board.innerHTML = result.html
    } catch {
      board.remove()
      days.open = false
      heading.textContent = 'Couldn’t load the live itinerary · Retry'
    }
  }
  view.append(days)
  return view
}
`

export const itineraryResource = layerMcpView({
	name: 'Itinerary',
	script: SCRIPT,
	tool: 'show_itinerary',
	uri: ITINERARY
})
