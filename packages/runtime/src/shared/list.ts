import {Array, HashSet, Order} from 'effect'

// A live list travels as its changes, and a client folds them back in order.
export type ListEvent<A, K> = {readonly removed: readonly K[]; readonly reset: boolean; readonly upserted: readonly A[]}

// Items the order ties sort by key, ascending, so a replaced item keeps its place; the server's SQL must break ties the same way.
export function listReducer<A, K>(order: Order.Order<A>, keyOf: (item: A) => K, keyOrder: Order.Order<K>) {
	const total = Order.combine(order, Order.mapInput(keyOrder, keyOf))
	return (items: readonly A[], event: ListEvent<A, K>) => {
		if (event.reset) return Array.sort(event.upserted, total)
		const replaced = HashSet.fromIterable([...event.removed, ...Array.map(event.upserted, keyOf)])
		return Array.sort([...Array.filter(items, item => !HashSet.has(replaced, keyOf(item))), ...event.upserted], total)
	}
}
