import { Hono } from 'hono'
import type { AppEnv } from './types'
import { AppError, ErrorCode } from './lib/errors'
import { healthRoute } from './routes/health'
import { publicRoute } from './routes/public'
import { authRoute } from './routes/auth'
import { dictRoute } from './routes/dict'
import { adminAiRoute } from './routes/admin/ai'
import { adminDictRoute } from './routes/admin/dict'
import { adminImportRoute } from './routes/admin/import'
import { adminPayRoute } from './routes/admin/pay'
import { knowledgeRoute } from './routes/knowledge'
import { kpSubmissionsRoute } from './routes/kp-submissions'
import { questionsRoute } from './routes/questions'
import { banksRoute } from './routes/banks'
import { templatesRoute } from './routes/templates'
import { gamesRoute } from './routes/games'
import { playRoute } from './routes/play'
import { dashboardRoute } from './routes/dashboard'
import { leaderboardRoute } from './routes/leaderboard'
import { historyRoute } from './routes/history'
import { tRoute } from './routes/t-static'
import { adminTemplatesRoute } from './routes/admin/templates'
import { adminUsersRoute } from './routes/admin/users'
import { exportRoute } from './routes/export'

const app = new Hono<AppEnv>()

app.route('/api', healthRoute)
app.route('/api/public', publicRoute)
app.route('/api/auth', authRoute)
app.route('/api', dictRoute)
app.route('/api/admin/ai', adminAiRoute)
app.route('/api/admin/dict', adminDictRoute)
app.route('/api/admin/import', adminImportRoute)
app.route('/api/knowledge', knowledgeRoute)
app.route('/api/kp-submissions', kpSubmissionsRoute)
app.route('/api/questions', questionsRoute)
app.route('/api/banks', banksRoute)
app.route('/api/templates', templatesRoute)
app.route('/api/games', gamesRoute)
app.route('/api/play', playRoute)
app.route('/api/dashboard', dashboardRoute)
app.route('/api/leaderboard', leaderboardRoute)
app.route('/api', historyRoute)
app.route('/t', tRoute)
app.route('/api/admin/templates', adminTemplatesRoute)
app.route('/api/admin/users', adminUsersRoute)
app.route('/api/admin/pay', adminPayRoute)
app.route('/api/export', exportRoute)

app.notFound((c) => c.json({ code: 'NOT_FOUND', message: ErrorCode.NOT_FOUND.message, data: null }, 404))

app.onError((err, c) => {
  if (err instanceof AppError) {
    return c.json(
      { code: err.code, message: err.message, data: null, detail: err.detail ?? null },
      err.status as 200,
    )
  }
  console.error('unhandled error:', err)
  return c.json({ code: 'INTERNAL', message: ErrorCode.INTERNAL.message, data: null }, 500)
})

export default app
