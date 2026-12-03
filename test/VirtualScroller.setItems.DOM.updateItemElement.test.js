// This file was originally submitted by Pavel Buzdin:
// https://github.com/catamphetamine/virtual-scroller/pull/24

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

function createVirtualScroller(items, { getItemId } = {}) {
	const itemsContainerElement = createItemsContainerElement()

	const renderedItemIdsLog = []
	const patchedItemIdsLog = []
	const unmountedItemIdsLog = []

	const renderItem = (item) => {
		renderedItemIdsLog.push(item.id)
		return {
			id: item.id,
			getWidth: () => ITEM_WIDTH,
			getHeight: () => ITEM_HEIGHT,
			getMarginTop: () => 0
		}
	}

	const virtualScroller = new DOMVirtualScroller(
		() => itemsContainerElement,
		items,
		renderItem,
		{
			scrollableContainer: {
				width: SCREEN_WIDTH,
				height: SCREEN_HEIGHT
			},
			engine: Engine,
			getColumnsCount: () => 1,
			getEstimatedItemHeight: () => ITEM_HEIGHT,
			getItemId,
			updateItemElement(itemElement, item, itemAtPreviousRender) {
				if (item === itemAtPreviousRender) {
					// Don't update anything because this test assumes that
					// if an `item` object itself didn't change, none of its
					// properties have changed too, and there's no need to change
					// anything in the visual appearance of the item's element.
					patchedItemIdsLog.push(item.id)
					return true
				} else {
					return false
				}
			},
			_delayUnnecessaryRerenderUntilStopsScrolling: false,
			delayRecursiveRenderUntilNextTick: false,
			onItemUnmount: (element) => {
				unmountedItemIdsLog.push(element.id)
			}
		}
	)

	return {
		virtualScroller,
		itemsContainerElement,
		renderedItemIdsLog,
		patchedItemIdsLog,
		unmountedItemIdsLog,
		getRenderedItemIds: () => itemsContainerElement.children.map(element => element.id),
		getRenderedItemElements: () => itemsContainerElement.children.slice()
	}
}

function createItems(count) {
	let i = 0
	return new Array(count).fill(0).map(() => {
		const id = 'i' + (i++)
		return { id, area: ITEM_WIDTH * ITEM_HEIGHT }
	})
}

describe('DOM VirtualScroller create-or-update re-render', function() {
	it('should not re-render anything when `setItems()` appends items outside the shown window', function() {
		const items = createItems(30)

		const {
			virtualScroller,
			renderedItemIdsLog,
			unmountedItemIdsLog,
			getRenderedItemIds,
			getRenderedItemElements
		} = createVirtualScroller(items, { getItemId: (item) => item.id })

		const elementsBefore = getRenderedItemElements()
		const renderedItemsCountBefore = renderedItemIdsLog.length
		const unmountedItemsCountBefore = unmountedItemIdsLog.length

		virtualScroller.setItems(items.concat({ id: 'i30', area: ITEM_WIDTH * ITEM_HEIGHT }))

		// The shown window is unchanged: the same elements, in the same order.
		expect(getRenderedItemIds()).to.deep.equal(elementsBefore.map((element) => element.id))
		expect(getRenderedItemElements()).to.deep.equal(elementsBefore)
		expect(renderedItemIdsLog.length).to.equal(renderedItemsCountBefore)
		expect(unmountedItemIdsLog.length).to.equal(unmountedItemsCountBefore)

		virtualScroller.stop()
	})

	it('should render only the prepended items when `setItems()` prepends items', function() {
		const items = createItems(30)

		const {
			virtualScroller,
			renderedItemIdsLog,
			unmountedItemIdsLog,
			getRenderedItemIds,
			getRenderedItemElements
		} = createVirtualScroller(items, { getItemId: (item) => item.id })

		const elementsBefore = getRenderedItemElements()
		const renderedItemsCountBefore = renderedItemIdsLog.length

		const prependedItems = [
			{ id: 'p0', area: ITEM_WIDTH * ITEM_HEIGHT },
			{ id: 'p1', area: ITEM_WIDTH * ITEM_HEIGHT }
		]

		virtualScroller.setItems(prependedItems.concat(items))

		// The prepended items are rendered at the top.
		expect(getRenderedItemIds().slice(0, prependedItems.length)).to.deep.equal(['p0', 'p1'])

		// The previously rendered elements follow, in the same relative order.
		const elementsAfter = getRenderedItemElements()
		let i = prependedItems.length
		while (i < elementsAfter.length) {
			expect(elementsAfter[i]).to.equal(elementsBefore[i - prependedItems.length])
			i++
		}

		// Only the prepended items have been rendered, and only the items
		// that left the shown window have been unmounted.
		expect(renderedItemIdsLog.length).to.equal(renderedItemsCountBefore + prependedItems.length)
		expect(renderedItemIdsLog.slice(renderedItemsCountBefore)).to.deep.equal(['p0', 'p1'])
		expect(unmountedItemIdsLog).to.deep.equal(elementsBefore.slice(elementsBefore.length - prependedItems.length).map((element) => element.id).reverse())

		virtualScroller.stop()
	})

	it('should unmount only the removed item when `setItems()` removes an item', function() {
		const items = createItems(30)

		const {
			virtualScroller,
			renderedItemIdsLog,
			unmountedItemIdsLog,
			getRenderedItemIds,
			getRenderedItemElements
		} = createVirtualScroller(items, { getItemId: (item) => item.id })

		const renderedItemsCountBefore = renderedItemIdsLog.length

		virtualScroller.setItems(items.filter((item) => item.id !== 'i5'))

		expect(getRenderedItemIds()).to.not.include('i5')
		expect(unmountedItemIdsLog).to.deep.equal(['i5'])

		// The item after the removed one entered the shown window.
		expect(renderedItemIdsLog.length).to.be.greaterThan(renderedItemsCountBefore)

		// Every other previously rendered element is still mounted.
		const elementsAfter = getRenderedItemElements()
		for (const element of elementsAfter) {
			if (element.id !== 'i20') {
				expect(getRenderedItemIds()).to.include(element.id)
			}
		}

		virtualScroller.stop()
	})

	it('should re-render only the changed item when `setItems()` replaces an item object with one having the same ID', function() {
		const items = createItems(30)

		const {
			virtualScroller,
			renderedItemIdsLog,
			patchedItemIdsLog,
			unmountedItemIdsLog,
			getRenderedItemIds,
			getRenderedItemElements
		} = createVirtualScroller(items, { getItemId: (item) => item.id })

		const elementsBefore = getRenderedItemElements()
		const renderedItemsCountBefore = renderedItemIdsLog.length

		const newItems = items.map((item) => item.id === 'i3'
			// Mutate the item with `id: "i3"`
			? { id: 'i3', area: ITEM_WIDTH * ITEM_HEIGHT, changed: true }
			: item
		)

		virtualScroller.setItems(newItems)

		// Same ID: only the element for that item is re-rendered.
		expect(renderedItemIdsLog.length).to.equal(renderedItemsCountBefore + 1)
		expect(renderedItemIdsLog[renderedItemIdsLog.length - 1]).to.equal('i3')
		expect(patchedItemIdsLog).to.deep.equal(
			items
				.slice(0, virtualScroller.virtualScroller.getState().lastShownItemIndex + 1)
				.filter(item => item.id !== 'i3')
				.map(item => item.id)
		)
		expect(unmountedItemIdsLog).to.deep.equal(['i3'])

		const elementsAfter = getRenderedItemElements()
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

		virtualScroller.stop()
	})

	it('should re-render the list from scratch when no `getItemId()` function is supplied', function() {
		const items = createItems(30)

		const {
			virtualScroller,
			renderedItemIdsLog,
			unmountedItemIdsLog,
			getRenderedItemIds,
			getRenderedItemElements
		} = createVirtualScroller(items)

		const elementsBefore = getRenderedItemElements()
		const renderedItemsCountBefore = renderedItemIdsLog.length

		// Same item content, different array: without a `getItemId()` function
		// there's no way to tell which elements to keep.
		virtualScroller.setItems(createItems(30))

		expect(renderedItemIdsLog.length).to.be.greaterThan(renderedItemsCountBefore)
		// Every previously rendered element has been unmounted.
		for (const element of elementsBefore) {
			expect(unmountedItemIdsLog).to.include(element.id)
		}
		// Every currently rendered element is a new one.
		for (const element of getRenderedItemElements()) {
			expect(elementsBefore).to.not.include(element)
		}

		virtualScroller.stop()
	})

	it('should re-render the list from scratch when item IDs are not unique', function() {
		const items = createItems(30)

		const {
			virtualScroller,
			renderedItemIdsLog,
			unmountedItemIdsLog,
			getRenderedItemElements
		} = createVirtualScroller(items, { getItemId: (item) => item.id })

		const elementsBefore = getRenderedItemElements()
		const renderedItemsCountBefore = renderedItemIdsLog.length

		const itemWithDuplicateId = { id: 'i5', area: ITEM_WIDTH * ITEM_HEIGHT }
		virtualScroller.setItems(
			items.slice(0, 10)
				.concat([itemWithDuplicateId, itemWithDuplicateId])
				.concat(items.slice(10))
		)

		// Ambiguous keys: a keyed re-render isn't possible, so the list is
		// re-rendered from scratch.
		expect(renderedItemIdsLog.length).to.be.greaterThan(renderedItemsCountBefore)
		expect(unmountedItemIdsLog).to.deep.equal(['i18', 'i19'].reverse())
		expect(getRenderedItemElements()).to.not.include(elementsBefore.find(element => element.id === 'i18'))
		expect(getRenderedItemElements()).to.not.include(elementsBefore.find(element => element.id === 'i19'))

		virtualScroller.stop()
	})
})