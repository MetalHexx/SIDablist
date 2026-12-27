/** Whether a page is the app's own window: DevTools windows are targets too, and are not it. */
export function isAppPage(page) {
  return !page.url().startsWith('devtools://');
}

/** The first of `pages` that is the app's window, or undefined. */
export function findAppPage(pages) {
  return pages.find(isAppPage);
}
