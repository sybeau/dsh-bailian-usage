/**
 * Aliyun balance widget — Host half.
 *
 * Exposes one read-only JSON route the browser plugin polls. Two BSS OpenAPI
 * queries back it: the account balance, and the cash-coupon wallet that holds
 * most of a pay-as-you-go account's remaining value. The AccessKey is resolved
 * per request through the credential seam, so rotating it needs no restart and
 * no value ever enters configuration or a response.
 */
import crypto from 'node:crypto'

/** Services this plugin needs; `credentials` is read through `ctx.get`. */
export const inject = ['webServer']

const ROUTE_PATH = '/plugin/aliyun-balance'
const SUMMARY_PATH = '/plugin/aliyun-balance/summary'
const USAGE_PATH = '/plugin/aliyun-balance/usage'
const DETAIL_PATH = '/plugin/aliyun-balance/detail'
/**
 * Self-service configuration, read and written by the Settings page. The write
 * half only exists here because a browser cannot call the credential seam
 * directly: the page posts the pair, this side proves it against BSS before
 * storing it, and the value never travels back out.
 */
const SETTINGS_PATH = '/plugin/aliyun-balance/settings'
const KEYS_PATH = '/plugin/aliyun-balance/settings/keys'
/** How many days of bills are scanned to discover the API Key ids a user can rename. */
const KEY_SCAN_DAYS = 7
const KEY_SCAN_MAX_DAYS = 30
const KEY_SCAN_TTL_MS = 30 * 60 * 1000
/** A settings write body is a pair of short strings; anything larger is a mistake. */
const MAX_BODY_BYTES = 32 * 1024
const ENDPOINT = 'https://business.aliyuncs.com/'
const BALANCE_VERSION = '2017-12-14'
const COUPON_VERSION = '2017-12-14'
/**
 * How stale a cached balance may be before a read still serves it while
 * refreshing in the background. The pill is hovered constantly, so a read must
 * never wait for BSS; the number may trail reality by at most this much plus
 * one round trip.
 */
const BALANCE_SOFT_TTL_MS = 60 * 1000
/**
 * Daily bill rows are one API call per day (`Granularity: DAILY` requires a
 * `BillingDate`), so a ten-day chart is ten calls. Four at a time keeps a cold
 * read near a second without hammering the provider's per-second quota.
 */
const BILL_CONCURRENCY = 4

const DEFAULTS = {
  accessKeyIdRef: 'ALIYUN_BSS_ACCESS_KEY_ID',
  accessKeySecretRef: 'ALIYUN_BSS_ACCESS_KEY_SECRET',
  refreshSeconds: 600,
  /** Optional `{ "<apiKeyId>": "label" }` names for the per-key breakdown. */
  keyAliases: {},
  /**
   * Optional account list: `[{ id, name, accessKeyIdEnv, accessKeySecretEnv }]`.
   * Absent keeps the single-account posture described by the two refs above.
   */
  accounts: [],
}

/**
 * One day's spend split three ways, from the instance bill.
 *
 * The bill's `InstanceID` is `"<apiKeyId>;<workspace>;<model>;<billingItem>[;<apiMode>];<n>"`,
 * so the same row set answers "which key", "which model", and "which charge".
 * Amounts are the pre-discount gross; only rows that cost something are kept.
 * @param creds - resolved AccessKey pair.
 * @param date - local `YYYY-MM-DD`.
 * @param aliases - optional `{ apiKeyId: label }` names from configuration.
 * @returns key/model/charge breakdowns, largest first.
 */
async function fetchDayDetail(creds, date, aliases) {
  const data = await callBss('QueryInstanceBill', BALANCE_VERSION, creds.id, creds.secret, {
    BillingCycle: date.slice(0, 7),
    BillingDate: date,
    Granularity: 'DAILY',
    IsBillingItem: 'true',
    PageSize: '300',
  })
  const items = data.Items && data.Items.Item ? [].concat(data.Items.Item) : []
  const keys = new Map()
  const models = new Map()
  const charges = new Map()
  let total = 0

  for (const item of items) {
    const value = Number(item.PretaxGrossAmount || 0)
    // Rows below half a fen round to ¥0.00 in every view, so they are dropped
    // here rather than shown as a zero-amount line in the breakdown.
    if (!(value >= 0.005)) continue
    const parts = String(item.InstanceID || '').split(';')
    const keyId = parts[0] || '未知'
    const model = parts[2] || '未知'
    const charge = parts[3] || '其他'
    total += value
    keys.set(keyId, (keys.get(keyId) || 0) + value)
    models.set(model, (models.get(model) || 0) + value)
    charges.set(charge, (charges.get(charge) || 0) + value)
  }

  const ranked = (map, label) => [...map.entries()]
    .map(([id, amount]) => ({ id, label: label(id), amount: Math.round(amount * 100) / 100 }))
    .sort((a, b) => b.amount - a.amount)

  return {
    date,
    total: Math.round(total * 100) / 100,
    byKey: ranked(keys, (id) => (aliases && aliases[id]) || '#' + id),
    byModel: ranked(models, (id) => id),
    byCharge: ranked(charges, (id) => id),
  }
}

/** How long a failed read is cached, so a transient outage self-heals quickly. */
const FAILURE_RETRY_MS = 60 * 1000

/** Usage history cache: the bill query costs one call per day, so it is held longer. */
const USAGE_REFRESH_MS = 30 * 60 * 1000
/** How many days of usage the chart serves by default, and the hard cap. */
const USAGE_DAYS = 7
const USAGE_DAYS_MAX = 30

/** Local-time `YYYY-MM-DD`, which is the spelling the bill API expects. */
function localDay(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** The last `count` local days, oldest first, ending today. */
function lastDays(count) {
  const today = new Date()
  const out = []
  for (let i = count - 1; i >= 0; i--) {
    out.push(localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)))
  }
  return out
}

/** The message of a thrown value, for a diagnostic that must never be empty. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Daily spend for the last `days` days, one bill query per day.
 * The amount is the pre-discount gross, which is what the account consumed;
 * coupons are reported beside it so a coupon-funded account reads truthfully.
 * @param creds - resolved AccessKey pair.
 * @param days - window length, already clamped by the caller.
 * @returns `{ days: [{ date, amount, coupon }], total }` oldest first.
 */
async function fetchDailyUsage(creds, days) {
  const today = new Date()
  const series = []
  let total = 0
  let couponTotal = 0

  // One query per day is the API's own shape, so the only lever left is how
  // many run at once: sequentially a ten-day window took ~3.7s cold.
  const days_ = []
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
    days_.push(localDay(date))
  }

  const readDay = async (ymd) => {
    const data = await callBss('QueryAccountBill', BALANCE_VERSION, creds.id, creds.secret, {
      BillingCycle: ymd.slice(0, 7),
      BillingDate: ymd,
      Granularity: 'DAILY',
      IsGroupByProduct: 'true',
    })
    const items = data.Items && data.Items.Item
      ? [].concat(data.Items.Item)
      : []
    let dayTotal = 0
    let dayCoupon = 0
    for (const item of items) {
      dayTotal += amount(item.PretaxGrossAmount) ?? 0
      dayCoupon += amount(item.DeductedByCoupons) ?? 0
    }
    return { ymd, dayTotal, dayCoupon }
  }

  // Bounded fan-out: results land in a slot per day, so the series keeps its
  // order no matter which query finishes first.
  const results = new Array(days_.length)
  let next = 0
  const worker = async () => {
    for (;;) {
      const at = next++
      if (at >= days_.length) return
      try {
        results[at] = await readDay(days_[at])
      } catch {
        // A day the bill API refuses stays a hole in the series rather than
        // failing the whole chart; the client renders it as a gap.
        results[at] = { ymd: days_[at], failed: true }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(BILL_CONCURRENCY, days_.length) }, worker))

  for (let i = 0; i < results.length; i++) {
    const hit = results[i]
    if (hit === undefined || hit.failed === true) {
      series.push({ date: days_[i], amount: null, coupon: null })
      continue
    }
    const dayTotal = Math.round(hit.dayTotal * 100) / 100
    const dayCoupon = Math.round(hit.dayCoupon * 100) / 100
    total += dayTotal
    couponTotal += dayCoupon
    series.push({ date: hit.ymd, amount: dayTotal, coupon: dayCoupon })
  }

  return {
    days: series,
    total: Math.round(total * 100) / 100,
    couponTotal: Math.round(couponTotal * 100) / 100,
  }
}

/** RFC 3986 encoding as the RPC signature requires. */
function percentEncode(value) {
  return encodeURIComponent(value).replace(/[!*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}

/** Aliyun RPC (HMAC-SHA1) signature over a GET query. */
function signParams(params, accessKeySecret) {
  const canonical = Object.keys(params).sort()
    .map((key) => percentEncode(key) + '=' + percentEncode(params[key]))
    .join('&')
  const stringToSign = 'GET&' + percentEncode('/') + '&' + percentEncode(canonical)
  const signature = crypto.createHmac('sha1', accessKeySecret + '&').update(stringToSign).digest('base64')
  return { canonical, signature }
}

/** One signed BSS OpenAPI GET; throws the provider diagnostic instead of a silent zero. */
async function callBss(action, version, keyId, keySecret, extra = {}) {
  const params = {
    AccessKeyId: keyId,
    Action: action,
    Format: 'JSON',
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: crypto.randomUUID(),
    SignatureVersion: '1.0',
    Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    Version: version,
    ...extra,
  }
  const { canonical, signature } = signParams(params, keySecret)
  const url = ENDPOINT + '?' + canonical + '&Signature=' + percentEncode(signature)
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(`unexpected response (HTTP ${res.status}): ${text.slice(0, 160)}`)
  }
  if (json.Success === false || (json.Code !== undefined && json.Code !== '200' && json.Code !== 'Success')) {
    throw new Error(`${json.Code ?? 'UnknownError'}: ${json.Message ?? 'request refused'}`)
  }
  return json.Data ?? {}
}

/** A JSON amount, or null when the field is absent or unparseable. */
function amount(value) {
  if (value === undefined || value === null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Sum the still-available coupons and report the nearest expiry. */
function summarizeCoupons(data) {
  const list = Array.isArray(data.CashCoupon)
    ? data.CashCoupon
    : data.CashCoupon === undefined || data.CashCoupon === null
      ? []
      : [data.CashCoupon]
  let total = 0
  let count = 0
  let expiresAt = null
  for (const coupon of list) {
    if (coupon.Status !== undefined && coupon.Status !== 'Available') continue
    const balance = amount(coupon.Balance)
    if (balance === null || balance <= 0) continue
    total += balance
    count += 1
    const expiry = coupon.ExpiryTime
    if (typeof expiry === 'string' && (expiresAt === null || expiry < expiresAt)) expiresAt = expiry
  }
  return { total: Math.round(total * 100) / 100, count, expiresAt }
}

/**
 * Mount the balance route.
 * @param ctx - Host plugin context.
 * @param config - optional refs and refresh interval from the bundle's row.
 */
/**
 * The account list the routes serve: the configured one when present, otherwise
 * a single implicit account built from the legacy reference names.
 * @param settings - resolved plugin config.
 * @returns at least one account, the first being the default.
 */
function resolveAccounts(settings) {
  const configured = Array.isArray(settings.accounts) ? settings.accounts : []
  const mapped = configured
    .filter((entry) => entry !== null && typeof entry === 'object')
    .map((entry, index) => ({
      id: String(entry.id || 'account-' + String(index + 1)),
      name: String(entry.name || entry.id || '账号 ' + String(index + 1)),
      idRef: String(entry.accessKeyIdEnv || settings.accessKeyIdRef),
      secretRef: String(entry.accessKeySecretEnv || settings.accessKeySecretRef),
    }))
  if (mapped.length > 0) return mapped
  return [{
    id: 'default',
    name: '默认账号',
    idRef: settings.accessKeyIdRef,
    secretRef: settings.accessKeySecretRef,
  }]
}

/**
 * Mount the balance, usage, and detail routes.
 *
 * Every route takes an optional `?account=<id>`; omitted means the first
 * configured account. Each account keeps its own cache, so switching accounts
 * never serves another account's numbers.
 * @param ctx - Host plugin context.
 * @param config - optional refs, accounts, aliases, and refresh interval.
 */
export function apply(ctx, config) {
  const settings = { ...DEFAULTS, ...(config ?? {}) }
  const refreshMs = Math.max(30, Number(settings.refreshSeconds) || DEFAULTS.refreshSeconds) * 1000
  const accounts = resolveAccounts(settings)
  const JSON_HEADERS = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }

  const balanceCache = new Map()
  const balanceInflight = new Map()
  const usageCache = new Map()
  const usageInflight = new Map()
  const detailCache = new Map()
  const detailInflight = new Map()

  function pickAccount(raw) {
    const hit = accounts.find((entry) => entry.id === raw)
    return hit === undefined ? accounts[0] : hit
  }

  function accountInfo(account) {
    return {
      account: { id: account.id, name: account.name },
      accounts: accounts.map((entry) => ({ id: entry.id, name: entry.name })),
    }
  }

  async function readCredentials(account) {
    const credentials = ctx.get('credentials')
    if (credentials === undefined) return undefined
    const id = await credentials.resolve(account.idRef)
    const secret = await credentials.resolve(account.secretRef)
    if (id === undefined || secret === undefined) return undefined
    return { id: id.value, secret: secret.value }
  }

  async function snapshot(force, account) {
    const now = Date.now()
    const cached = balanceCache.get(account.id)
    // Failures are cached only briefly: a transient network error must not
    // leave the reading broken for a whole refresh interval.
    const ttl = cached === undefined ? refreshMs : (cached.ttl ?? refreshMs)
    if (!force && cached !== undefined && now - cached.at < ttl) return cached.payload
    const running = balanceInflight.get(account.id)
    if (running !== undefined) return running
    const job = (async () => {
      try {
        const creds = await readCredentials(account)
        if (creds === undefined) {
          const payload = {
            configured: false,
            ok: false,
            ...accountInfo(account),
            refs: [account.idRef, account.secretRef],
          }
          balanceCache.set(account.id, { at: now, ttl: FAILURE_RETRY_MS, payload })
          return payload
        }
        const [balance, coupons] = await Promise.all([
          callBss('QueryAccountBalance', BALANCE_VERSION, creds.id, creds.secret),
          callBss('QueryCashCoupons', COUPON_VERSION, creds.id, creds.secret)
            .catch(() => ({ CashCoupon: [] })),
        ])
        const payload = {
          configured: true,
          ok: true,
          ...accountInfo(account),
          currency: balance.Currency ?? 'CNY',
          available: amount(balance.AvailableAmount),
          cash: amount(balance.AvailableCashAmount),
          credit: amount(balance.CreditAmount),
          coupon: summarizeCoupons(coupons),
          updatedAt: new Date(now).toISOString(),
        }
        balanceCache.set(account.id, { at: now, payload })
        return payload
      } catch (error) {
        const payload = {
          configured: true,
          ok: false,
          ...accountInfo(account),
          error: error instanceof Error ? error.message : String(error),
          updatedAt: new Date(now).toISOString(),
        }
        balanceCache.set(account.id, { at: now, ttl: FAILURE_RETRY_MS, payload })
        return payload
      } finally {
        balanceInflight.delete(account.id)
      }
    })()
    balanceInflight.set(account.id, job)
    return job
  }

  const route = {
    kind: 'exact',
    path: ROUTE_PATH,
    resource: async (request) => {
      const params = new URL(request.url).searchParams
      const payload = await snapshot(params.get('force') === '1', pickAccount(params.get('account')))
      return new Response(JSON.stringify(payload), { headers: JSON_HEADERS })
    },
  }

  ctx.effect(() => ctx.webServer.register(route), 'aliyun-balance: balance route')

  /**
   * Serve whatever the balance cache holds and refresh it in the background
   * once it is older than the soft TTL. Hover reads must never wait on BSS.
   */
  function staleOkBalance(account) {
    const cached = balanceCache.get(account.id)
    if (cached === undefined) return snapshot(false, account)
    const age = Date.now() - cached.at
    if (age >= BALANCE_SOFT_TTL_MS && !balanceInflight.has(account.id)) {
      // Fire and forget: a revalidation failure must not break the read that
      // is already good enough to serve.
      snapshot(true, account).catch(() => {})
    }
    return Promise.resolve(cached.payload)
  }

  /** The most recent day's spend already known for this account, if any. */
  function cachedToday(account) {
    let best = null
    for (const [key, entry] of usageCache) {
      if (!key.startsWith(account.id + '|')) continue
      const days = entry.payload && entry.payload.days
      if (!Array.isArray(days) || days.length === 0) continue
      const last = days[days.length - 1]
      if (last === undefined || typeof last.amount !== 'number') continue
      if (best === null || last.date > best.date) best = { date: last.date, amount: last.amount }
    }
    return best
  }

  /**
   * Every account's balance in one response, so the hover card costs one
   * round trip instead of one per account.
   */
  const summaryRoute = {
    kind: 'exact',
    path: SUMMARY_PATH,
    resource: async (request) => {
      const params = new URL(request.url).searchParams
      const force = params.get('force') === '1'
      const rows = await Promise.all(accounts.map(async (account) => {
        try {
          const payload = force ? await snapshot(true, account) : await staleOkBalance(account)
          const today = cachedToday(account)
          return {
            id: account.id,
            name: account.name,
            ok: payload.ok === true,
            coupon: payload.coupon,
            available: payload.available,
            cash: payload.cash,
            credit: payload.credit,
            currency: payload.currency,
            configured: payload.configured,
            error: payload.error,
            today: today === null ? null : today.amount,
            todayDate: today === null ? null : today.date,
          }
        } catch (error) {
          return {
            id: account.id,
            name: account.name,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }
        }
      }))
      const payload = {
        ok: rows.some((row) => row.ok === true),
        updatedAt: new Date().toISOString(),
        accounts: rows,
      }
      return new Response(JSON.stringify(payload), { headers: JSON_HEADERS })
    },
  }

  ctx.effect(() => ctx.webServer.register(summaryRoute), 'aliyun-balance: summary route')

  async function usageSnapshot(days, account, force) {
    const key = account.id + '|' + String(days)
    const now = Date.now()
    const cached = usageCache.get(key)
    // `force` matters here because a fresh bill can settle minutes after the
    // spend: an hour-scale cache otherwise keeps showing yesterday's zeros for
    // a day that has already been charged.
    if (!force && cached !== undefined && now - cached.at < USAGE_REFRESH_MS) return cached.payload
    const running = usageInflight.get(key)
    if (running !== undefined) return running
    const job = (async () => {
      try {
        const creds = await readCredentials(account)
        if (creds === undefined) {
          const payload = { configured: false, ok: false, ...accountInfo(account) }
          usageCache.set(key, { at: now, payload })
          return payload
        }
        const usage = await fetchDailyUsage(creds, days)
        const payload = {
          configured: true,
          ok: true,
          ...accountInfo(account),
          currency: 'CNY',
          ...usage,
          updatedAt: new Date(now).toISOString(),
        }
        usageCache.set(key, { at: now, payload })
        return payload
      } catch (error) {
        const payload = {
          configured: true,
          ok: false,
          ...accountInfo(account),
          error: error instanceof Error ? error.message : String(error),
          updatedAt: new Date(now).toISOString(),
        }
        usageCache.set(key, { at: now, payload })
        return payload
      } finally {
        usageInflight.delete(key)
      }
    })()
    usageInflight.set(key, job)
    return job
  }

  const usageRoute = {
    kind: 'exact',
    path: USAGE_PATH,
    resource: async (request) => {
      const params = new URL(request.url).searchParams
      const requested = Number(params.get('days'))
      const days = Number.isFinite(requested) && requested > 0
        ? Math.min(Math.trunc(requested), USAGE_DAYS_MAX)
        : USAGE_DAYS
      const payload = await usageSnapshot(days, pickAccount(params.get('account')), params.get('force') === '1')
      return new Response(JSON.stringify(payload), { headers: JSON_HEADERS })
    },
  }

  ctx.effect(() => ctx.webServer.register(usageRoute), 'aliyun-balance: usage route')

  async function detailSnapshot(date, account, force) {
    const key = account.id + '|' + date
    const now = Date.now()
    const cached = detailCache.get(key)
    if (!force && cached !== undefined && now - cached.at < USAGE_REFRESH_MS) return cached.payload
    const running = detailInflight.get(key)
    if (running !== undefined) return running
    const job = (async () => {
      try {
        const creds = await readCredentials(account)
        if (creds === undefined) {
          const payload = { configured: false, ok: false, ...accountInfo(account) }
          detailCache.set(key, { at: now, payload })
          return payload
        }
        const detail = await fetchDayDetail(creds, date, settings.keyAliases)
        const payload = {
          configured: true,
          ok: true,
          ...accountInfo(account),
          currency: 'CNY',
          ...detail,
          updatedAt: new Date(now).toISOString(),
        }
        detailCache.set(key, { at: now, payload })
        return payload
      } catch (error) {
        const payload = {
          configured: true,
          ok: false,
          ...accountInfo(account),
          error: error instanceof Error ? error.message : String(error),
          updatedAt: new Date(now).toISOString(),
        }
        detailCache.set(key, { at: now, payload })
        return payload
      } finally {
        detailInflight.delete(key)
      }
    })()
    detailInflight.set(key, job)
    return job
  }

  const detailRoute = {
    kind: 'exact',
    path: DETAIL_PATH,
    resource: async (request) => {
      const params = new URL(request.url).searchParams
      const raw = params.get('date') || ''
      const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : localDay(new Date())
      const payload = await detailSnapshot(date, pickAccount(params.get('account')), params.get('force') === '1')
      return new Response(JSON.stringify(payload), { headers: JSON_HEADERS })
    },
  }

  ctx.effect(() => ctx.webServer.register(detailRoute), 'aliyun-balance: detail route')

  /* ------------------------------------------------------------------ *
   * Self-service configuration (the Settings page)
   *
   * Installed by someone who does not own this machine's `.credentials.yaml`,
   * the plugin has no usable pair: every route reports `configured: false` and
   * the pill can only say why. The page below takes a pair, proves it against
   * BSS *before* storing it, and hands it to the credential seam — so the user
   * never edits a YAML file and a wrong key never silently replaces a good one.
   * ------------------------------------------------------------------ */

  /** Rediscovering which API Key ids the bills mention is a bill read per day. */
  let keyScanCache = null

  /** The credential seam loads independently; read it per call rather than once. */
  function credentialService() {
    return ctx.get('credentials')
  }

  /** Drop every cached read of one account, so a new key is visible at once. */
  function clearAccountCaches(accountId) {
    balanceCache.delete(accountId)
    balanceInflight.delete(accountId)
    for (const map of [usageCache, usageInflight, detailCache, detailInflight]) {
      for (const key of [...map.keys()]) {
        if (key.startsWith(accountId + '|')) map.delete(key)
      }
    }
    keyScanCache = null
  }

  /** `describe()` for one reference, folded into a shape a settings form can render. */
  async function referenceState(ref) {
    const credentials = credentialService()
    if (credentials === undefined) return { configured: false, writable: false, service: false }
    try {
      const info = await credentials.describe(ref)
      return {
        service: true,
        configured: info !== undefined && info.configured === true,
        writable: info === undefined ? false : info.writable === true,
        source: info === undefined ? undefined : info.source,
        masked: info === undefined ? undefined : info.masked,
      }
    } catch (error) {
      return { configured: false, writable: false, service: true, error: messageOf(error) }
    }
  }

  /** Whether this profile can persist non-secret settings (names, aliases). */
  function configEditable() {
    return ctx.get('configEditor') !== undefined && ctx.fiber !== undefined && ctx.fiber.entry !== undefined
  }

  /** Validate, persist, and reload one candidate of this plugin's own config. */
  async function editOwnConfig(mutate) {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber === undefined ? undefined : ctx.fiber.entry
    if (editor === undefined || entry === undefined) {
      return { ok: false, error: '这个 DSH 没提供配置编辑器，请直接改 cordis.patch.yml。' }
    }
    try {
      await editor.edit(entry, mutate)
      return { ok: true, restarted: true }
    } catch (error) {
      return { ok: false, error: messageOf(error) }
    }
  }

  /** Everything the settings page needs that does not cost a bill query. */
  async function settingsSnapshot() {
    const rows = await Promise.all(accounts.map(async (account) => {
      const [id, secret] = await Promise.all([
        referenceState(account.idRef),
        referenceState(account.secretRef),
      ])
      return {
        id: account.id,
        name: account.name,
        idRef: account.idRef,
        secretRef: account.secretRef,
        configured: id.configured === true && secret.configured === true,
        accessKeyId: id,
        accessKeySecret: secret,
      }
    }))
    return {
      ok: true,
      accounts: rows,
      keyAliases: settings.keyAliases ?? {},
      editable: configEditable(),
      credentials: credentialService() !== undefined,
    }
  }

  /**
   * Which API Key ids the last few days of bills mention, so the page can offer
   * them for renaming instead of asking the user to copy an id by hand.
   * @param days - window length, already clamped by the caller.
   * @param force - ignore a cached answer and re-read the bills.
   * @returns `[{ id, amount, accountIds }]`, largest first.
   */
  async function keyScan(days, force) {
    const now = Date.now()
    if (!force && keyScanCache !== null && keyScanCache.days === days && now - keyScanCache.at < KEY_SCAN_TTL_MS) {
      return keyScanCache.payload
    }
    const tasks = []
    for (const account of accounts) {
      for (const date of lastDays(days)) tasks.push({ account, date })
    }
    const found = new Map()
    /** How many accounts actually had a usable pair; zero means "cannot answer yet". */
    let scanned = 0
    let next = 0
    const worker = async () => {
      for (;;) {
        const at = next++
        if (at >= tasks.length) return
        const task = tasks[at]
        // A day the bill API refuses is a hole, not a failure: the key list is
        // a convenience, so a partial answer still beats an error.
        const creds = await readCredentials(task.account).catch(() => undefined)
        if (creds === undefined) continue
        scanned += 1
        try {
          const detail = await fetchDayDetail(creds, task.date, {})
          for (const row of detail.byKey) {
            const hit = found.get(row.id) ?? { id: row.id, amount: 0, accountIds: new Set() }
            hit.amount += row.amount
            hit.accountIds.add(task.account.id)
            found.set(row.id, hit)
          }
        } catch {
          // Ignored on purpose; see above.
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(BILL_CONCURRENCY, tasks.length) }, worker))
    const payload = [...found.values()]
      .map((hit) => ({ id: hit.id, amount: Math.round(hit.amount * 100) / 100, accountIds: [...hit.accountIds] }))
      .sort((a, b) => b.amount - a.amount)
    // An empty scan in which no account had a pair is not an answer: caching it
    // would show "no keys" for half an hour to someone who saved their keys a
    // second later.
    if (scanned > 0) keyScanCache = { at: now, days, payload }
    return payload
  }

  /** Read a JSON body, refusing anything larger than a settings write can be. */
  async function readJsonBody(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) throw new Error('提交内容过大。')
      chunks.push(buffer)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    if (text.trim() === '') return {}
    const parsed = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  }

  /** A trimmed string field, capped so a stray paste cannot grow the patch file. */
  function textField(value, max) {
    return String(value ?? '').trim().slice(0, max)
  }

  /**
   * The account rows a config write starts from. A profile with no `accounts`
   * row still serves one implicit account, so the first write has to
   * materialise that row or the edit would silently drop it.
   * @param current - the plugin's raw config.
   * @returns a mutable copy of the account list.
   */
  function materializeAccounts(current) {
    if (Array.isArray(current.accounts) && current.accounts.length > 0) {
      return current.accounts.map((entry) => ({ ...entry }))
    }
    return accounts.map((entry) => ({
      id: entry.id,
      name: entry.name,
      accessKeyIdEnv: entry.idRef,
      accessKeySecretEnv: entry.secretRef,
    }))
  }

  /** An unused `account-N` id plus the two reference names it will store keys under. */
  function freeAccountSlot(list) {
    const usedIds = new Set(list.map((entry) => String(entry.id)))
    const usedRefs = new Set()
    for (const entry of list) {
      usedRefs.add(String(entry.accessKeyIdEnv || ''))
      usedRefs.add(String(entry.accessKeySecretEnv || ''))
    }
    for (let n = 1; n <= 99; n += 1) {
      const id = 'account-' + String(n)
      const idRef = 'ALIYUN_BSS_ACCOUNT_' + String(n) + '_ACCESS_KEY_ID'
      const secretRef = 'ALIYUN_BSS_ACCOUNT_' + String(n) + '_ACCESS_KEY_SECRET'
      if (usedIds.has(id) || usedRefs.has(idRef) || usedRefs.has(secretRef)) continue
      return { id, idRef, secretRef }
    }
    const stamp = String(Date.now())
    return {
      id: 'account-' + stamp,
      idRef: 'ALIYUN_BSS_ACCOUNT_' + stamp + '_ACCESS_KEY_ID',
      secretRef: 'ALIYUN_BSS_ACCOUNT_' + stamp + '_ACCESS_KEY_SECRET',
    }
  }

  /** Apply one write posted by the settings page. */
  async function applySettingsAction(body) {
    const account = pickAccount(body.accountId)
    switch (body.action) {
      case 'save-keys': {
        const id = textField(body.accessKeyId, 96)
        const secret = textField(body.accessKeySecret, 128)
        if (id === '' || secret === '') return { ok: false, error: 'AccessKey ID 和 Secret 都要填。' }
        const credentials = credentialService()
        if (credentials === undefined) return { ok: false, error: '这个 DSH 没有凭据服务，无法保存密钥。' }
        // Prove the pair first: a typo must not replace a working key.
        let balance
        try {
          balance = await callBss('QueryAccountBalance', BALANCE_VERSION, id, secret)
        } catch (error) {
          return { ok: false, error: '阿里云拒绝了这个 AccessKey：' + messageOf(error) }
        }
        const coupons = await callBss('QueryCashCoupons', COUPON_VERSION, id, secret)
          .then((data) => summarizeCoupons(data), () => null)
        await credentials.set(account.idRef, id)
        await credentials.set(account.secretRef, secret)
        clearAccountCaches(account.id)
        return {
          ok: true,
          account: { id: account.id, name: account.name },
          balance: {
            currency: balance.Currency ?? 'CNY',
            available: amount(balance.AvailableAmount),
            cash: amount(balance.AvailableCashAmount),
            coupon: coupons === null ? null : coupons,
          },
        }
      }
      case 'clear-keys': {
        const credentials = credentialService()
        if (credentials === undefined) return { ok: false, error: '这个 DSH 没有凭据服务。' }
        await credentials.unset(account.idRef)
        await credentials.unset(account.secretRef)
        clearAccountCaches(account.id)
        return { ok: true }
      }
      case 'save-name': {
        const name = textField(body.name, 40)
        if (name === '') return { ok: false, error: '名称不能为空。' }
        return editOwnConfig((current) => {
          const list = materializeAccounts(current)
          const hit = list.find((entry) => String(entry.id) === account.id)
          if (hit === undefined) {
            list.push({
              id: account.id,
              name,
              accessKeyIdEnv: account.idRef,
              accessKeySecretEnv: account.secretRef,
            })
          } else {
            hit.name = name
          }
          return { ...current, accounts: list }
        })
      }
      case 'add-account': {
        if (!configEditable()) {
          return { ok: false, error: '这个 DSH 不能自动保存配置，请手动改 cordis.patch.yml。' }
        }
        // The row is created blank: its keys do not exist yet, so the page shows
        // it as 未配置 and the pair is written to the two new reference names.
        let created = null
        const result = await editOwnConfig((current) => {
          const list = materializeAccounts(current)
          const slot = freeAccountSlot(list)
          const name = textField(body.name, 40) || ('账号 ' + String(list.length + 1))
          created = { id: slot.id, name, idRef: slot.idRef, secretRef: slot.secretRef }
          list.push({
            id: slot.id,
            name,
            accessKeyIdEnv: slot.idRef,
            accessKeySecretEnv: slot.secretRef,
          })
          return { ...current, accounts: list }
        })
        if (result.ok !== true) return result
        return { ...result, account: created }
      }
      case 'remove-account': {
        if (accounts.length <= 1) return { ok: false, error: '至少要保留一个账号。' }
        if (!configEditable()) {
          return { ok: false, error: '这个 DSH 不能自动保存配置，请手动改 cordis.patch.yml。' }
        }
        // Only the row goes: a credential left behind by a mistake is a pair the
        // user may still want for another account, and removing it is one click
        // away in the same card ("清除") before removing the row.
        const result = await editOwnConfig((current) => {
          const list = materializeAccounts(current)
          return { ...current, accounts: list.filter((entry) => String(entry.id) !== account.id) }
        })
        if (result.ok === true) clearAccountCaches(account.id)
        return result
      }
      case 'save-aliases': {
        const raw = body.keyAliases !== null && typeof body.keyAliases === 'object' ? body.keyAliases : {}
        const aliases = {}
        for (const [key, value] of Object.entries(raw)) {
          const id = textField(key, 64)
          const name = textField(value, 40)
          if (id === '' || name === '') continue
          aliases[id] = name
        }
        return editOwnConfig((current) => ({ ...current, keyAliases: aliases }))
      }
      default:
        return { ok: false, error: '未知操作：' + String(body.action) }
    }
  }

  /** Answer one settings request; a write is the only non-GET route in this plugin. */
  function settingsHandler(request, response) {
    const send = (status, payload) => {
      if (response.writableEnded) return
      response.writeHead(status, JSON_HEADERS)
      response.end(JSON.stringify(payload))
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    const keysPath = url.pathname === KEYS_PATH
    const requested = Number(url.searchParams.get('days'))
    const days = Number.isFinite(requested) && requested > 0
      ? Math.min(Math.trunc(requested), KEY_SCAN_MAX_DAYS)
      : KEY_SCAN_DAYS
    // `force=1` re-reads the bills instead of serving the half-hour cache: the
    // page asks for it on open, so a key that starts spending shows up at once.
    const force = url.searchParams.get('force') === '1'
    const readKeys = () => keyScan(days, force).then((keys) => ({ ok: true, keys, days, forced: force }))

    if (request.method === 'GET' || request.method === 'HEAD') {
      (keysPath ? readKeys() : settingsSnapshot())
        .then((payload) => send(200, payload))
        .catch((error) => send(200, { ok: false, error: messageOf(error) }))
      return
    }
    if (request.method !== 'POST') {
      send(405, { ok: false, error: '只接受 GET 和 POST。' })
      return
    }
    readJsonBody(request)
      .then((body) => (keysPath ? readKeys() : applySettingsAction(body)))
      .then((payload) => send(200, payload))
      .catch((error) => send(200, { ok: false, error: messageOf(error) }))
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: SETTINGS_PATH,
    handler: settingsHandler,
  }), 'aliyun-balance: settings route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: KEYS_PATH,
    // The key list costs one bill read per day, so the page asks for it after
    // it has rendered and a fresh cached answer is served instead of re-reading.
    handler: settingsHandler,
  }), 'aliyun-balance: key scan route')
}
