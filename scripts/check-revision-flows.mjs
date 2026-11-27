import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

/** Real roles and deliberate late failures exercise transaction boundaries. */
export async function checkRevisionFlows(db, check) {
  const q = (sql, params) => db.query(sql, params)
  const one = async (sql, params) => (await q(sql, params)).rows[0]
  async function as(uid, run) {
    await db.exec('set role authenticated')
    await q(`select set_config('request.jwt.claim.sub', $1, false)`, [uid])
    try { return await run() }
    finally { await db.exec('reset role'); await q(`select set_config('request.jwt.claim.sub', '', false)`) }
  }
  const owner = randomUUID(), contributor = randomUUID(), outsider = randomUUID(), admin = randomUUID()
  for (const id of [owner, contributor, outsider, admin]) await q(`insert into auth.users(id, email) values ($1, $2)`, [id, `${id}@example.com`])
  await q(`update profiles set is_admin = true where id = $1`, [admin])
  const revision = (uid, id, action, changes = {}, source = null) => as(uid, () => one(
    `select save_task_revision($1, $2, $3::jsonb, $4) value`, [id, action, JSON.stringify(changes), source]))
  let task, originalVersion, suggestion
  const initialPrompt = 'Discuss the benefits of public transport in large cities.'
  await check('task revisions commit content, tags and sequential history as the caller', async () => {
    task = (await revision(owner, null, 'create', { type: 'task2', prompt: initialPrompt, tags_snapshot: ['transport'] })).value
    originalVersion = (await one(`select id from task_versions where task_id = $1`, [task.id])).id
    await revision(owner, task.id, 'edit', { prompt: `${initialPrompt} Consider costs.`, tags_snapshot: ['cities'] })
    assert.deepEqual((await q(`select version_number from task_versions where task_id = $1 order by version_number`, [task.id])).rows.map(row => row.version_number), [1, 2])
    assert.deepEqual((await one(`select tags_snapshot from tasks where id = $1`, [task.id])).tags_snapshot, ['cities'])
    assert.deepEqual((await q(`select t.name from tags t join task_tags tt on tt.tag_id = t.id where tt.task_id = $1`, [task.id])).rows.map(row => row.name), ['cities'])
    await assert.rejects(revision(outsider, task.id, 'edit', { prompt: 'An unauthorized rewrite of the original question.' }), /Task unavailable/)
    await assert.rejects(revision(owner, task.id, 'edit', { type: 'task1' }), /cannot change/)
  })
  await check('failed task history inserts roll back content and tags', async () => {
    await db.exec(`create function reject_revision_fixture() returns trigger language plpgsql as $$ begin raise exception 'Synthetic history failure'; end $$;
      create trigger reject_revision_fixture before insert on task_versions for each row execute function reject_revision_fixture();`)
    try { await assert.rejects(revision(owner, task.id, 'edit', { prompt: 'This content should never replace the saved question.', tags_snapshot: ['rollback'] }), /Synthetic history failure/) }
    finally { await db.exec(`drop trigger reject_revision_fixture on task_versions; drop function reject_revision_fixture();`) }
    assert.equal((await one(`select prompt from tasks where id = $1`, [task.id])).prompt, `${initialPrompt} Consider costs.`)
    assert.deepEqual((await one(`select tags_snapshot from tasks where id = $1`, [task.id])).tags_snapshot, ['cities'])
    assert.equal((await one(`select count(*)::int n from tags where name = 'rollback'`)).n, 0)
  })
  await check('accepted suggestions and reverts keep discovery tags and snapshots consistent', async () => {
    suggestion = (await as(contributor, () => one(`insert into task_contributions(task_id, contributor_id, type, prompt, tags_snapshot)
      values ($1, $2, 'task2', 'Discuss cycling and public transport in large cities.', array['cycling']) returning id`, [task.id, contributor]))).id
    await revision(owner, task.id, 'accept', {}, suggestion)
    assert.equal((await one(`select status from task_contributions where id = $1`, [suggestion])).status, 'accepted')
    assert.deepEqual((await one(`select tags_snapshot from tasks where id = $1`, [task.id])).tags_snapshot, ['cycling'])
    await assert.rejects(revision(owner, task.id, 'accept', {}, suggestion), /no longer pending/)
    await revision(owner, task.id, 'revert', {}, originalVersion)
    assert.equal((await one(`select prompt from tasks where id = $1`, [task.id])).prompt, initialPrompt)
    assert.deepEqual((await one(`select tags_snapshot from tasks where id = $1`, [task.id])).tags_snapshot, ['transport'])
    await revision(admin, task.id, 'edit', { tags_snapshot: [] })
    assert.equal((await one(`select count(*)::int n from task_tags where task_id = $1`, [task.id])).n, 0, 'Admin editing and clearing tags remain supported')
  })

  const project = (await one(`select create_workspace($1, 'writing', $2) value`, [owner, task.id])).value
  const box = (await one(`select id from writing_boxes where project_id = $1`, [project.id])).id
  await q(`insert into project_contributors(project_id, user_id, role) values ($1, $2, 'contributor')`, [project.id, contributor])
  const release = (uid, writes) => as(uid, () => one(`select save_and_release_workspace($1, $2::jsonb) value`, [project.id, JSON.stringify(writes)]))
  await check('plan initialization is idempotent for a lock-holding contributor', async () => {
    await as(contributor, () => q(`select acquire_workspace_lock($1)`, [project.id]))
    const first = (await as(contributor, () => one(`select ensure_workspace_plan($1) value`, [project.id]))).value
    const retry = (await as(contributor, () => one(`select ensure_workspace_plan($1) value`, [project.id]))).value
    assert.equal(first.length, 1)
    assert.equal(first[0].id, retry[0].id)
    await assert.rejects(as(outsider, () => q(`select ensure_workspace_plan($1)`, [project.id])), /editing lock required/)
  })
  await check('final writes roll back together and keep the lock when any document fails', async () => {
    await assert.rejects(release(contributor, [{ kind: 'box', id: box, content: 'must roll back' }, { kind: 'plan', id: randomUUID(), content: 'missing' }]), /not accepted/)
    assert.equal((await one(`select content_html from writing_boxes where id = $1`, [box])).content_html, '')
    assert.equal((await one(`select locked_by from workspace_locks where project_id = $1`, [project.id])).locked_by, contributor)
    await assert.rejects(release(outsider, [{ kind: 'box', id: box, content: 'intrusion' }]), /unavailable/)
    await assert.rejects(release(owner, [{ kind: 'box', id: box, content: 'not the lock holder' }]), /no longer held/)
    const otherBox = (await one(`insert into writing_boxes(project_id, box_order) values ((select id from projects where id <> $1 limit 1), 90) returning id`, [project.id])).id
    await assert.rejects(release(contributor, [{ kind: 'box', id: otherBox, content: 'wrong workspace' }]), /not accepted/)
  })
  await check('final save renews only existing ownership and releases after a successful commit', async () => {
    await q(`update workspace_locks set heartbeat = now() - interval '1 minute' where project_id = $1`, [project.id])
    const plan = (await one(`select id from planning_boxes where project_id = $1`, [project.id])).id
    assert.equal((await release(contributor, [{ kind: 'box', id: box, content: 'last edit' }, { kind: 'plan', id: plan, content: 'last plan' }])).value, true)
    assert.equal((await one(`select content_html from writing_boxes where id = $1`, [box])).content_html, 'last edit')
    assert.equal((await one(`select content_md from planning_boxes where id = $1`, [plan])).content_md, 'last plan')
    assert.equal((await one(`select count(*)::int n from workspace_locks where project_id = $1`, [project.id])).n, 0)
    assert.equal((await release(contributor, [])).value, false)
    assert.equal((await as(contributor, () => one(`select renew_workspace_lock($1) value`, [project.id]))).value, false)
    await as(owner, () => q(`select acquire_workspace_lock($1)`, [project.id]))
    assert.equal((await as(owner, () => one(`select renew_workspace_lock($1) value`, [project.id]))).value, true)
    assert.equal((await as(contributor, () => one(`select renew_workspace_lock($1) value`, [project.id]))).value, false)
  })
  const start = uid => one(`select start_feedback_job($1, $2, 'A sufficiently long synthetic essay.', '{}') id`, [uid, box])
  await check('feedback admission requires the editing lock and rejects duplicate active reviews', async () => {
    await assert.rejects(start(contributor), /editing lock required/)
    await assert.rejects(as(owner, () => start(owner)), /permission denied/)
    const started = await start(owner)
    assert.ok(started.id)
    await assert.rejects(start(owner), /already running/)
    assert.equal((await one(`select source_content_html from ai_feedback_jobs where id = $1`, [started.id])).source_content_html, 'last edit')
    await q(`update ai_feedback_jobs set status = 'running' where id = $1`, [started.id])
    await q(`update writing_boxes set content_html = 'A newer draft' where id = $1`, [box])
    const outcome = await one(`select settle_feedback_job($1, 'done', 7, '{}', $2::jsonb) status`,
      [started.id, JSON.stringify({ html: 'Obsolete review', review: 'fixture', comments: [], remark: null })])
    assert.equal(outcome.status, 'error')
    assert.equal((await one(`select content_html from writing_boxes where id = $1`, [box])).content_html, 'A newer draft')
    assert.equal((await one(`select count(*)::int n from credit_transactions where job_id = $1`, [started.id])).n, 0)
    const next = await start(owner)
    await q(`update ai_feedback_jobs set status = 'running' where id = $1`, [next.id])
    const applied = await one(`select settle_feedback_job($1, 'done', 0, '{}', $2::jsonb) status`,
      [next.id, JSON.stringify({ html: 'Current review', review: 'fixture', comments: [], remark: null })])
    assert.equal(applied.status, 'done')
    assert.equal((await one(`select content_html from writing_boxes where id = $1`, [box])).content_html, 'Current review')
  })

}
