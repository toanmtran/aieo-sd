// Top-up a user's credit balance.
//
// Usage:
//   node --env-file=.env.local scripts/topup-credits.mjs <email> <amount>
//
// Behaviour:
//   - Looks up the profile by email. Errors out if no such profile.
//   - If the user has no row in `subscriptions`, inserts one with no
//     expiry so they qualify as a paying user immediately.
//   - Increments `profiles.credits` by `amount` via the `adjust_credits`
//     RPC (which writes a matching `credit_transactions` row of type
//     'topup' with notes "manual top-up").
//   - Prints the new balance.
//
// Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the
// environment. The `--env-file` flag reads them from .env.local
// automatically on Node 20.6+.

import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error(
    'Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in env.\n' +
    'Run with:  node --env-file=.env.local scripts/topup-credits.mjs <email> <amount>',
  )
  process.exit(1)
}

const [, , email, amountRaw] = process.argv
if (!email || !amountRaw) {
  console.error('Usage: node --env-file=.env.local scripts/topup-credits.mjs <email> <amount>')
  process.exit(1)
}

const amount = Number(amountRaw)
if (!Number.isFinite(amount) || amount <= 0 || !Number.isInteger(amount)) {
  console.error(`Invalid amount: ${amountRaw} — must be a positive integer.`)
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

// 1) Find profile by email.
const { data: profile, error: profErr } = await supabase
  .from('profiles')
  .select('id, email, credits')
  .eq('email', email)
  .maybeSingle()
if (profErr) {
  console.error('Profile lookup failed:', profErr.message)
  process.exit(1)
}
if (!profile) {
  console.error(`No profile with email "${email}".`)
  process.exit(1)
}
const oldBalance = Number(profile.credits ?? 0)
console.log(`Found profile ${profile.id} (${profile.email}) — current balance: ${oldBalance}`)

// 2) Ensure subscription row exists.
const { error: subErr } = await supabase
  .from('subscriptions')
  .upsert(
    { user_id: profile.id, expires_at: null },
    { onConflict: 'user_id', ignoreDuplicates: false },
  )
if (subErr) {
  console.error('Subscription upsert failed:', subErr.message)
  process.exit(1)
}

// 3) Apply the top-up via the RPC.
const { data: newBalance, error: rpcErr } = await supabase.rpc('adjust_credits', {
  p_user_id: profile.id,
  p_amount: amount,
  p_type: 'topup',
  p_job_id: null,
  p_user_in: 0,
  p_user_out: 0,
  p_app_in: 0,
  p_app_out: 0,
  p_status: 'success',
  p_notes: `manual top-up via topup-credits.mjs (+${amount})`,
})
if (rpcErr) {
  console.error('adjust_credits RPC failed:', rpcErr.message)
  process.exit(1)
}

console.log(`✓ Topped up +${amount} credits.`)
console.log(`  Old balance: ${oldBalance}`)
console.log(`  New balance: ${newBalance}`)
