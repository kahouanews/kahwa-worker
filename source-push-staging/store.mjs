export class Store {
  constructor(db) { this.db=db; }
  async subscription(channel) {return this.db.prepare('SELECT * FROM subscriptions WHERE channel=?').bind(channel).first();}
  async verify(channel,topic,mode,expires,intentUntil) {
    await this.db.prepare('INSERT INTO subscriptions(channel,topic,mode,expires,intent_until) VALUES(?,?,?,?,?) ON CONFLICT(channel) DO UPDATE SET topic=excluded.topic,mode=excluded.mode,expires=excluded.expires,intent_until=excluded.intent_until WHERE subscriptions.intent_until<excluded.intent_until').bind(channel,topic,mode,expires,intentUntil).run();
  }
  async put(rows) {
    // D1 batch is transactional: failure rolls back the entire delivery.
    await this.db.batch(rows.map(r=>this.db.prepare('INSERT INTO inbox(id,channel,video,revision,trust,received,updated,payload) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(r.id,r.channel,r.video,r.revision,r.trust,r.received,r.updated,JSON.stringify(r))));
  }
  async list(trust) {
    const result=await this.db.prepare('SELECT payload FROM inbox WHERE trust=? AND acked=0 ORDER BY received,id LIMIT 20').bind(trust).all();
    // One corrupt payload must not fail the whole listing (wk-sps-store-F05):
    // skip unparsable rows so healthy candidates still list.
    const items=[];
    for (const r of result.results) { try { items.push(JSON.parse(r.payload)); } catch { /* skip */ } }
    return items;
  }
  async ack(id) {
    // Idempotent receipt only, not a publication result or permission.
    return this.db.prepare('UPDATE inbox SET acked=1 WHERE id=? RETURNING id').bind(id).first();
  }
}
