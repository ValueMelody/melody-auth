import { Context } from 'hono'
import { env } from 'hono/adapter'
import {
  genCodeChallenge, genRandomString,
} from '@melody-auth/shared'
import {
  getCookie, setCookie,
} from 'hono/cookie'
import {
  adapterConfig,
  errorConfig,
  messageConfig,
  routeConfig,
  typeConfig,
  variableConfig,
} from 'configs'
import {
  consentService, passkeyService, sessionService, appService, kvService, mfaService,
  scopeService,
  userService,
} from 'services'
import { userModel } from 'models'
import {
  loggerUtil, requestUtil,
} from 'utils'
import { oauthDto } from 'dtos'

export enum AuthorizeStep {
  Account = 0,
  Password = 0,
  RecoveryCode = 0,
  Passwordless = 0,
  Social = 0,
  PasskeyVerify = 0,
  PasswordlessVerify = 1,
  Consent = 2,
  MfaEnroll = 3,
  OtpMfa = 4,
  SmsMfa = 5,
  EmailMfa = 6,
  PasskeyEnroll = 7,
  RecoveryCodeEnroll = 8,
  SwitchOrg = 9,
}

const getNextPageForPolicy = (
  c: Context<typeConfig.Context>, authCodeBody: typeConfig.AuthCodeBody, isSocialLogin: boolean,
) => {
  let nextPage
  if (!isSocialLogin) {
    const {
      ENABLE_PASSWORD_RESET: enablePasswordReset,
      ENABLE_EMAIL_VERIFICATION: enableEmailVerification,
      ALLOW_PASSKEY_ENROLLMENT: enablePasskeyEnrollment,
      ENABLE_RECOVERY_CODE: enableRecoveryCode,
    } = env(c)

    switch (authCodeBody.request.policy) {
    case oauthDto.Policy.ChangePassword: {
      if (enablePasswordReset) nextPage = routeConfig.View.ChangePassword
      break
    }
    case oauthDto.Policy.ChangeEmail: {
      if (enableEmailVerification) nextPage = routeConfig.View.ChangeEmail
      break
    }
    case oauthDto.Policy.ResetMfa: {
      nextPage = routeConfig.View.ResetMfa
      break
    }
    case oauthDto.Policy.ManagePasskey: {
      if (enablePasskeyEnrollment) nextPage = routeConfig.View.ManagePasskey
      break
    }
    case oauthDto.Policy.ManageRecoveryCode: {
      if (enableRecoveryCode) nextPage = routeConfig.View.ManageRecoveryCode
      break
    }
    case oauthDto.Policy.UpdateInfo: {
      nextPage = routeConfig.View.UpdateInfo
      break
    }
    case oauthDto.Policy.ChangeOrg: {
      nextPage = routeConfig.View.ChangeOrg
      break
    }
    }
  }

  return nextPage
}

export const ensureFirstFactorVerified = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
) => {
  const { ENABLE_PASSWORDLESS_SIGN_IN: enablePasswordlessSignIn } = env(c)
  const isSocialLogin = !!authCodeBody.user.socialAccountId

  if (!enablePasswordlessSignIn || isSocialLogin || authCodeBody.isFullyAuthorized) return

  const isVerified = await kvService.passwordlessCodeVerified(
    c.env.KV,
    authCode,
    authCodeBody.user.id,
  )
  if (!isVerified) {
    loggerUtil.triggerLogger(
      c,
      loggerUtil.LoggerLevel.Warn,
      messageConfig.RequestError.PasswordlessNotVerified,
    )
    throw new errorConfig.UnAuthorized(messageConfig.RequestError.PasswordlessNotVerified)
  }
}

const areMfaFactorsVerified = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
  mfaConfig: mfaService.MfaConfig,
): Promise<boolean> => {
  const {
    requireEmailMfa,
    requireOtpMfa,
    requireSmsMfa,
    enforceOneMfaEnrollment: enforceMfa,
    allowEmailMfaAsBackup,
  } = mfaConfig

  if (enforceMfa?.length && !requireEmailMfa && !requireOtpMfa && !requireSmsMfa) {
    if (!authCodeBody.user.mfaTypes.length) return false
  }

  if (requireOtpMfa || authCodeBody.user.mfaTypes.includes(userModel.MfaType.Otp)) {
    const isVerified = await kvService.optMfaCodeVerified(
      c.env.KV,
      authCode,
      authCodeBody.user.id,
      allowEmailMfaAsBackup,
    )
    if (!isVerified) return false
  }

  if (requireSmsMfa || authCodeBody.user.mfaTypes.includes(userModel.MfaType.Sms)) {
    const isVerified = await kvService.smsMfaCodeVerified(
      c.env.KV,
      authCode,
      authCodeBody.user.id,
      allowEmailMfaAsBackup,
    )
    if (!isVerified) return false
  }

  if (requireEmailMfa || authCodeBody.user.mfaTypes.includes(userModel.MfaType.Email)) {
    const isVerified = await kvService.emailMfaCodeVerified(
      c.env.KV,
      authCode,
      authCodeBody.user.id,
    )
    if (!isVerified) return false
  }

  return true
}

const verifyAuthCodeMfa = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
  mfaConfig: mfaService.MfaConfig,
) => {
  const isSocialLogin = !!authCodeBody.user.socialAccountId
  const bypassLocalMfa = isSocialLogin &&
    variableConfig.SocialSignInConfig.ExternalSignInCanBypassLocalMfa

  if (!bypassLocalMfa) {
    const isVerified = await areMfaFactorsVerified(
      c,
      authCode,
      authCodeBody,
      mfaConfig,
    )
    if (!isVerified) {
      loggerUtil.triggerLogger(
        c,
        loggerUtil.LoggerLevel.Warn,
        messageConfig.RequestError.MfaNotVerified,
      )
      throw new errorConfig.UnAuthorized(messageConfig.RequestError.MfaNotVerified)
    }

    await ensureFirstFactorVerified(
      c,
      authCode,
      authCodeBody,
    )
  }
}

const verifyAuthCodeMfaAndConsent = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
) => {
  if (!authCodeBody.isFullyAuthorized) {
    await verifyAuthCodeMfa(
      c,
      authCode,
      authCodeBody,
      mfaService.getAuthorizeMfaConfig(
        c,
        authCodeBody,
      ),
    )
  }

  const requireConsent = await consentService.shouldCollectConsent(
    c,
    authCodeBody.user.id,
    authCodeBody.appId,
    authCodeBody.request.scopes,
  )
  if (requireConsent) {
    loggerUtil.triggerLogger(
      c,
      loggerUtil.LoggerLevel.Warn,
      messageConfig.RequestError.NoConsent,
    )
    throw new errorConfig.UnAuthorized(messageConfig.RequestError.NoConsent)
  }
}

const isAccountMfaCoveredByFullAuthorize = (authCodeBody: typeConfig.AuthCodeBody): boolean => {
  return !!authCodeBody.isFullyAuthorized &&
    (authCodeBody.fullyAuthorizedBy === typeConfig.FullAuthorizeMethod.Passkey ||
      authCodeBody.fullyAuthorizedBy === typeConfig.FullAuthorizeMethod.RecoveryCode)
}

const needsExtraAccountMfaCheck = (authCodeBody: typeConfig.AuthCodeBody): boolean => {
  if (isAccountMfaCoveredByFullAuthorize(authCodeBody)) return false
  if (authCodeBody.isFullyAuthorized) return true

  const hasUnlistedOtp = authCodeBody.user.otpVerified && !authCodeBody.user.mfaTypes.includes(userModel.MfaType.Otp)
  const hasUnlistedSms = Boolean(authCodeBody.user.smsPhoneNumber) &&
    authCodeBody.user.smsPhoneNumberVerified &&
    !authCodeBody.user.mfaTypes.includes(userModel.MfaType.Sms)
  return Boolean(authCodeBody.mfa) || hasUnlistedOtp || hasUnlistedSms
}

export const ensureAccountMfaIsSecured = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
) => {
  if (!needsExtraAccountMfaCheck(authCodeBody)) return

  await verifyAuthCodeMfa(
    c,
    authCode,
    authCodeBody,
    mfaService.getAccountMfaConfig(
      c,
      authCodeBody.user,
    ),
  )
}

const hasVerifiedAccountMfa = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
): Promise<boolean> => {
  if (!needsExtraAccountMfaCheck(authCodeBody)) return true

  const isSocialLogin = !!authCodeBody.user.socialAccountId
  const bypassLocalMfa = isSocialLogin &&
    variableConfig.SocialSignInConfig.ExternalSignInCanBypassLocalMfa
  if (bypassLocalMfa) return true

  return areMfaFactorsVerified(
    c,
    authCode,
    authCodeBody,
    mfaService.getAccountMfaConfig(
      c,
      authCodeBody.user,
    ),
  )
}

export const ensureAuthCodeIsSecured = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
  options: { persistAuthCode?: boolean } = {},
) => {
  if (authCodeBody.isSecured) return

  await verifyAuthCodeMfaAndConsent(
    c,
    authCode,
    authCodeBody,
  )

  const { AUTHORIZATION_CODE_EXPIRES_IN: codeExpiresIn } = env(c)
  authCodeBody.isSecured = true
  if (options.persistAuthCode === false) return

  await kvService.storeAuthCode(
    c.env.KV,
    authCode,
    authCodeBody,
    codeExpiresIn,
  )
}

export const ensureNotSensitivePolicyAuthCode = (
  c: Context<typeConfig.Context>,
  authCodeBody: typeConfig.AuthCodeBody,
) => {
  if (!mfaService.isSensitiveAuthCode(authCodeBody)) return

  loggerUtil.triggerLogger(
    c,
    loggerUtil.LoggerLevel.Warn,
    messageConfig.RequestError.SensitivePolicyAuthCode,
  )
  throw new errorConfig.Forbidden(messageConfig.RequestError.SensitivePolicyAuthCode)
}

export const markAuthCodeAsDelivered = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
  options: { persistAuthCode?: boolean } = {},
) => {
  ensureNotSensitivePolicyAuthCode(
    c,
    authCodeBody,
  )

  if (authCodeBody.isDelivered) return

  const { AUTHORIZATION_CODE_EXPIRES_IN: codeExpiresIn } = env(c)
  authCodeBody.isDelivered = true
  if (options.persistAuthCode === false) return

  await kvService.storeAuthCode(
    c.env.KV,
    authCode,
    authCodeBody,
    codeExpiresIn,
  )
}

export const processPostAuthorize = async (
  c: Context<typeConfig.Context>,
  step: AuthorizeStep,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
  options: { persistAuthCode?: boolean; skipDeliver?: boolean } = {},
) => {
  const basicInfo = {
    code: authCode,
    redirectUri: authCodeBody.request.redirectUri,
    state: authCodeBody.request.state,
    scopes: authCodeBody.request.scopes,
  }

  const {
    requireEmailMfa: enableEmailMfa,
    requireOtpMfa: enableOtpMfa,
    requireSmsMfa: enableSmsMfa,
    enforceOneMfaEnrollment: enforceMfa,
  } = mfaService.getAuthorizeMfaConfig(
    c,
    authCodeBody,
  )

  const {
    ENABLE_PASSWORDLESS_SIGN_IN: enablePasswordlessSignIn,
    ALLOW_PASSKEY_ENROLLMENT: enablePasskeyEnrollment,
    ENABLE_RECOVERY_CODE: enableRecoveryCode,
    AUTHORIZATION_CODE_EXPIRES_IN: codeExpiresIn,
    ENABLE_MFA_REMEMBER_DEVICE: enableMfaRememberDevice,
    ENABLE_ORG: enableOrg,
    ALLOW_USER_SWITCH_ORG_ON_SIGN_IN: allowSwitchOrg,
  } = env(c)

  const isSocialLogin = !!authCodeBody.user.socialAccountId
  const bypassLocalMfa = isSocialLogin &&
    variableConfig.SocialSignInConfig.ExternalSignInCanBypassLocalMfa
  const isSensitivePolicy = mfaService.isSensitiveAuthCode(authCodeBody)
  const allowRememberDevice = enableMfaRememberDevice && !isSensitivePolicy

  const requirePasswordlessVerify =
    step < 1 &&
    enablePasswordlessSignIn &&
    !isSocialLogin &&
    !authCodeBody.isFullyAuthorized
  if (requirePasswordlessVerify) {
    return {
      ...basicInfo, nextPage: routeConfig.View.PasswordlessVerify,
    }
  }

  const requireConsent = step < 2 && await consentService.shouldCollectConsent(
    c,
    authCodeBody.user.id,
    authCodeBody.appId,
    authCodeBody.request.scopes,
  )
  if (requireConsent) {
    return {
      ...basicInfo, nextPage: routeConfig.View.Consent,
    }
  }

  const authorizedResult = {
    code: authCode,
    redirectUri: authCodeBody.request.redirectUri,
    state: authCodeBody.request.state,
    scopes: authCodeBody.request.scopes,
    nextPage: undefined,
  }

  if (authCodeBody.isFullyAuthorized) {
    const nextPage = getNextPageForPolicy(
      c,
      authCodeBody,
      isSocialLogin,
    )
    if (!nextPage) {
      await markAuthCodeAsDelivered(
        c,
        authCode,
        authCodeBody,
        options,
      )
    }
    return {
      ...authorizedResult, nextPage,
    }
  }

  const requireMfaEnroll =
    step < 3 &&
    !bypassLocalMfa &&
    !!enforceMfa?.length &&
    !enableEmailMfa &&
    !enableOtpMfa &&
    !enableSmsMfa &&
    !authCodeBody.user.mfaTypes.length
  if (requireMfaEnroll) {
    return {
      ...basicInfo, nextPage: routeConfig.View.MfaEnroll,
    }
  }

  const requireOtpMfa =
    step < 4 &&
    !bypassLocalMfa &&
    (enableOtpMfa || authCodeBody.user.mfaTypes.includes(userModel.MfaType.Otp))
  const requireOtpSetup = requireOtpMfa && !authCodeBody.user.otpVerified
  if (requireOtpSetup) {
    return {
      ...basicInfo, nextPage: routeConfig.View.OtpSetup,
    }
  }
  if (requireOtpMfa) {
    if (!allowRememberDevice) {
      return {
        ...basicInfo, nextPage: routeConfig.View.OtpMfa,
      }
    }

    const cookieKey = adapterConfig.getOtpMfaRememberDeviceCookieKey(authCodeBody.user.id)
    const cookieValue = getCookie(
      c,
      cookieKey,
    )
    const isValid = await kvService.verifyOtpMfaRememberDevice(
      c.env.KV,
      authCodeBody.user.id,
      cookieValue,
    )

    if (isValid) {
      await kvService.bypassOtpMfa(
        c.env.KV,
        authCode,
        authCodeBody.user.id,
        codeExpiresIn,
      )
    } else {
      return {
        ...basicInfo, nextPage: routeConfig.View.OtpMfa,
      }
    }
  }

  const requireSmsMfa =
    step < 5 &&
    !bypassLocalMfa &&
    (enableSmsMfa || authCodeBody.user.mfaTypes.includes(userModel.MfaType.Sms))
  if (requireSmsMfa) {
    if (!allowRememberDevice) {
      return {
        ...basicInfo, nextPage: routeConfig.View.SmsMfa,
      }
    }

    const cookieKey = adapterConfig.getSmsMfaRememberDeviceCookieKey(authCodeBody.user.id)
    const cookieValue = getCookie(
      c,
      cookieKey,
    )
    const isValid = await kvService.verifySmsMfaRememberDevice(
      c.env.KV,
      authCodeBody.user.id,
      cookieValue,
    )

    if (isValid) {
      await kvService.bypassSmsMfa(
        c.env.KV,
        authCode,
        authCodeBody.user.id,
        codeExpiresIn,
      )
    } else {
      return {
        ...basicInfo, nextPage: routeConfig.View.SmsMfa,
      }
    }
  }

  const requireEmailMfa =
    step < 6 &&
    !bypassLocalMfa &&
    (enableEmailMfa || authCodeBody.user.mfaTypes.includes(userModel.MfaType.Email))
  if (requireEmailMfa) {
    if (!allowRememberDevice) {
      return {
        ...basicInfo, nextPage: routeConfig.View.EmailMfa,
      }
    }

    const cookieKey = adapterConfig.getEmailMfaRememberDeviceCookieKey(authCodeBody.user.id)
    const cookieValue = getCookie(
      c,
      cookieKey,
    )
    const isValid = await kvService.verifyEmailMfaRememberDevice(
      c.env.KV,
      authCodeBody.user.id,
      cookieValue,
    )

    if (isValid) {
      await kvService.bypassEmailMfa(
        c.env.KV,
        authCode,
        authCodeBody.user.id,
        codeExpiresIn,
      )
    } else {
      return {
        ...basicInfo, nextPage: routeConfig.View.EmailMfa,
      }
    }
  }

  await ensureAuthCodeIsSecured(
    c,
    authCode,
    authCodeBody,
    options,
  )

  const requirePasskeyEnroll =
    step < 7 &&
    !isSocialLogin &&
    enablePasskeyEnrollment
  if (requirePasskeyEnroll && !authCodeBody.user.skipPasskeyEnroll) {
    const passkey = await passkeyService.getPasskeyByUser(
      c,
      authCodeBody.user.id,
    )
    if (!passkey && await hasVerifiedAccountMfa(
      c,
      authCode,
      authCodeBody,
    )) {
      return {
        ...basicInfo, nextPage: routeConfig.View.PasskeyEnroll,
      }
    }
  }

  const requireRecoveryCodeEnroll =
    step < 8 &&
    !isSocialLogin &&
    enableRecoveryCode &&
    !authCodeBody.user.recoveryCodeHash
  if (requireRecoveryCodeEnroll && await hasVerifiedAccountMfa(
    c,
    authCode,
    authCodeBody,
  )) {
    return {
      ...basicInfo, nextPage: routeConfig.View.RecoveryCodeEnroll,
    }
  }

  const requireSwitchOrg = step < 9 && enableOrg && allowSwitchOrg
  if (requireSwitchOrg) {
    return {
      ...basicInfo, nextPage: routeConfig.View.SwitchOrg,
    }
  }

  if (step < 10) {
    const nextPage = getNextPageForPolicy(
      c,
      authCodeBody,
      isSocialLogin,
    )
    if (nextPage) {
      return {
        ...basicInfo, nextPage,
      }
    }
  }

  if (!options.skipDeliver) {
    ensureNotSensitivePolicyAuthCode(
      c,
      authCodeBody,
    )

    sessionService.setAuthInfoSession(
      c,
      authCodeBody,
    )

    await markAuthCodeAsDelivered(
      c,
      authCode,
      authCodeBody,
      options,
    )
  }

  return authorizedResult
}

export const getRedirectUrlAfterAuthorize = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  authCodeBody: typeConfig.AuthCodeBody,
  detail: Awaited<ReturnType<typeof processPostAuthorize>>,
  locale: string,
) => {
  const qs = `?state=${detail.state}&code=${detail.code}&locale=${locale}`
  if (detail.nextPage === routeConfig.View.Consent) {
    return `${routeConfig.IdentityRoute.ProcessView}${qs}&redirect_uri=${detail.redirectUri}&step=consent`
  }

  await markAuthCodeAsDelivered(
    c,
    authCode,
    authCodeBody,
  )

  return `${detail.redirectUri}${qs}`
}

export const processSignIn = async (
  c: Context<typeConfig.Context>,
  bodyDto: oauthDto.GetAuthorizeDto,
  user: userModel.Record,
) => {
  const app = await appService.verifySPAClientRequest(
    c,
    bodyDto.clientId,
    bodyDto.redirectUri,
  )

  const { AUTHORIZATION_CODE_EXPIRES_IN: codeExpiresIn } = env(c)

  const mfaConfig = mfaService.getAppMfaConfig(app)

  const request = await getAppAuthorizedRequest(
    c,
    app.id,
    bodyDto,
  )
  const authCode = genRandomString(128)
  const authCodeBody = {
    appId: app.id,
    appName: app.name,
    user,
    request,
    mfa: mfaConfig ? mfaService.getAuthCodeBodyMfaConfig(mfaConfig) : undefined,
  }
  await kvService.storeAuthCode(
    c.env.KV,
    authCode,
    authCodeBody,
    codeExpiresIn,
  )

  return {
    authCode,
    authCodeBody,
  }
}

export const bindPasswordlessToBrowser = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  userId: number,
) => {
  const {
    USE_PASSWORDLESS_AS_MAGIC_LINK: usePasswordlessAsMagicLink,
    AUTHORIZATION_CODE_EXPIRES_IN: codeExpiresIn,
  } = env(c)

  if (!usePasswordlessAsMagicLink) return

  const bindingValue = genRandomString(128)

  await kvService.storePasswordlessBrowserBinding(
    c.env.KV,
    authCode,
    bindingValue,
    codeExpiresIn,
  )

  const cookieKey = adapterConfig.getPasswordlessBrowserBindingCookieKey(userId)
  setCookie(
    c,
    cookieKey,
    bindingValue,
    {
      httpOnly: true,
      secure: true,
      path: '/',
      maxAge: codeExpiresIn,
      sameSite: 'strict',
    },
  )
}

export const verifyPasswordlessBrowser = async (
  c: Context<typeConfig.Context>,
  authCode: string,
  userId: number,
) => {
  const { USE_PASSWORDLESS_AS_MAGIC_LINK: usePasswordlessAsMagicLink } = env(c)

  if (!usePasswordlessAsMagicLink) return

  const cookieKey = adapterConfig.getPasswordlessBrowserBindingCookieKey(userId)
  const cookieValue = getCookie(
    c,
    cookieKey,
  )
  const isValid = await kvService.verifyPasswordlessBrowserBinding(
    c.env.KV,
    authCode,
    cookieValue,
  )

  if (!isValid) {
    loggerUtil.triggerLogger(
      c,
      loggerUtil.LoggerLevel.Warn,
      messageConfig.RequestError.PasswordlessBrowserMismatch,
    )
    throw new errorConfig.Forbidden(messageConfig.RequestError.PasswordlessBrowserMismatch)
  }
}

export const getAppAuthorizedRequest = async (
  c: Context<typeConfig.Context>,
  appId: number,
  request: oauthDto.GetAuthorizeDto,
): Promise<oauthDto.GetAuthorizeDto> => {
  const scopes = await scopeService.verifyAppScopes(
    c,
    appId,
    request.scopes,
  )

  return new oauthDto.GetAuthorizeDto({
    ...request,
    scopes,
  })
}

export const processGetAppConsent = async (
  c: Context<typeConfig.Context>,
  request: oauthDto.CoreAuthorizeDto,
  options: { allowEmbeddedAuthOrigins?: boolean } = {},
) => {
  const app = await appService.verifySPAClientRequest(
    c,
    request.clientId,
    request.redirectUri,
    options,
  )

  const scopes = await scopeService.getScopesByName(
    c,
    request.scopes,
  )

  return {
    scopes,
    appName: app.name,
  }
}

export const processResetPassword = async (
  c: Context<typeConfig.Context>,
  email: string,
  locale: typeConfig.Locale,
) => {
  if (!email) throw new errorConfig.Forbidden()

  const { PASSWORD_RESET_EMAIL_THRESHOLD: resetThreshold } = env(c)

  if (resetThreshold) {
    const ip = requestUtil.getRequestIP(c)
    const resetAttempts = await kvService.getPasswordResetAttemptsByIP(
      c.env.KV,
      email,
      ip,
    )
    if (resetAttempts >= resetThreshold) {
      loggerUtil.triggerLogger(
        c,
        loggerUtil.LoggerLevel.Warn,
        messageConfig.RequestError.PasswordResetLocked,
      )
      throw new errorConfig.Forbidden(messageConfig.RequestError.PasswordResetLocked)
    }

    await kvService.setPasswordResetAttemptsByIP(
      c.env.KV,
      email,
      ip,
      resetAttempts + 1,
    )
  }

  await userService.sendPasswordReset(
    c,
    email,
    locale,
  )
}

export const prepareOidcRedirect = async (
  c: Context<typeConfig.Context>,
  policyName: string,
  queryDto: oauthDto.GetAuthorizeDto,
) => {
  const { OIDC_AUTH_PROVIDERS: oidcAuthProviders } = env(c)

  const providerName = policyName.replace(
    oauthDto.Policy.Oidc,
    '',
  )
  const config = variableConfig.OIDCProviderConfigs[providerName]

  if (
    !config ||
    !config.issuer ||
    !config.enableSignInRedirect ||
    !oidcAuthProviders?.includes(providerName)
  ) {
    loggerUtil.triggerLogger(
      c,
      loggerUtil.LoggerLevel.Warn,
      messageConfig.RequestError.InvalidOidcAuthorizeRequest,
    )
    throw new errorConfig.Forbidden(messageConfig.RequestError.InvalidOidcAuthorizeRequest)
  }

  const codeVerifier = genRandomString(128)
  const codeChallenge = await genCodeChallenge(codeVerifier)

  await kvService.storeOidcCodeVerifier(
    c.env.KV,
    codeVerifier,
  )

  const { AUTH_SERVER_URL: serverUrl } = env(c)

  const socialSignInState = {
    clientId: queryDto.clientId,
    redirectUri: queryDto.redirectUri,
    responseType: queryDto.responseType,
    state: queryDto.state,
    codeChallenge: queryDto.codeChallenge,
    codeChallengeMethod: queryDto.codeChallengeMethod,
    locale: queryDto.locale,
    policy: queryDto.policy,
    org: queryDto.org,
    scopes: queryDto.scopes,
  }

  const url = `${config.authorizeEndpoint}?client_id=${config.clientId}&state=${JSON.stringify({
    ...socialSignInState,
    codeVerifier,
  })}&scope=openid&redirect_uri=${serverUrl}${routeConfig.IdentityRoute.AuthorizeOidc}/${providerName}&response_type=code&code_challenge=${codeChallenge}&code_challenge_method=S256`

  return url
}
