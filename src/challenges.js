// Missions. Each one gets a fresh empty universe, sets it up with `setup`,
// and is checked every frame with `update`. `onEvent` hears game events:
//   'merge' {s, v}  — s swallowed v      'lost' {body}  — a body was destroyed or escaped
//   'supernova' {manual}                 'teleport' {body}
// Time is measured in simulation time, so warp speed helps you finish faster.

export const CHALLENGES = [
  {
    id: 'clockwork',
    title: 'Clockwork',
    icon: '🪐',
    desc: 'A lone star waits. Put 3 or more planets or gas giants into orbit, then keep every one of them alive for 300 time units.',
    setup(api) { api.star('Helios', 1500); this.hold = 0; this.lost = false; },
    update(api, dt) {
      const n = api.count(b => b.type === 'planet' || b.type === 'gas');
      if (this.lost) { this.hold = 0; this.lost = false; }
      this.hold = n >= 3 ? this.hold + dt : 0;
      return { progress: this.hold / 300, status: n < 3 ? `Worlds in orbit: ${n} / 3` : `Holding steady: ${this.hold.toFixed(0)} / 300` };
    },
    onEvent(type, d) { if (type === 'lost' && (d.body.type === 'planet' || d.body.type === 'gas')) this.lost = true; }
  },
  {
    id: 'goldilocks',
    title: 'Goldilocks',
    icon: '🌍',
    desc: 'Not too hot, not too cold. Get 3 habitable worlds (rocky planets in the green zone) at the same time and hold for 60 time units.',
    setup(api) { api.star('Sol', 2000); this.hold = 0; },
    update(api, dt) {
      const n = api.habitable();
      this.hold = n >= 3 ? this.hold + dt : 0;
      return { progress: this.hold / 60, status: n < 3 ? `Habitable worlds: ${n} / 3` : `Life is thriving: ${this.hold.toFixed(0)} / 60` };
    }
  },
  {
    id: 'feast',
    title: 'Feed the Beast',
    icon: '🕳️',
    desc: 'The black hole is hungry. Make it devour 5 stars. Tip: drag to throw stars right at it.',
    setup(api) { api.blackhole('The Maw', 4000); this.eaten = 0; },
    update() { return { progress: this.eaten / 5, status: `Stars devoured: ${this.eaten} / 5` }; },
    onEvent(type, d) { if (type === 'merge' && d.s.type === 'blackhole' && d.v.type === 'star') this.eaten++; }
  },
  {
    id: 'overload',
    title: 'Stellar Overload',
    icon: '💥',
    noDetonate: true,
    desc: 'Titan is a heavyweight star. Feed it until it collapses at 8,000 mass and goes supernova. No detonate button allowed!',
    setup(api) { api.star('Titan', 6500); this.done = false; },
    update(api) {
      const m = api.maxStarMass();
      return { progress: this.done ? 1 : Math.min(0.99, Math.max(0, (m - 6500) / 1500)), status: this.done ? 'Kaboom!' : `Heaviest star: ${(m / 1000).toFixed(2)}k / 8.00k`, done: this.done };
    },
    onEvent(type, d) { if (type === 'supernova' && !d.manual) this.done = true; }
  },
  {
    id: 'courier',
    title: 'Wormhole Courier',
    icon: '🌀',
    desc: 'Deliver a comet through the wormhole. Place comets and throw them so they fly into a gate.',
    setup(api) { api.star('Vega', 1500); api.wormholePair([90, 0, -40], [-120, 0, 80]); this.done = false; },
    update() { return { progress: this.done ? 1 : 0, status: this.done ? 'Delivered!' : 'Comets delivered: 0 / 1', done: this.done }; },
    onEvent(type, d) { if (type === 'teleport' && d.body.type === 'comet') this.done = true; }
  }
];
