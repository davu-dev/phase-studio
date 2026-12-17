// One same-origin checkpoint survives as long as a playing client does.
// A lease handles closed tabs which cannot send the normal leave message.
const clients = new Map()
let point, pulse
function update() {
  for (const [port, seen] of clients) {
    if (Date.now() - seen > 5000) clients.delete(port)
    else port.postMessage(point ?? null)
  }
  if (!clients.size) {
    clearInterval(pulse)
    point = pulse = undefined
  }
}
self.onconnect = ({ ports: [port] }) => {
  port.onmessage = ({ data }) => {
    if (data.leave) {
      clients.delete(port)
      port.close()
    } else {
      clients.set(port, Date.now())
      if (data.alive) return
      if (data.anchor) point = data.anchor
      pulse ??= setInterval(update, 200)
    }
    update()
  }
}
