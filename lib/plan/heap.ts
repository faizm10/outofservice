/** Minimal binary heap of (priority, value) pairs. */
export class Heap {
  private p: number[] = [];
  private v: number[] = [];
  get size() { return this.p.length; }
  push(pr: number, val: number) {
    const { p, v } = this;
    let i = p.push(pr) - 1;
    v.push(val);
    while (i > 0) {
      const u = (i - 1) >> 1;
      if (p[u] <= p[i]) break;
      [p[u], p[i]] = [p[i], p[u]]; [v[u], v[i]] = [v[i], v[u]];
      i = u;
    }
  }
  pop(): [number, number] {
    const { p, v } = this;
    const top: [number, number] = [p[0], v[0]];
    const lp = p.pop()!, lv = v.pop()!;
    if (p.length) {
      p[0] = lp; v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < p.length && p[l] < p[m]) m = l;
        if (r < p.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [p[m], p[i]] = [p[i], p[m]]; [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
}
