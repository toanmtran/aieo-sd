import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite/vector'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import fs from 'fs'
const root = process.argv[2]
const db = new PGlite('./data', { extensions: { vector, uuid_ossp } })
const prelude = `
create role anon; create role authenticated; create role service_role; create role supabase_admin; create role supabase_auth_admin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select 'authenticated' $$;
create publication supabase_realtime;
`
await db.exec(prelude)
const files = ['schema.sql', ...fs.readdirSync(root+'/migrations').sort().map(f=>'migrations/'+f)]
for (const f of files) {
  const sql = fs.readFileSync(root+'/'+f,'utf8')
  try { await db.exec(sql); console.log('ok', f) }
  catch (e) { console.log('FAIL', f, e.message); }
}
await db.close()
