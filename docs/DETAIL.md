# dsh-bailian-usage · 阿里云百炼用量与余额

Displays the Aliyun account's **remaining coupon (代金券) balance** as a small pill under the chat composer; hovering shows every account's balance, and clicking opens a **ten-day usage chart** — so both "how much is left, for whom" and "how much was spent" are visible while working.

## What it does

- Host half registers one read-only JSON route, `/plugin/aliyun-balance`, backed by two BSS OpenAPI queries: `QueryAccountBalance` (cash, credit, available) and `QueryCashCoupons` (the coupon wallet that holds most of a pay-as-you-go account's remaining value). Results are cached for ten minutes.
- Browser half polls that route every five minutes and renders `阿里云 ¥xx.xx`, reading the coupon total when one is available and the account balance otherwise.
- **Hovering shows both balances at once.** A small card lists every configured account with its coupon total and that day's spend, so "how much is left, for whom" is one glance away. It reads a single summary route and never touches the bill API, so a pointer resting on the pill costs nothing.
- **Clicking the pill opens a pinned panel** with the last ten days as bars: a dashed ¥ scale, one bar per day with its amount and day-of-month, today as a pill, the ten-day total, the daily average, how many days the coupon lasts at that pace, the coupon-covered part, the current balance, and the nearest expiry. "Pinned" means it closes on the corner ×, an outside click, or Escape, not on mouse-out — reading a chart must never dismiss it by accident. An account row switches which wallet the chart belongs to, and the choice is remembered. The hover card's own rows re-point the pill without opening the panel.
- **Clicking a bar opens that day's detail**: the day split by API key, by model, and by billing item, each row carrying its share and a progress track. Billing items are translated from their API ids (`input_token_peak` → 输入 · 峰时), model ids through a small display-name table, and peak-versus-off-peak lines are coloured apart (amber for peak, teal for off-peak) because the price differs twofold. A shrunken copy of the ten days stays above it so the day you are looking at is never lost, and its columns switch days with one click. Each view keeps one fixed size — 410px for the ten days, 840px for a day — so switching days never resizes the panel; a day with more rows scrolls inside, and a day with none says so.
- **The refresh button refreshes everything it governs**: balance, the ten-day series, and the open day, all bypassing their caches. That matters because a bill settles minutes after the spend; refreshing only the balance used to leave an all-zero chart on screen.
- **Console links live in the panel**: a footer button opens the coupon page and the Bailian API-key page together, so a single click on the pill stays dedicated to the panel.
- **Several balance accounts at once.** Every route accepts `?account=<id>` and an unknown id falls back to the first account; each account keeps its own cache, so switching never serves another wallet's numbers. `/plugin/aliyun-balance/summary` returns all of them in one response for the hover card, and the panel's account switch re-reads the chart immediately rather than waiting for a poll.

## Setting it up without editing a file

Someone who installs this plugin does not own the machine's credential file, so the plugin ships its own page: **Settings → 百炼用量**, contributed through the `settings.section` slot. The pill says `未配置` until a working pair is stored, and its tooltip points at that page instead of at a YAML path.

- **The page posts the pair to the Host, which proves it before storing it.** A write calls `QueryAccountBalance` with the typed pair; only a successful answer reaches the credential seam (`ctx.credentials.set`), so a typo can never replace a working key. The reply carries the coupon total it just read, and the pill refreshes immediately.
- **Values are write-only across the wire.** The page sends a pair; every read returns `configured`, the reference name and the provider's masked preview — never the secret. The inputs are empty on load and are cleared after a save, so a stored key is never re-rendered into the page.
- **Account names and API-key display names are ordinary configuration.** They are saved through `ctx.configEditor.edit()` on the plugin's own profile entry, which keeps the rest of the patch intact and pins only this row. Editing an ordinary field restarts the plugin, so the page waits for its routes to come back before refreshing. The account name is a normal input at the top of its card — typing commits with Enter or the "保存名称" button that appears once the text differs — and the display-name card keeps its buttons *above* the list, so saving never means scrolling past the rows first.
- **The key list is discovered, not typed.** `GET /plugin/aliyun-balance/settings/keys` reads the last seven days of bills (`QueryInstanceBill`, four at a time, cached for thirty minutes) and returns every API Key id that appears, largest spend first; those are the ids the "按 API Key" breakdown shows. A key id that no bill mentions yet can still be added by hand. The page asks for `?force=1` on open and after every credential change, so a key that starts spending shows up immediately instead of after the cache expires; a scan in which no account had a pair is never cached, because that answer would otherwise hide keys saved a second later. A day with no usage has no bill at all — a brand-new account shows an empty list until the model is used once.
- **Nothing is required if you already have a pair.** A pair stored in `.credentials.yaml`, or supplied by the environment, appears as configured; the page only offers to replace or clear it.
- **Accounts are added and removed on the same page.** "添加账号" appends a row with a fresh `account-N` id and its own two reference names, so a new wallet needs only its keys typed in. "移除账号" takes two clicks (the second one confirms) because removing a row rewrites configuration and reloads the plugin; the last remaining account cannot be removed, and removing a row deliberately leaves its stored credentials alone — "清除" in the same card is the explicit way to delete those.
- **Where the two keys come from.** The README's "怎么申请密钥（含权限）" section walks through both: the Bailian `sk-ws-` key for models, and a read-only RAM `LTAI` user holding `AliyunBSSReadOnlyAccess` for the four billing queries this plugin makes.

## Model price ratio labels

The model picker is where the spend decision is made, so the same plugin answers "which of these is expensive?" there: every model row carries a `×N` chip whose baseline is **DeepSeek V4.1 Flash**.

- **One contribution, three placements.** The browser half registers the client slot `conversation.input.model.label`, which the composer's model seat renders in three places: the model button itself, the root menu's "model" row, and every row of the model list. It is a display-only slot — selection logic still belongs to the host — so removing the plugin restores the plain model names.
- **The number is a blended multiple, not an input-price multiple.** For each model it prices a token mix of cache read 97.0%, input 2.7% and output 0.3% — the composition actually measured over fourteen days of bills on the two configured accounts. A long agent conversation replays its whole context every turn, so cache reads dominate the token count and a cache-price difference (DeepSeek's is fifty times cheaper) moves the real cost far more than the input price does. Multiplying only input prices would call GLM-5.3 four times more expensive when its true blended multiple is about nineteen.
- **Peak and off-peak are respected.** DeepSeek's models bill at half price between 22:00 and 08:00 (UTC+8); every other model in the table is flat. The baseline therefore halves at night and every other multiple doubles, and the tooltip says which tier is in force.
- **The tooltip decomposes it.** Hovering a chip shows the blended multiple, the tier, the three per-item multiples (input, cache read, output) and the weights used. A chip's colour follows the same scale: teal at parity, grey up to 3×, amber up to 10×, red beyond.
- **Unknown models stay unlabelled.** A model absent from the price table renders its name exactly as before rather than a guessed multiple.
- **Prices are a table, not a query.** They are read from each model's `ListPrice` in the bill API where a bill exists, and from the Bailian price page for models that have never been billed; editing the table in `client.js` and refreshing the page is the whole update path.

## Credentials

No secret lives in configuration. The Host resolves two credential references per request:

| Reference | Value |
|---|---|
| `ALIYUN_BSS_ACCESS_KEY_ID` | RAM AccessKey ID |
| `ALIYUN_BSS_ACCESS_KEY_SECRET` | RAM AccessKey Secret |

Create a **RAM user** (not the root account) with `AliyunBSSReadOnlyAccess`, enable OpenAPI access, then paste the pair into **Settings → 百炼用量** (or store it in `~/.dsh/.credentials.yaml` under `refs:` yourself; a launching environment variable of the same name also resolves). One account may hold two AccessKeys per RAM user, one per machine.

Without both references the pill reads `未配置` and its tooltip points at that settings page. The settings page is the only writer: it never prints a stored value, and clearing there removes the pair from `refs`.

To watch more than one account, give each one its own pair of references and list them under the plugin's `accounts` config; the first entry is the account shown on load. With no `accounts` list the plugin behaves exactly as the single-account description above.

## Limitations

- **Coupon balance is the headline number, not the account balance.** On an account funded by coupons the account balance reads 0.00; that value still appears in the tooltip.
- **Nothing is polled when the page is closed.** The Host holds no timer at all: a BSS call happens only when the browser asks and the cache is stale, or when the pointer forces a re-read.
- **The route is unauthenticated by design**: it returns only amounts, never credentials, and the webserver binds loopback in the shipped composition. Do not expose this port to a network you do not trust.
- **A configured refresh interval under 30 seconds is clamped**, because the provider's query API is rate limited.
- **Aliyun settlement lags.** A coupon balance can take minutes to reflect recent usage and may move slightly in either direction; the pill shows what the API reports, not an instant meter.
- **A ten-day chart costs ten bill queries.** `Granularity: DAILY` requires a `BillingDate`, so the provider offers no range query; the Host runs four at a time (about a second cold) and caches the series for thirty minutes. Hovering never pays this — only the panel does.
- **The balance read is deliberately not real-time.** It serves the cached value and refreshes in the background once it is a minute old, because the pill is hovered constantly and a per-hover BSS call would be abusive. The refresh button forces a live read.
- **The price multiple is a hint, not a quote.** It prices a token mix, not your next message: a short chat with no cache hits will feel closer to the input-and-output multiples in the tooltip. K3 and Coder Flash have never appeared on a bill, so their prices come from the published price page rather than a settled invoice. Tier boundaries beyond the first (long-context surcharges) are not modelled.
- **The weights are one measurement, not a law.** They were taken from a fourteen-day window on this machine; `工具\probe-model-prices.mjs` recomputes both the weights and the bill-derived prices, and the three numbers live in `client.js`.
