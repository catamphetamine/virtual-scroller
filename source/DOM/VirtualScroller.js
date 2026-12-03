import VirtualScrollerCore from '../VirtualScroller.js'

import log, { warn } from '../utility/debug.js'
import px from '../utility/px.js'

export default class VirtualScroller {
  constructor(itemsContainerElement, items, renderItem, options = {}) {
    this.getItemsContainerElement = typeof itemsContainerElement === 'function'
      ? itemsContainerElement
      : () => itemsContainerElement

    this.renderItem = renderItem

    this._isInitialRender = true

    const {
      onMount,
      onItemUnmount,
      readyToStart,
      readyToRender,
      getItemId,
      ...restOptions
    } = options

    // `onMount()` option is deprecated due to no longer being used.
    // If someone thinks there's a valid use case for it, create an issue.
    this._onMount = onMount

    this.onItemUnmount = onItemUnmount

    // A `getItemId(item)` function enables keyed re-renders: when `setItems()`
    // is called with a newly allocated `items` array, already rendered item
    // elements can still be reused for the items whose IDs didn't change,
    // rather than unmounting and re-appending every rendered element.
    this.getItemId = getItemId

    this.virtualScroller = new VirtualScrollerCore(
      this.getItemsContainerElement,
      items,
      {
        ...restOptions,
        render: this.render
      }
    )

    if (readyToRender === false) {
      // Don't automatically perform the initial render of the list.
      // This means that neither `this.render()` nor `this.start()` methods should be called.
    } else if (readyToStart === false) {
      // Don't automatically call the `.start()` method of the "core" component.
      // Still, perform the initial render of the list.
      this.render(this.virtualScroller.getInitialState())
    } else {
      // Calls the `.start()` method of the "core" component.
      // It performs the initial render of the list and starts listening to scroll events.
      this.start()
    }
  }

  render = (state, prevState) => {
    const {
      items,
      firstShownItemIndex,
      lastShownItemIndex,
      beforeItemsHeight,
      afterItemsHeight
    } = state

    const itemsContainerElement = this.getItemsContainerElement()

    // log('~ On state change ~')
    // log('Previous state', prevState)
    // log('New state', state)

    // Set items container's padding-top and padding-bottom.
    // But only do that for a non-`<tbody/>` item container
    // because, strangely, CSS `padding` doesn't work on a `<tbody/>` element.
    // https://gitlab.com/catamphetamine/virtual-scroller/-/issues/1
    //
    // `this.virtualScroller` hasn't been initialized yet at this stage,
    // so this code can't use `this.virtualScroller.isItemsContainerElementTableBody()` function yet.
    // Instead, it uses its own method of detecting the use of a `<tbody/>` container.
    //
    if (!this.virtualScroller.isItemsContainerElementTableBody()) {
      itemsContainerElement.style.paddingTop = px(beforeItemsHeight)
      itemsContainerElement.style.paddingBottom = px(afterItemsHeight)
    }

    // Perform a diff re-render when the `items` are the same array, and a
    // keyed diff re-render when the `items` are a different array but a
    // `getItemId()` function is supplied and every rendered element can be
    // matched to an item of the new shown window by its ID.
    // Otherwise, re-render the list from scratch.
    const diffRender = prevState && items === prevState.items && items.length > 0
    const keyedRender = !diffRender && this.getItemId &&
      prevState && prevState.items && prevState.items.length > 0
        ? this.getKeyedRender(items, firstShownItemIndex, lastShownItemIndex, prevState)
        : null

    // Remove no longer visible items from the DOM.
    if (diffRender) {
      // Decrement instead of increment here because
      // `itemsContainerElement.removeChild()` changes indexes.
      let i = prevState.lastShownItemIndex
      while (i >= prevState.firstShownItemIndex) {
        if (i >= firstShownItemIndex && i <= lastShownItemIndex) {
          // The item is still visible.
        } else {
          log('DOM: Remove element for item index', i)
          // The item is no longer visible. Remove it.
          this.unmountItem(itemsContainerElement.childNodes[i - prevState.firstShownItemIndex])
        }
        i--
      }
    } else if (keyedRender) {
      // Unmount the elements whose items are no longer in the shown window.
      // `unmountItem()` mutates `childNodes`, so the elements are unmounted
      // by reference while iterating the ID map rather than the child list.
      for (const [itemId, entry] of keyedRender.elementsById) {
        if (!keyedRender.newItemIds.has(itemId)) {
          log('DOM: Remove element for item ID', itemId)
          keyedRender.elementsById.delete(itemId)
          this.unmountItem(entry.element)
        }
      }
    } else {
      log('DOM: Rerender the list from scratch')
      while (itemsContainerElement.firstChild) {
        this.unmountItem(itemsContainerElement.firstChild)
      }
    }

    if (keyedRender) {
      this.renderKeyed(keyedRender.elementsById, items, firstShownItemIndex, lastShownItemIndex)
    } else {
      // Add newly visible items to the DOM.
      let shouldPrependItems = diffRender
      const prependBeforeItemElement = shouldPrependItems && itemsContainerElement.firstChild
      let i = firstShownItemIndex
      while (i <= lastShownItemIndex) {
        if (diffRender && i >= prevState.firstShownItemIndex && i <= prevState.lastShownItemIndex) {
          // The item is already being rendered.
          // Next items will be appended rather than prepended.
          if (shouldPrependItems) {
            shouldPrependItems = false
          }
        } else {
          const item = this.renderItem(items[i])
          if (shouldPrependItems) {
            log('DOM: Prepend element for item index', i)
            // Append `item` to `itemsContainerElement` before the retained items.
            itemsContainerElement.insertBefore(item, prependBeforeItemElement)
          } else {
            log('DOM: Append element for item index', i)
            // Append `item` to `itemsContainerElement`.
            itemsContainerElement.appendChild(item)
          }
        }
        i++
      }
    }

    // Call `onMount()` function when the list has rendered for the first time.
    //
    // `onMount()` option is deprecated due to no longer being used.
    // If someone thinks there's a valid use case for it, create an issue.
    //
    if (!this._isMounted) {
      this._isMounted = true
      if (this._onMount) {
        this._onMount()
      }
    }
  }

  /**
   * Prepares a keyed re-render of the new shown-items window from the
   * currently rendered elements, or returns `null` when a keyed re-render
   * isn't possible and the list should be re-rendered from scratch.
   *
   * The currently rendered elements are matched to the previous state:
   * `itemsContainerElement.childNodes[k]` corresponds to
   * `prevState.items[prevState.firstShownItemIndex + k]` because both the
   * initial render and the diff/keyed re-renders above always keep the
   * rendered window contiguous. Every currently rendered item must have a
   * unique non-`undefined` ID, and every item of the new shown window must
   * have a unique non-`undefined` ID too — otherwise the list is
   * re-rendered from scratch.
   *
   * Why: `setItems()` is usually called with a newly allocated `items`
   * array, so the `items === prevState.items` check doesn't trigger a diff
   * re-render, and an app that prepends older items or appends new ones on
   * every update (a chat messenger, for example) would unmount and
   * re-append every rendered element on every update, firing
   * `disconnectedCallback()` / `connectedCallback()` (or "remount") side
   * effects in custom elements and forcing layout recalculation.
   * With a `getItemId()` function supplied, only the elements that actually
   * left the shown window get unmounted and only the elements that actually
   * entered it get rendered.
   */
  getKeyedRender(items, firstShownItemIndex, lastShownItemIndex, prevState) {
    if (lastShownItemIndex < firstShownItemIndex) {
      return null
    }
    const childNodes = this.getItemsContainerElement().childNodes
    const prevWindowLength = prevState.lastShownItemIndex - prevState.firstShownItemIndex + 1
    if (childNodes.length !== prevWindowLength) {
      return null
    }
    const elementsById = new Map()
    let i = 0
    while (i < prevWindowLength) {
      const item = prevState.items[prevState.firstShownItemIndex + i]
      const itemId = this.getItemId(item)
      if (itemId === undefined || elementsById.has(itemId)) {
        return null
      }
      elementsById.set(itemId, {
        item,
        element: childNodes[i]
      })
      i++
    }
    const newItemIds = new Set()
    i = firstShownItemIndex
    while (i <= lastShownItemIndex) {
      const itemId = this.getItemId(items[i])
      if (itemId === undefined || newItemIds.has(itemId)) {
        return null
      }
      newItemIds.add(itemId)
      i++
    }
    return { elementsById, newItemIds }
  }

  /**
   * Renders the new shown-items window reusing already rendered elements
   * for the items whose IDs didn't change.
   *
   * `elementsById` maps an item ID to the currently rendered element for
   * that item along with the item object it was rendered from. Elements
   * whose items left the shown window have already been unmounted by the
   * caller, so `childNodes` contains exactly the surviving elements in
   * their previous relative order.
   */
  renderKeyed(elementsById, items, firstShownItemIndex, lastShownItemIndex) {
    const itemsContainerElement = this.getItemsContainerElement()
    // Walk the new window top-to-bottom, keeping, moving, re-rendering or
    // rendering an element for each position. An element already at its
    // position is left untouched because `insertBefore()` detaches an
    // element even when it's inserted at its current position.
    let childIndex = 0
    let i = firstShownItemIndex
    while (i <= lastShownItemIndex) {
      const item = items[i]
      const itemId = this.getItemId(item)
      const entry = elementsById.get(itemId)
      let element
      if (entry) {
        element = entry.element
        if (entry.item !== item) {
          // Same item ID but a different item object: re-render the item.
          // The re-rendered element is inserted before the old one and the
          // old one is unmounted, so it takes the old one's position.
          const reRenderedElement = this.renderItem(item)
          log('DOM: Re-render element for item ID', itemId)
          itemsContainerElement.insertBefore(reRenderedElement, element)
          this.unmountItem(element)
          element = reRenderedElement
        }
      } else {
        element = this.renderItem(item)
      }
      // Read the element at the position being filled only after the
      // possible re-render above: `insertBefore()` with a reference element
      // that is no longer a child of the container would append the element
      // to the end instead.
      const currentElement = itemsContainerElement.childNodes[childIndex] || null
      if (element !== currentElement) {
        if (currentElement) {
          log('DOM: Move element for item ID', itemId)
          itemsContainerElement.insertBefore(element, currentElement)
        } else {
          log('DOM: Append element for item ID', itemId)
          itemsContainerElement.appendChild(element)
        }
      }
      childIndex++
      i++
    }
  }

  // Public API. Should be "bound" to `this`.
  onUnmount = () => {
    warn('`.onUnmount()` instance method name is deprecated, use `.stop()` instance method name instead.')
    this.stop()
  }

  // Public API. Should be "bound" to `this`.
  destroy = () => {
    warn('`.destroy()` instance method name is deprecated, use `.stop()` instance method name instead.')
    this.stop()
  }

  // Public API.
  // Should be "bound" to `this`.
  stop = () => {
    this.virtualScroller.stop()
  }

  // Potentially public API in some hypothetical scenario.
  // Should be "bound" to `this`.
  start = () => {
    // Legacy feature:
    //
    // At the initial render, remove any accidental text nodes (like whitespace)
    // from the items container element.
    //
    // This also prevents weird behavior when someone accidentally tries to create
    // a `VirtualScroller` in a non-empty items container element.
    //
    if (this._isInitialRender) {
      this._isInitialRender = false
      //
      const itemsContainerElement = this.getItemsContainerElement()
      // Perhaps it should just throw an error in case the items container is not empty.
      // The legacy behavior is to automatically clear such items container element.
      while (itemsContainerElement.firstChild) {
        itemsContainerElement.removeChild(itemsContainerElement.firstChild)
      }
    }

    this.virtualScroller.start()
  }

  unmountItem(itemElement) {
    this.getItemsContainerElement().removeChild(itemElement)

    if (this.onItemUnmount) {
      this.onItemUnmount(itemElement)
    }
  }

  /**
   * @deprecated
   * `.onItemHeightChange()` has been renamed to `.onItemHeightDidChange()`.
   */
  onItemHeightChange(itemOrIndex) {
    warn('`.onItemHeightChange(item)` method was renamed to `.onItemHeightDidChange(item)`')
    this.onItemHeightDidChange(itemOrIndex)
  }

  onItemHeightDidChange(itemOrIndex) {
    this.virtualScroller.onItemHeightDidChange(itemOrIndex)
  }

  setItemState(itemOrIndex, newState) {
    this.virtualScroller.setItemState(itemOrIndex, newState)
  }

  /**
   * @deprecated
   * `.updateItems()` has been renamed to `.setItems(i)`.
   */
  updateItems(newItems, options) {
    warn('`.updateItems()` method was renamed to `.setItems(i)`')
    this.setItems(newItems, options)
  }

  setItems(newItems, options) {
    this.virtualScroller.setItems(newItems, options)
  }
}
