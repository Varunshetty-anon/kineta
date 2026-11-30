export class Bus {
  constructor() {
    this.map = new Map()
  }
  on(evt, fn) {
    if (!this.map.has(evt)) this.map.set(evt, new Set())
    this.map.get(evt).add(fn)
    return () => this.map.get(evt)?.delete(fn)
  }
  emit(evt, ...args) {
    const set = this.map.get(evt)
    if (!set) return
    for (const fn of [...set]) {
      try {
        fn(...args)
      } catch (err) {
        console.error(`[bus] ${evt} handler failed`, err)
      }
    }
  }
}

export const bus = new Bus()
