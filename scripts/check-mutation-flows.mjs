// Runs against the replayed schema as real database roles, with synthetic data.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

export async function checkMutationFlows(db, check) {
  const q = (sql, params) => db.query(sql, params)
  const one = async (sql, params) => (await q(sql, params)).rows[0]
  async function as(role, uid, run) {
    await db.exec(`set role ${role}`)
    await q(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? ''])
    try { return await run() }
    finally {
      await db.exec('reset role')
      await q(`select set_config('request.jwt.claim.sub', '', false)`)
    }
  }
  const owner = randomUUID(), outsider = randomUUID()
  for (const uid of [owner, outsider]) await q(`insert into auth.users (id, email) values ($1, $2)`, [uid, `${uid}@example.com`])
  const service = run => as('service_role', null, run)
  const user = run => as('authenticated', owner, run)
  const other = run => as('authenticated', outsider, run)
  const task = (await one(`insert into tasks (creator_id, type, prompt, visibility) values ($1, 'task2', 'Private fixture', 'private') returning id`, [owner])).id
  const create = uid => service(() => one(`select create_workspace($1, 'writing', $2) value`, [uid, task]))
  let project, box

  await check('private tasks cannot be copied through service creation or direct membership bootstrap', async () => {
    await assert.rejects(create(outsider), /Task unavailable/)
    await assert.rejects(other(() => q(`insert into projects (type, creator_id, source_task_id) values ('writing', $1, $2)`, [outsider, task])), /Task unavailable/)
    assert.equal((await other(() => q(`select id from tasks where id = $1`, [task]))).rows.length, 0)
    const ownProject = (await one(`insert into projects (type, creator_id) values ('writing', $1) returning id`, [outsider])).id
    await q(`insert into project_contributors (project_id, user_id, role) values ($1, $2, 'owner')`, [ownProject, outsider])
    await assert.rejects(other(() => q(`update projects set source_task_id = $1 where id = $2`, [task, ownProject])), /Task unavailable/)
    await assert.rejects(user(() => one(`select create_workspace($1, 'writing', $2)`, [owner, task])), /permission denied/)
  })

  await check('workspace creation commits snapshot, membership and first box together', async () => {
    project = (await create(owner)).value
    assert.equal(project.question_snapshot.prompt, 'Private fixture')
    assert.equal((await one(`select count(*)::int n from project_contributors where project_id = $1`, [project.id])).n, 1)
    box = (await one(`select id from writing_boxes where project_id = $1`, [project.id])).id
    // Inject a failure at the last step, proving the parent/member inserts roll back.
    const before = (await one(`select count(*)::int n from projects`)).n
    await db.exec(`create function reject_fixture_box() returns trigger language plpgsql as $$ begin raise exception 'Synthetic box failure'; end $$;
      create trigger reject_fixture_box before insert on writing_boxes for each row execute function reject_fixture_box();`)
    try { await assert.rejects(create(owner), /Synthetic box failure/) }
    finally { await db.exec(`drop trigger reject_fixture_box on writing_boxes; drop function reject_fixture_box();`) }
    assert.equal((await one(`select count(*)::int n from projects`)).n, before)
    await q(`update tasks set visibility = 'public' where id = $1`, [task])
    assert.ok((await create(outsider)).value.id, 'public tasks remain usable')
    await q(`update tasks set visibility = 'private' where id = $1`, [task])
    assert.ok((await create(outsider)).value.id, 'existing authorized workspace access is preserved')
  })

  await check('box additions and moves persist contiguous order; stale locks reject planning writes', async () => {
    await user(() => q(`select acquire_workspace_lock($1)`, [project.id]))
    const change = (kind, action, boxId = null, afterId = null, direction = null) => user(() => one(
      `select change_workspace_boxes($1, $2, $3, $4, $5, $6) value`, [project.id, kind, action, boxId, afterId, direction]))
    const added = (await change('writing', 'add', null, box)).value
    assert.deepEqual(added.map(b => b.box_order), [0, 1])
    const moved = (await change('writing', 'move', added[1].id, null, 'up')).value
    assert.deepEqual(moved.map(b => b.id), [added[1].id, box])
    const plans = (await change('planning', 'add')).value
    assert.equal((await change('planning', 'add', null, plans[0].id)).value.length, 2)
    await q(`update workspace_locks set heartbeat = now() - interval '1 minute' where project_id = $1`, [project.id])
    await assert.rejects(change('writing', 'add'), /lock required/)
    assert.equal((await user(() => q(`update planning_boxes set content_md = 'lost' where id = $1 returning id`, [plans[0].id]))).rows.length, 0)
    await user(() => q(`select acquire_workspace_lock($1)`, [project.id]))
  })

  await check('vocabulary and tags commit together, rejecting foreign tags without losing old content', async () => {
    const save = (id, draft) => user(() => one(`select save_vocab_item($1, $2, $3::jsonb) value`, [id, project.id, JSON.stringify(draft)]))
    const draft = { phrase: 'original', example: '', note: '', enabled: true, tags: [{ name: 'test' }] }
    const item = (await save(null, draft)).value
    assert.equal(item.tags[0].name, 'test')
    const foreign = (await one(`insert into vocab_tags (user_id, name) values ($1, 'foreign') returning id`, [outsider])).id
    await assert.rejects(save(item.id, { ...draft, phrase: 'changed', tags: [{ name: 'temporary' }, { id: foreign }] }), /Tag unavailable/)
    assert.equal((await one(`select phrase from vocab_items where id = $1`, [item.id])).phrase, 'original')
    assert.equal((await one(`select count(*)::int n from vocab_item_tags where vocab_item_id = $1`, [item.id])).n, 1)
    assert.equal((await one(`select count(*)::int n from vocab_tags where user_id = $1 and name = 'temporary'`, [owner])).n, 0)
    await assert.rejects(other(() => q(`select save_vocab_item($1, $2, $3::jsonb)`, [item.id, project.id, JSON.stringify(draft)])), /Vocabulary unavailable/)
    await assert.rejects(other(() => q(`select delete_workspace($1, true)`, [project.id])), /Workspace unavailable/)
    assert.ok(await one(`select id from vocab_items where id = $1`, [item.id]))
  })

  const tokens = JSON.stringify({ userInput: 10, userOutput: 5, appInput: 0, appOutput: 0 })
  const result = () => ({ html: '<p>New review</p>', review: 'New review', remark: 'Overall note', comments: [{ id: randomUUID(), text: 'New comment', quoted_text: 'review' }] })
  const job = async () => (await one(`insert into ai_feedback_jobs (user_id, writing_box_id, accepted_text, status) values ($1, $2, 'text', 'running') returning id`, [owner, box])).id
  const settle = (id, status, review, credits = 7) => service(() => one(`select settle_feedback_job($1, $2, $3, $4::jsonb, $5::jsonb) value`, [id, status, credits, tokens, review ? JSON.stringify(review) : null]))
  const ledgerCount = async id => (await one(`select count(*)::int n from credit_transactions where job_id = $1`, [id])).n

  await check('feedback abort is observable and cannot be overwritten or double charged', async () => {
    const id = await job()
    await q(`update writing_boxes set content_html = 'Old text' where id = $1`, [box])
    await q(`update ai_feedback_jobs set status = 'aborted' where id = $1`, [id])
    assert.equal((await service(() => one(`select heartbeat_feedback_job($1) value`, [id]))).value, 'aborted')
    assert.equal((await settle(id, 'done', result())).value, 'aborted')
    assert.equal((await one(`select content_html from writing_boxes where id = $1`, [box])).content_html, 'Old text')
    assert.equal(await ledgerCount(id), 0)
    await settle(id, 'aborted', null)
    await settle(id, 'aborted', null)
    assert.equal(await ledgerCount(id), 1)
    assert.equal((await one(`select status from ai_feedback_jobs where id = $1`, [id])).status, 'aborted')
    await assert.rejects(user(() => q(`select heartbeat_feedback_job($1)`, [id])), /permission denied/)
  })

  await check('failed feedback replacement rolls back old content, comments, remarks and accounting', async () => {
    const id = await job()
    const comment = (await one(`insert into comments (writing_box_id, author_id, text) values ($1, $2, 'Original') returning id`, [box, owner])).id
    await q(`insert into writing_box_remarks (writing_box_id, author_id, text) values ($1, $2, 'Original remark')`, [box, owner])
    const invalid = result(); invalid.comments.push(invalid.comments[0]) // force a constraint failure after DELETE
    await assert.rejects(settle(id, 'done', invalid), /duplicate key/)
    assert.ok(await one(`select id from comments where id = $1`, [comment]))
    assert.equal((await one(`select text from writing_box_remarks where writing_box_id = $1`, [box])).text, 'Original remark')
    assert.equal((await one(`select status from ai_feedback_jobs where id = $1`, [id])).status, 'running')
    assert.equal(await ledgerCount(id), 0)
    await settle(id, 'done', result())
    await settle(id, 'done', result())
    assert.equal(await ledgerCount(id), 1)
    assert.equal((await one(`select content_html from writing_boxes where id = $1`, [box])).content_html, '<p>New review</p>')
    assert.equal((await q(`update ai_feedback_jobs set status = 'aborted' where id = $1 and status in ('pending', 'running') returning id`, [id])).rows.length, 0)
  })

  await check('chat reply, summary and charge roll back together and retry only charges once', async () => {
    const conversation = (await one(`insert into chat_conversations (writing_box_id, user_id) values ($1, $2) returning id`, [box, owner])).id
    const message = randomUUID()
    const reply = { content: 'Reply', status: 'complete', client_disconnected: true, input_tokens: 10, cached_input_tokens: 0, output_tokens: 5, credits_charged: 3 }
    const finish = () => service(() => one(`select complete_chat_turn($1, $2, $3, $4::jsonb, 'Summary', 2) value`, [message, conversation, owner, JSON.stringify(reply)]))
    // A ledger failure occurs AFTER the message insert; none may survive.
    await db.exec(`create function reject_fixture_charge() returns trigger language plpgsql as $$ begin raise exception 'Synthetic charge failure'; end $$;
      create trigger reject_fixture_charge before insert on credit_transactions for each row execute function reject_fixture_charge();`)
    try { await assert.rejects(finish(), /Synthetic charge failure/) }
    finally { await db.exec(`drop trigger reject_fixture_charge on credit_transactions; drop function reject_fixture_charge();`) }
    assert.equal((await q(`select id from chat_messages where id = $1`, [message])).rows.length, 0)
    assert.equal((await one(`select summarized_message_count from chat_conversations where id = $1`, [conversation])).summarized_message_count, 0)
    const first = (await finish()).value
    assert.deepEqual((await finish()).value, first)
    assert.equal((await one(`select count(*)::int n from credit_transactions where notes = $1`, [`chat:${conversation}`])).n, 1)
    assert.equal((await one(`select summarized_message_count from chat_conversations where id = $1`, [conversation])).summarized_message_count, 2)
    await assert.rejects(user(() => q(`select complete_chat_turn($1, $2, $3, $4::jsonb, null, 0)`, [randomUUID(), conversation, owner, JSON.stringify(reply)])), /permission denied/)
  })

  await check('workspace deletion preserves or deletes vocabulary according to the chosen option', async () => {
    for (const remove of [false, true]) {
      const p = (await create(owner)).value
      const item = (await one(`insert into vocab_items (user_id, project_id, phrase) values ($1, $2, 'keep?') returning id`, [owner, p.id])).id
      await user(() => q(`select delete_workspace($1, $2)`, [p.id, remove]))
      const remaining = (await q(`select project_id from vocab_items where id = $1`, [item])).rows
      assert.deepEqual(remaining, remove ? [] : [{ project_id: null }])
    }
  })
  await check('the upgrade can be reapplied without changing existing rows', async () => {
    const snapshot = async () => (await one(`select
      (select count(*) from projects)::int projects,
      (select count(*) from writing_boxes)::int boxes,
      (select count(*) from credit_transactions)::int charges`))
    const before = await snapshot()
    for (const name of ['070_workspace_creation.sql', '071_ai_completion.sql', '072_workspace_mutations.sql', '073_save_and_release_workspace.sql', '074_task_revisions.sql', '075_feedback_draft_guard.sql']) {
      await db.exec(readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'))
    }
    assert.deepEqual(await snapshot(), before)
  })

}
