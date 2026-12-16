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
  let delay = 1000
  let timer
  const board = document.createElement('div')
  async function load() {
    if (!days.open || !days.isConnected) return
    try {
      const result = await app.latest(app.call('itinerary_legs', {}))
      if (typeof result?.html !== 'string') {
        board.textContent = 'Open Trips to view this itinerary.'
        return
      }
      board.innerHTML = result.html
    } catch (error) {
      if (!days.open || !days.isConnected) return
      if (/sign.in|denied|refused|forbidden|unauthorized|permission|not found|unknown tool/i.test(error.message)) {
        board.textContent = 'Check your Trips sign-in and reopen the itinerary.'
        return
      }
      board.textContent = 'Reconnecting…'
      timer = setTimeout(load, delay)
      delay = Math.min(delay * 2, 30000)
    }
  }
  board.onclick = event => {
    const link = event.target.closest('a.trips-map')
    if (!link) return
    event.preventDefault()
    app.open(link.href)
  }
  days.ontoggle = () => {
    heading.textContent = (days.open ? 'Hide ' : 'Show ') + label
    clearTimeout(timer)
    if (!days.open || board.childElementCount) return
    board.textContent = 'Loading…'
    days.append(board)
    load()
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
