import {DurableObject} from 'cloudflare:workers';

// Everything the server keeps: invite codes, and how much each used per month. No names, books or questions.
export const month = () => new Date().toISOString().slice(0, 7);
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O or 1/I/L

export class Ledger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, created TEXT, active INTEGER DEFAULT 1)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS usage (code TEXT, month TEXT, questions INTEGER DEFAULT 0, micros INTEGER DEFAULT 0, PRIMARY KEY (code, month))');
  }
  create() {
    let code = '';
    while (code.length < 8) { const n = crypto.getRandomValues(new Uint8Array(1))[0]; if (n < 248) code += LETTERS[n % 31]; }
    this.sql.exec('INSERT INTO codes (code, created) VALUES (?, ?)', code, new Date().toISOString().slice(0, 10));
    return code;
  }
  setActive(code, on) { this.sql.exec('UPDATE codes SET active = ? WHERE code = ?', on ? 1 : 0, code); }
  list() {
    return this.sql.exec('SELECT c.code, c.created, c.active, COALESCE(u.questions, 0) AS questions, COALESCE(u.micros, 0) AS micros FROM codes c LEFT JOIN usage u ON u.code = c.code AND u.month = ? ORDER BY c.created DESC, c.rowid DESC', month()).toArray();
  }
  used(code) { return this.sql.exec('SELECT questions, micros FROM usage WHERE code = ? AND month = ?', code, month()).toArray()[0] || {questions: 0, micros: 0}; }
  valid(code) { return !!this.sql.exec('SELECT 1 FROM codes WHERE code = ? AND active = 1', code).toArray().length; }
  // Hold the most a request could cost before it runs, so requests sent together can't pass a limit
  reserve(code, questions, micros, limits) {
    if (!this.valid(code)) return {no: 'bad_code'};
    const u = this.used(code), m = month();
    if (u.questions + questions > limits.questions || u.micros + micros > limits.micros) return {no: 'limit'};
    if (this.sql.exec('SELECT COALESCE(SUM(micros), 0) AS n FROM usage WHERE month = ?', m).one().n + micros > limits.total) return {no: 'closed'};
    this.add(code, m, questions, micros);
    return {month: m};
  }
  add(code, m, questions, micros) {
    this.sql.exec('INSERT INTO usage VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET questions = questions + ?3, micros = micros + ?4', code, m, questions, micros);
  }
}
