/** The front desk reads a loyalty card with its camera. Where a browser can't read codes, the button stays away: a scanner or the phone's own camera does the same. */
const open = document.querySelector('[data-scan]'), box = document.getElementById('scan')
if (open && box && 'BarcodeDetector' in window && navigator.mediaDevices?.getUserMedia && (await BarcodeDetector.getSupportedFormats().catch(() => [])).includes('qr_code')) {
  open.hidden = false
  const video = box.querySelector('video'), said = box.querySelector('[role=status]'), aim = said.textContent, reader = new BarcodeDetector({ formats: ['qr_code'] })
  let film
  const stop = () => { film?.getTracks().forEach((t) => t.stop()); film = undefined; video.srcObject = null }
  box.addEventListener('toggle', async (e) => {
    if (e.newState !== 'open') return stop()
    said.textContent = aim
    try { film = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }) } catch { said.textContent = box.dataset.none; return }
    // It may have been closed while the browser asked about the camera.
    if (!box.matches(':popover-open')) return stop()
    video.srcObject = film; await video.play().catch(() => {})
    while (film) {
      for (const { rawValue } of await reader.detect(video).catch(() => [])) {
        // Only the code is taken, never an address that somebody else made.
        const code = /\/desk\/c\/([\w-]{16})$/.exec(rawValue)?.[1]
        if (code) { stop(); location.assign(`/desk?card=${code}`); return }
      }
      await new Promise((go) => setTimeout(go, 200))
    }
  })
  addEventListener('pagehide', stop)
}
