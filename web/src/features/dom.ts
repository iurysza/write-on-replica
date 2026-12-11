// Typed lookups of the page's fixed elements (web/index.html). A missing element is a broken
// page, so these throw at once rather than leave a null to fail later in a listener.

type ElementType<T extends Element> = abstract new (...args: never[]) => T;

/** The element with `id`, which must be a `type`. */
export function byId<T extends Element>(id: string, type: ElementType<T>): T {
  const found = document.getElementById(id);

  if (!(found instanceof type)) throw new Error(`#${id} is missing or not a ${type.name}`);

  return found;
}

/** The first element under `root` that matches `selector`, which must be a `type`. */
export function within<T extends Element>(root: ParentNode, selector: string, type: ElementType<T>): T {
  const found = root.querySelector(selector);

  if (!(found instanceof type)) throw new Error(`${selector} is missing or not a ${type.name}`);

  return found;
}

/** The nearest element at or above an event's target that matches `selector`, or null. */
export function closestTo(target: EventTarget | null, selector: string): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const found = target.closest(selector);

  return found instanceof HTMLElement ? found : null;
}
