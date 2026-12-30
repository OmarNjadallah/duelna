// Shows an alert when one arrives, and opens the right page when it is tapped.
addEventListener('push', (e) => {
  const d = e.data?.json() ?? {}
  e.waitUntil(registration.showNotification(d.title, { body: d.body, tag: d.tag, renotify: !!d.tag, icon: '/icon-192.png', data: d.url }))
})
addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil((async () => {
    const url = new URL(e.notification.data ?? '/', location.origin).href
    const [open] = await clients.matchAll({ type: 'window' })
    return open ? (await open.navigate(url))?.focus() : clients.openWindow(url)
  })())
})
