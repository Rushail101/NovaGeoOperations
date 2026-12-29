// Local stand-in for Supabase (sign-in, tables, functions, files) over the real setup.sql. For testing only: node tools/fake-supabase.mjs
import http from 'node:http'
import { makeDb } from './db.mjs'
// OLD=1 starts with the old app's sample data, transferred
const old = process.env.OLD && (await import('./test-transfer.mjs'))
const db = await makeDb(old ? (d) => old.oldApp(d) : undefined)
if (old) await db.exec(await (await import('node:fs/promises')).readFile(new URL('../transfer.sql', import.meta.url), 'utf8'))
const files = new Map(); let failUploads = false, chain = Promise.resolve()
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const session = (u) => { const exp = Math.floor(Date.now() / 1000) + 86400, user = { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', user_metadata: u.raw_user_meta_data }; return { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: u.id, exp })}.x`, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user } }
const as = async (uid, fn) => { await db.exec(`reset role; select set_config('app.uid','${uid || ''}',false); set role ${uid ? 'authenticated' : 'anon'}`); try { return await fn() } finally { await db.exec('reset role') } }
async function handle(req, body) {
  const u = new URL(req.url, 'http://x'), p = u.pathname, tok = (req.headers.authorization || '').split('.')[1]; let uid = null
  try { uid = JSON.parse(Buffer.from(tok, 'base64url')).sub } catch {}
  const J = () => JSON.parse(body.toString() || '{}')
  if (p === '/test/fail') { failUploads = u.searchParams.get('on') === '1'; return [200, {}] }
  if (p === '/test/files') return [200, [...files].map(([k, v]) => ({ k, type: v.type, size: v.data.length }))]
  if (p === '/auth/v1/signup') { const { email, password, data } = J(); if (/@ops\.local$/.test(email)) return [400, { error_code: 'email_address_invalid', msg: `Email address "${email}" is invalid` }]; try { return [200, session((await db.query('insert into auth.users (email, pw, raw_user_meta_data) values ($1,$2,$3) returning *', [email, password, data])).rows[0])] } catch { return [422, { msg: 'User already registered' }] } }
  if (p === '/auth/v1/token') { const { email, password } = J(); const r = (await db.query('select * from auth.users where email=$1 and case when encrypted_password is null then pw=$2 else encrypted_password = extensions.crypt($2, encrypted_password) end', [email, password])).rows[0]; if (r) await db.query('update auth.users set last_sign_in_at = now() where id = $1', [r.id]); return r ? [200, session(r)] : [400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' }] }
  if (p === '/auth/v1/user' && req.method === 'PUT') { await db.query('update auth.users set pw=$2, encrypted_password=null where id=$1', [uid, J().password]); return [200, { id: uid }] }
  if (p === '/auth/v1/logout') return [204]
  let m, m0
  if ((m = p.match(/^\/rest\/v1\/rpc\/(\w+)$/))) { const a = J(), k = Object.keys(a); return as(uid, async () => { const t = `${m[1]}(${k.map((x, i) => `${x} => $${i + 1}`).join(',')})`, v = k.map((x) => (a[x] !== null && typeof a[x] === 'object' ? JSON.stringify(a[x]) : a[x])); const r = m[1] === 'ng_me' ? (await db.query(`select * from ${t}`, v)).rows[0] : (await db.query(`select ${t} x`, v)).rows[0].x; return [200, r === '' ? null : typeof r === 'bigint' ? Number(r) : r] }) }
  if ((m = p.match(/^\/rest\/v1\/(\w+)$/))) { const o = (u.searchParams.get('order') || 'id').split(',').map((x) => x.replace('.asc', '').replace('.', ' ')).join(','); const off = +(u.searchParams.get('offset') || 0), lim = Math.min(1000, +(u.searchParams.get('limit') || 1000))
    return as(uid, async () => { const r = (await db.query(`select to_jsonb(t) j from ${m[1]} t order by ${o} limit ${lim} offset ${off}`)).rows.map((x) => x.j); return /object/.test(req.headers.accept) ? (r[0] ? [200, r[0]] : [406, { message: 'no rows' }]) : [200, r] }) }
  if ((m0 = p.match(/^\/storage\/v1\/object\/sign\/(ng-papers|photos)$/))) return as(uid, async () => { await db.query('select 1 from storage.objects'); return [200, J().paths.map((x) => ({ path: x, signedURL: `/object/sign/${m0[1]}/${x}?token=t`, error: null }))] })
  if ((m = p.match(/^\/storage\/v1\/object\/sign\/ng-papers\/(.+)$/))) { const f = files.get(m[1]); return f ? [200, f.data, f.type] : [404, {}] }
  if (p === '/storage/v1/object/ng-papers' && req.method === 'DELETE') return as(uid, async () => { for (const x of J().prefixes) { const r = await db.query('delete from storage.objects where name=$1 returning 1', [x]); if (r.rows.length) files.delete(x) } return [200, []] })
  if ((m = p.match(/^\/storage\/v1\/object\/ng-papers\/(.+)$/))) { if (failUploads) return [500, { message: 'Storage is full', error: 'x', statusCode: '500' }]
    const ct = req.headers['content-type'], bd = ct.match(/boundary=(.+)/)?.[1]; let data = body, type = ct
    if (bd) for (const part of body.toString('latin1').split('--' + bd)) if (/filename=|name=""/.test(part)) { const i = part.indexOf('\r\n\r\n'); type = part.match(/content-type: (.+)/i)?.[1].trim(); data = Buffer.from(part.slice(i + 4, -2), 'latin1') }
    return as(uid, async () => { await db.query("insert into storage.objects (bucket_id,name) values ('ng-papers',$1)", [m[1]]); files.set(m[1], { data, type }); return [200, { Key: m[1], Id: 'x' }] }) }
  return [404, { message: 'unknown ' + p }]
}
http.createServer((req, res) => { const c = []; req.on('data', (d) => c.push(d)).on('end', () => { const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
  if (req.method === 'OPTIONS') return res.writeHead(200, { ...cors, 'access-control-allow-headers': req.headers['access-control-request-headers'] || '*' }).end()
  chain = chain.then(() => handle(req, Buffer.concat(c))).catch((e) => [400, { message: e.message, code: e.code }]).then(([s, b, t]) => { res.writeHead(s, { ...cors, 'content-type': t || 'application/json' }); res.end(b === undefined ? '' : Buffer.isBuffer(b) ? b : JSON.stringify(b)) }) }) }).listen(9999, () => console.log('ready'))
