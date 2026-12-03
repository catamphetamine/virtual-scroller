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
      updateItemElement,
      getItemId,
      readyToStart,
      readyToRender,
      ...restOptions
    } = options

    // `onMount()` option is deprecated due to no longer being used.
    // If someone thinks there's a valid use case for it, create an issue.
    this._onMount = onMount

    this._getItemId = getItemId
    this._updateItemElement = updateItemElement

    this.onItemUnmount = onItemUnmount

    this.virtualScroller = new VirtualScrollerCore(
      this.getItemsContainerElement,
      items,
      {
        ...restOptions,
        getItemId,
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

    // (optimization)
    // It could perform an intelligent "incremental" re-render if the `items` array reference stayed the same.
    // The individual elements of `items` array might've changed: some elements could be prepended or appended.
    const isIncrementalRerender = prevState && items === prevState.items && items.length > 0

    // (optimization)
    //
    // Even when new `items` array is passed, it could still identify previously-encountered items
    // by calling `getItemId(item)` function, and for those items it could then reuse their existing DOM Elements.
    //
    // The idea of implementing this feature was originally submitted by Pavel Buzdin:
    // https://github.com/catamphetamine/virtual-scroller/pull/24
    //
    const isCreateOrUpdateRerender = prevState && this._getItemId && this._updateItemElement

    // If it's an "incremental" rerender, then remove no-longer-visible items from the DOM tree.
    if (isIncrementalRerender) {
      // Find no-longer-visible items — those're items that used to be visible
      // at the previous render but are no longer visible at the current render.
      //
      // To find such items, it iterates though the item indexes and finds an intersection
      // between the previously-visible items range and the newly-visible items range.
      // The item index is being decremented instead of incremented here
      // because calling `itemsContainerElement.removeChild()` on an item's element
      // will shift the indexes of all items after it, so it has to start from the end
      // of the list and move to the beginning of it.
      let i = prevState.lastShownItemIndex
      while (i >= prevState.firstShownItemIndex) {
        if (i >= firstShownItemIndex && i <= lastShownItemIndex) {
          // The item is still visible. Don't remove it from the DOM tree.
        } else {
          log('DOM: Remove element for item index', i)
          // The item is no longer visible. Remove it from the DOM tree.
          this.unmountItem(itemsContainerElement.childNodes[i - prevState.firstShownItemIndex])
        }
        i--
      }

      // Add new visible items to the DOM tree.
      // The items could be added either by prepending or appending them to the currently-rendered list.
      // Whether it should prepend or append is decided based on the item's position in the new array.
      let isPrependingNewItems = true
      const prependNewItemsBeforeItemElement = itemsContainerElement.firstChild
      i = firstShownItemIndex
      while (i <= lastShownItemIndex) {
        if (i >= prevState.firstShownItemIndex && i <= prevState.lastShownItemIndex) {
          // Found the first item that was already rendered at the previous render.
          // Because this item, and any items after it, will be retained,
          // the mode should be switched from "prepend items to the list" to
          // "append items to the list".
          if (isPrependingNewItems) {
            isPrependingNewItems = false
          }
        } else {
          log(`DOM: ${isPrependingNewItems ? 'Pre' : 'Ap'}pend element for item index`, i)
          const item = this.renderItem(items[i])
          if (isPrependingNewItems) {
            // Prepend `item` to `itemsContainerElement`, i.e. insert it before the items
            // that're remain from the previous render.
            itemsContainerElement.insertBefore(item, prependNewItemsBeforeItemElement)
          } else {
            // Append `item` to `itemsContainerElement`.
            itemsContainerElement.appendChild(item)
          }
        }
        i++
      }
    } else if (isCreateOrUpdateRerender) {
      // If it's a "patch where it can" re-render, see which item elements could be retained (and patched).
      const itemsForPreviousRender = prevState.items.slice(prevState.firstShownItemIndex, prevState.lastShownItemIndex + 1)
      const itemIdsForPreviousRender = itemsForPreviousRender.map(this._getItemId)
      const itemIdsForFutureRender = items.slice(firstShownItemIndex, lastShownItemIndex + 1).map(this._getItemId)
      const stillRenderedItemIds = itemIdsForPreviousRender.filter((itemId) => itemIdsForFutureRender.indexOf(itemId) >= 0)

      // Remove the DOM Elements for no-longer-rendered items.
      // Start from the end of the list and move towards the start of the list
      // because removing a DOM element changes the indexes of all elements after it.
      let itemElementIndexInPreviousRender = itemIdsForPreviousRender.length - 1
      while (itemElementIndexInPreviousRender >= 0) {
        // If the item with this `id` is no longer rendered, detach its element from the DOM tree.
        if (itemIdsForFutureRender.indexOf(itemIdsForPreviousRender[itemElementIndexInPreviousRender]) < 0) {
          this.unmountItem(itemsContainerElement.childNodes[itemElementIndexInPreviousRender])
        }
        itemElementIndexInPreviousRender--
      }

      // For each element of the new `items` array, see which ones can just be "patched"
      // and which ones have to be re-rendered from scratch.
      let indexOfPrevItemInStillRenderedItems = -1
      let indexOfThisItemInNewItemsArray = firstShownItemIndex
      while (indexOfThisItemInNewItemsArray <= lastShownItemIndex) {
        const itemId = this._getItemId(items[indexOfThisItemInNewItemsArray])
        const indexOfThisItemInStillRenderedItems = stillRenderedItemIds.indexOf(itemId)
        let didPatchTheItemElement
        console.log('@@@@@@@ itemId', itemId)
        console.log('@@@@@@@ stillRenderedItemIds', stillRenderedItemIds)
        console.log('@@@@@@@ indexOfThisItemInStillRenderedItems', indexOfThisItemInStillRenderedItems)
        console.log()
        if (indexOfThisItemInStillRenderedItems >= 0) {
          // Check that the order of the items is preserved between the previous render and this new render.
          if (indexOfThisItemInStillRenderedItems > indexOfPrevItemInStillRenderedItems) {
            log('DOM: Update element for item index', indexOfThisItemInNewItemsArray)
            // The order of the items is preserved in the new render.
            if (this._updateItemElement(
              itemsContainerElement.childNodes[indexOfThisItemInStillRenderedItems],
              items[indexOfThisItemInNewItemsArray],
              itemsForPreviousRender[itemIdsForPreviousRender.indexOf(itemId)]
            )) {
              indexOfPrevItemInStillRenderedItems = indexOfThisItemInStillRenderedItems
              didPatchTheItemElement = true
            }
          }
          if (!didPatchTheItemElement) {
            // Remove this item from the list of "still rendered" ones, and from screen.
            // Do that only if the item is out of order rather than when it has a duplicate `id`.
            if (indexOfThisItemInStillRenderedItems > indexOfPrevItemInStillRenderedItems) {
              // This item is either out of order, or has a duplicate `id`, or its element couldn't be patched.
              // The item's element therefore has to be detached from the DOM tree and re-created "from scratch".
              this.unmountItem(itemsContainerElement.childNodes[indexOfThisItemInStillRenderedItems])
              // Remove this item from the list of "still rendered" ones.
              stillRenderedItemIds.splice(indexOfThisItemInStillRenderedItems, 1)
            }
          }
        }

        // If the element for this item couldn't be "patched" — either because it doesn't exist
        // or because it's out of order — then `indexOfPrevItemInStillRenderedItems` variable
        // will not be updated, and the element for this item will have to be inserted "from scratch".
        if (!didPatchTheItemElement) {
          log('DOM: Insert element for item index', indexOfThisItemInNewItemsArray)
          const item = this.renderItem(items[indexOfThisItemInNewItemsArray])
          const prependBeforeItemElement = itemsContainerElement.childNodes[indexOfThisItemInNewItemsArray - firstShownItemIndex]
          if (prependBeforeItemElement) {
            itemsContainerElement.insertBefore(item, prependBeforeItemElement)
          } else {
            itemsContainerElement.appendChild(item)
          }
        }

        // Proceed with the next item.
        indexOfThisItemInNewItemsArray++
      }
    } else {
      // The new `items` don't seem to have anything in common with the previous ones,
      // so the list should be re-rendered from scratch. This means that all currently-rendered
      // item elements should be removed from the DOM tree.
      log('DOM: Rerender the list from scratch')
      while (itemsContainerElement.firstChild) {
        this.unmountItem(itemsContainerElement.firstChild)
      }

      // Add new visible items to the DOM tree.
      let i = firstShownItemIndex
      while (i <= lastShownItemIndex) {
        log('DOM: Append element for item index', i)
        itemsContainerElement.appendChild(this.renderItem(items[i]))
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
   * `.updateItems()` has been renamed to `.setItems()`.
   */
  updateItems(newItems, options) {
    warn('`.updateItems()` method was renamed to `.setItems(i)`')
    this.setItems(newItems, options)
  }

  setItems(newItems, options) {
    this.virtualScroller.setItems(newItems, options)
  }
}