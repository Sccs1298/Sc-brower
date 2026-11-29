// Operations: error log (server + browsers), support tickets, simple per-key rate limits.
// Everything stays on our own server: no third-party tracking service sees player data.
const CAP_ERRORS = 300; const CAP_TICKETS = 500;
const clip = (s, n) => String(s ?? '').slice(0, n);

export class Ops {
  constructor(store) {
    this.store = store;
    store.data.errlog ??= [];
    store.data.tickets ??= [];
    this.hits = new Map(); // key -> [ms]
  }

  /** true if `key` already did `limit` things in the last `windowMs`. */
  limited(key, limit, windowMs) {
    const now = Date.now(); const a = (this.hits.get(key) || []).filter((t) => now - t < windowMs);
    if (a.length >= limit) { this.hits.set(key, a); return true; }
    a.push(now); this.hits.set(key, a);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.length || now - v[v.length - 1] > windowMs) this.hits.delete(k);
    return false;
  }

  /** Same message from the same place is folded into one row with a counter. */
  error({ where, msg, stack, src, line, ua, build, user }) {
    const e = { where: clip(where, 20), msg: clip(msg, 300), stack: clip(stack, 1200), src: clip(src, 200), line: Number(line) || null, ua: clip(ua, 160), build: clip(build, 40), user: clip(user, 30) };
    const key = `${e.where}|${e.msg}|${e.src}|${e.line}`;
    const log = this.store.data.errlog; const hit = log.find((x) => x.key === key);
    if (hit) { hit.count++; hit.last = new Date().toISOString(); if (e.user) hit.user = e.user; }
    else { log.push({ key, ...e, count: 1, first: new Date().toISOString(), last: new Date().toISOString() }); if (log.length > CAP_ERRORS) log.splice(0, log.length - CAP_ERRORS); }
    this.store.save();
  }

  ticket(u, { text, screen, build, lastError }) {
    const t = clip(text, 2000).trim(); if (t.length < 3) throw new Error('כתוב כמה מילים על הבעיה');
    const row = { id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at: new Date().toISOString(), userId: u.id, name: u.name, text: t, screen: clip(screen, 30), build: clip(build, 40), lastError: clip(lastError, 300), status: 'open' };
    const list = this.store.data.tickets; list.push(row); if (list.length > CAP_TICKETS) list.splice(0, list.length - CAP_TICKETS);
    this.store.audit('ticket', { userId: u.id, id: row.id }); this.store.save();
    return row.id;
  }

  closeTicket(id) { const t = this.store.data.tickets.find((x) => x.id === id); if (!t) throw new Error('not found'); t.status = 'done'; t.doneAt = new Date().toISOString(); this.store.save(); return t; }
}
