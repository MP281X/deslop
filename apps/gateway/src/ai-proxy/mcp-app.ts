import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

export const KEYS: AppUri = 'ui://gateway/ai-keys'

// Removing asks again, naming the provider, before it acts; the list read afterwards is the one drawn.
const SCRIPT = `
function render({keys}) {
  const list = document.createElement('div')
  list.setAttribute('role', 'list')
  for (const key of keys) {
    const row = document.createElement('div')
    row.className = 'ai-key'
    row.setAttribute('role', 'listitem')
    row.dataset.provider = key.provider
    row.dataset.name = key.name
    const name = document.createElement('span')
    name.className = 'ai-key-name'
    name.textContent = key.name
    const status = document.createElement('span')
    status.className = 'ai-key-status'
    status.textContent = key.problem ?? (key.saved ? 'Saved' : 'Not set')
    status.style.color = key.problem ? 'var(--error)' : key.saved ? 'var(--healthy)' : 'var(--ink3)'
    const actions = document.createElement('span')
    actions.className = 'ai-key-actions'
    if (key.saved) actions.append(button('ask', 'Remove'))
    row.append(name, status, actions)
    list.append(row)
  }
  return list
}

function button(act, label, danger) {
  const item = document.createElement('button')
  item.type = 'button'
  item.className = 'split-button'
  item.dataset.act = act
  if (danger) item.dataset.danger = ''
  item.textContent = label
  return item
}

out.addEventListener('click', async event => {
  const pressed = event.target.closest('[data-act]')
  if (!pressed || pressed.disabled) return
  const row = pressed.closest('[data-provider]'), actions = row.querySelector('.ai-key-actions'), {act} = pressed.dataset
  if (act === 'ask') {
    actions.replaceChildren(button('keep', 'Keep'), button('remove', 'Remove ' + row.dataset.name + ' key', true))
    return actions.querySelector('[data-act=keep]').focus()
  }
  if (act === 'keep') {
    actions.replaceChildren(button('ask', 'Remove'))
    return actions.querySelector('button').focus()
  }
  out.setAttribute('aria-busy', 'true')
  problemBox.textContent = ''
  out.querySelectorAll('button').forEach(item => { item.disabled = true })
  try {
    await app.latest(app.call('remove_ai_key', {provider: row.dataset.provider}))
  } catch (error) {
    problemBox.textContent = error.message
  }
  try {
    out.replaceChildren(render(await app.latest(app.call(TOOL, {}))))
  } catch (error) {
    failed(error.message)
  } finally {
    out.setAttribute('aria-busy', 'false')
  }
})
`

// The person's three provider keys in T3, removable from the reply.
export const keysResource = layerMcpView({
	name: 'AI keys',
	script: SCRIPT,
	style: `
#out .ai-key{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;align-items:center;column-gap:12px;min-height:32px}
#out .ai-key+.ai-key{border-top:1px solid var(--hairline)}
#out .ai-key-name{font-weight:500}
#out .ai-key-actions{display:flex;gap:8px;justify-content:flex-end}
@container view (width < 560px){
 #out .ai-key{grid-template-columns:minmax(0,1fr) auto}
 #out .ai-key-status{grid-row:2;grid-column:1}
 #out .ai-key-actions{grid-row:1 / span 2;grid-column:2}
}
`,
	tool: 'list_ai_keys',
	uri: KEYS
})
