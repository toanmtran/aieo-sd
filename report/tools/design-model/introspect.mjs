import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite/vector'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import fs from 'fs'
const db = new PGlite('./data', { extensions: { vector, uuid_ossp } })
const q = async s => (await db.query(s)).rows
const out = {}
out.tables = await q(`select c.relname as name, c.relrowsecurity as rls, obj_description(c.oid) as comment from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' order by 1`)
out.columns = await q(`select table_name t, column_name c, ordinal_position i, format_type(a.atttypid,a.atttypmod) ty, is_nullable n, column_default d, is_generated g, generation_expression ge
 from information_schema.columns ic join pg_attribute a on a.attrelid=('public.'||ic.table_name)::regclass and a.attname=ic.column_name where table_schema='public' order by t,i`)
out.constraints = await q(`select conrelid::regclass::text t, conname, contype, pg_get_constraintdef(oid) def from pg_constraint where connamespace='public'::regnamespace and conrelid<>0 order by 1,3,2`)
out.indexes = await q(`select tablename t, indexname, indexdef from pg_indexes where schemaname='public' order by 1,2`)
out.functions = await q(`select p.proname, pg_get_function_identity_arguments(p.oid) args, pg_get_function_result(p.oid) res, p.prosecdef secdef, l.lanname from pg_proc p join pg_language l on l.oid=p.prolang where pronamespace='public'::regnamespace order by 1`)
out.triggers = await q(`select event_object_table t, trigger_name, action_timing, string_agg(event_manipulation,',') ev, action_statement from information_schema.triggers where trigger_schema='public' group by 1,2,3,5 order by 1,2`)
out.policies = await q(`select tablename t, policyname, cmd, roles::text, qual, with_check from pg_policies where schemaname='public' order by 1,2`)
out.publication = await q(`select tablename from pg_publication_tables where pubname='supabase_realtime' order by 1`)
out.authtriggers = await q(`select event_object_table t, trigger_name, action_statement from information_schema.triggers where trigger_schema='auth'`)
out.views = await q(`select table_name from information_schema.views where table_schema='public'`)
fs.writeFileSync('schema.json', JSON.stringify(out,null,1))
for (const k in out) console.log(k, out[k].length)
await db.close()
