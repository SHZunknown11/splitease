// What the server does when NODE_ENV is production and a setting was forgotten.
import test, { before, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import request from 'supertest'
import { createApp } from '../src/app.js'
import { User, Group, Expense, Settlement } from '../src/models/index.js'

const saved = { ...process.env }
const set = (vars) => { for (const [k, v] of Object.entries(vars)) v === undefined ? delete process.env[k] : (process.env[k] = v) }
const authed = (token) => ({ Authorization: 'Bearer ' + token })
const register = async (app, email) => (await request(app).post('/api/auth/register').send({ name: 'A', email, password: 'secret1' })).body

before(() => mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/splitease_test'))
beforeEach(async () => {
  set({ NODE_ENV: 'production', JWT_SECRET: 'a-real-secret', ALLOW_RESET: undefined })
  await Promise.all([User, Group, Expense, Settlement].map((m) => m.deleteMany({})))
})
after(async () => {
  set({ NODE_ENV: saved.NODE_ENV, JWT_SECRET: saved.JWT_SECRET, ALLOW_RESET: saved.ALLOW_RESET })
  await mongoose.connection.dropDatabase()
  await mongoose.disconnect()
})

test('the server does not start without JWT_SECRET', () => {
  set({ JWT_SECRET: undefined })
  assert.throws(() => createApp(), /JWT_SECRET/)
})

test('a token signed with the development secret is refused', async () => {
  const app = createApp()
  const { user } = await register(app, 'a@test.dev')
  const forged = jwt.sign({ sub: user.id }, 'dev-only-secret-change-me')
  assert.equal((await request(app).get('/api/state').set(authed(forged))).status, 401)
})

test('resetting is off unless ALLOW_RESET is true', async () => {
  const app = createApp()
  const { token } = await register(app, 'a@test.dev')
  assert.equal((await request(app).post('/api/reset-demo').set(authed(token))).status, 403)
  assert.equal(await User.countDocuments(), 1)
  set({ ALLOW_RESET: 'true' })
  assert.equal((await request(app).post('/api/reset-demo').set(authed(token))).status, 204)
})

test('the state shows your own email, not the emails of other people in your groups', async () => {
  const app = createApp()
  const a = await register(app, 'a@test.dev')
  const b = await register(app, 'b@test.dev')
  await request(app).post('/api/groups').set(authed(a.token)).send({ name: 'G', memberIds: [b.user.id] })
  const { users } = (await request(app).get('/api/state').set(authed(a.token))).body
  assert.equal(users.find((u) => u.id === a.user.id).email, 'a@test.dev')
  assert.equal(users.find((u) => u.id === b.user.id).email, undefined)
})
