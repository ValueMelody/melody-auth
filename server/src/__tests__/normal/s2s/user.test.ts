import { Database } from 'better-sqlite3'
import { Scope } from '@melody-auth/shared'
import {
  afterEach, beforeEach, describe, expect, Mock, test,
  vi,
} from 'vitest'
import { decode } from 'hono/jwt'
import { exchangeWithAuthToken } from '../oauth.test'
import {
  adapterConfig, localeConfig, messageConfig, routeConfig,
  variableConfig,
} from 'configs'
import app from 'index'
import {
  userAppConsentModel, userModel,
  userPasskeyModel, orgModel,
} from 'models'
import {
  emailLogRecord,
  emailResponseMock,
  fetchMock,
  migrate, mock,
  mockedKV,
} from 'tests/mock'
import {
  attachIndividualScopes,
  dbTime, disableUser, enrollEmailMfa, enrollOtpMfa,
  enrollSmsMfa,
  getS2sToken,
} from 'tests/util'
import { oauthDto } from 'dtos'

let db: Database

export const insertUsers = async (db: Database) => {
  await db.exec(`
    INSERT INTO "user"
    ("authId", locale, email, "socialAccountId", "socialAccountType", password, "firstName", "lastName")
    values ('1-1-1-1', 'en', 'test@email.com', null, null, '$2a$10$3HtEAf8YcN94V4GOR6ZBNu9tmoIflmEOqb9hUf0iqS4OjYVKe.9/C', null, null)
  `)
  await db.exec(`
    INSERT INTO "user"
    ("authId", locale, email, "socialAccountId", "socialAccountType", password, "firstName", "lastName")
    values ('1-1-1-2', 'fr', 'test1@email.com', null, null, '$2a$10$Pv1pI5pskwwUXA9hiu3k5.E0Lk6x8PxAyIAhJz3nBZTRkGZTxfPyy', null, null)
  `)
  await db.exec(`
    INSERT INTO user_app_consent
    ("userId", "appId", "scopes")
    values (1, 1, '["profile","openid","offline_access"]')
  `)
  await db.exec(`
    INSERT INTO user_role
    ("userId", "roleId")
    values (2, 1)
  `)
}

export const user1 = {
  id: 1,
  authId: '1-1-1-1',
  linkedAuthId: null,
  socialAccountId: null,
  socialAccountType: null,
  email: 'test@email.com',
  locale: 'en',
  emailVerified: false,
  otpVerified: false,
  smsPhoneNumberVerified: false,
  mfaTypes: [],
  isActive: true,
  isInviting: false,
  invitationExpiresAt: null,
  loginCount: 0,
  firstName: null,
  lastName: null,
  createdAt: dbTime,
  updatedAt: dbTime,
  deletedAt: null,
}

export const user2 = {
  id: 2,
  authId: '1-1-1-2',
  linkedAuthId: null,
  socialAccountId: null,
  socialAccountType: null,
  email: 'test1@email.com',
  locale: 'fr',
  emailVerified: false,
  otpVerified: false,
  smsPhoneNumberVerified: false,
  mfaTypes: [],
  isActive: true,
  isInviting: false,
  invitationExpiresAt: null,
  loginCount: 0,
  firstName: null,
  lastName: null,
  createdAt: dbTime,
  updatedAt: dbTime,
  deletedAt: null,
}

beforeEach(async () => {
  db = await migrate()
})

afterEach(async () => {
  await mockedKV.empty()
  await db.close()
})

const BaseRoute = routeConfig.InternalRoute.ApiUsers

const insertUserAttributes = async (db: Database) => {
  await db.exec(`
    INSERT INTO user_attribute
    (name)
    values ('test 1')
  `)
  await db.exec(`
    INSERT INTO user_attribute
    (name)
    values ('test 2')
  `)
  await db.exec(`
    INSERT INTO user_attribute_value
    ("userId", "userAttributeId", "value")
    values (1, 1, 'test value 1')
  `)
  await db.exec(`
    INSERT INTO user_attribute_value
    ("userId", "userAttributeId", "value")
    values (1, 2, 'test value 2')
  `)
}

describe(
  'get all',
  () => {
    test(
      'should return all users',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          BaseRoute,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { users: userModel.Record[] }
        expect(json.users).toStrictEqual([user1, user2])
      },
    )

    test(
      'could get users by pagination',
      async () => {
        await insertUsers(db)
        await db.exec(`
          INSERT INTO "user"
          ("authId", locale, email, "socialAccountId", "socialAccountType", password, "firstName", "lastName")
          values ('1-1-1-3', 'en', 'test2@email.com', null, null, '$2a$10$Pv1pI5pskwwUXA9hiu3k5.E0Lk6x8PxAyIAhJz3nBZTRkGZTxfPyy', 'first', 'last')
        `)
        await db.exec(`
          INSERT INTO "user"
          ("authId", locale, email, "socialAccountId", "socialAccountType", password, "firstName", "lastName")
          values ('1-1-1-4', 'en', 'test3@email.com', null, null, '$2a$10$Pv1pI5pskwwUXA9hiu3k5.E0Lk6x8PxAyIAhJz3nBZTRkGZTxfPyy', 'another', 'one')
        `)
        await db.exec(`
          INSERT INTO "user"
          ("authId", locale, email, "socialAccountId", "socialAccountType", password, "firstName", "lastName")
          values ('1-1-1-5', 'en', 'test4@email.com', null, null, '$2a$10$Pv1pI5pskwwUXA9hiu3k5.E0Lk6x8PxAyIAhJz3nBZTRkGZTxfPyy', 'other', 'name')
        `)

        const res = await app.request(
          `${BaseRoute}?page_size=2&page_number=1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json()
        expect(json).toStrictEqual({
          users: [user1, user2],
          count: 5,
        })

        const res1 = await app.request(
          `${BaseRoute}?page_size=2&page_number=2`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json1 = await res1.json()
        expect(json1).toStrictEqual({
          users: [{
            ...user1,
            id: 3,
            authId: '1-1-1-3',
            email: 'test2@email.com',
            firstName: 'first',
            lastName: 'last',
          }, {
            ...user1,
            id: 4,
            authId: '1-1-1-4',
            email: 'test3@email.com',
            firstName: 'another',
            lastName: 'one',
          }],
          count: 5,
        })

        const res2 = await app.request(
          `${BaseRoute}?page_size=2&page_number=1&search=test`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json2 = await res2.json()
        expect(json2).toStrictEqual({
          users: [user1, user2],
          count: 5,
        })

        const res3 = await app.request(
          `${BaseRoute}?page_size=2&page_number=1&search=test1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json3 = await res3.json()
        expect(json3).toStrictEqual({
          users: [user2],
          count: 1,
        })

        const res4 = await app.request(
          `${BaseRoute}?page_size=2&page_number=1&search=another`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json4 = await res4.json()
        expect(json4).toStrictEqual({
          users: [{
            ...user1,
            id: 4,
            authId: '1-1-1-4',
            email: 'test3@email.com',
            firstName: 'another',
            lastName: 'one',
          }],
          count: 1,
        })

        const res5 = await app.request(
          `${BaseRoute}?page_size=2&page_number=1&search=la`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json5 = await res5.json()
        expect(json5).toStrictEqual({
          users: [{
            ...user1,
            id: 3,
            authId: '1-1-1-3',
            email: 'test2@email.com',
            firstName: 'first',
            lastName: 'last',
          }],
          count: 1,
        })
      },
    )

    test(
      'should return all users with read_user scope',
      async () => {
        await insertUsers(db)
        await attachIndividualScopes(db)

        const res = await app.request(
          BaseRoute,
          {
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        const json = await res.json() as { users: userModel.Record[] }
        expect(json.users).toStrictEqual([user1, user2])
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        await attachIndividualScopes(db)
        const res = await app.request(
          BaseRoute,
          {
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.WriteUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        const res1 = await app.request(
          BaseRoute,
          {},
          mock(db),
        )
        expect(res1.status).toBe(401)
      },
    )
  },
)

describe(
  'get by id',
  () => {
    test(
      'should return user by authId 1-1-1-1',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const json = await res.json() as { user: userModel.Record }
        expect(json.user).toStrictEqual({
          ...user1,
          roles: [],
        })
      },
    )

    test(
      'should return user with attributes',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        await insertUserAttributes(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const json = await res.json() as { user: userModel.Record }
        expect(json.user).toStrictEqual({
          ...user1,
          roles: [],
          attributes: {
            'test 1': 'test value 1',
            'test 2': 'test value 2',
          },
        })

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should not return user with attributes if feature flag is disabled',
      async () => {
        await insertUsers(db)

        await insertUserAttributes(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const json = await res.json() as { user: userModel.Record }
        expect(json.user).toStrictEqual({
          ...user1,
          roles: [],
        })
      },
    )

    test(
      'should return user with org info',
      async () => {
        global.process.env.ENABLE_ORG = true as unknown as string

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink") values (\'test\', \'default\', \'https://google1.com\', \'https://microsoft1.com\')')

        await insertUsers(db)

        await db.prepare('update "user" set "orgSlug" = ?').run('default')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const json = await res.json() as { user: userModel.Record }
        expect(json.user).toStrictEqual({
          ...user1,
          roles: [],
          org: {
            name: 'test',
            slug: 'default',
            id: 1,
          },
          orgGroups: [],
        })

        global.process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return user with org info and org groups',
      async () => {
        global.process.env.ENABLE_ORG = true as unknown as string

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink") values (\'test\', \'default\', \'https://google1.com\', \'https://microsoft1.com\')')

        await db.exec('insert into "org_group" (name, "orgId") values (\'test\', 1)')
        await db.exec('insert into "org_group" (name, "orgId") values (\'test 2\', 1)')

        await insertUsers(db)

        await db.prepare('update "user" set "orgSlug" = ?').run('default')

        await db.prepare('insert into "user_org_group" ("userId", "orgGroupId") values (1, 1)').run()
        await db.prepare('insert into "user_org_group" ("userId", "orgGroupId") values (1, 2)').run()

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const json = await res.json() as { user: userModel.Record }
        expect(json.user).toStrictEqual({
          ...user1,
          roles: [],
          org: {
            name: 'test',
            slug: 'default',
            id: 1,
          },
          orgGroups: [
            {
              name: 'test',
              id: 1,
            },
            {
              name: 'test 2',
              id: 2,
            },
          ],
        })

        global.process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return user by authId 1-1-1-2',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { user: userModel.Record }
        expect(json.user).toStrictEqual({
          ...user2,
          roles: ['super_admin'],
        })
      },
    )

    test(
      'should return invitation expiry as a utc iso string',
      async () => {
        await insertUsers(db)
        await db.prepare(`
          update "user"
          set "isActive" = ?, "invitationToken" = ?, "invitationExpiresAt" = ?
          where "authId" = ?
        `).run(
          0,
          'pending-invite-token',
          '2099-01-01 00:00:00',
          '1-1-1-2',
        )

        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }
        expect(json.user).toStrictEqual({
          ...user2,
          roles: ['super_admin'],
          isActive: false,
          isInviting: true,
          invitationExpiresAt: '2099-01-01T00:00:00.000Z',
        })
      },
    )

    test(
      'should return 404 when can not find user by id',
      async () => {
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        expect(res.status).toBe(404)
      },
    )
  },
)

describe(
  'get locked ips',
  () => {
    test(
      'should return all locked ips',
      async () => {
        await insertUsers(db)
        await mockedKV.put(
          `${adapterConfig.BaseKVKey.FailedLoginAttempts}-test@email.com-1.1.1.1`,
          '1',
        )
        await mockedKV.put(
          `${adapterConfig.BaseKVKey.FailedLoginAttempts}-test@email.com-1.1.1.2`,
          '2',
        )

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/locked-ips`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { lockedIPs: string[] }
        expect(json.lockedIPs).toStrictEqual(['1.1.1.1', '1.1.1.2'])
      },
    )

    test(
      'placeholder test for user has no email',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set email = ?').run(null)
        const res = await app.request(
          `${BaseRoute}/1-1-1-1/locked-ips`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { lockedIPs: string[] }
        expect(json.lockedIPs).toStrictEqual([])
      },
    )
  },
)

describe(
  'delete locked ips',
  () => {
    test(
      'should delete all locked ips',
      async () => {
        await insertUsers(db)
        mockedKV.put(
          `${adapterConfig.BaseKVKey.FailedLoginAttempts}-test@email.com-1.1.1.1`,
          '1',
        )
        mockedKV.put(
          `${adapterConfig.BaseKVKey.FailedLoginAttempts}-test@email.com-1.1.1.2`,
          '2',
        )

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/locked-ips`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(204)

        const checkRes = await app.request(
          `${BaseRoute}/1-1-1-1/locked-ips`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const checkJson = await checkRes.json() as { lockedIPs: string[] }
        expect(checkJson.lockedIPs).toStrictEqual([])
      },
    )

    test(
      'should delete code attempt counters for the user only',
      async () => {
        await insertUsers(db)
        const userKeys = [
          `${adapterConfig.BaseKVKey.FailedMfaCodeAttempts}-1`,
          `${adapterConfig.BaseKVKey.FailedPasswordResetCodeAttempts}-1-1.1.1.1`,
          `${adapterConfig.BaseKVKey.FailedChangeEmailCodeAttempts}-1-1.1.1.2`,
          `${adapterConfig.BaseKVKey.FailedEmailVerificationCodeAttempts}-1`,
          `${adapterConfig.BaseKVKey.TotalFailedPasswordResetCodeAttempts}-1`,
          `${adapterConfig.BaseKVKey.TotalFailedChangeEmailCodeAttempts}-1-test_new@email.com`,
          `${adapterConfig.BaseKVKey.TotalFailedEmailVerificationCodeAttempts}-1`,
          `${adapterConfig.BaseKVKey.TotalFailedOtpMfaCodeAttempts}-1`,
        ]
        const otherUserKeys = [
          `${adapterConfig.BaseKVKey.FailedMfaCodeAttempts}-11`,
          `${adapterConfig.BaseKVKey.TotalFailedPasswordResetCodeAttempts}-11`,
        ]
        for (const key of [...userKeys, ...otherUserKeys]) {
          await mockedKV.put(
            key,
            '10',
          )
        }

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/locked-ips`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(204)
        for (const key of userKeys) {
          expect(await mockedKV.get(key)).toBeFalsy()
        }
        for (const key of otherUserKeys) {
          expect(await mockedKV.get(key)).toBe('10')
        }
      },
    )

    test(
      'placeholder test for user has no email',
      async () => {
        await insertUsers(db)
        db.prepare('update "user" set email = ?').run(null)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/locked-ips`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)
      },
    )
  },
)

describe(
  'update',
  () => {
    test(
      'should update user',
      async () => {
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')

        const updateObj = {
          locale: 'fr',
          isActive: false,
          firstName: 'First',
          lastName: 'Last',
          roles: ['test'],
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify(updateObj),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({
          user: {
            ...user2,
            ...updateObj,
          },
        })

        const res1 = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ isActive: true }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json1 = await res1.json()

        expect(json1).toStrictEqual({
          user: {
            ...user2,
            ...updateObj,
            isActive: true,
          },
        })
      },
    )

    test(
      'should not activate user with pending invitation',
      async () => {
        await insertUsers(db)
        await db.prepare(`
          update "user"
          set "isActive" = ?, "invitationToken" = ?, "invitationExpiresAt" = ?
          where "authId" = ?
        `).run(
          0,
          'pending-invite-token',
          '2099-01-01 00:00:00',
          '1-1-1-2',
        )

        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ isActive: true }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.InvitationMustBeAccepted)

        const userRecord = await db.prepare(`
          select "isActive", "invitationToken"
          from "user"
          where "authId" = ?
        `).get('1-1-1-2')
        expect(userRecord).toStrictEqual({
          isActive: 0,
          invitationToken: 'pending-invite-token',
        })
      },
    )

    test(
      'should update user attributes',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)
        await insertUserAttributes(db)

        await db.exec(`
          INSERT INTO user_attribute (name)
          values ('test 3')
        `)
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 3, 'test value 3')
        `)
        await db.exec(`
          INSERT INTO user_attribute (name)
          values ('test 4')
        `)

        const updateObj = {
          locale: 'fr',
          isActive: false,
          firstName: 'First',
          lastName: 'Last',
          roles: ['test'],
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({
              ...updateObj,
              attributes: {
                1: 'test new value 1',
                2: null,
                3: 'test value 3',
                4: 'test value 4',
              },
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({
          user: {
            ...user1,
            ...updateObj,
            attributes: {
              'test 1': 'test new value 1',
              'test 3': 'test value 3',
              'test 4': 'test value 4',
            },
          },
        })

        const attributeValues = await db.prepare('select * from "user_attribute_value" order by id asc').all()
        expect(attributeValues).toStrictEqual([
          {
            id: 1,
            userId: 1,
            userAttributeId: 1,
            value: 'test new value 1',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          },
          {
            id: 2,
            userId: 1,
            userAttributeId: 2,
            value: 'test value 2',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: expect.any(String),
          },
          {
            id: 3,
            userId: 1,
            userAttributeId: 3,
            value: 'test value 3',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          },
          {
            id: 4,
            userId: 1,
            userAttributeId: 4,
            value: 'test value 4',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          },
        ])

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should not update if feature flag is disabled',
      async () => {
        await insertUsers(db)
        await insertUserAttributes(db)

        await db.prepare('insert into user_attribute (name) values (?)').run('test 3')
        await db.prepare('insert into user_attribute_value ("userId", "userAttributeId", "value") values (?, ?, ?)').run(
          1,
          3,
          'test value 3',
        )

        const updateObj = {
          locale: 'fr',
          isActive: false,
          firstName: 'First',
          lastName: 'Last',
          roles: ['test'],
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({
              ...updateObj,
              attributes: {
                1: 'test new value 1',
                2: null,
                3: 'test value 3',
              },
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        const attributeValues = await db.prepare('select * from user_attribute_value order by id asc').all()
        expect(attributeValues).toStrictEqual([
          {
            id: 1,
            userId: 1,
            userAttributeId: 1,
            value: 'test value 1',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          },
          {
            id: 2,
            userId: 1,
            userAttributeId: 2,
            value: 'test value 2',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          },
          {
            id: 3,
            userId: 1,
            userAttributeId: 3,
            value: 'test value 3',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          },
        ])

        expect(json).toStrictEqual({
          user: {
            ...user1,
            ...updateObj,
          },
        })
      },
    )

    test(
      'should fail to update user with duplicate unique attribute value',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create a unique attribute
        await db.exec(`
          INSERT INTO user_attribute (name, "unique")
          values ('employee_id', 1)
        `)

        // User 1 has employee_id = 'EMP001'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'EMP001')
        `)

        // User 2 has employee_id = 'EMP002'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (2, 1, 'EMP002')
        `)

        // Try to update user 2's employee_id to 'EMP001' (which is already used by user 1)
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP001' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe('Duplicate value "EMP001" for attribute "employee_id"')

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should successfully update user with same unique attribute value (no change)',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create a unique attribute
        await db.exec(`
          INSERT INTO user_attribute (name, "unique")
          values ('employee_id', 1)
        `)

        // User 1 has employee_id = 'EMP001'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'EMP001')
        `)

        // Update user 1's employee_id to the same value 'EMP001'
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP001' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should successfully update user with new unique attribute value',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create a unique attribute
        await db.exec(`
          INSERT INTO user_attribute (name, "unique")
          values ('employee_id', 1)
        `)

        // User 1 has employee_id = 'EMP001'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'EMP001')
        `)

        // User 2 has employee_id = 'EMP002'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (2, 1, 'EMP002')
        `)

        // Update user 2's employee_id to 'EMP003' (new unique value)
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP003' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)
        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should successfully create new unique attribute value for user',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create a unique attribute
        await db.exec(`
          INSERT INTO user_attribute (name, "unique")
          values ('employee_id', 1)
        `)

        // User 1 has employee_id = 'EMP001'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'EMP001')
        `)

        // User 2 doesn't have employee_id yet, add it with a unique value
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP002' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should fail to create new unique attribute value with duplicate',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create a unique attribute
        await db.exec(`
          INSERT INTO user_attribute (name, "unique")
          values ('employee_id', 1)
        `)

        // User 1 has employee_id = 'EMP001'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'EMP001')
        `)

        // Try to add employee_id = 'EMP001' to user 2 (duplicate)
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP001' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe('Duplicate value "EMP001" for attribute "employee_id"')

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should allow non-unique attributes to have duplicate values',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create a non-unique attribute
        await db.exec(`
          INSERT INTO user_attribute (name, "unique")
          values ('department', 0)
        `)

        // User 1 has department = 'Engineering'
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'Engineering')
        `)

        // User 2 can also have department = 'Engineering'
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'Engineering' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should fail to update user with attribute value not matching regex pattern',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create an attribute with regex validation
        await db.exec(`
          INSERT INTO user_attribute (name, "validationRegex")
          values ('phone', '^\\+[1-9]\\d{1,14}$')
        `)

        // Try to update user with invalid phone format
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'invalid-phone' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe('Value for attribute "phone" does not match the validation rule')

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should successfully update user with attribute value matching regex pattern',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create an attribute with regex validation
        await db.exec(`
          INSERT INTO user_attribute (name, "validationRegex")
          values ('phone', '^\\+[1-9]\\d{1,14}$')
        `)

        // Update user with valid phone format
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: '+12025551234' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should allow any value when attribute has no validationRegex',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create an attribute without regex validation
        await db.exec(`
          INSERT INTO user_attribute (name)
          values ('nickname')
        `)

        // Update user with any value
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'any value !@#$%^&*()' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should fail to update existing attribute value with invalid regex pattern',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create an attribute with regex validation
        await db.exec(`
          INSERT INTO user_attribute (name, "validationRegex")
          values ('phone', '^\\+[1-9]\\d{1,14}$')
        `)

        // User 1 has valid phone
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, '+12025551234')
        `)

        // Try to update to invalid phone format
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'invalid-phone' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe('Value for attribute "phone" does not match the validation rule')

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should successfully update existing attribute value with valid regex pattern',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create an attribute with regex validation
        await db.exec(`
          INSERT INTO user_attribute (name, "validationRegex")
          values ('phone', '^\\+[1-9]\\d{1,14}$')
        `)

        // User 1 has valid phone
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, '+12025551234')
        `)

        // Update to new valid phone format
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: '+14155551234' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should handle both unique and regex validation on same attribute',
      async () => {
        global.process.env.ENABLE_USER_ATTRIBUTE = true as unknown as string

        await insertUsers(db)

        // Create an attribute with both unique and regex validation
        await db.exec(`
          INSERT INTO user_attribute (name, "unique", "validationRegex")
          values ('employee_code', 1, '^EMP[0-9]{4}$')
        `)

        // User 1 has valid employee code
        await db.exec(`
          INSERT INTO user_attribute_value ("userId", "userAttributeId", "value")
          values (1, 1, 'EMP1234')
        `)

        // Try to update user 2 with invalid format (should fail regex)
        const res1 = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'INVALID' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res1.status).toBe(400)
        expect(await res1.text()).toBe('Value for attribute "employee_code" does not match the validation rule')

        // Try to update user 2 with valid format but duplicate value (should fail unique)
        const res2 = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP1234' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res2.status).toBe(400)
        expect(await res2.text()).toBe('Duplicate value "EMP1234" for attribute "employee_code"')

        // Update user 2 with valid and unique code (should succeed)
        const res3 = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ attributes: { 1: 'EMP5678' } }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res3.status).toBe(200)

        global.process.env.ENABLE_USER_ATTRIBUTE = false as unknown as string
      },
    )

    test(
      'should update user and get org info',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')

        await db.prepare('insert into "org" (name, slug) values (?, ?)').run(
          'test',
          'test',
        )

        await db.prepare('insert into "org" (name, slug) values (?, ?)').run(
          'test1',
          'test1',
        )

        await db.prepare('insert into "user_org" ("userId", "orgId") values (?, ?)').run(
          2,
          1,
        )

        await db.prepare('insert into "user_org" ("userId", "orgId") values (?, ?)').run(
          2,
          2,
        )

        const updateObj = {
          locale: 'fr',
          isActive: false,
          firstName: 'First',
          lastName: 'Last',
          roles: ['test'],
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({
              ...updateObj,
              orgSlug: 'test',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({
          user: {
            ...user2,
            ...updateObj,
            org: {
              name: 'test',
              slug: 'test',
              id: 1,
            },
            orgGroups: [],
          },
        })

        const res1 = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({
              ...updateObj,
              orgSlug: 'test1',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json1 = await res1.json()

        expect(json1).toStrictEqual({
          user: {
            ...user2,
            ...updateObj,
            org: {
              name: 'test1',
              slug: 'test1',
              id: 2,
            },
            orgGroups: [],
          },
        })

        const res2 = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({
              ...updateObj,
              orgSlug: ' ',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json2 = await res2.json()

        expect(json2).toStrictEqual({
          user: {
            ...user2,
            ...updateObj,
            org: null,
            orgGroups: [],
          },
        })

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'throw error if switch to an org that the user is not in',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')

        await db.prepare('insert into "org" (name, slug) values (?, ?)').run(
          'test',
          'test',
        )

        const updateObj = {
          locale: 'fr',
          isActive: false,
          firstName: 'First',
          lastName: 'Last',
          roles: ['test'],
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({
              ...updateObj,
              orgSlug: 'test',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.UserNotInOrg)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'return null if can not find user org by slug',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')

        await db.prepare('update "user" set "orgSlug" = ?').run('test')

        const updateObj = {
          locale: 'fr',
          isActive: false,
          firstName: 'First',
          lastName: 'Last',
          roles: ['test'],
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify(updateObj),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({
          user: {
            ...user2,
            ...updateObj,
            org: null,
            orgGroups: [],
          },
        })

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should throw error if no user found',
      async () => {
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')

        const res = await app.request(
          `${BaseRoute}/1-1-1-3`,
          {
            method: 'PUT',
            body: JSON.stringify({}),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)
      },
    )

    test(
      'return when nothing updated',
      async () => {
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({}),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({
          user: {
            ...user1,
            roles: [],
          },
        })
      },
    )

    test(
      'should update user with write_user scope',
      async () => {
        await insertUsers(db)
        await attachIndividualScopes(db)

        const updateObj = {
          firstName: 'First',
          lastName: 'Last',
        }
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify(updateObj),
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.WriteUser,
              )}`,
            },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({
          user: {
            ...user1,
            ...updateObj,
            roles: [],
          },
        })
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        await insertUsers(db)
        await attachIndividualScopes(db)

        const updateObj = { locale: 'fr' }
        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify(updateObj),
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        const res1 = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify(updateObj),
          },
          mock(db),
        )
        expect(res1.status).toBe(401)
      },
    )
  },
)

describe(
  'post invitation',
  () => {
    test(
      'should invite a user',
      async () => {
        emailResponseMock.mockClear()
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({ email: 'new@email.com' }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { user: userModel.ApiRecordFull }
        expect(json.user.email).toBe('new@email.com')
        expect(json.user.isActive).toBe(false)
        expect(json.user.isInviting).toBe(true)
        expect(json.user.invitationExpiresAt).toBeTruthy()
        expect(json.user.roles).toStrictEqual([])

        expect(mockFetch).toBeCalledTimes(1)
        const callArgs = mockFetch.mock.calls[0] as any[]
        const body = (callArgs[1] as unknown as { body: string }).body
        expect(body).toContain(localeConfig.invitationEmail.subject.en)
        expect(body).toContain('/identity/v1/view/verify-email?invitationToken=')

        global.fetch = fetchMock
      },
    )

    test(
      'should invite a user with roles',
      async () => {
        await db.prepare('insert into role (name) values (?)').run('test')

        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({
              email: 'new@email.com',
              roles: ['test'],
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { user: userModel.ApiRecordFull }
        expect(json.user.roles).toStrictEqual(['test'])

        global.fetch = fetchMock
      },
    )

    test(
      'should invite a user with names, locale and signinUrl',
      async () => {
        emailResponseMock.mockClear()
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({
              email: 'new@email.com',
              firstName: 'John',
              lastName: 'Doe',
              locale: 'fr',
              signinUrl: 'https://example.com/signin',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { user: userModel.ApiRecordFull }
        expect(json.user.firstName).toBe('John')
        expect(json.user.lastName).toBe('Doe')

        const callArgs = mockFetch.mock.calls[0] as any[]
        const body = (callArgs[1] as unknown as { body: string }).body
        expect(body).toContain(localeConfig.invitationEmail.subject.fr)
        expect(body).toContain(encodeURIComponent('https://example.com/signin'))

        global.fetch = fetchMock
      },
    )

    test(
      'should invite a user with org slug',
      async () => {
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')

        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({
              email: 'new@email.com',
              orgSlug: 'org1',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)

        global.fetch = fetchMock
      },
    )

    test(
      'should throw error if email already taken',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({ email: 'test@email.com' }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.EmailTaken)
      },
    )

    test(
      'should throw error if role not found',
      async () => {
        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({
              email: 'new@email.com',
              roles: ['nonexistent'],
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.RoleNotFound)
      },
    )

    test(
      'should throw error if org does not allow invite',
      async () => {
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org2\', \'org2\', \'https://google2.com\', \'https://microsoft2.com\', 1)')

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({
              email: 'new@email.com',
              orgSlug: 'org2',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.OrgNotAllowInvite)
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        await attachIndividualScopes(db)

        const res = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({ email: 'new@email.com' }),
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        const res1 = await app.request(
          `${BaseRoute}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({ email: 'new@email.com' }),
          },
          mock(db),
        )
        expect(res1.status).toBe(401)
      },
    )
  },
)

describe(
  'post resend invitation',
  () => {
    const insertInvitedUser = async () => {
      await insertUsers(db)
      await db.prepare(`
        update "user"
        set "isActive" = ?, "invitationToken" = ?, "invitationExpiresAt" = ?
        where "authId" = ?
      `).run(
        0,
        'pending-invite-token',
        '2099-01-01 00:00:00',
        '1-1-1-2',
      )
    }

    test(
      'should resend invitation',
      async () => {
        await insertInvitedUser()

        emailResponseMock.mockClear()
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'POST',
            body: JSON.stringify({}),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json()
        expect(json).toStrictEqual({ success: true })

        const user = await db.prepare('select * from "user" where "authId" = ?').get('1-1-1-2') as any
        expect(user.invitationToken).not.toBe('pending-invite-token')
        expect(user.invitationToken).toBeTruthy()

        expect(mockFetch).toBeCalledTimes(1)
        const callArgs = mockFetch.mock.calls[0] as any[]
        const body = (callArgs[1] as unknown as { body: string }).body
        expect(body).toContain(localeConfig.invitationEmail.subject.fr)

        global.fetch = fetchMock
      },
    )

    test(
      'should resend invitation with locale and signinUrl',
      async () => {
        await insertInvitedUser()

        emailResponseMock.mockClear()
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'POST',
            body: JSON.stringify({
              locale: 'fr',
              signinUrl: 'https://example.com/signin',
            }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)

        const callArgs = mockFetch.mock.calls[0] as any[]
        const body = (callArgs[1] as unknown as { body: string }).body
        expect(body).toContain(localeConfig.invitationEmail.subject.fr)
        expect(body).toContain(encodeURIComponent('https://example.com/signin'))

        global.fetch = fetchMock
      },
    )

    test(
      'should throw error if user already active',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'POST',
            body: JSON.stringify({}),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.UserAlreadyActive)
      },
    )

    test(
      'should throw error if invitation not found',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "isActive" = ? where "authId" = ?').run(
          0,
          '1-1-1-2',
        )

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'POST',
            body: JSON.stringify({}),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.InvitationNotFound)
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        await insertInvitedUser()
        await attachIndividualScopes(db)

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'POST',
            body: JSON.stringify({}),
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        const res1 = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'POST',
            body: JSON.stringify({}),
          },
          mock(db),
        )
        expect(res1.status).toBe(401)
      },
    )
  },
)

describe(
  'delete invitation',
  () => {
    const insertInvitedUser = async () => {
      await insertUsers(db)
      await db.prepare(`
        update "user"
        set "isActive" = ?, "invitationToken" = ?, "invitationExpiresAt" = ?
        where "authId" = ?
      `).run(
        0,
        'pending-invite-token',
        '2099-01-01 00:00:00',
        '1-1-1-2',
      )
    }

    test(
      'should revoke invitation',
      async () => {
        await insertInvitedUser()

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)

        const userRes = await app.request(
          `${BaseRoute}/1-1-1-2`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await userRes.json() as { user: userModel.ApiRecordFull }
        expect(json.user.isInviting).toBe(false)
        expect(json.user.invitationExpiresAt).toBeNull()
      },
    )

    test(
      'should throw error if invitation not found',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "isActive" = ? where "authId" = ?').run(
          0,
          '1-1-1-2',
        )

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.InvitationNotFound)
      },
    )

    test(
      'should throw error if user already active',
      async () => {
        await insertUsers(db)
        await db.prepare(`
          update "user"
          set "invitationToken" = ?, "invitationExpiresAt" = ?
          where "authId" = ?
        `).run(
          'pending-invite-token',
          '2099-01-01 00:00:00',
          '1-1-1-2',
        )

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.UserAlreadyActive)
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        await insertInvitedUser()
        await attachIndividualScopes(db)

        const res = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        const res1 = await app.request(
          `${BaseRoute}/invitations/1-1-1-2`,
          { method: 'DELETE' },
          mock(db),
        )
        expect(res1.status).toBe(401)
      },
    )
  },
)

describe(
  'send verification email',
  () => {
    test(
      'should send email',
      async () => {
        await insertUsers(db)

        emailResponseMock.mockClear()
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({ success: true })

        const code = await mockedKV.get(`${adapterConfig.BaseKVKey.EmailVerificationCode}-1`) ?? ''
        expect(code.length).toBe(6)

        expect(mockFetch).toBeCalledTimes(1)

        const callArgs = mockFetch.mock.calls[0] as any[]
        const body = (callArgs[1] as unknown as { body: string }).body
        expect(callArgs[0]).toBe('https://api.sendgrid.com/v3/mail/send')
        expect(body).toContain(code)
        expect(body).toContain(localeConfig.emailVerificationEmail.verify.en)
        expect(body).toContain('/identity/v1/view/verify-email?id=1-1-1-1&amp;locale=en')

        const logs = await db.prepare('select * from email_log').all()
        expect(logs.length).toBe(0)

        global.fetch = fetchMock
      },
    )

    test(
      'could log email',
      async () => {
        global.process.env.ENABLE_EMAIL_LOG = true as unknown as string
        await insertUsers(db)

        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({ success: true })

        const logs = await db.prepare('select * from email_log').all()
        expect(logs.length).toBe(1)
        expect(logs[0]).toStrictEqual(emailLogRecord)

        global.fetch = fetchMock
        global.process.env.ENABLE_EMAIL_LOG = false as unknown as string
      },
    )

    test(
      'could log email when failed',
      async () => {
        global.process.env.ENABLE_EMAIL_LOG = true as unknown as string
        await insertUsers(db)

        const mockFetch = vi.fn(async () => {
          return Promise.resolve({
            ok: false, text: () => {}, status: 400, statusText: 'wrong request',
          })
        })
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({ success: true })

        const logs = await db.prepare('select * from email_log').all()
        expect(logs.length).toBe(1)
        expect(logs[0]).toStrictEqual({
          ...emailLogRecord,
          success: 0,
          response: '{"status":400,"statusText":"wrong request"}',
        })

        global.fetch = fetchMock
        global.process.env.ENABLE_EMAIL_LOG = false as unknown as string
      },
    )

    test(
      'pass through if failed to send email',
      async () => {
        await insertUsers(db)

        const mockFetch = vi.fn(async () => {
          return Promise.resolve({ ok: false })
        })
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        const json = await res.json()

        expect(json).toStrictEqual({ success: true })

        const code = await mockedKV.get(`${adapterConfig.BaseKVKey.EmailVerificationCode}-1`) ?? ''
        expect(code.length).toBeFalsy()
        global.fetch = fetchMock
      },
    )

    test(
      'throw error if no email sender set',
      async () => {
        process.env.SENDGRID_API_KEY = ''
        process.env.SENDGRID_SENDER_ADDRESS = ''

        await insertUsers(db)

        const mockFetch = vi.fn(async () => {
          return Promise.resolve({ ok: false })
        })
        global.fetch = mockFetch as Mock

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.ConfigError.NoEmailSender)

        const code = await mockedKV.get(`${adapterConfig.BaseKVKey.EmailVerificationCode}-1`) ?? ''
        expect(code).toBeFalsy()
        global.fetch = fetchMock
        process.env.SENDGRID_API_KEY = 'abc'
        process.env.SENDGRID_SENDER_ADDRESS = 'app@valuemelody.com'
      },
    )

    test(
      'should throw error if user has no email',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "email" = ?').run(null)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.SocialAccountNotSupported)
      },
    )

    test(
      'should throw error if email already verified',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "emailVerified" = ?').run(1)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/verify-email`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.EmailAlreadyVerified)
      },
    )
  },
)

describe(
  'delete',
  () => {
    test(
      'should delete user',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)

        const checkRes = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(checkRes.status).toBe(404)
      },
    )

    test(
      'should throw error if can not find user',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)
      },
    )
  },
)

describe(
  'get user app consents',
  () => {
    test(
      'should return user app consents',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/consented-apps`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { consentedApps: userAppConsentModel.ConsentedApp[] }
        expect(json.consentedApps).toStrictEqual([{
          appId: 1,
          appName: 'Admin Panel (SPA)',
        }])
      },
    )

    test(
      'should throw error if user not found',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3/consented-apps`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)
      },
    )
  },
)

describe(
  'delete app consent',
  () => {
    test(
      'should delete app consent',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/consented-apps/1`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)

        const checkRes = await app.request(
          `${BaseRoute}/1-1-1-1/consented-apps`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const checkJson = await checkRes.json() as { consentedApps: userAppConsentModel.ConsentedApp[] }
        expect(checkJson.consentedApps).toStrictEqual([])
      },
    )
  },
)

describe(
  'enroll email mfa',
  () => {
    const enrollAndCheckUser = async () => {
      await insertUsers(db)

      const res = await app.request(
        `${BaseRoute}/1-1-1-1/email-mfa`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
        },
        mock(db),
      )
      expect(res.status).toBe(204)

      const userRes = await app.request(
        `${BaseRoute}/1-1-1-1`,
        { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
        mock(db),
      )
      return userRes
    }

    test(
      'should enroll email mfa',
      async () => {
        const userRes = await enrollAndCheckUser()

        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual(['email'])
      },
    )

    test(
      'if email is enforced by config',
      async () => {
        global.process.env.EMAIL_MFA_IS_REQUIRED = true as unknown as string
        const userRes = await enrollAndCheckUser()

        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual([])
        global.process.env.EMAIL_MFA_IS_REQUIRED = false as unknown as string
      },
    )

    test(
      'if user already enrolled with email',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "mfaTypes" = ?').run('email')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/email-mfa`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)

        const userRes = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual(['email'])
      },
    )

    test(
      'should throw error for wrong id',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3/email-mfa`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)
      },
    )

    test(
      'should throw error for inactive user',
      async () => {
        await insertUsers(db)
        await disableUser(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/email-mfa`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.UserDisabled)
      },
    )
  },
)

describe(
  'Unenroll email mfa',
  () => {
    const handleUnenrollRequest = async () => {
      const res = await app.request(
        `${BaseRoute}/1-1-1-1/email-mfa`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
        },
        mock(db),
      )
      expect(res.status).toBe(204)

      const userRes = await app.request(
        `${BaseRoute}/1-1-1-1`,
        { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
        mock(db),
      )

      const userJson = await userRes.json() as { user: userModel.Record }
      expect(userJson.user.mfaTypes).toStrictEqual([])
    }

    test(
      'should unenroll email mfa',
      async () => {
        await insertUsers(db)
        await enrollEmailMfa(db)

        await handleUnenrollRequest()
      },
    )

    test(
      'if user is not enrolled',
      async () => {
        insertUsers(db)
        await handleUnenrollRequest()
      },
    )

    test(
      'should clear remembered devices of email mfa only',
      async () => {
        await insertUsers(db)
        await enrollEmailMfa(db)

        const emailDeviceKey = `${adapterConfig.BaseKVKey.EmailMfaRememberDevice}-1-device1`
        const otpDeviceKey = `${adapterConfig.BaseKVKey.OtpMfaRememberDevice}-1-device2`
        const otherUserDeviceKey = `${adapterConfig.BaseKVKey.EmailMfaRememberDevice}-2-device3`
        await mockedKV.put(
          emailDeviceKey,
          'code1',
        )
        await mockedKV.put(
          otpDeviceKey,
          'code2',
        )
        await mockedKV.put(
          otherUserDeviceKey,
          'code3',
        )

        await handleUnenrollRequest()

        expect(await mockedKV.get(emailDeviceKey)).toBeFalsy()
        expect(await mockedKV.get(otpDeviceKey)).toBe('code2')
        expect(await mockedKV.get(otherUserDeviceKey)).toBe('code3')
      },
    )

    test(
      'should throw error for wrong id',
      async () => {
        await insertUsers(db)
        await enrollEmailMfa(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3/email-mfa`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)
      },
    )

    test(
      'should throw error for inactive user',
      async () => {
        await insertUsers(db)
        await enrollEmailMfa(db)
        await disableUser(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/email-mfa`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.UserDisabled)
      },
    )
  },
)

describe(
  'enroll otp mfa',
  () => {
    test(
      'should preserve verified otp and its secret when enrolling',
      async () => {
        await insertUsers(db)
        const otpSecret = 'JBSWY3DPEHPK3PXP'
        await db.prepare('UPDATE "user" SET "otpSecret" = ?, "otpVerified" = 1 WHERE id = 1').run(otpSecret)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/otp-mfa`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)

        const user = await db.prepare('SELECT * FROM "user" WHERE id = 1').get() as userModel.Raw
        expect(user.mfaTypes).toBe(userModel.MfaType.Otp)
        expect(user.otpVerified).toBe(1)
        expect(user.otpSecret).toBe(otpSecret)
      },
    )

    const enrollAndCheckUser = async () => {
      await insertUsers(db)

      await app.request(
        `${BaseRoute}/1-1-1-1/otp-mfa`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
        },
        mock(db),
      )

      const userRes = await app.request(
        `${BaseRoute}/1-1-1-1`,
        { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
        mock(db),
      )
      return userRes
    }

    test(
      'should enroll otp mfa',
      async () => {
        const userRes = await enrollAndCheckUser()

        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual(['otp'])
      },
    )

    test(
      'if otp is enforced by config',
      async () => {
        global.process.env.OTP_MFA_IS_REQUIRED = true as unknown as string
        const userRes = await enrollAndCheckUser()

        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual([])
        global.process.env.OTP_MFA_IS_REQUIRED = false as unknown as string
      },
    )
  },
)

describe(
  'Unenroll otp mfa',
  () => {
    const handleUnenrollCheck = async () => {
      const res = await app.request(
        `${BaseRoute}/1-1-1-1/otp-mfa`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
        },
        mock(db),
      )
      expect(res.status).toBe(204)

      const userRes = await app.request(
        `${BaseRoute}/1-1-1-1`,
        { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
        mock(db),
      )

      const userJson = await userRes.json() as { user: userModel.Record }
      expect(userJson.user.mfaTypes).toStrictEqual([])
    }

    test(
      'should unenroll otp mfa',
      async () => {
        await insertUsers(db)
        await enrollOtpMfa(db)

        await handleUnenrollCheck()
      },
    )

    test(
      'If user is not enrolled',
      async () => {
        await insertUsers(db)
        await handleUnenrollCheck()
      },
    )
  },
)

describe(
  'enroll sms mfa',
  () => {
    const enrollAndCheckUser = async () => {
      await insertUsers(db)

      await app.request(
        `${BaseRoute}/1-1-1-1/sms-mfa`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
        },
        mock(db),
      )

      const userRes = await app.request(
        `${BaseRoute}/1-1-1-1`,
        { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
        mock(db),
      )
      return userRes
    }

    test(
      'should enroll sms mfa',
      async () => {
        const userRes = await enrollAndCheckUser()

        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual(['sms'])
      },
    )

    test(
      'if sms is enforced by config',
      async () => {
        global.process.env.SMS_MFA_IS_REQUIRED = true as unknown as string
        const userRes = await enrollAndCheckUser()

        const userJson = await userRes.json() as { user: userModel.Record }
        expect(userJson.user.mfaTypes).toStrictEqual([])
        global.process.env.SMS_MFA_IS_REQUIRED = false as unknown as string
      },
    )
  },
)

describe(
  'Unenroll sms mfa',
  () => {
    const handleUnenrollCheck = async () => {
      const res = await app.request(
        `${BaseRoute}/1-1-1-1/sms-mfa`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
        },
        mock(db),
      )
      expect(res.status).toBe(204)

      const userRes = await app.request(
        `${BaseRoute}/1-1-1-1`,
        { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
        mock(db),
      )

      const userJson = await userRes.json() as { user: userModel.Record }
      expect(userJson.user.mfaTypes).toStrictEqual([])
    }

    test(
      'should unenroll sms mfa',
      async () => {
        await insertUsers(db)
        await enrollSmsMfa(db)

        await handleUnenrollCheck()
      },
    )

    test(
      'If user is not enrolled',
      async () => {
        await insertUsers(db)
        await handleUnenrollCheck()
      },
    )
  },
)

describe(
  'link account',
  () => {
    test(
      'should linking account',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/account-linking/1-1-1-2`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)
        expect(await res.json()).toStrictEqual({ success: true })

        const user1Res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const user2Res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const user1Json = await user1Res.json() as { user: userModel.Record }
        const user2Json = await user2Res.json() as { user: userModel.Record }
        expect(user1Json.user.linkedAuthId).toBe('1-1-1-2')
        expect(user2Json.user.linkedAuthId).toBe('1-1-1-1')
      },
    )

    test(
      'should throw error if account already linked',
      async () => {
        await insertUsers(db)
        await db.exec(`
          INSERT INTO "user"
          ("authId", locale, email, "socialAccountId", "socialAccountType", password, "firstName", "lastName")
          values ('1-1-1-3', 'en', 'test1@email.com', null, null, '$2a$10$3HtEAf8YcN94V4GOR6ZBNu9tmoIflmEOqb9hUf0iqS4OjYVKe.9/C', null, null)
        `)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/account-linking/1-1-1-2`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)
        expect(await res.json()).toStrictEqual({ success: true })

        const res1 = await app.request(
          `${BaseRoute}/1-1-1-1/account-linking/1-1-1-3`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res1.status).toBe(400)
        expect(await res1.text()).toBe(messageConfig.RequestError.UserAlreadyLinked)

        const res2 = await app.request(
          `${BaseRoute}/1-1-1-3/account-linking/1-1-1-1`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res2.status).toBe(400)
        expect(await res2.text()).toBe(messageConfig.RequestError.TargetUserAlreadyLinked)
      },
    )
  },
)

describe(
  'unlink account',
  () => {
    test(
      'should unlinking account',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/account-linking/1-1-1-2`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        expect(await res.json()).toStrictEqual({ success: true })

        const unlinkRes = await app.request(
          `${BaseRoute}/1-1-1-1/account-linking`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(unlinkRes.status).toBe(200)
        expect(await unlinkRes.json()).toStrictEqual({ success: true })

        const user1Res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const user2Res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )

        const user1Json = await user1Res.json() as { user: userModel.Record }
        const user2Json = await user2Res.json() as { user: userModel.Record }
        expect(user1Json.user.linkedAuthId).toBe(null)
        expect(user2Json.user.linkedAuthId).toBe(null)
      },
    )
  },
)

describe(
  'get user passkeys',
  () => {
    test(
      'should return user passkeys',
      async () => {
        await insertUsers(db)

        await db.exec(`
          INSERT INTO "user_passkey"
          ("userId", "credentialId", "publicKey", "counter")
          values (1, 'abc', 'def', 1)
        `)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/passkeys`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { passkeys: userPasskeyModel.Record[] }
        expect(json.passkeys).toStrictEqual([{
          id: 1,
          credentialId: 'abc',
          counter: 1,
          createdAt: dbTime,
          updatedAt: dbTime,
          deletedAt: null,
        }])

        const res2 = await app.request(
          `${BaseRoute}/1-1-1-2/passkeys`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json2 = await res2.json() as { passkeys: userPasskeyModel.Record[] }
        expect(json2.passkeys).toStrictEqual([])
      },
    )

    test(
      'should throw error if user not found',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3/passkeys`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)
      },
    )
  },
)

describe(
  'delete passkey',
  () => {
    test(
      'should delete user passkey',
      async () => {
        await insertUsers(db)

        await db.exec(`
          INSERT INTO "user_passkey"
          ("userId", "credentialId", "publicKey", "counter")
          values (1, 'abc', 'def', 1)
        `)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/passkeys/1`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(204)

        const checkRes = await app.request(
          `${BaseRoute}/1-1-1-1/passkeys`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const checkJson = await checkRes.json() as { passkeys: userPasskeyModel.Record[] }
        expect(checkJson.passkeys).toStrictEqual([])
      },
    )
  },
)

describe(
  'impersonate user',
  () => {
    test(
      'should impersonate user',
      async () => {
        process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = false as unknown as string

        await insertUsers(db)
        db.exec('delete from "user_role"')
        db.exec('insert into "user_role" ("userId", "roleId") values (1, 1)')

        const adminUser = await exchangeWithAuthToken(db)
        const adminUserRes = await adminUser.json() as { access_token: string }

        const res = await app.request(
          `${BaseRoute}/1-1-1-2/impersonation/1`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
            body: JSON.stringify({ impersonatorToken: adminUserRes.access_token }),
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        const result = await res.json() as { refresh_token: string }
        expect(result).toHaveProperty('refresh_token')

        const body = {
          grant_type: oauthDto.TokenGrantType.RefreshToken,
          refresh_token: result.refresh_token,
        }

        const refreshTokenRes = await app.request(
          routeConfig.OauthRoute.Token,
          {
            method: 'POST',
            body: new URLSearchParams(body).toString(),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          },
          mock(db),
        )
        const refreshRes = await refreshTokenRes.json() as { access_token: string }
        expect(refreshRes).toStrictEqual({
          access_token: expect.any(String),
          expires_in: 1800,
          expires_on: expect.any(Number),
          token_type: 'Bearer',
        })

        expect(decode(refreshRes.access_token)).toStrictEqual({
          header: {
            alg: 'RS256',
            typ: 'JWT',
            kid: expect.any(String),
          },
          payload: {
            sub: '1-1-1-2',
            azp: expect.any(String),
            iss: 'http://localhost:8787',
            scope: 'offline_access profile',
            iat: expect.any(Number),
            exp: expect.any(Number),
            roles: [],
            impersonatedBy: '1-1-1-1',
          },
        })

        process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = true as unknown as string
      },
    )

    test(
      'should throw error if no impersonatorToken provided',
      async () => {
        process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = false as unknown as string

        await insertUsers(db)
        db.exec('delete from "user_role"')
        db.exec('insert into "user_role" ("userId", "roleId") values (1, 1)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-2/impersonation/1`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
            body: JSON.stringify({}),
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.impersonatorTokenIsRequired)

        process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = true as unknown as string
      },
    )

    test(
      'should throw error if impersonator is not super admin',
      async () => {
        process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = false as unknown as string

        await insertUsers(db)
        db.exec('delete from "user_role"')

        const adminUser = await exchangeWithAuthToken(db)
        const adminUserRes = await adminUser.json() as { access_token: string }

        const res = await app.request(
          `${BaseRoute}/1-1-1-2/impersonation/1`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
            body: JSON.stringify({ impersonatorToken: adminUserRes.access_token }),
          },
          mock(db),
        )
        expect(res.status).toBe(401)
        expect(await res.text()).toBe(messageConfig.RequestError.impersonatorIsNotSuperAdmin)

        process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = true as unknown as string
      },
    )

    test(
      'should throw error if impersonate non-SPA app',
      async () => {
        process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = false as unknown as string

        await insertUsers(db)
        db.exec('delete from "user_role"')
        db.exec('insert into "user_role" ("userId", "roleId") values (1, 1)')

        const adminUser = await exchangeWithAuthToken(db)
        const adminUserRes = await adminUser.json() as { access_token: string }

        const res = await app.request(
          `${BaseRoute}/1-1-1-2/impersonation/2`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
            body: JSON.stringify({ impersonatorToken: adminUserRes.access_token }),
          },
          mock(db),
        )
        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.impersonateNonSpaApp)

        process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = true as unknown as string
      },
    )

    test(
      'should throw error if consent is required',
      async () => {
        process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string

        await insertUsers(db)
        db.exec('delete from "user_role"')
        db.exec('insert into "user_role" ("userId", "roleId") values (1, 1)')

        const adminUser = await exchangeWithAuthToken(db)
        const adminUserRes = await adminUser.json() as { access_token: string }

        const res = await app.request(
          `${BaseRoute}/1-1-1-2/impersonation/1`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
            body: JSON.stringify({ impersonatorToken: adminUserRes.access_token }),
          },
          mock(db),
        )
        expect(res.status).toBe(401)
        expect(await res.text()).toBe(messageConfig.RequestError.NoConsent)

        process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should throw error if not using root scope',
      async () => {
        process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = false as unknown as string

        await insertUsers(db)
        db.exec('delete from "user_role"')
        db.exec('insert into "user_role" ("userId", "roleId") values (1, 1)')

        const adminUser = await exchangeWithAuthToken(db)
        const adminUserRes = await adminUser.json() as { access_token: string }

        const res = await app.request(
          `${BaseRoute}/1-1-1-2/impersonation/1`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.WriteUser,
              )}`,
            },
            body: JSON.stringify({ impersonatorToken: adminUserRes.access_token }),
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
        process.env.ENABLE_USER_APP_CONSENT = true as unknown as string
      },
    )
  },
)

describe(
  'impersonation role ceiling',
  () => {
    // S2sConfig is frozen shallowly, so the role list can be extended to mirror a multi-role setup
    const impersonationRoles = variableConfig.S2sConfig.impersonationRoles as string[]
    const defaultImpersonationRoles = [...impersonationRoles]

    beforeEach(async () => {
      process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
      process.env.ENABLE_USER_APP_CONSENT = false as unknown as string
      impersonationRoles.push(
        'support_admin',
        'org_admin',
      )

      await insertUsers(db)
      for (const roleName of ['support_admin', 'org_admin', 'customer']) {
        await db.prepare('insert into role (name) values (?)').run(roleName)
      }
      await db.exec('delete from "user_role"')
    })

    afterEach(() => {
      impersonationRoles.splice(
        0,
        impersonationRoles.length,
        ...defaultImpersonationRoles,
      )
      process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      process.env.ENABLE_USER_APP_CONSENT = true as unknown as string
    })

    const assignRoles = async (
      userId: number, roleNames: string[],
    ) => {
      for (const roleName of roleNames) {
        const role = await db.prepare('select id from role where name = ?').get(roleName) as { id: number }
        await db.prepare('insert into "user_role" ("userId", "roleId") values (?, ?)').run(
          userId,
          role.id,
        )
      }
    }

    // exchangeWithAuthToken signs in as user 1, who impersonates user 2
    const impersonateUser2 = async () => {
      const impersonator = await exchangeWithAuthToken(db)
      const impersonatorRes = await impersonator.json() as { access_token: string }

      return await app.request(
        `${BaseRoute}/1-1-1-2/impersonation/1`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          body: JSON.stringify({ impersonatorToken: impersonatorRes.access_token }),
        },
        mock(db),
      )
    }

    test.each([
      ['super_admin', ['support_admin'], ['super_admin']],
      ['super_admin alongside a shared role', ['support_admin'], ['super_admin', 'support_admin']],
      ['another impersonation role', ['support_admin'], ['org_admin']],
    ])(
      'should reject impersonating a user holding %s the impersonator does not hold',
      async (
        _, impersonatorRoles, targetRoles,
      ) => {
        await assignRoles(
          1,
          impersonatorRoles,
        )
        await assignRoles(
          2,
          targetRoles,
        )

        const res = await impersonateUser2()

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.impersonateUserWithHigherRole)
      },
    )

    test.each([
      ['a user without roles from a support_admin', ['support_admin'], []],
      ['a user with a non-privileged role from a support_admin', ['support_admin'], ['customer']],
      ['a user holding the same impersonation role from a support_admin', ['support_admin'], ['support_admin']],
      ['a user holding other impersonation roles from a super_admin', ['super_admin'], ['support_admin', 'org_admin']],
      ['another super_admin from a super_admin', ['super_admin'], ['super_admin']],
    ])(
      'should allow impersonating %s',
      async (
        _, impersonatorRoles, targetRoles,
      ) => {
        await assignRoles(
          1,
          impersonatorRoles,
        )
        await assignRoles(
          2,
          targetRoles,
        )

        const res = await impersonateUser2()

        expect(res.status).toBe(200)
        expect(await res.json()).toHaveProperty('refresh_token')
      },
    )

    test(
      'should allow a super_admin to impersonate a user holding a built-in role the super_admin does not hold',
      async () => {
        const builtInRoles = variableConfig.S2sConfig.builtInRoles as string[]
        builtInRoles.push('org_admin')

        try {
          await assignRoles(
            1,
            ['super_admin'],
          )
          await assignRoles(
            2,
            ['org_admin'],
          )

          const res = await impersonateUser2()

          expect(res.status).toBe(200)
          expect(await res.json()).toHaveProperty('refresh_token')
        } finally {
          builtInRoles.splice(
            builtInRoles.indexOf('org_admin'),
            1,
          )
        }
      },
    )
  },
)

describe(
  'get user orgs',
  () => {
    test(
      'should return user orgs',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org2\', \'org2\', \'https://google2.com\', \'https://microsoft2.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org3\', \'org3\', \'https://google3.com\', \'https://microsoft3.com\', 0)')

        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')
        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 2)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { orgs: orgModel.Record[] }
        expect(json.orgs.length).toBe(2)
        expect(json.orgs[0]).toMatchObject({
          id: 1,
          name: 'org1',
          slug: 'org1',
        })
        expect(json.orgs[1]).toMatchObject({
          id: 2,
          name: 'org2',
          slug: 'org2',
        })

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return empty array if user has no orgs',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { orgs: orgModel.Record[] }
        expect(json.orgs.length).toBe(0)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should filter out branding-only orgs',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org2\', \'org2\', \'https://google2.com\', \'https://microsoft2.com\', 1)')

        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')
        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 2)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await res.json() as { orgs: orgModel.Record[] }
        expect(json.orgs.length).toBe(1)
        expect(json.orgs[0]).toMatchObject({
          id: 1,
          name: 'org1',
          slug: 'org1',
        })

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should throw error if user not found',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string
        await insertUsers(db)
        await attachIndividualScopes(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')

        // Test with only read_user scope (missing read_org)
        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        // Test with no authorization
        const res1 = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {},
          mock(db),
        )
        expect(res1.status).toBe(401)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return 404 when org feature is not enabled',
      async () => {
        process.env.ENABLE_ORG = false as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(400)
      },
    )
  },
)

describe(
  'post user orgs',
  () => {
    test(
      'should update user orgs',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org2\', \'org2\', \'https://google2.com\', \'https://microsoft2.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org3\', \'org3\', \'https://google3.com\', \'https://microsoft3.com\', 0)')

        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [2, 3] }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        expect(await res.json()).toStrictEqual({ success: true })

        const getUserOrgsRes = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await getUserOrgsRes.json() as { orgs: orgModel.Record[] }
        expect(json.orgs.length).toBe(2)
        expect(json.orgs[0]).toMatchObject({
          id: 2,
          name: 'org2',
          slug: 'org2',
        })
        expect(json.orgs[1]).toMatchObject({
          id: 3,
          name: 'org3',
          slug: 'org3',
        })

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should add new orgs while keeping existing ones',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org2\', \'org2\', \'https://google2.com\', \'https://microsoft2.com\', 0)')

        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [1, 2] }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        expect(await res.json()).toStrictEqual({ success: true })

        const getUserOrgsRes = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await getUserOrgsRes.json() as { orgs: orgModel.Record[] }
        expect(json.orgs.length).toBe(2)
        expect(json.orgs[0]).toMatchObject({
          id: 1,
          name: 'org1',
          slug: 'org1',
        })
        expect(json.orgs[1]).toMatchObject({
          id: 2,
          name: 'org2',
          slug: 'org2',
        })

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should remove all orgs if empty array provided',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')
        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org2\', \'org2\', \'https://google2.com\', \'https://microsoft2.com\', 0)')

        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 1)')
        await db.exec('insert into "user_org" ("userId", "orgId") values (1, 2)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [] }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        expect(await res.json()).toStrictEqual({ success: true })

        const getUserOrgsRes = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await getUserOrgsRes.json() as { orgs: orgModel.Record[] }
        expect(json.orgs.length).toBe(0)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should throw error if user not found',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string

        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-3/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [1] }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
        expect(await res.text()).toBe(messageConfig.RequestError.NoUser)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return 401 without proper scope',
      async () => {
        process.env.ENABLE_ORG = true as unknown as string
        await insertUsers(db)
        await attachIndividualScopes(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')

        // Test with only write_user scope (missing write_org)
        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [1] }),
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.WriteUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)

        // Test with read_user scope (wrong permission level)
        const res1 = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [1] }),
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res1.status).toBe(401)

        // Test with no authorization
        const res2 = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [1] }),
          },
          mock(db),
        )
        expect(res2.status).toBe(401)

        process.env.ENABLE_ORG = false as unknown as string
      },
    )

    test(
      'should return 404 when org feature is not enabled',
      async () => {
        process.env.ENABLE_ORG = false as unknown as string

        await insertUsers(db)

        await db.exec('insert into "org" (name, slug, "termsLink", "privacyPolicyLink", "onlyUseForBrandingOverride") values (\'org1\', \'org1\', \'https://google1.com\', \'https://microsoft1.com\', 0)')

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/orgs`,
          {
            method: 'POST',
            body: JSON.stringify({ orgs: [1] }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(400)
      },
    )
  },
)

describe(
  'get /users/:authId/active-sessions',
  () => {
    const signInAndGetTokens = async () => {
      const tokenRes = await exchangeWithAuthToken(db)
      return tokenRes.json() as Promise<{ refresh_token: string; access_token: string }>
    }

    test(
      'should return active sessions for a user',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        const tokenJson = await signInAndGetTokens()

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { activeSessions: unknown[] }
        expect(json.activeSessions).toHaveLength(1)
        expect(json.activeSessions[0]).toStrictEqual({
          sessionId: expect.stringMatching(/^[0-9a-f]{64}$/),
          authId: '1-1-1-1',
          clientId: expect.any(String),
          scope: 'profile openid offline_access',
          roles: [],
          expiredAt: expect.any(Number),
        })
        expect(JSON.stringify(json.activeSessions)).not.toContain(tokenJson.refresh_token)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should return multiple active sessions after multiple sign-ins',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        const tokenJson1 = await signInAndGetTokens()
        const tokenJson2 = await signInAndGetTokens()

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { activeSessions: { sessionId: string }[] }
        expect(json.activeSessions).toHaveLength(2)
        json.activeSessions.forEach((s) => expect(s.sessionId).toMatch(/^[0-9a-f]{64}$/))
        const body = JSON.stringify(json.activeSessions)
        expect(body).not.toContain(tokenJson1.refresh_token)
        expect(body).not.toContain(tokenJson2.refresh_token)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should return empty array for user with no active sessions',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { activeSessions: unknown[] }
        expect(json.activeSessions).toStrictEqual([])
      },
    )

    test(
      'should return 404 for non-existent user',
      async () => {
        const res = await app.request(
          `${BaseRoute}/non-existent-auth-id/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        expect(res.status).toBe(404)
      },
    )

    test(
      'should work with read_user scope',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await attachIndividualScopes(db)
        await signInAndGetTokens()

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          {
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(200)
        const json = await res.json() as { activeSessions: unknown[] }
        expect(json.activeSessions).toHaveLength(1)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should return 401 without authorization',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          {},
          mock(db),
        )
        expect(res.status).toBe(401)
      },
    )

    test(
      'should return 401 with wrong scope',
      async () => {
        await insertUsers(db)
        await attachIndividualScopes(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          {
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.WriteUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)
      },
    )
  },
)

describe(
  'delete /users/:authId/active-sessions/:sessionId',
  () => {
    const signInAndGetTokens = async () => {
      const tokenRes = await exchangeWithAuthToken(db)
      return tokenRes.json() as Promise<{ refresh_token: string; access_token: string }>
    }

    test(
      'should delete an active session for a user',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await signInAndGetTokens()

        const listRes = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const { activeSessions: sessions } = await listRes.json() as { activeSessions: { sessionId: string }[] }
        expect(sessions).toHaveLength(1)

        const deleteRes = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions/${sessions[0].sessionId}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(deleteRes.status).toBe(204)

        const getRes = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await getRes.json() as { activeSessions: unknown[] }
        expect(json.activeSessions).toStrictEqual([])

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should delete only the specified session when multiple sessions exist',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await signInAndGetTokens()
        await signInAndGetTokens()

        const listRes = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const { activeSessions: sessions } = await listRes.json() as { activeSessions: { sessionId: string }[] }
        expect(sessions).toHaveLength(2)

        const deleteRes = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions/${sessions[0].sessionId}`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(deleteRes.status).toBe(204)

        const getRes = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions`,
          { headers: { Authorization: `Bearer ${await getS2sToken(db)}` } },
          mock(db),
        )
        const json = await getRes.json() as { activeSessions: { sessionId: string }[] }
        expect(json.activeSessions).toHaveLength(1)
        expect(json.activeSessions[0].sessionId).toBe(sessions[1].sessionId)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should return 404 for non-existent user',
      async () => {
        const res = await app.request(
          `${BaseRoute}/non-existent-auth-id/active-sessions/1.sometoken`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
      },
    )

    test(
      'should return 404 when session does not belong to user',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions/999.sometoken`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(404)
      },
    )

    test(
      'should return 401 without authorization',
      async () => {
        await insertUsers(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions/1.sometoken`,
          { method: 'DELETE' },
          mock(db),
        )
        expect(res.status).toBe(401)
      },
    )

    test(
      'should return 401 with wrong scope',
      async () => {
        await insertUsers(db)
        await attachIndividualScopes(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/active-sessions/1.sometoken`,
          {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${await getS2sToken(
                db,
                Scope.ReadUser,
              )}`,
            },
          },
          mock(db),
        )
        expect(res.status).toBe(401)
      },
    )
  },
)

describe(
  'privileged role assignment guard',
  () => {
    const updateRolesReq = async (
      authId: string, roles: string[], token: string,
    ) => await app.request(
      `${BaseRoute}/${authId}`,
      {
        method: 'PUT',
        body: JSON.stringify({ roles }),
        headers: { Authorization: `Bearer ${token}` },
      },
      mock(db),
    )

    const inviteWithRolesReq = async (
      roles: string[], token: string,
    ) => await app.request(
      `${BaseRoute}/invitations`,
      {
        method: 'POST',
        body: JSON.stringify({
          email: 'new@email.com',
          roles,
        }),
        headers: { Authorization: `Bearer ${token}` },
      },
      mock(db),
    )

    test(
      'should reject updating a user with a privileged role from a write_user caller',
      async () => {
        await insertUsers(db)
        await attachIndividualScopes(db)
        const token = await getS2sToken(
          db,
          Scope.WriteUser,
        )

        const res = await updateRolesReq(
          '1-1-1-1',
          ['super_admin'],
          token,
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.NoRootScopeToAssignPrivilegedRole)

        const userRoles = await db.prepare('select * from user_role where "userId" = 1').all()
        expect(userRoles.length).toBe(0)
      },
    )

    test(
      'should allow updating a user with a privileged role from a root caller',
      async () => {
        await insertUsers(db)

        const res = await updateRolesReq(
          '1-1-1-1',
          ['super_admin'],
          await getS2sToken(db),
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }

        expect(res.status).toBe(200)
        expect(json.user.roles).toStrictEqual(['super_admin'])
      },
    )

    test(
      'should allow updating a user with a non-privileged role from a write_user caller',
      async () => {
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')
        await attachIndividualScopes(db)
        const token = await getS2sToken(
          db,
          Scope.WriteUser,
        )

        const res = await updateRolesReq(
          '1-1-1-1',
          ['test'],
          token,
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }

        expect(res.status).toBe(200)
        expect(json.user.roles).toStrictEqual(['test'])
      },
    )

    test(
      'should reject inviting a user with a privileged role from a write_user caller',
      async () => {
        await attachIndividualScopes(db)
        const token = await getS2sToken(
          db,
          Scope.WriteUser,
        )

        emailResponseMock.mockClear()
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await inviteWithRolesReq(
          ['super_admin'],
          token,
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.NoRootScopeToAssignPrivilegedRole)
        expect(mockFetch).toBeCalledTimes(0)

        global.fetch = fetchMock

        const userRecord = await db.prepare('select * from "user" where email = ?').all('new@email.com')
        expect(userRecord.length).toBe(0)
      },
    )

    test(
      'should allow inviting a user with a privileged role from a root caller',
      async () => {
        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await inviteWithRolesReq(
          ['super_admin'],
          await getS2sToken(db),
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }

        expect(res.status).toBe(200)
        expect(json.user.roles).toStrictEqual(['super_admin'])

        global.fetch = fetchMock
      },
    )

    test(
      'should allow inviting a user with a non-privileged role from a write_user caller',
      async () => {
        await db.prepare('insert into role (name) values (?)').run('test')
        await attachIndividualScopes(db)
        const token = await getS2sToken(
          db,
          Scope.WriteUser,
        )

        const mockFetch = emailResponseMock
        global.fetch = mockFetch as Mock

        const res = await inviteWithRolesReq(
          ['test'],
          token,
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }

        expect(res.status).toBe(200)
        expect(json.user.roles).toStrictEqual(['test'])

        global.fetch = fetchMock
      },
    )
  },
)

describe(
  'privileged user management guard',
  () => {
    // insertUsers gives 1-1-1-2 the privileged super_admin role
    const superAdminReq = async (
      method: string, path: string, token: string, body?: object,
    ) => await app.request(
      `${BaseRoute}/1-1-1-2${path}`,
      {
        method,
        body: body ? JSON.stringify(body) : undefined,
        headers: { Authorization: `Bearer ${token}` },
      },
      mock(db),
    )

    const getWriteUserToken = async () => {
      await attachIndividualScopes(db)
      return await getS2sToken(
        db,
        Scope.WriteUser,
      )
    }

    test.each([
      ['resetting OTP MFA', 'DELETE', '/otp-mfa', undefined],
      ['resetting email MFA', 'DELETE', '/email-mfa', undefined],
      ['resetting SMS MFA', 'DELETE', '/sms-mfa', undefined],
      ['deleting a passkey', 'DELETE', '/passkeys/1', undefined],
      ['unlocking locked IPs', 'DELETE', '/locked-ips', undefined],
      ['deleting', 'DELETE', '', undefined],
      ['removing roles from', 'PUT', '', { roles: [] }],
      ['deactivating', 'PUT', '', { isActive: false }],
    ])(
      'should reject %s a user with a privileged role from a write_user caller',
      async (
        _, method, path, body,
      ) => {
        await insertUsers(db)
        await db.prepare('update "user" set "mfaTypes" = ? where id = 2').run('otp')
        await db.exec(`
          INSERT INTO "user_passkey"
          ("userId", "credentialId", "publicKey", "counter")
          values (2, 'abc', 'def', 1)
        `)

        const res = await superAdminReq(
          method,
          path,
          await getWriteUserToken(),
          body,
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.NoRootScopeToManagePrivilegedUser)

        const user = await db.prepare('SELECT * FROM "user" WHERE id = 2').get() as userModel.Raw
        expect(user.deletedAt).toBeNull()
        expect(user.isActive).toBe(1)
        expect(user.mfaTypes).toBe('otp')

        const passkeys = await db.prepare('SELECT * FROM "user_passkey" WHERE "userId" = 2 AND "deletedAt" IS NULL').all()
        expect(passkeys.length).toBe(1)

        const userRoles = await db.prepare('SELECT * FROM "user_role" WHERE "userId" = 2 AND "deletedAt" IS NULL').all()
        expect(userRoles.length).toBe(1)
      },
    )

    test(
      'should reject reactivating a deactivated user with a privileged role from a write_user caller',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "isActive" = 0 where id = 2').run()

        const res = await superAdminReq(
          'PUT',
          '',
          await getWriteUserToken(),
          { isActive: true },
        )

        expect(res.status).toBe(400)
        expect(await res.text()).toBe(messageConfig.RequestError.NoRootScopeToManagePrivilegedUser)

        const user = await db.prepare('SELECT * FROM "user" WHERE id = 2').get() as userModel.Raw
        expect(user.isActive).toBe(0)
      },
    )

    test(
      'should allow reactivating a deactivated user with a privileged role from a root caller',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "isActive" = 0 where id = 2').run()

        const res = await superAdminReq(
          'PUT',
          '',
          await getS2sToken(db),
          { isActive: true },
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }

        expect(res.status).toBe(200)
        expect(json.user.isActive).toBe(true)

        const user = await db.prepare('SELECT * FROM "user" WHERE id = 2').get() as userModel.Raw
        expect(user.isActive).toBe(1)
      },
    )

    test(
      'should allow reactivating a deactivated user without a privileged role from a write_user caller',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "isActive" = 0 where id = 1').run()

        const res = await app.request(
          `${BaseRoute}/1-1-1-1`,
          {
            method: 'PUT',
            body: JSON.stringify({ isActive: true }),
            headers: { Authorization: `Bearer ${await getWriteUserToken()}` },
          },
          mock(db),
        )

        expect(res.status).toBe(200)
        const user = await db.prepare('SELECT * FROM "user" WHERE id = 1').get() as userModel.Raw
        expect(user.isActive).toBe(1)
      },
    )

    test(
      'should allow updating the name of a user with a privileged role from a write_user caller',
      async () => {
        await insertUsers(db)

        const res = await superAdminReq(
          'PUT',
          '',
          await getWriteUserToken(),
          { firstName: 'First' },
        )
        const json = await res.json() as { user: userModel.ApiRecordFull }

        expect(res.status).toBe(200)
        expect(json.user.firstName).toBe('First')
        expect(json.user.roles).toStrictEqual(['super_admin'])
      },
    )

    test(
      'should allow resetting MFA of a user without a privileged role from a write_user caller',
      async () => {
        await insertUsers(db)
        await enrollOtpMfa(db)

        const res = await app.request(
          `${BaseRoute}/1-1-1-1/otp-mfa`,
          {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${await getWriteUserToken()}` },
          },
          mock(db),
        )

        expect(res.status).toBe(204)
        const user = await db.prepare('SELECT * FROM "user" WHERE id = 1').get() as userModel.Raw
        expect(user.mfaTypes).toBe('')
      },
    )

    test(
      'should allow resetting MFA of a user with a privileged role from a root caller',
      async () => {
        await insertUsers(db)
        await db.prepare('update "user" set "mfaTypes" = ? where id = 2').run('otp')

        const res = await superAdminReq(
          'DELETE',
          '/otp-mfa',
          await getS2sToken(db),
        )

        expect(res.status).toBe(204)
        const user = await db.prepare('SELECT * FROM "user" WHERE id = 2').get() as userModel.Raw
        expect(user.mfaTypes).toBe('')
      },
    )

    test(
      'should allow deleting a user with a privileged role from a root caller',
      async () => {
        await insertUsers(db)

        const res = await superAdminReq(
          'DELETE',
          '',
          await getS2sToken(db),
        )

        expect(res.status).toBe(204)
        const user = await db.prepare('SELECT * FROM "user" WHERE id = 2').get() as userModel.Raw
        expect(user.deletedAt).not.toBeNull()
      },
    )
  },
)

describe(
  'revoke refresh tokens on role change',
  () => {
    const signInAndGetRefreshToken = async () => {
      const tokenRes = await exchangeWithAuthToken(db)
      const tokenJson = await tokenRes.json() as { refresh_token: string }
      return tokenJson.refresh_token
    }

    const refreshReq = async (refreshToken: string) => await app.request(
      routeConfig.OauthRoute.Token,
      {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: oauthDto.TokenGrantType.RefreshToken,
          refresh_token: refreshToken,
        }).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      },
      mock(db),
    )

    const expectRevoked = async (refreshToken: string) => {
      const res = await refreshReq(refreshToken)
      expect(res.status).toBe(400)
      expect(await res.text()).toBe(messageConfig.RequestError.WrongRefreshToken)
    }

    const updateUserReq = async (body: object) => await app.request(
      `${BaseRoute}/1-1-1-1`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
        headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
      },
      mock(db),
    )

    test(
      'should revoke all refresh tokens of a user when roles are added',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')
        const refreshToken1 = await signInAndGetRefreshToken()
        const refreshToken2 = await signInAndGetRefreshToken()

        const res = await updateUserReq({ roles: ['test'] })
        expect(res.status).toBe(200)

        await expectRevoked(refreshToken1)
        await expectRevoked(refreshToken2)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should revoke refresh tokens of a demoted super_admin',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await updateUserReq({ roles: ['super_admin'] })
        const refreshToken = await signInAndGetRefreshToken()

        const refreshRes = await refreshReq(refreshToken)
        expect(refreshRes.status).toBe(200)
        const refreshJson = await refreshRes.json() as { access_token: string }
        const accessTokenBody = await decode(refreshJson.access_token)
        expect(accessTokenBody.payload.roles).toStrictEqual(['super_admin'])

        const res = await updateUserReq({ roles: [] })
        expect(res.status).toBe(200)

        await expectRevoked(refreshToken)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should keep refresh tokens when roles are unchanged',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')
        await updateUserReq({ roles: ['test'] })
        const refreshToken = await signInAndGetRefreshToken()

        const res = await updateUserReq({
          firstName: 'First',
          roles: ['test'],
        })
        expect(res.status).toBe(200)

        const refreshRes = await refreshReq(refreshToken)
        expect(refreshRes.status).toBe(200)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should revoke all refresh tokens of a user when user is disabled',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        const refreshToken = await signInAndGetRefreshToken()

        const disableRes = await updateUserReq({ isActive: false })
        expect(disableRes.status).toBe(200)

        const enableRes = await updateUserReq({ isActive: true })
        expect(enableRes.status).toBe(200)

        await expectRevoked(refreshToken)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should keep refresh tokens when user stays active',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        const refreshToken = await signInAndGetRefreshToken()

        const res = await updateUserReq({ isActive: true })
        expect(res.status).toBe(200)

        const refreshRes = await refreshReq(refreshToken)
        expect(refreshRes.status).toBe(200)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )

    test(
      'should not revoke refresh tokens of other users',
      async () => {
        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = [] as unknown as string
        await insertUsers(db)
        await db.prepare('insert into role (name) values (?)').run('test')
        const refreshToken = await signInAndGetRefreshToken()

        const res = await app.request(
          `${BaseRoute}/1-1-1-2`,
          {
            method: 'PUT',
            body: JSON.stringify({ roles: ['test'] }),
            headers: { Authorization: `Bearer ${await getS2sToken(db)}` },
          },
          mock(db),
        )
        expect(res.status).toBe(200)

        const refreshRes = await refreshReq(refreshToken)
        expect(refreshRes.status).toBe(200)

        global.process.env.ENFORCE_ONE_MFA_ENROLLMENT = ['email', 'otp'] as unknown as string
      },
    )
  },
)
