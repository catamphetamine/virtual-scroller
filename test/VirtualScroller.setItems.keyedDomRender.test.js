/**
 * Tests for the keyed DOM re-render: when a `getItemId()` function is
 * supplied, calling `.setItems()` with a newly allocated `items` array
 * should reuse the already rendered elements for the items whose IDs
 * didn't change, rather than unmounting and re-appending every rendered
 * element.
 */
import { expect } from 'chai'

import DOMVirtualScroller from '../source/DOM/VirtualScroller.js'
import Engine from '../source/test/Engine.js'

const SCREEN_WIDTH = 400
const SCREEN_HEIGHT = 400
const ITEM_WIDTH = 400
const ITEM_HEIGHT = 40

function createItemsContainerElement() {
	const children = []
	return {
		tagName: 'DIV',
		width: SCREEN_WIDTH,
		style: {},
		paddingTop: 0,
		paddingBottom: 0,
		get children() {
			return children
		},
		get childNodes() {
			return children
		},
		get firstChild() {
			return children[0] || null
		},
		appendChild(element) {
			children.push(element)
			return element
		},
		insertBefore(element, referenceElement) {
			const index = referenceElement ? children.indexOf(referenceElement) : -1
			const currentIndex = children.indexOf(element)
			if (currentIndex >= 0) {
				children.splice(currentIndex, 1)
			}
			children.splice(index < 0 ? children.length : index, 0, element)
			return element
		},
		removeChild(element) {
			const index = children.indexOf(element)
			if (index < 0) {
				throw new Error('Element is not a child')
			}
			children.splice(index, 1)
			return element
		}
	}
}

function create({ items, getItemId } = {}) {
	const itemsContainerElement = createItemsContainerElement()
	const rendered = []
	const unmounted = []
	const renderItem = (item) => {
		rendered.push(item.id)
		return {
			id: item.id,
			getWidth: () => ITEM_WIDTH,
			getHeight: () => ITEM_HEIGHT,
			getMarginTop: () => 0
		}
	}
	const component = new DOMVirtualScroller(
		() => itemsContainerElement,
		items,
		renderItem,
		{
			scrollableContainer: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT },
			engine: Engine,
			getColumnsCount: () => 1,
			getEstimatedItemHeight: () => ITEM_HEIGHT,
			getItemId,
			_delayUnnecessaryRerenderUntilStopsScrolling: false,
			delayRecursiveRenderUntilNextTick: false,
			onItemUnmount: (element) => unmounted.push(element.id)
		}
	)
	return {
		component,
		itemsContainerElement,
		rendered,
		unmounted,
		childIds: () => itemsContainerElement.children.map((element) => element.id),
		childElements: () => itemsContainerElement.children.slice()
	}
}

function createItems(count) {
	let i = 0
	return new Array(count).fill(0).map(() => {
		const id = 'i' + (i++)
		return { id, area: ITEM_WIDTH * ITEM_HEIGHT }
	})
}

describe('DOM VirtualScroller keyed re-render', function() {
	it('should not re-render anything when `setItems()` appends items outside the shown window', function() {
		const items = createItems(30)
		const { component, rendered, unmounted, childIds, childElements } = create({ items, getItemId: (item) => item.id })
		const elementsBefore = childElements()
		const renderedCountBefore = rendered.length
		const unmountedCountBefore = unmounted.length

		component.setItems(items.concat({ id: 'i30', area: ITEM_WIDTH * ITEM_HEIGHT }))

		// The shown window is unchanged: the same elements, in the same order.
		expect(childIds()).to.deep.equal(elementsBefore.map((element) => element.id))
		expect(childElements()).to.deep.equal(elementsBefore)
		expect(rendered.length).to.equal(renderedCountBefore)
		expect(unmounted.length).to.equal(unmountedCountBefore)

		component.stop()
	})

	it('should render only the prepended items when `setItems()` prepends items', function() {
		const items = createItems(30)
		const { component, rendered, unmounted, childIds, childElements } = create({ items, getItemId: (item) => item.id })
		const elementsBefore = childElements()
		const renderedCountBefore = rendered.length

		const prepended = [{ id: 'p0', area: ITEM_WIDTH * ITEM_HEIGHT }, { id: 'p1', area: ITEM_WIDTH * ITEM_HEIGHT }]
		component.setItems(prepended.concat(items))

		// The prepended items are rendered at the top.
		expect(childIds().slice(0, prepended.length)).to.deep.equal(['p0', 'p1'])
		// The previously rendered elements follow, in the same relative order.
		const elementsAfter = childElements()
		let i = prepended.length
		while (i < elementsAfter.length) {
			expect(elementsAfter[i]).to.equal(elementsBefore[i - prepended.length])
			i++
		}
		// Only the prepended items have been rendered, and only the items
		// that left the shown window have been unmounted.
		expect(rendered.length).to.equal(renderedCountBefore + prepended.length)
		expect(rendered.slice(renderedCountBefore)).to.deep.equal(['p0', 'p1'])
		expect(unmounted).to.deep.equal(elementsBefore.slice(elementsBefore.length - prepended.length).map((element) => element.id))

		component.stop()
	})

	it('should unmount only the removed item when `setItems()` removes an item', function() {
		const items = createItems(30)
		const { component, rendered, unmounted, childIds, childElements } = create({ items, getItemId: (item) => item.id })
		const renderedCountBefore = rendered.length

		component.setItems(items.filter((item) => item.id !== 'i5'))

		expect(childIds()).to.not.include('i5')
		expect(unmounted).to.deep.equal(['i5'])
		// The item after the removed one entered the shown window.
		expect(rendered.length).to.be.greaterThan(renderedCountBefore)
		// Every other previously rendered element is still mounted.
		const elementsAfter = childElements()
		for (const element of elementsAfter) {
			if (element.id !== 'i20') {
				expect(childIds()).to.include(element.id)
			}
		}

		component.stop()
	})

	it('should re-render only the changed item when `setItems()` replaces an item object with one having the same ID', function() {
		const items = createItems(30)
		const { component, rendered, unmounted, childIds, childElements } = create({ items, getItemId: (item) => item.id })
		const elementsBefore = childElements()
		const renderedCountBefore = rendered.length

		const nextItems = items.map((item) => item.id === 'i3' ? { id: 'i3', area: ITEM_WIDTH * ITEM_HEIGHT, changed: true } : item)
		component.setItems(nextItems)

		// Same ID: only the element for that item is re-rendered.
		expect(rendered.length).to.equal(renderedCountBefore + 1)
		expect(rendered[rendered.length - 1]).to.equal('i3')
		expect(unmounted).to.deep.equal(['i3'])
		const elementsAfter = childElements()
		expect(elementsAfter.length).to.equal(elementsBefore.length)
		let i = 0
		while (i < elementsAfter.length) {
			if (elementsAfter[i].id === 'i3') {
				expect(elementsAfter[i]).to.not.equal(elementsBefore[i])
			} else {
				expect(elementsAfter[i]).to.equal(elementsBefore[i])
			}
			i++
		}

		component.stop()
	})

	it('should re-render the list from scratch when no `getItemId()` function is supplied', function() {
		const items = createItems(30)
		const { component, rendered, unmounted, childIds, childElements } = create({ items })
		const elementsBefore = childElements()
		const renderedCountBefore = rendered.length

		// Same item content, different array: without a `getItemId()` function
		// there's no way to tell which elements to keep.
		component.setItems(createItems(30))

		expect(rendered.length).to.be.greaterThan(renderedCountBefore)
		// Every previously rendered element has been unmounted.
		for (const element of elementsBefore) {
			expect(unmounted).to.include(element.id)
		}
		// Every currently rendered element is a new one.
		for (const element of childElements()) {
			expect(elementsBefore).to.not.include(element)
		}

		component.stop()
	})

	it('should re-render the list from scratch when item IDs are not unique', function() {
		const items = createItems(30)
		const { component, rendered, unmounted, childElements } = create({ items, getItemId: (item) => item.id })
		const elementsBefore = childElements()
		const renderedCountBefore = rendered.length

		const duplicated = { id: 'i5', area: ITEM_WIDTH * ITEM_HEIGHT }
		component.setItems(items.slice(0, 10).concat([duplicated, duplicated]).concat(items.slice(10)))

		// Ambiguous keys: a keyed re-render isn't possible, so the list is
		// re-rendered from scratch.
		expect(rendered.length).to.be.greaterThan(renderedCountBefore)
		for (const element of elementsBefore) {
			expect(unmounted).to.include(element.id)
		}
		for (const element of childElements()) {
			expect(elementsBefore).to.not.include(element)
		}

		component.stop()
	})
})
