import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';

export const token = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export const CLOUD_KEYS = new Set(['chartise-public-v1','chartise-public-market-watch-v1','chartise-public-watchlists-v2','chartise-pine-draft-v1','chartise-public-paper-replay-v2']);
const MAX_ITEM = 768 * 1024, MAX_CLOUD = 2 * 1024 * 1024;
export const MAX_ALERT_SYMBOLS = 24;
export class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS sso_flow(state TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, user_id TEXT, platform_session TEXT, completion_hash TEXT);
    CREATE TABLE IF NOT EXISTS chart_session(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,platform_session TEXT NOT NULL,expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS session_expiry ON chart_session(expires_at);
    CREATE TABLE IF NOT EXISTS cloud_item(user_id TEXT NOT NULL,key TEXT NOT NULL,value TEXT,version INTEGER NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(user_id,key));
    CREATE TABLE IF NOT EXISTS price_alert(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,symbol TEXT NOT NULL,condition TEXT NOT NULL,threshold REAL NOT NULL,created_at INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'active',last_price REAL,last_quote_at INTEGER,last_poll_at INTEGER,trigger_price REAL,triggered_at INTEGER,read_at INTEGER);
    CREATE INDEX IF NOT EXISTS alert_user ON price_alert(user_id,created_at);
    CREATE INDEX IF NOT EXISTS alert_active ON price_alert(state,symbol);
    CREATE TABLE IF NOT EXISTS paper_account(user_id TEXT PRIMARY KEY,version INTEGER NOT NULL,value TEXT NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS paper_symbol(user_id TEXT NOT NULL,symbol TEXT NOT NULL,PRIMARY KEY(user_id,symbol));
    CREATE TABLE IF NOT EXISTS paper_command(user_id TEXT NOT NULL,id TEXT NOT NULL,hash TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,id));
    CREATE INDEX IF NOT EXISTS paper_command_expiry ON paper_command(created_at);
  `);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  return {
    close: () => db.close(),
    cleanup(now = Date.now()) {
      run('DELETE FROM sso_flow WHERE expires_at <= ?',now);
      run('DELETE FROM chart_session WHERE expires_at <= ?',now);
      run('DELETE FROM paper_command WHERE created_at < ?',now-7*86400000);
    },
    beginFlow(browser, now = Date.now()) {
      this.cleanup(now);
      if (get('SELECT COUNT(*) AS n FROM sso_flow').n >= 10000) throw new HttpError(503,'SSO_BUSY');
      const state = token();
      run('INSERT INTO sso_flow(state,browser_hash,expires_at) VALUES(?,?,?)',digest(state),digest(browser),now+300000);
      return state;
    },
    completeFlow(state, userId, platformSession, completionCode, now = Date.now()) {
      if (!validToken(state) || !validToken(completionCode) || !validId(userId) || !validId(platformSession)) throw new HttpError(400,'INVALID_IDENTITY');
      const result = run('UPDATE sso_flow SET user_id=?,platform_session=?,completion_hash=? WHERE state=? AND expires_at>? AND user_id IS NULL',userId,platformSession,digest(completionCode),digest(state),now);
      if (!result.changes) throw new HttpError(409,'FLOW_EXPIRED_OR_USED');
    },
    consumeFlow(state,browser,completionCode,previousSession,now=Date.now()) {
      if (!validToken(state) || !validToken(browser) || !validToken(completionCode)) throw new HttpError(400,'INVALID_FLOW');
      return transaction(() => {
        const flow = get('SELECT * FROM sso_flow WHERE state=? AND browser_hash=? AND completion_hash=? AND expires_at>? AND user_id IS NOT NULL',digest(state),digest(browser),digest(completionCode),now);
        if (!flow) throw new HttpError(400,'INVALID_FLOW');
        run('DELETE FROM sso_flow WHERE state=?',digest(state));
        if (validToken(previousSession)) run('DELETE FROM chart_session WHERE token_hash=?',digest(previousSession));
        const secret = token();
        run('INSERT INTO chart_session VALUES(?,?,?,?)',digest(secret),flow.user_id,flow.platform_session,now+12*3600000);
        return secret;
      });
    },
    session(secret,now=Date.now()) {
      if (!validToken(secret)) return null;
      return get('SELECT user_id,platform_session,expires_at FROM chart_session WHERE token_hash=? AND expires_at>?',digest(secret),now) ?? null;
    },
    revoke(secret) { if(validToken(secret)) run('DELETE FROM chart_session WHERE token_hash=?',digest(secret)); },
    listCloud(userId) { return all('SELECT key,value,version,updated_at FROM cloud_item WHERE user_id=?',userId); },
    saveCloud(userId,key,value,version,now=Date.now()) {
      if (!CLOUD_KEYS.has(key) || (value!==null && typeof value!=='string') || !Number.isSafeInteger(version) || version<0) throw new HttpError(400,'INVALID_CLOUD_ITEM');
      const size = value===null ? 0 : Buffer.byteLength(value);
      if (size>MAX_ITEM) throw new HttpError(413,'CLOUD_ITEM_TOO_LARGE');
      if (value!==null && key!=='chartise-pine-draft-v1') {try {JSON.parse(value);} catch {throw new HttpError(400,'INVALID_JSON');}}
      return transaction(() => {
        const old = get('SELECT value,version FROM cloud_item WHERE user_id=? AND key=?',userId,key);
        if ((old?.version ?? 0)!==version) throw new HttpError(409,'CLOUD_CONFLICT');
        const used = get('SELECT COALESCE(SUM(length(CAST(value AS BLOB))),0) AS size FROM cloud_item WHERE user_id=? AND key<>?',userId,key).size;
        if (used+size>MAX_CLOUD) throw new HttpError(413,'CLOUD_QUOTA');
        const next=version+1;
        run('INSERT INTO cloud_item VALUES(?,?,?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value,version=excluded.version,updated_at=excluded.updated_at',userId,key,value,next,now);
        return {key,version:next,updated_at:now};
      });
    },
    createAlert(userId,{symbol,condition,threshold},now=Date.now()) {
      if (typeof symbol!=='string' || !/^[A-Z0-9_.-]{1,32}$/.test(symbol) || !['above','below','cross_up','cross_down'].includes(condition) || typeof threshold!=='number' || !Number.isFinite(threshold) || threshold<=0 || threshold>1e12) throw new HttpError(400,'INVALID_ALERT');
      return transaction(() => {
        if (get("SELECT COUNT(*) AS n FROM price_alert WHERE user_id=? AND state='active'",userId).n>=20) throw new HttpError(409,'ALERT_LIMIT');
        if (get("SELECT COUNT(*) AS n FROM price_alert WHERE state='active'").n>=1000) throw new HttpError(503,'ALERT_CAPACITY');
        if (!get("SELECT 1 FROM (SELECT symbol FROM price_alert WHERE state='active' UNION SELECT symbol FROM paper_symbol) WHERE symbol=?",symbol) && get("SELECT COUNT(*) AS n FROM (SELECT symbol FROM price_alert WHERE state='active' UNION SELECT symbol FROM paper_symbol)").n>=MAX_ALERT_SYMBOLS) throw new HttpError(503,'SYMBOL_CAPACITY');
        // Keep triggered history; require explicit deletion before creating unbounded history.
        if (get('SELECT COUNT(*) AS n FROM price_alert WHERE user_id=?',userId).n>=1000) throw new HttpError(409,'ALERT_HISTORY_LIMIT');
        const id=token();
        run('INSERT INTO price_alert(id,user_id,symbol,condition,threshold,created_at) VALUES(?,?,?,?,?,?)',id,userId,symbol,condition,threshold,now);
        return get('SELECT * FROM price_alert WHERE id=?',id);
      });
    },
    listAlerts(userId) { return all('SELECT id,symbol,condition,threshold,created_at,state,last_price,last_quote_at,last_poll_at,trigger_price,triggered_at,read_at FROM price_alert WHERE user_id=? ORDER BY created_at DESC',userId); },
    cancelAlert(userId,id) { return run("UPDATE price_alert SET state='cancelled' WHERE user_id=? AND id=? AND state='active'",userId,id).changes; },
    deleteAlert(userId,id) { return run("DELETE FROM price_alert WHERE user_id=? AND id=? AND state<>'active'",userId,id).changes; },
    readAlert(userId,id,now=Date.now()) { return run("UPDATE price_alert SET read_at=COALESCE(read_at,?) WHERE user_id=? AND id=? AND state='triggered'",now,userId,id).changes; },
    paperAccount(userId) {
      const row=get('SELECT version,value FROM paper_account WHERE user_id=?',userId);
      return row?{version:row.version,account:JSON.parse(row.value)}:{version:0,account:null};
    },
    paperUsers() {return all('SELECT DISTINCT user_id FROM paper_symbol ORDER BY user_id').map(row=>row.user_id);},
    paperCommand(userId,id,hash) {
      const previous=get('SELECT hash FROM paper_command WHERE user_id=? AND id=?',userId,id);
      if(previous&&previous.hash!==hash)throw new HttpError(409,'COMMAND_ID_REUSED');
      return Boolean(previous);
    },
    savePaper(userId,version,account,symbols,command=null,now=Date.now()) {
      return transaction(()=>{
        if(command&&this.paperCommand(userId,command.id,command.hash))return this.paperAccount(userId);
        const old=this.paperAccount(userId);
        if(old.version!==version)throw new HttpError(409,'PAPER_CONFLICT');
        const other=all("SELECT symbol FROM price_alert WHERE state='active' UNION SELECT symbol FROM paper_symbol WHERE user_id<>?",userId).map(row=>row.symbol);
        if(new Set([...other,...symbols]).size>MAX_ALERT_SYMBOLS)throw new HttpError(503,'SYMBOL_CAPACITY');
        if(symbols.length&&!get('SELECT 1 FROM paper_symbol WHERE user_id=?',userId)&&get('SELECT COUNT(DISTINCT user_id) AS n FROM paper_symbol').n>=500)throw new HttpError(503,'PAPER_CAPACITY');
        const value=JSON.stringify(account);
        if(Buffer.byteLength(value)>1024*1024)throw new HttpError(409,'PAPER_HISTORY_LIMIT');
        const next=version+1;
        run('INSERT INTO paper_account VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET version=excluded.version,value=excluded.value,updated_at=excluded.updated_at',userId,next,value,now);
        run('DELETE FROM paper_symbol WHERE user_id=?',userId);
        for(const symbol of new Set(symbols))run('INSERT INTO paper_symbol VALUES(?,?)',userId,symbol);
        if(command)run('INSERT INTO paper_command VALUES(?,?,?,?)',userId,command.id,command.hash,now);
        return {version:next,account};
      });
    },
    activeSymbols() { return all("SELECT DISTINCT symbol FROM price_alert WHERE state='active' ORDER BY symbol").map(x=>x.symbol); },
    observe(symbol,quote,now=Date.now()) {
      return transaction(() => {
        run("UPDATE price_alert SET last_poll_at=? WHERE symbol=? AND state='active'",now,symbol);
        if (!quote || !Number.isFinite(quote.price) || quote.price<=0 || !Number.isFinite(quote.time) || quote.time<now-30000 || quote.time>now+5000) return 0;
        let triggered=0;
        for (const a of all("SELECT * FROM price_alert WHERE symbol=? AND state='active'",symbol)) {
          if (quote.time<a.created_at || (a.last_quote_at!==null && quote.time<=a.last_quote_at)) continue;
          const p=quote.price,v=a.threshold,last=a.last_price;
          const hit=a.condition==='above'?p>=v:a.condition==='below'?p<=v:a.condition==='cross_up'?last!==null&&last<v&&p>=v:last!==null&&last>v&&p<=v;
          if(hit) {run("UPDATE price_alert SET state='triggered',last_price=?,last_quote_at=?,trigger_price=?,triggered_at=? WHERE id=? AND state='active'",p,quote.time,p,quote.time,a.id); triggered++;}
          else run("UPDATE price_alert SET last_price=?,last_quote_at=? WHERE id=? AND state='active'",p,quote.time,a.id);
        }
        return triggered;
      });
    }
  };
}
