import { cronAlertSentRecently, markCronAlertSent } from '@/lib/cache'
import { sendCronFailureEmail } from '@/lib/email'
import { createServiceClient } from '@/lib/supabase/service'

// Emails every admin what went wrong, at most once a day however many runs fail
export async function alertAdminsOfCronProblems(problems: string[]) {
  if (problems.length === 0) return
  console.error(`[cron-alert] ${problems.join(' | ')}`)
  try {
    const sentRecently = await cronAlertSentRecently().catch(() => false)
    if (sentRecently) {
      console.log('[cron-alert] already emailed in the last day, not sending another')
      return
    }
    const supabase = createServiceClient()
    const { data: admins, error } = await supabase.from('admins').select('user_id')
    if (error) throw error
    for (const { user_id } of admins) {
      const { data } = await supabase.auth.admin.getUserById(user_id)
      const email = data?.user?.email
      if (email) await sendCronFailureEmail(email, problems)
    }
    await markCronAlertSent()
    console.log(`[cron-alert] emailed ${admins.length} admin(s)`)
  } catch (err) {
    console.error('[cron-alert] could not send the failure email:', err)
  }
}
