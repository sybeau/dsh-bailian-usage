/**
 * Aliyun balance widget — browser half.
 *
 * Renders one read-only reading in the composer dock, styled like the host's
 * own statistics pills: it polls the Host route and opens the console page
 * that holds the number it shows.
 */
window.__ModuleLoader__.load({
  id: 'dsh-bailian-usage',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // The chart panel floats above the composer, so it renders through a
    // portal to escape any clipping ancestor. Without react-dom the pill still
    // works and the details stay in the native tooltip.
    let createPortal = null
    try {
      const dom = require('react-dom')
      createPortal = dom && dom.createPortal ? dom.createPortal : null
    } catch {
      createPortal = null
    }

    const CONSOLE = {
      coupon: 'https://billing-cost.console.aliyun.com/home/coupon',
      billing: 'https://usercenter2.aliyun.com/home',
      benefit: 'https://home.console.aliyun.com/home/dashboard/Benefit',
      keys: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key',
      expense: 'https://bailian.console.aliyun.com/cn-beijing/expense',
    }

    /**
     * Open both console pages from one click. The pill is a button now, so the
     * coupon page no longer rides an anchor href and must be opened here too.
     */
    function openConsole() {
      for (const url of [CONSOLE.coupon, CONSOLE.keys]) {
        try {
          window.open(url, '_blank', 'noopener,noreferrer')
        } catch {
          // A blocked popup must not break the other window.
        }
      }
    }

    const POLL_MS = 5 * 60 * 1000
    /** Hover intent: opening waits a beat, and closing leaves a grace period so a
     *  moving pointer — or the panel itself resizing — cannot flicker it shut. */
    const OPEN_DELAY_MS = 180
    const CLOSE_DELAY_MS = 320
    /** Panel width; its 16px side padding leaves the chart this much room. */
    const PANEL_W = 600
    /**
     * Fixed panel heights. The panel is anchored to the composer and its height
     * is also its hover target, so it must not follow the content: a day with six
     * billing items would otherwise be taller than a day with two, and swapping
     * days would move the top edge under the pointer. Each view keeps one size;
     * anything that does not fit scrolls inside it.
     */
    const WEEK_H = 410
    // Room for the tallest day in a week of this data (~653px at 420 wide), so
    // the panel never grows a scrollbar. A rare day that needs more scrolls
    // inside rather than growing the panel.
    const DETAIL_H = 840
    /**
     * Chart geometry, shared by the full week and the shrunken week shown above
     * a day's detail so both line up column for column.
     */
    const CHART = {
      // Inner width: panel width minus the 18px side padding and the 1px border
      // on each side. Two pixels too wide here used to grow a horizontal
      // scrollbar under the chart — the widest child of the scroll box.
      width: PANEL_W - 38,
      gutter: 28,
      gap: 7,
      padTop: 18,
      barArea: 118,
      height: 172,
    }
    /** The scrollable middle of the panel; the footer under it stays put. */
    const MAIN_STYLE = {
      flex: '1 1 auto',
      minHeight: 0,
      overflowY: 'auto',
      overflowX: 'hidden',
      display: 'flex',
      flexDirection: 'column',
    }
    /**
     * Glass on dark: a translucent near-black base over a blur of whatever sits
     * behind it. The text colour is pinned light here because the panel no
     * longer follows the theme background — inheriting a light theme's dark
     * label colour would render it invisible on this glass.
     */
    const GLASS_STYLE = {
      background: 'linear-gradient(180deg, rgba(30,30,35,0.62) 0%, rgba(9,9,11,0.72) 100%)',
      backdropFilter: 'blur(30px) saturate(170%)',
      WebkitBackdropFilter: 'blur(30px) saturate(170%)',
      border: '1px solid rgba(255,255,255,0.13)',
      boxShadow: '0 28px 70px rgba(0,0,0,0.58), inset 0 1px 0 rgba(255,255,255,0.09)',
      color: '#e9e9ec',
    }
    /** A manual refresh is a user action, so it re-reads at once; this only stops double-click bursts. */
    const FORCE_THROTTLE_MS = 3 * 1000
    /**
     * The settings page writes the credentials the pill reads. Both surfaces
     * live in this one module instance, so a listener set lets the pill refresh
     * at once instead of showing "未配置" until its next five-minute poll.
     */
    const balanceListeners = new Set()
    function requestBalanceRefresh() {
      for (const listener of [...balanceListeners]) {
        try {
          listener()
        } catch {
          // One listener must not stop the others.
        }
      }
    }
    /** Wait before a failed read retries itself; a transient outage heals without the user noticing. */
    const FAILED_RETRY_MS = 45 * 1000
    /** The bill query costs one API call per day, so the chart is re-read at most this often. */
    const USAGE_REFRESH_MS = 5 * 60 * 1000
    /** Days shown in the detail chart. */
    const USAGE_DAYS = 10
    /** Remaining value at or below which the reading warns, then turns critical. */
    const WARN_AT = 50
    const DANGER_AT = 20

    const zh =
      (typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || ''))
      || (typeof document !== 'undefined' && /^zh/i.test(document.documentElement.lang || ''))

    const TEXT = zh
      ? {
          label: '阿里云',
          loading: '读取中',
          unconfigured: '未配置',
          failed: '读取失败',
          tipConfigured: '未配置 AccessKey。请在「设置 → 百炼用量」里填写。',
          tipFailed: '读取失败：',
          tipCoupon: '代金券余额',
          tipCouponCount: '张可用',
          tipExpires: '最近到期',
          tipAvailable: '账户可用余额',
          tipCash: '现金',
          tipCredit: '信控',
          tipUpdated: '更新于',
          tipWarn: '余额偏低，注意用量',
          tipDanger: '余额即将耗尽',
          tipRefresh: '刷新余额（跳过缓存，直接查阿里云）',
          tipSwitch: '切换账号（%n）',
          tipAccount: '当前显示的是「%n」的余额',
          tipClick: '点击查看近 10 天用量',
          cardTitle: '账号余额',
          cardToday: '今日',
          cardNone: '—',
          tipClose: '关闭（Esc）',
          panelConsole: '在阿里云查看',
          tipConsole: '在阿里云控制台打开卡券管理与百炼 API Key',
          panelTitle: '近 10 天用量',
          panelDaily: '日均',
          panelDaysLeft: '按此速度券可用约 %n 天',
          panelCoupon: '券抵扣',
          panelBalance: '当前余额',
          panelExpiry: '最近到期',
          panelLoading: '正在读账单…',
          panelFailed: '用量读取失败',
          panelEmpty: '这几天没有消耗',
          panelPartial: '%n 天账单没读到',
          panelToday: '今',
          detailTitle: '明细',
          detailBack: '返回周视图',
          detailLoading: '读取明细…',
          detailFailed: '明细读取失败',
          detailByKey: '按 API Key',
          detailByModel: '按模型',
          detailByCharge: '按计费项',
          detailEmpty: '这天没有消耗',
          detailMoreList: '还有 %n 项：%s',
          listSep: '、',
          ratioTipHead: '综合价是 DeepSeek V4.1 Flash 的 %n 倍',
          ratioTipTier: '当前%s计价（22:00–08:00 半价）',
          ratioTipBreak: '输入 ×%a · 缓存读 ×%b · 输出 ×%c',
          ratioTipWeights: '权重按近 14 天真实用量：缓存 %cache% · 输入 %input% · 输出 %output%',
          tierPeak: '峰时',
          tierOffpeak: '闲时',
          settingsNav: '百炼用量',
          settingsTitle: '百炼用量',
          settingsIntro: '填阿里云账单的只读 AccessKey。存下来立刻生效，不用改 YAML，也不用重启 DSH。',
          settingsLoading: '读取配置…',
          settingsFailed: '读取配置失败：',
          settingsRetry: '重试',
          settingsConfigured: '已配置',
          settingsUnconfigured: '未配置',
          settingsFromEnv: '来自环境变量',
          settingsNameLabel: '账号名',
          settingsNameHint: '点这里改账号名，回车保存',
          settingsSaveName: '保存名称',
          settingsAccountsTitle: '账号',
          settingsAddAccount: '添加账号',
          settingsRemoveAccount: '移除账号',
          settingsRemoveConfirm: '确认移除？',
          settingsAdded: '已添加，填好密钥后点「保存并验证」',
          settingsRemoved: '账号已移除',
          settingsLastAccount: '至少要保留一个账号。',
          settingsNewNamePrefix: '账号',
          settingsIdLabel: 'AccessKey ID',
          settingsSecretLabel: 'AccessKey Secret',
          settingsSaveKeys: '保存并验证',
          settingsClear: '清除',
          settingsSaved: '已保存并验证通过',
          settingsCoupon: '券余额',
          settingsNameSaved: '账号名已保存',
          settingsKeysHint: '只读权限 AliyunBSSReadOnlyAccess，在阿里云 RAM 控制台创建；不是百炼的 sk-ws- Key。',
          settingsOpenRam: '去创建 AccessKey',
          settingsAliasTitle: 'API Key 显示名',
          settingsAliasIntro: '这里改的名字会显示在明细面板的「按 API Key」里；账单里出现过的 Key 会自动列出来。',
          settingsAliasEmpty: '近 7 天账单里还没有 Key——没用过模型就不会产生账单。可以点「重新扫描」，或直接手动添加 Key ID。',
          settingsAliasFailed: '读取 Key 列表失败：',
          settingsAliasRescan: '重新扫描',
          settingsAliasScanning: '正在读近 7 天账单，找出现过的 API Key…',
          settingsAliasManual: '手动添加 Key ID',
          settingsAliasAdd: '添加',
          settingsAliasSave: '保存名称',
          settingsAliasSaved: '名称已保存',
          settingsRestarting: '已写入，插件正在重载…',
          settingsNeedKeys: '先在上面填一对能用的 AccessKey。',
          settingsMasked: '已保存 %s',
          settingsNoEditor: '这个 DSH 不能自动保存配置，请手动改 cordis.patch.yml。',
          settingsModelHint: '模型用的百炼 API Key（sk-ws-…）不在这里填：到「设置 → 模型」里加一条线路即可。',
        }
      : {
          label: 'Aliyun',
          loading: 'loading',
          unconfigured: 'not configured',
          failed: 'unavailable',
          tipConfigured: 'No AccessKey yet. Add these to refs in ~/.dsh/.credentials.yaml: ',
          tipFailed: 'Read failed: ',
          tipCoupon: 'Coupons',
          tipCouponCount: 'available',
          tipExpires: 'nearest expiry',
          tipAvailable: 'Account balance',
          tipCash: 'Cash',
          tipCredit: 'Credit',
          tipUpdated: 'Updated',
          tipWarn: 'Balance is low',
          tipDanger: 'Balance nearly exhausted',
          tipRefresh: 'Refresh now (skip the cache)',
          tipSwitch: 'Switch account (%n)',
          tipAccount: 'Showing the balance of "%n"',
          tipClick: 'Click for the last 10 days',
          cardTitle: 'Balances',
          cardToday: 'today',
          cardNone: '—',
          tipClose: 'Close (Esc)',
          panelConsole: 'Open in Aliyun',
          tipConsole: 'Open coupon management and the Bailian API-key page',
          panelTitle: 'Last 10 days',
          panelDaily: 'avg',
          panelDaysLeft: 'coupons last ~%n days',
          panelCoupon: 'Coupons',
          panelBalance: 'Balance',
          panelExpiry: 'expires',
          panelLoading: 'Reading the bill…',
          panelFailed: 'Usage unavailable',
          panelEmpty: 'No spend these days',
          panelPartial: '%n day(s) unavailable',
          panelToday: 'now',
          detailTitle: 'Detail',
          detailBack: 'Back to week',
          detailLoading: 'Reading detail…',
          detailFailed: 'Detail unavailable',
          detailByKey: 'By API key',
          detailByModel: 'By model',
          detailByCharge: 'By charge',
          detailEmpty: 'No spend this day',
          detailMoreList: '%n more: %s',
          listSep: ', ',
          ratioTipHead: '%n× the blended price of DeepSeek V4.1 Flash',
          ratioTipTier: 'priced at %s rates (22:00–08:00 is half price)',
          ratioTipBreak: 'input ×%a · cache read ×%b · output ×%c',
          ratioTipWeights: 'weighted by the last 14 days of real usage: cache %cache% · input %input% · output %output%',
          tierPeak: 'peak',
          tierOffpeak: 'off-peak',
          settingsNav: 'Bailian usage',
          settingsTitle: 'Bailian usage',
          settingsIntro: 'Paste a read-only Aliyun AccessKey for the billing API. It takes effect immediately — no YAML edit, no restart.',
          settingsLoading: 'Reading configuration…',
          settingsFailed: 'Could not read configuration: ',
          settingsRetry: 'Retry',
          settingsConfigured: 'configured',
          settingsUnconfigured: 'not configured',
          settingsFromEnv: 'from the environment',
          settingsNameLabel: 'Account name',
          settingsNameHint: 'Click to rename; press Enter to save',
          settingsSaveName: 'Save name',
          settingsAccountsTitle: 'Accounts',
          settingsAddAccount: 'Add account',
          settingsRemoveAccount: 'Remove account',
          settingsRemoveConfirm: 'Remove?',
          settingsAdded: 'Added — fill in its keys and save',
          settingsRemoved: 'Account removed',
          settingsLastAccount: 'Keep at least one account.',
          settingsNewNamePrefix: 'Account',
          settingsIdLabel: 'AccessKey ID',
          settingsSecretLabel: 'AccessKey Secret',
          settingsSaveKeys: 'Save and verify',
          settingsClear: 'Clear',
          settingsSaved: 'Saved and verified',
          settingsCoupon: 'coupons',
          settingsNameSaved: 'Account name saved',
          settingsKeysHint: 'Read-only policy AliyunBSSReadOnlyAccess, created in the Aliyun RAM console — not a Bailian sk-ws- model key.',
          settingsOpenRam: 'Create an AccessKey',
          settingsAliasTitle: 'API key display names',
          settingsAliasIntro: 'These names appear under "By API key" in the detail panel; keys found in the bills are listed for you.',
          settingsAliasEmpty: 'No key in the last 7 days of bills — a bill only exists after the model has been used. Press "Rescan", or add an id by hand.',
          settingsAliasFailed: 'Could not read the key list: ',
          settingsAliasRescan: 'Rescan',
          settingsAliasScanning: 'Reading the last 7 days of bills to find API keys…',
          settingsAliasManual: 'Add a key id',
          settingsAliasAdd: 'Add',
          settingsAliasSave: 'Save names',
          settingsAliasSaved: 'Names saved',
          settingsRestarting: 'Written; the plugin is reloading…',
          settingsNeedKeys: 'Save a working AccessKey above first.',
          settingsMasked: 'saved %s',
          settingsNoEditor: 'This DSH cannot persist plugin configuration; edit cordis.patch.yml instead.',
          settingsModelHint: 'The Bailian model API key (sk-ws-…) is not entered here: add a provider under Settings → Models.',
        }

    function money(value, currency) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null
      const symbol = currency === 'USD' ? '$' : '¥'
      return symbol + value.toFixed(2)
    }

    /**
     * Local-time `YYYY-MM-DD` for a timestamp. Taking the UTC date here would
     * show a coupon expiring at local midnight one day early.
     */
    function day(iso) {
      if (typeof iso !== 'string') return null
      const at = new Date(iso)
      if (Number.isNaN(at.getTime())) return null
      const pad = (n) => String(n).padStart(2, '0')
      return at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate())
    }

    /** Billing items arrive as API field names; in Chinese these read better. */
    const CHARGE_LABELS = zh
      ? {
          input_token: '输入',
          input_token_peak: '输入 · 峰时',
          input_token_offpeak: '输入 · 闲时',
          output_token: '输出',
          output_token_peak: '输出 · 峰时',
          output_token_offpeak: '输出 · 闲时',
          input_token_cache: '缓存读',
          input_token_cache_peak: '缓存读 · 峰时',
          input_token_cache_offpeak: '缓存读 · 闲时',
          output_token_cache: '缓存写',
          output_token_cache_peak: '缓存写 · 峰时',
          output_token_cache_offpeak: '缓存写 · 闲时',
          web_search: '联网搜索',
          image_generation: '图片生成',
        }
      : undefined

    /** Model ids as the console spells them; anything unknown keeps its id. */
    const MODEL_LABELS = {
      'deepseek-v4.1-flash-1017': 'DeepSeek V4.1 Flash',
      'deepseek-v4.1-flash': 'DeepSeek V4.1 Flash',
      'qwen3-coder-flash': 'Qwen3 Coder Flash',
      'qwen3.8-max': 'Qwen3.8 Max',
      'qwen3.7-max': 'Qwen3.7 Max',
      'kimi-k3': 'Kimi K3',
      'glm-5.3-prime': 'GLM-5.3 Prime',
    }

    function prettyCharge(label) {
      return (CHARGE_LABELS !== undefined && CHARGE_LABELS[label]) || label
    }

    function prettyModel(label) {
      return MODEL_LABELS[label] || label
    }

    // ---- 模型选择器上的价格倍率（0.2.6） ------------------------------------
    //
    // 目标：选模型时一眼看出谁贵。做法是给「模型名」插槽
    // （conversation.input.model.label）注册一个贡献，模型名后面跟一个 `×N`
    // 小标签；
    //   - 插槽在**三处**渲染：composer 里的模型按钮、根菜单的「模型」行、
    //     模型列表的每一行。注册一次三处同时生效。
    //   - 没有贡献时宿主只显示模型名（外加 provider 自带 badge），所以这个
    //     插件卸载后界面自动回到原样。
    //   - 价格表改这里、刷新页面即可，不用重启 DSH。

    /**
     * 真实单价，单位：元 / 百万 tokens。两类来源：
     *   - 产生过账单的模型：阿里云账单里的 `ListPrice` 实测
     *     （工具\probe-model-prices.mjs 一次性把所有模型读出来）
     *   - 还没产生过账单的（kimi-k3、qwen3-coder-flash）：百炼价目页
     * 峰谷只对按峰谷计价的模型（DeepSeek 家）有意义，其余用 flat。
     */
    const PRICE_PER_M = {
      // 基准模型：所有倍率都跟它比
      'deepseek-v4.1-flash-1017': {
        peak: { input: 2, cache: 0.04, output: 8 },
        offpeak: { input: 1, cache: 0.02, output: 4 },
      },
      'qwen3-coder-flash': { flat: { input: 1, cache: 0.2, output: 4 } },
      'qwen3.8-max': { flat: { input: 12, cache: 1.5, output: 36 } },
      'kimi-k3': { flat: { input: 20, cache: 2, output: 100 } },
      'glm-5.3': { flat: { input: 8, cache: 2, output: 28 } },
      'glm-5.3-prime': { flat: { input: 16, cache: 4, output: 56 } },
    }

    /** 倍率的基准；它自己的倍率恒为 1。 */
    const BASE_MODEL = 'deepseek-v4.1-flash-1017'

    /**
     * 「综合倍率」的权重，按近 14 天两个账号的**真实 token 构成**折算：
     * 缓存读 97.0% / 输入 2.7% / 输出 0.3%（ME+SG 合计 55.8 万千 tok）。
     * DSH 每轮都要重放整段上下文，成本被缓存读主导 —— 这正是 GLM / Kimi
     * 真正贵的地方，只比「输入价」会把它看便宜 10 倍以上。
     * 想换口径（比如只看输出价）就改这三个数，刷新页面即可。
     */
    const USAGE_WEIGHTS = { cache: 97.0, input: 2.7, output: 0.3 }

    /** 峰谷时段：UTC+8 的 22:00 – 次日 08:00 为闲时，与账单口径一致。 */
    function offPeakNow() {
      const hour = new Date().getHours()
      return hour >= 22 || hour < 8
    }

    /** 当前时段的三个单价；没有价格表就返回 null（该模型不显示倍率）。 */
    function pricesOf(modelId) {
      const entry = PRICE_PER_M[modelId]
      if (entry === undefined) return null
      if (entry.flat !== undefined) return entry.flat
      return offPeakNow() ? entry.offpeak : entry.peak
    }

    /** 三个单价的加权综合值；同一时段、同一权重下比值才有意义。 */
    function blended(price) {
      if (price === null) return null
      const w = USAGE_WEIGHTS
      const sum = w.cache + w.input + w.output
      if (!(sum > 0)) return null
      return (price.cache * w.cache + price.input * w.input + price.output * w.output) / sum
    }

    /** 综合倍率：本模型 ÷ 基准模型的加权单价。 */
    function ratioOf(price) {
      const base = blended(pricesOf(BASE_MODEL))
      const own = blended(price)
      if (base === null || own === null || !(base > 0)) return null
      return own / base
    }

    /** 三项各自的倍率，给 tooltip 用。 */
    function ratiosOf(price) {
      const base = pricesOf(BASE_MODEL)
      if (price === null || base === null) return null
      return {
        input: base.input > 0 ? price.input / base.input : null,
        cache: base.cache > 0 ? price.cache / base.cache : null,
        output: base.output > 0 ? price.output / base.output : null,
      }
    }

    /** 倍率显示：≥10 取整，1–10 保留一位，<1 也保留一位（便宜的要看得出来）。 */
    function formatRatio(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return ''
      if (value >= 10) return String(Math.round(value))
      return (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '')
    }

    /** 分档配色：持平青绿、3 倍内灰、10 倍内琥珀、再贵红。 */
    const RATIO_TONES = [
      { max: 1.05, color: '#59b3a6' },
      { max: 3, color: '#8a8f98' },
      { max: 10, color: '#e0a35c' },
      { max: Infinity, color: '#e5534b' },
    ]

    function ratioColor(value) {
      const tone = RATIO_TONES.find((t) => value <= t.max)
      return (tone === undefined ? RATIO_TONES[RATIO_TONES.length - 1] : tone).color
    }

    /** 悬停说明：倍率、当前时段、三项明细、权重来源。 */
    function ratioTip(modelId, ratio, ratios) {
      if (ratio === null || ratios === null) return undefined
      const tier = offPeakNow() ? TEXT.tierOffpeak : TEXT.tierPeak
      const labels = TEXT.ratioTipBreak
        .replace('%a', formatRatio(ratios.input))
        .replace('%b', formatRatio(ratios.cache))
        .replace('%c', formatRatio(ratios.output))
      const weights = TEXT.ratioTipWeights
        .replace('%cache', String(USAGE_WEIGHTS.cache))
        .replace('%input', String(USAGE_WEIGHTS.input))
        .replace('%output', String(USAGE_WEIGHTS.output))
      return [
        TEXT.ratioTipHead.replace('%n', formatRatio(ratio)),
        TEXT.ratioTipTier.replace('%s', tier),
        labels,
        weights,
      ].join('\n')
    }

    /** 统一的小标签；`title` 为空就不带悬停说明。 */
    function modelChip(text, color, title) {
      if (text === '') return null
      return h('span', {
        title,
        style: {
          flex: 'none',
          display: 'inline-flex',
          alignItems: 'center',
          height: '15px',
          padding: '0 4px',
          borderRadius: '4px',
          border: '1px solid ' + color + '66',
          background: color + '1f',
          color,
          fontSize: '10px',
          fontWeight: 600,
          lineHeight: '15px',
          fontVariantNumeric: 'tabular-nums',
          letterSpacing: '0.02em',
          whiteSpace: 'nowrap',
        },
      }, text)
    }

    /** provider 自带的 badge（模型目录里的 display 数据）；替换默认名后要自己画一遍。 */
    const BADGE_TONES = { neutral: '#8a8f98', info: '#247bbf', success: '#3f9c6a', warning: '#e0a35c' }

    function badgeText(text) {
      if (typeof text === 'string') return text
      if (text === null || typeof text !== 'object') return ''
      const lang = String((typeof navigator !== 'undefined' && navigator.language) || 'en').toLowerCase()
      return text[lang] || text[lang.split('-')[0]] || text.en || ''
    }

    /**
     * `conversation.input.model.label` 的贡献：模型名 + 价格倍率。
     *
     * 插槽是 inline、只读展示用的，选择逻辑仍归宿主，所以这里只画东西：
     * 名字（过长省略）+ provider badge（按宿主原来的前后位置）+ 倍率标签。
     * 价格表里没有的模型原样显示，不编倍率。
     */
    function ModelPriceLabel(props) {
      const model = props === undefined || props === null ? undefined : props.model
      if (model === undefined || model === null) return null
      const placement = props.placement
      const price = pricesOf(model.id)
      const ratio = ratioOf(price)
      const badge = model.badge === undefined
        ? null
        : modelChip(badgeText(model.badge.text), BADGE_TONES[model.badge.tone] || BADGE_TONES.neutral, undefined)
      // 宿主原来的顺序：按钮里 badge 在名字前，菜单/列表里在名字后。
      const badgeFirst = placement === 'trigger'
      const priceChip = ratio === null
        ? null
        : modelChip('×' + formatRatio(ratio), ratioColor(ratio), ratioTip(model.id, ratio, ratiosOf(price)))
      return h('span', {
        'data-model-ratio': ratio === null ? undefined : formatRatio(ratio),
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '4px',
          minWidth: 0,
          maxWidth: '100%',
          verticalAlign: 'baseline',
          whiteSpace: 'nowrap',
        },
      },
        badgeFirst ? badge : null,
        h('span', {
          style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }, model.name),
        badgeFirst ? null : badge,
        priceChip,
      )
    }

    /**
     * Peak hours cost double, so the two tiers get their own colour: amber for
     * peak, teal for off-peak. Cache lines carry the same suffix, so a cache
     * read at half price reads the same way as any other off-peak line.
     */
    const TONE_PEAK = '#e0a35c'
    const TONE_OFFPEAK = '#59b3a6'

    function chargeTone(id) {
      if (typeof id !== 'string') return null
      if (id.endsWith('_peak')) return TONE_PEAK
      if (id.endsWith('_offpeak')) return TONE_OFFPEAK
      return null
    }

    /** Native composer-pill geometry, copied from the host statistics pills. */
    function pillStyle(hovered) {
      return {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        boxSizing: 'border-box',
        maxWidth: '100%',
        padding: '1px 8px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm, 4px)',
        background: hovered ? 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14))' : 'transparent',
        color: hovered
          ? 'var(--dsw-alias-label-secondary, inherit)'
          : 'var(--dsw-alias-label-tertiary, inherit)',
        font: 'inherit',
        fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
        fontVariantNumeric: 'tabular-nums',
        lineHeight: 'calc(20px + var(--dsh-content-font-delta-secondary, 0px))',
        cursor: 'pointer',
        textDecoration: 'none',
        whiteSpace: 'nowrap',
      }
    }

    function WalletIcon() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        style: { flex: 'none' },
      },
        h('path', { d: 'M2 5.2c0-1 .8-1.7 1.7-1.7h8.6c.9 0 1.7.7 1.7 1.7' }),
        h('rect', { x: 2, y: 5.2, width: 12, height: 6.6, rx: 1.6 }),
        h('path', { d: 'M10.6 8.5h1.6' }),
      )
    }

    /**
     * A small glass bubble: the shape every control in the panel uses —
     * account chips, the close button, the back and console links. The inset
     * highlight is what reads as "glass" on a dark surface.
     */
    function bubbleStyle(extra) {
      return Object.assign({
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '5px',
        font: 'inherit',
        borderRadius: '999px',
        border: '1px solid rgba(255,255,255,0.16)',
        background: 'linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.035) 100%)',
        backdropFilter: 'blur(12px) saturate(150%)',
        WebkitBackdropFilter: 'blur(12px) saturate(150%)',
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 2px 8px rgba(0,0,0,0.28)',
        color: '#e9e9ec',
        cursor: 'pointer',
      }, extra)
    }

    /** Hover feedback shared by every bubble. */
    function bubbleHover(event, on) {
      const el = event.currentTarget
      el.style.background = on
        ? 'linear-gradient(180deg, rgba(255,255,255,0.20) 0%, rgba(255,255,255,0.09) 100%)'
        : 'linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.035) 100%)'
      el.style.borderColor = on ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.16)'
    }

    /**
     * The panel's close affordance. Outside-click and Escape also close it, but
     * a visible control is what people look for first.
     */
    function CloseButton(h, onClose, extraStyle) {
      if (onClose === undefined) return null
      return h('button', {
        key: 'close',
        type: 'button',
        title: TEXT.tipClose,
        'aria-label': TEXT.tipClose,
        onClick: onClose,
        style: bubbleStyle(Object.assign({
          flex: 'none',
          width: '26px',
          height: '26px',
          padding: 0,
          fontSize: '15px',
          lineHeight: 1,
        }, extraStyle)),
        onMouseEnter: (event) => { bubbleHover(event, true) },
        onMouseLeave: (event) => { bubbleHover(event, false) },
      }, '×')
    }

    /**
     * The hover card: every account's balance on one line each.
     *
     * It reads only the summary route (one round trip, cached on the Host for a
     * minute), so hovering never touches the bill API and a pointer resting here
     * costs nothing.
     * @returns the portal node, or nothing while closed.
     */
    function renderBalanceCard(h, props) {
      const {
        open, rect, summary, currency, currentId, onEnter, onLeave, onPick, portal,
      } = props
      if (!open || rect === null || portal === null) return null

      const viewportW = typeof window === 'undefined' ? 1200 : window.innerWidth
      const viewportH = typeof window === 'undefined' ? 800 : window.innerHeight
      const cardW = 300
      const left = Math.max(8, Math.min(rect.left, viewportW - cardW - 8))

      const rows = summary.phase === 'ready' && summary.data && Array.isArray(summary.data.accounts)
        ? summary.data.accounts
        : null

      const body = rows === null
        ? h('div', { style: { opacity: 0.6, fontSize: '11.5px', padding: '2px 0' } }, TEXT.loading)
        : rows.map((row) => {
          const total = row.ok && row.coupon && typeof row.coupon.total === 'number'
            ? row.coupon.total
            : (row.ok === true ? row.available : null)
          const amount = typeof total === 'number' ? money(total, currency || row.currency) : null
          const selected = row.id === currentId
          return h('div', {
            key: 'row-' + row.id,
            role: 'button',
            tabIndex: 0,
            onClick: () => { onPick(row.id) },
            onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') onPick(row.id) },
            style: {
              display: 'flex',
              alignItems: 'baseline',
              gap: '8px',
              padding: '4px 6px',
              margin: '0 -6px',
              borderRadius: 'var(--dsw-radius-sm, 4px)',
              cursor: 'pointer',
              background: selected ? 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12))' : 'transparent',
              fontVariantNumeric: 'tabular-nums',
            },
            onMouseEnter: (event) => {
              event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14))'
            },
            onMouseLeave: (event) => {
              if (!selected) event.currentTarget.style.background = 'transparent'
            },
          },
            h('span', {
              style: { fontSize: '12px', opacity: 0.72, minWidth: '42px', whiteSpace: 'nowrap' },
            }, row.name),
            h('span', {
              style: {
                fontSize: '13.5px',
                fontWeight: selected ? 600 : 500,
                marginLeft: 'auto',
                whiteSpace: 'nowrap',
              },
            }, amount === null ? (row.ok === false ? TEXT.failed : TEXT.cardNone) : amount),
            h('span', {
              style: { fontSize: '10.5px', opacity: 0.45, minWidth: '58px', textAlign: 'right', whiteSpace: 'nowrap' },
            }, row.today === null || row.today === undefined
              ? TEXT.cardToday + ' ' + TEXT.cardNone
              : TEXT.cardToday + ' ' + (money(row.today, currency || row.currency) || TEXT.cardNone)),
          )
        })

      const card = h('div', {
        role: 'dialog',
        'data-bailian-usage': 'card',
        'aria-label': TEXT.cardTitle,
        onMouseEnter: onEnter,
        onMouseLeave: onLeave,
        style: Object.assign({
          position: 'fixed',
          left: left + 'px',
          bottom: (viewportH - rect.top + 8) + 'px',
          width: cardW + 'px',
          boxSizing: 'border-box',
          padding: '12px 14px',
          borderRadius: '14px',
          color: 'inherit',
          fontSize: '12.5px',
          lineHeight: '1.5',
          zIndex: 2147483000,
          pointerEvents: 'auto',
        }, GLASS_STYLE),
      },
        h('div', {
          style: {
            fontSize: '10.5px',
            opacity: 0.45,
            marginBottom: '3px',
            display: 'flex',
            justifyContent: 'space-between',
          },
        },
          h('span', null, TEXT.cardTitle),
          h('span', null, TEXT.cardToday)),
        body,
      )

      return portal(card, document.body)
    }

    /**
     * The hover panel: the week's bars, and a day's detail behind a click.
     *
     * Fixed positioning derived from the pill's client rect keeps it clear of
     * the composer's own clipping and scrolling, and the portal puts it on
     * `body` so no ancestor transform can move it.
     * @returns the portal node, or nothing while closed or when no portal host exists.
     */
    function renderUsagePanel(h, props) {
      const {
        open, rect, usage, detail, couponTotal, available, currency, expiry,
        hoveredDate, onHover, onEnter, onLeave, onSelect, onBack, portal,
        accounts, accountId, onSwitch, onConsole, onClose,
      } = props
      if (!open || rect === null || portal === null) return null

      const viewportW = typeof window === 'undefined' ? 1200 : window.innerWidth
      const viewportH = typeof window === 'undefined' ? 800 : window.innerHeight
      const left = Math.max(8, Math.min(rect.left, viewportW - PANEL_W - 8))
      const showDetail = detail !== undefined && detail.phase !== 'idle'
      // One size per view: switching days cannot resize the panel. The only cap is
// the window itself — at 78vh a normal window clipped the detail view and made
// it scroll, which is exactly what a fixed size is supposed to prevent.
      const height = Math.min(showDetail ? DETAIL_H : WEEK_H, Math.round(viewportH * 0.94))
      const days = usage.phase === 'ready' && usage.data && Array.isArray(usage.data.days)
        ? usage.data.days
        : null
      // A failed bill read arrives as `null`, not zero: it must not be counted as
      // "no spend", and it gets its own dashed stub in the chart.
      const missingDays = days === null ? 0 : days.filter((d) => d.amount === null).length
      const quietWeek = days !== null
        && days.every((d) => typeof d.amount === 'number' && d.amount === 0)

      const ready = usage.phase === 'ready' && usage.data && typeof usage.data.total === 'number'
      const total = ready ? usage.data.total : null
      const spendDays = days === null ? 0 : days.filter((d) => typeof d.amount === 'number').length
      const daily = ready && spendDays > 0 ? total / spendDays : null
      const wallet = couponTotal !== null ? couponTotal : available
      // The one number a balance cannot tell you: how long it lasts at this pace.
      const daysLeft = daily !== null && daily >= 0.01
        && typeof wallet === 'number' && wallet > 0
        ? Math.min(999, Math.round(wallet / daily))
        : null

      const subtitle = [
        daily === null ? null : TEXT.panelDaily + ' ' + money(daily, currency),
        daysLeft === null ? null : TEXT.panelDaysLeft.replace('%n', String(daysLeft)),
      ].filter(Boolean).join(' · ')

      const head = h('div', {
        key: 'head',
        style: {
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: '8px',
          marginBottom: '2px',
          whiteSpace: 'nowrap',
        },
      },
        h('span', { style: { fontSize: '12px', opacity: 0.6 } }, TEXT.panelTitle),
        h('span', {
          style: {
            fontSize: '19px',
            fontWeight: 600,
            letterSpacing: '-0.2px',
            fontVariantNumeric: 'tabular-nums',
            marginLeft: 'auto',
          },
        }, total === null ? '' : money(total, currency)),
        CloseButton(h, onClose),
      )

      const sub = subtitle === ''
        ? null
        : h('div', {
          key: 'sub',
          style: {
            fontSize: '11px',
            opacity: 0.5,
            marginBottom: '9px',
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          },
        }, subtitle)

      // Which wallet this chart belongs to. Two or more accounts get a row of
      // chips; one account shows a plain label so the chart is never ambiguous.
      const list = Array.isArray(accounts) ? accounts : []
      const switcher = list.length === 0
        ? null
        : h('div', {
          key: 'chips',
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            marginBottom: '7px',
            flexWrap: 'wrap',
          },
        },
          list.map((entry) => {
            const active = entry.id === accountId
            // Build the bubble first, then tint the active one: assigning
            // `undefined` over the defaults would erase the glass background.
            const chipStyle = bubbleStyle({
              fontSize: '12px',
              lineHeight: '24px',
              padding: '0 14px',
              opacity: list.length < 2 ? 1 : (active ? 1 : 0.62),
              cursor: list.length < 2 ? 'default' : 'pointer',
            })
            if (active) {
              chipStyle.background = 'linear-gradient(180deg, rgba(96,140,255,0.42) 0%, rgba(70,110,230,0.24) 100%)'
              chipStyle.borderColor = 'rgba(150,185,255,0.55)'
              chipStyle.color = '#ffffff'
            }
            return h('button', {
              key: 'chip-' + entry.id,
              type: 'button',
              disabled: list.length < 2,
              onClick: () => { if (onSwitch !== undefined) onSwitch(entry.id) },
              style: chipStyle,
              onMouseEnter: (event) => { if (!active) bubbleHover(event, true) },
              onMouseLeave: (event) => { if (!active) bubbleHover(event, false) },
            }, entry.name)
          }),
        )

      const body = usage.phase === 'failed'
        ? h('div', { key: 'body', style: { opacity: 0.7, padding: '10px 0' } }, TEXT.panelFailed)
        : !ready
          ? h('div', { key: 'body', style: { opacity: 0.6, padding: '10px 0' } }, TEXT.panelLoading)
          : h('div', { key: 'body' },
            quietWeek
              ? h('div', { style: { fontSize: '11px', opacity: 0.6, marginBottom: '3px' } }, TEXT.panelEmpty)
              : null,
            renderChart(h, { days, hoveredDate, onHover, onSelect }),
            missingDays > 0
              ? h('div', { style: { fontSize: '10.5px', opacity: 0.55, marginTop: '2px' } },
                TEXT.panelPartial.replace('%n', String(missingDays)))
              : null,
          )

      const cell = (label, value) => h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
      },
        h('span', { style: { fontSize: '10.5px', opacity: 0.45 } }, label),
        h('span', {
          style: { fontSize: '12.5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
        }, value),
      )

      const foot = h('div', {
        key: 'foot',
        style: {
          flex: 'none',
          marginTop: '8px',
          paddingTop: '8px',
          borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.18))',
          display: 'grid',
          // Three equal columns: coupon / balance / expiry. The expiry used to
          // sit alone on a second row, which read as an unbalanced afterthought.
          gridTemplateColumns: '1fr 1fr 1fr',
          gap: '2px 10px',
          fontVariantNumeric: 'tabular-nums',
        },
      },
        cell(TEXT.panelCoupon, ready && usage.data && typeof usage.data.couponTotal === 'number'
          ? money(usage.data.couponTotal, currency)
          : '—'),
        cell(TEXT.panelBalance, money(wallet, currency) || '—'),
        cell(TEXT.panelExpiry, expiry === null ? '—' : expiry),
        onConsole === undefined
          ? null
          : h('button', {
            key: 'console',
            type: 'button',
            title: TEXT.tipConsole,
            onClick: onConsole,
            style: bubbleStyle({
              gridColumn: '1 / -1',
              marginTop: '8px',
              justifySelf: 'start',
              fontSize: '11.5px',
              lineHeight: '24px',
              padding: '0 14px',
              color: 'rgba(233,233,236,0.82)',
            }),
            onMouseEnter: (event) => { bubbleHover(event, true) },
            onMouseLeave: (event) => { bubbleHover(event, false) },
          }, TEXT.panelConsole + ' ›'),
      )

      const panel = h('div', {
        role: 'dialog',
        // The portal lives on `body`, outside the pill's wrapper, so the
        // outside-click handler needs this marker on the panel itself —
        // without it every click inside the panel counted as "outside".
        'data-bailian-usage': 'panel',
        'aria-label': showDetail ? TEXT.detailTitle : TEXT.panelTitle,
        onMouseEnter: onEnter,
        onMouseLeave: onLeave,
        style: Object.assign({
          position: 'fixed',
          left: left + 'px',
          bottom: (viewportH - rect.top + 8) + 'px',
          width: PANEL_W + 'px',
          height: height + 'px',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          padding: '16px 18px 14px',
          borderRadius: '18px',
          color: 'inherit',
          fontSize: '12.5px',
          lineHeight: '1.5',
          zIndex: 2147483000,
          pointerEvents: 'auto',
          overflow: 'hidden',
        }, GLASS_STYLE),
      },
        showDetail
          ? renderDetail(h, { detail, days, currency, onBack, onSelect, onClose })
          : h(React.Fragment, null,
            h('div', { key: 'main', style: MAIN_STYLE }, head, switcher, sub, body),
            foot),
      )

      return portal(panel, document.body)
    }

    /** A ¥ value small enough for an axis label. */
    function formatAxis(value) {
      if (!(value > 0)) return '0'
      return value >= 1 ? value.toFixed(1) : value.toFixed(2)
    }

    /**
     * The week: a dashed ¥ scale, one bar per day, the amount above each bar and
     * the day-of-month below, today as a pill. Hovering a column tints it so the
     * chart reads as clickable; clicking opens that day.
     */
    function renderChart(h, props) {
      const { days, hoveredDate, onHover, onSelect } = props
      const plotW = CHART.width - CHART.gutter
      const count = Math.max(days.length, 1)
      const barW = Math.max(4, (plotW - CHART.gap * (count - 1)) / count)
      const values = days.map((d) => (typeof d.amount === 'number' ? d.amount : 0))
      const max = Math.max.apply(null, values.concat([0.01]))
      const baseline = CHART.padTop + CHART.barArea
      const mid = CHART.padTop + CHART.barArea / 2
      const labelY = baseline + 16
      const BRAND = 'var(--dsw-alias-brand-primary, #4d6bfe)'
      const BAR = 'var(--dsw-alias-interactive-bg-hover-solid, rgba(127,127,127,0.42))'
      const axis = { fontSize: 8.5, fill: 'currentColor', fillOpacity: 0.5, textAnchor: 'end' }

      const children = [
        h('line', {
          key: 'grid-top', x1: CHART.gutter, y1: CHART.padTop, x2: CHART.width, y2: CHART.padTop,
          stroke: 'currentColor', strokeOpacity: 0.15, strokeWidth: 1, strokeDasharray: '3 4',
        }),
        h('line', {
          key: 'grid-mid', x1: CHART.gutter, y1: mid, x2: CHART.width, y2: mid,
          stroke: 'currentColor', strokeOpacity: 0.15, strokeWidth: 1, strokeDasharray: '3 4',
        }),
        h('line', {
          key: 'baseline', x1: CHART.gutter, y1: baseline, x2: CHART.width, y2: baseline,
          stroke: 'currentColor', strokeOpacity: 0.24, strokeWidth: 1,
        }),
        h('text', { key: 'axis-max', x: CHART.gutter - 4, y: CHART.padTop + 3, ...axis }, formatAxis(max)),
        h('text', { key: 'axis-mid', x: CHART.gutter - 4, y: mid + 3, ...axis }, formatAxis(max / 2)),
        h('text', { key: 'axis-zero', x: CHART.gutter - 4, y: baseline + 3, ...axis }, '0'),
      ]

      days.forEach((d, i) => {
        // `null` means the bill read failed for that day, which must not look
        // like a zero-spend day: it gets a dashed stub and no value label.
        const known = typeof d.amount === 'number'
        const value = known ? d.amount : 0
        const isToday = i === days.length - 1
        const isHot = hoveredDate === d.date
        const x = CHART.gutter + i * (barW + CHART.gap)
        const barH = known ? (value <= 0 ? 3 : Math.max(4, (value / max) * (CHART.barArea - 4))) : 4
        const y = baseline - barH
        const cx = x + barW / 2
        const column = []

        if (isHot) {
          column.push(h('rect', {
            key: 'hot',
            x: x - CHART.gap / 2,
            y: CHART.padTop - 4,
            width: barW + CHART.gap,
            height: CHART.barArea + 8,
            rx: 6,
            fill: BRAND,
            fillOpacity: 0.1,
          }))
        }

        column.push(h('rect', {
          key: 'hit',
          x: x - CHART.gap / 2, y: 0, width: barW + CHART.gap, height: CHART.height,
          fill: 'transparent',
        }))

        column.push(known
          ? h('rect', {
            key: 'bar',
            x: x,
            y: y,
            width: barW,
            height: barH,
            rx: 2.5,
            fill: isToday || isHot ? BRAND : BAR,
            // A hovered column is tinted, not painted over: today keeps the
            // only full-strength bar so the two never read the same.
            fillOpacity: isHot && !isToday ? 0.6 : 1,
          })
          : h('rect', {
            key: 'bar',
            x: x,
            y: y,
            width: barW,
            height: barH,
            rx: 2,
            fill: 'none',
            stroke: 'currentColor',
            strokeOpacity: 0.32,
            strokeWidth: 1,
            strokeDasharray: '2 2',
          }))

        if (known && value > 0) {
          column.push(h('text', {
            key: 'val',
            x: cx,
            y: Math.max(10, y - 5),
            textAnchor: 'middle',
            fontSize: 9,
            fill: isToday ? BRAND : 'currentColor',
            fillOpacity: isToday ? 1 : 0.6,
            style: { fontVariantNumeric: 'tabular-nums' },
          }, value >= 1 ? value.toFixed(1) : value.toFixed(2)))
        }

        if (isToday) {
          column.push(h('rect', {
            key: 'pill', x: cx - 15, y: labelY - 11, width: 30, height: 15, rx: 7.5,
            fill: BRAND, fillOpacity: 0.18,
          }))
          column.push(h('text', {
            key: 'day', x: cx, y: labelY, textAnchor: 'middle', fontSize: 9.5, fill: BRAND,
          }, TEXT.panelToday))
        } else {
          column.push(h('text', {
            key: 'day',
            x: cx,
            y: labelY,
            textAnchor: 'middle',
            fontSize: 9.5,
            fill: isHot ? BRAND : 'currentColor',
            fillOpacity: known ? (isHot ? 1 : 0.5) : 0.25,
          }, String(Number(String(d.date).slice(8)))))
        }

        children.push(h('g', {
          key: 'col-' + d.date,
          onClick: onSelect === undefined ? undefined : () => { onSelect(d.date) },
          onMouseEnter: onHover === undefined ? undefined : () => { onHover(d.date) },
          onMouseLeave: onHover === undefined ? undefined : () => { onHover(null) },
          style: { cursor: onSelect === undefined ? 'default' : 'pointer' },
        }, column))
      })

      return h('svg', {
        width: CHART.width,
        height: CHART.height,
        viewBox: '0 0 ' + CHART.width + ' ' + CHART.height,
        role: 'img',
        'aria-label': TEXT.panelTitle,
        style: { display: 'block', overflow: 'visible' },
      }, children)
    }

    /**
     * The same week, shrunken, above a day's detail: it answers "which day am I
     * looking at" and its columns are clickable, so switching days costs one
     * click instead of a round trip through the back button.
     */
    function renderMiniChart(h, props) {
      const { days, selected, onSelect } = props
      if (!Array.isArray(days) || days.length === 0) return null

      const barW = Math.max(4, (CHART.width - CHART.gutter - CHART.gap * (days.length - 1)) / days.length)
      const values = days.map((d) => (typeof d.amount === 'number' ? d.amount : 0))
      const max = Math.max.apply(null, values.concat([0.01]))
      const baseline = 34
      const maxBarH = 26
      const labelY = 50
      const BRAND = 'var(--dsw-alias-brand-primary, #4d6bfe)'

      const children = []
      days.forEach((d, i) => {
        const known = typeof d.amount === 'number'
        const value = known ? d.amount : 0
        const isToday = i === days.length - 1
        const isSel = d.date === selected
        const x = CHART.gutter + i * (barW + CHART.gap)
        const barH = known ? (value <= 0 ? 2.5 : Math.max(2.5, (value / max) * maxBarH)) : 2.5
        const y = baseline - barH
        const cx = x + barW / 2
        const column = []

        if (isSel) {
          column.push(h('rect', {
            key: 'sel',
            x: x - CHART.gap / 2, y: 2, width: barW + CHART.gap, height: 36,
            rx: 7, fill: BRAND, fillOpacity: 0.08,
          }))
        }
        column.push(h('rect', {
          key: 'hit', x: x - CHART.gap / 2, y: 0, width: barW + CHART.gap, height: 58, fill: 'transparent',
        }))
        column.push(known
          ? h('rect', {
            key: 'bar',
            x: x,
            y: y,
            width: barW,
            height: barH,
            rx: 2,
            fill: isSel ? BRAND : 'currentColor',
            fillOpacity: isSel ? 1 : (isToday ? 0.22 : 0.16),
          })
          : h('rect', {
            key: 'bar',
            x: x,
            y: y,
            width: barW,
            height: barH,
            rx: 2,
            fill: 'none',
            stroke: 'currentColor',
            strokeOpacity: 0.3,
            strokeWidth: 1,
            strokeDasharray: '2 2',
          }))
        column.push(h('text', {
          key: 'day',
          x: cx,
          y: labelY,
          textAnchor: 'middle',
          fontSize: 9,
          fill: isSel ? BRAND : 'currentColor',
          fillOpacity: isSel || isToday ? 1 : 0.4,
        }, isToday ? TEXT.panelToday : String(Number(String(d.date).slice(8)))))

        children.push(h('g', {
          key: 'mini-' + d.date,
          onClick: onSelect === undefined ? undefined : () => { onSelect(d.date) },
          style: { cursor: onSelect === undefined ? 'default' : 'pointer' },
        }, column))
      })

      return h('svg', {
        width: CHART.width,
        height: 58,
        viewBox: '0 0 ' + CHART.width + ' 58',
        'aria-hidden': true,
        style: { display: 'block', margin: '2px 0 0' },
      }, children)
    }

    /**
     * One ranked breakdown: label, share of the day, amount, and a progress
     * track whose width is that share. `tone` colours a row by what it costs
     * (peak vs off-peak) and adds a dot in front of the label; the tail beyond
     * five rows is listed with its amounts rather than hidden behind a count.
     */
    function renderBreakdown(h, props) {
      const { title, rows, total, currency, format, tone } = props
      if (!Array.isArray(rows) || rows.length === 0) return null

      const shown = rows.slice(0, 4)
      const rest = rows.slice(4)
      const sum = rows.reduce((acc, row) => acc + row.amount, 0)
      const label = (row) => (format === undefined ? row.label : format(row.label))
      const tint = (row) => (tone === undefined ? null : tone(row.id))
      const BRAND = 'var(--dsw-alias-brand-primary, #4d6bfe)'

      return h('div', null,
        h('div', {
          style: {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            margin: '12px 0 6px',
          },
        },
          h('span', { style: { fontSize: '10.5px', letterSpacing: '0.4px', opacity: 0.5 } }, title),
          h('span', {
            style: { fontSize: '10.5px', opacity: 0.45, fontVariantNumeric: 'tabular-nums' },
          }, money(sum, currency)),
        ),
        shown.map((row, i) => {
          const share = total > 0 ? Math.max(1, Math.min(100, (row.amount / total) * 100)) : 0
          const colour = tint(row)
          return h('div', { key: row.id, style: { marginBottom: '9px' } },
            h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } },
              h('span', {
                style: {
                  flex: '1 1 auto',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: '12.5px',
                },
              },
                colour === null
                  ? null
                  : h('span', {
                    style: {
                      flex: 'none',
                      width: '6px',
                      height: '6px',
                      borderRadius: '50%',
                      background: colour,
                      opacity: 0.95,
                    },
                  }),
                h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, label(row)),
              ),
              h('span', {
                style: {
                  flex: 'none',
                  width: '38px',
                  textAlign: 'right',
                  fontSize: '10.5px',
                  opacity: 0.45,
                  fontVariantNumeric: 'tabular-nums',
                },
              }, Math.round(share) + '%'),
              h('span', {
                style: { flex: 'none', fontSize: '13px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' },
              }, money(row.amount, currency)),
            ),
            h('div', {
              style: {
                marginTop: '5px',
                height: '4px',
                borderRadius: '2px',
                background: 'var(--dsw-alias-border-l1, rgba(127,127,127,0.18))',
                overflow: 'hidden',
              },
            },
              h('div', {
                style: {
                  height: '100%',
                  width: share + '%',
                  borderRadius: '2px',
                  background: colour === null ? BRAND : colour,
                  opacity: i === 0 || colour !== null ? 0.95 : 0.55,
                },
              })),
          )
        }),
        rest.length === 0
          ? null
          : h('div', { style: { fontSize: '10.5px', opacity: 0.5, lineHeight: '1.6' } },
            TEXT.detailMoreList
              .replace('%n', String(rest.length))
              .replace('%s', rest.map((row) => label(row) + ' ' + money(row.amount, currency)).join(TEXT.listSep))),
      )
    }

    /**
     * The clicked day's detail: the shrunken week for context, then the day split
     * by API key, model, and billing item.
     *
     * The way back sits on the panel's bottom edge on purpose. The panel is
     * anchored to the composer and grows upward, so a control near its top edge
     * would fall outside the box the moment the view shrinks back to the
     * overview — and the pointer leaving the box is what closes a hover panel.
     */
    function renderDetail(h, props) {
      const { detail, days, currency, onBack, onSelect, onClose } = props
      const date = typeof detail.date === 'string' ? detail.date : ''
      const data = detail.data
      const done = detail.phase === 'ready' && data && data.ok === true

      const rows = done
        ? [data.byKey || [], data.byModel || [], data.byCharge || []]
        : []
      const emptyDay = done && rows.every((list) => list.length === 0)

      const body = detail.phase === 'failed'
        ? h('div', { style: { opacity: 0.7, padding: '10px 0' } }, TEXT.detailFailed)
        : !done
          ? h('div', { style: { opacity: 0.6, padding: '10px 0' } }, TEXT.detailLoading)
          : emptyDay
            // The panel keeps one height whatever the day holds, so a zero-spend
            // day says so instead of leaving a silent void under the mini chart.
            ? h('div', {
              style: {
                flex: '1 1 auto',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: '180px',
                opacity: 0.45,
                fontSize: '12px',
              },
            }, TEXT.detailEmpty)
            : h('div', null,
              renderBreakdown(h, { title: TEXT.detailByKey, rows: data.byKey, total: data.total, currency }),
              renderBreakdown(h, {
                title: TEXT.detailByModel, rows: data.byModel, total: data.total, currency, format: prettyModel,
              }),
              renderBreakdown(h, {
                title: TEXT.detailByCharge, rows: data.byCharge, total: data.total, currency,
                format: prettyCharge, tone: chargeTone,
              }),
            )

      // A fragment, not a wrapper: main and the footer must be direct children of
      // the panel for the flex column to pin the footer to the bottom.
      return h(React.Fragment, null,
        h('div', { key: 'main', style: MAIN_STYLE },
          h('div', {
            style: {
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
              gap: '8px',
              marginBottom: '2px',
              whiteSpace: 'nowrap',
            },
          },
            h('span', {
              style: {
                fontSize: '12px', opacity: 0.6, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis',
              },
            }, (date.length >= 10 ? date.slice(5) : date) + ' · ' + TEXT.detailTitle),
            h('span', {
              style: {
                fontSize: '19px',
                fontWeight: 600,
                letterSpacing: '-0.2px',
                fontVariantNumeric: 'tabular-nums',
                marginLeft: 'auto',
              },
            }, done && typeof data.total === 'number' ? money(data.total, currency) : ''),
            CloseButton(h, onClose),
          ),
          renderMiniChart(h, { days, selected: date, onSelect }),
          body,
        ),
        h('div', {
          style: {
            flex: 'none',
            marginTop: '10px',
            paddingTop: '9px',
            borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,0.18))',
          },
        },
          h('button', {
            type: 'button',
            onClick: onBack,
            'aria-label': TEXT.detailBack,
            style: bubbleStyle({
              fontSize: '11.5px',
              lineHeight: '26px',
              padding: '0 14px',
              color: 'rgba(233,233,236,0.82)',
            }),
            onMouseEnter: (event) => { bubbleHover(event, true) },
            onMouseLeave: (event) => { bubbleHover(event, false) },
          }, '‹ ' + TEXT.detailBack)),
      )
    }

/* ------------------------------------------------------------------ *
     * Settings section
     *
     * Whoever installs this plugin does not own the machine's credentials
     * file, so the AccessKey pair cannot come from a YAML edit they were told
     * to make. This page posts the pair to the Host, which proves it against
     * BSS before storing it in the credential seam, and it edits the display
     * names the per-key breakdown shows.
     * ------------------------------------------------------------------ */

    const SETTINGS_API = '/plugin/aliyun-balance/settings'
    const SETTINGS_KEYS_API = '/plugin/aliyun-balance/settings/keys'
    const RAM_URL = 'https://ram.console.aliyun.com/manage/ak'

    /** Theme-token styling, so the page follows the host's light and dark themes. */
    const SETTINGS_CSS = [
      '.blu-page{display:flex;flex-direction:column;gap:16px;max-width:760px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}',
      '.blu-page h2{margin:0;font-size:18px;font-weight:600}',
      '.blu-intro{margin:0;color:var(--dsw-alias-label-tertiary)}',
      '.blu-card{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-card-fill,var(--dsw-alias-bg-layer-1))}',
      '.blu-head{display:flex;align-items:center;gap:10px}',
      '.blu-chip{flex:none;padding:1px 8px;border-radius:999px;font-size:11.5px;border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary)}',
      '.blu-chip[data-ok="true"]{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}',
      '.blu-name{flex:0 1 220px;min-width:120px;font-weight:600}',
      '.blu-field{display:flex;flex-direction:column;gap:4px}',
      '.blu-field span{color:var(--dsw-alias-label-tertiary);font-size:12px}',
      '.blu-input{font:inherit;color:inherit;min-width:0;padding:6px 10px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2,transparent)}',
      '.blu-input:focus{outline:none;border-color:var(--dsw-alias-state-business-primary)}',
      '.blu-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
      '.blu-btn{font:inherit;padding:5px 14px;border-radius:8px;cursor:pointer;border:0.5px solid var(--dsw-alias-border-l2);background:transparent;color:inherit}',
      '.blu-btn[data-primary="true"]{border-color:transparent;background:var(--dsw-alias-button-primary-fill,#0071e3);color:var(--dsw-alias-label-on-color,#fff)}',
      '.blu-btn:disabled{opacity:.5;cursor:default}',
      '.blu-btn[data-danger="true"]{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}',
      '.blu-toolbar{display:flex;align-items:center;gap:8px;margin-top:2px}',
      '.blu-toolbar>strong{font-size:13px}',
      '.blu-toolbar>.blu-btn{margin-left:auto}',
      '.blu-hint{color:var(--dsw-alias-label-tertiary);font-size:12px}',
      '.blu-note{font-size:12.5px;color:var(--dsw-alias-state-success-primary)}',
      '.blu-note[data-kind="error"]{color:var(--dsw-alias-state-error-primary)}',
      '.blu-alias{display:flex;align-items:center;gap:10px}',
      '.blu-alias code{flex:none;min-width:88px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.blu-alias .blu-input{flex:1 1 auto}',
      '.blu-link{color:var(--dsw-alias-state-business-primary);text-decoration:none}',
      '.blu-link:hover{text-decoration:underline}',
    ].join('\n')

    function delay(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms))
    }

    /** One Host settings read or write; a non-JSON answer is an error, not data. */
    async function settingsJson(url, init) {
      const response = await fetch(url, init)
      if (response.ok !== true) throw new Error('HTTP ' + String(response.status))
      const data = await response.json()
      if (data === null || typeof data !== 'object') throw new Error('unexpected response')
      return data
    }

    function postSettings(payload) {
      return settingsJson(SETTINGS_API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }

    function BailianSettings() {
      const [snapshot, setSnapshot] = React.useState({ phase: 'loading', data: null, error: '' })
      const [keys, setKeys] = React.useState({ phase: 'loading', rows: [], error: '' })
      const [drafts, setDrafts] = React.useState({})
      const [aliases, setAliases] = React.useState({})
      const [manual, setManual] = React.useState('')
      /** Account id whose remove button is waiting for the confirming second click. */
      const [confirmRemove, setConfirmRemove] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [note, setNote] = React.useState({ kind: '', text: '' })
      /** Accounts whose typed secret must be dropped on the next reload. */
      const forget = React.useRef({})

      const load = React.useCallback(async () => {
        try {
          const data = await settingsJson(SETTINGS_API)
          if (data.ok !== true) {
            setSnapshot({ phase: 'failed', data: null, error: String(data.error || '') })
            return false
          }
          const cleared = forget.current
          forget.current = {}
          setSnapshot({ phase: 'ready', data, error: '' })
          setDrafts((previous) => {
            const next = {}
            for (const row of data.accounts || []) {
              const old = previous[row.id] || {}
              const drop = cleared[row.id] === true
              next[row.id] = {
                name: String(row.name || ''),
                accessKeyId: drop ? '' : String(old.accessKeyId || ''),
                accessKeySecret: drop ? '' : String(old.accessKeySecret || ''),
              }
            }
            return next
          })
          setAliases({ ...(data.keyAliases || {}) })
          return true
        } catch (error) {
          setSnapshot({ phase: 'failed', data: null, error: String((error && error.message) || error) })
          return false
        }
      }, [])

      React.useEffect(() => {
        load()
      }, [load])

      // The key list costs one bill read per day, so it is read after the form is
      // already usable rather than holding the whole page. `force` re-reads the
      // bills instead of taking the Host's half-hour cache: opening this page is
      // exactly the moment a user wants today's keys, not the ones from before
      // they saved a pair.
      const loadKeys = React.useCallback(async (force) => {
        setKeys((previous) => ({ phase: 'loading', rows: previous.rows || [], error: '' }))
        try {
          const data = await settingsJson(SETTINGS_KEYS_API + (force ? '?force=1' : ''))
          if (data.ok !== true) {
            setKeys({ phase: 'failed', rows: [], error: String(data.error || '') })
            return
          }
          setKeys({ phase: 'ready', rows: Array.isArray(data.keys) ? data.keys : [], error: '' })
        } catch (error) {
          setKeys({ phase: 'failed', rows: [], error: String((error && error.message) || error) })
        }
      }, [])

      React.useEffect(() => {
        loadKeys(true)
      }, [loadKeys])

      /**
       * A saved name or alias rewrites the plugin's own configuration, which
       * restarts the plugin; its routes are briefly absent while that happens.
       */
      const reloadAfterRestart = async () => {
        for (let attempt = 0; attempt < 5; attempt++) {
          await delay(450 + attempt * 350)
          if (await load()) return true
        }
        return false
      }

      const setDraft = (id, field, value) => {
        setDrafts((previous) => ({ ...previous, [id]: { ...(previous[id] || {}), [field]: value } }))
      }

      const saveKeys = async (row) => {
        const draft = drafts[row.id] || {}
        setBusy('keys:' + row.id)
        setNote({ kind: '', text: '' })
        try {
          const data = await postSettings({
            action: 'save-keys',
            accountId: row.id,
            accessKeyId: String(draft.accessKeyId || ''),
            accessKeySecret: String(draft.accessKeySecret || ''),
          })
          if (data.ok !== true) {
            setNote({ kind: 'error', text: String(data.error || TEXT.failed) })
            return
          }
          forget.current[row.id] = true
          const balance = data.balance || {}
          const coupon = balance.coupon && typeof balance.coupon.total === 'number' ? balance.coupon.total : null
          setNote({
            kind: 'ok',
            text: TEXT.settingsSaved
              + (coupon === null ? '' : ' · ' + TEXT.settingsCoupon + ' ' + String(money(coupon, balance.currency) || '')),
          })
          requestBalanceRefresh()
          await load()
          // The new pair may already have bills behind it; the key list is the
          // one thing that must not wait for the next open.
          await loadKeys(true)
        } catch (error) {
          setNote({ kind: 'error', text: String((error && error.message) || error) })
        } finally {
          setBusy('')
        }
      }

      const clearKeys = async (row) => {
        setBusy('clear:' + row.id)
        setNote({ kind: '', text: '' })
        try {
          const data = await postSettings({ action: 'clear-keys', accountId: row.id })
          if (data.ok !== true) {
            setNote({ kind: 'error', text: String(data.error || TEXT.failed) })
            return
          }
          forget.current[row.id] = true
          requestBalanceRefresh()
          await load()
          // The new pair may already have bills behind it; the key list is the
          // one thing that must not wait for the next open.
          await loadKeys(true)
        } catch (error) {
          setNote({ kind: 'error', text: String((error && error.message) || error) })
        } finally {
          setBusy('')
        }
      }

      const saveName = async (row) => {
        const draft = drafts[row.id] || {}
        setBusy('name:' + row.id)
        setNote({ kind: '', text: '' })
        try {
          const data = await postSettings({ action: 'save-name', accountId: row.id, name: String(draft.name || '') })
          if (data.ok !== true) {
            setNote({ kind: 'error', text: String(data.error || TEXT.failed) })
            return
          }
          setNote({ kind: 'ok', text: TEXT.settingsNameSaved })
          await reloadAfterRestart()
        } catch (error) {
          setNote({ kind: 'error', text: String((error && error.message) || error) })
        } finally {
          setBusy('')
        }
      }

      const saveAliases = async () => {
        setBusy('aliases')
        setNote({ kind: '', text: '' })
        try {
          const data = await postSettings({ action: 'save-aliases', keyAliases: aliases })
          if (data.ok !== true) {
            setNote({ kind: 'error', text: String(data.error || TEXT.failed) })
            return
          }
          setNote({ kind: 'ok', text: TEXT.settingsAliasSaved })
          await reloadAfterRestart()
        } catch (error) {
          setNote({ kind: 'error', text: String((error && error.message) || error) })
        } finally {
          setBusy('')
        }
      }

      const addAccount = async () => {
        setBusy('add')
        setConfirmRemove('')
        setNote({ kind: '', text: '' })
        try {
          const current = snapshot.data === null ? [] : (snapshot.data.accounts || [])
          const name = TEXT.settingsNewNamePrefix + ' ' + String(current.length + 1)
          const data = await postSettings({ action: 'add-account', name })
          if (data.ok !== true) {
            setNote({ kind: 'error', text: String(data.error || TEXT.failed) })
            return
          }
          setNote({ kind: 'ok', text: TEXT.settingsAdded })
          await reloadAfterRestart()
          await loadKeys(true)
        } catch (error) {
          setNote({ kind: 'error', text: String((error && error.message) || error) })
        } finally {
          setBusy('')
        }
      }

      const removeAccount = async (row) => {
        if (accounts.length <= 1) {
          setNote({ kind: 'error', text: TEXT.settingsLastAccount })
          return
        }
        setBusy('remove:' + row.id)
        setNote({ kind: '', text: '' })
        try {
          const data = await postSettings({ action: 'remove-account', accountId: row.id })
          if (data.ok !== true) {
            setNote({ kind: 'error', text: String(data.error || TEXT.failed) })
            return
          }
          setConfirmRemove('')
          setNote({ kind: 'ok', text: TEXT.settingsRemoved })
          requestBalanceRefresh()
          await reloadAfterRestart()
          await loadKeys(true)
        } catch (error) {
          setNote({ kind: 'error', text: String((error && error.message) || error) })
        } finally {
          setBusy('')
        }
      }

      const data = snapshot.data
      const accounts = data === null ? [] : (data.accounts || [])
      const editable = data === null ? true : data.editable !== false

      /** Bills first, then any alias the user saved for a key the bills did not mention. */
      const keyRows = (() => {
        const seen = new Set()
        const rows = []
        for (const row of keys.rows) {
          const id = String(row.id)
          if (seen.has(id)) continue
          seen.add(id)
          rows.push({ id, amount: typeof row.amount === 'number' ? row.amount : null })
        }
        for (const id of Object.keys(aliases)) {
          if (seen.has(id)) continue
          seen.add(id)
          rows.push({ id, amount: null })
        }
        return rows
      })()

      function renderAccountCard(row) {
        const draft = drafts[row.id] || { name: row.name, accessKeyId: '', accessKeySecret: '' }
        const idState = row.accessKeyId || {}
        const secretState = row.accessKeySecret || {}
        const saved = row.configured === true
        const placeholderId = typeof idState.masked === 'string'
          ? TEXT.settingsMasked.replace('%s', idState.masked)
          : (saved ? TEXT.settingsFromEnv : String(row.idRef || ''))
        const placeholderSecret = typeof secretState.masked === 'string'
          ? TEXT.settingsMasked.replace('%s', secretState.masked)
          : (saved ? TEXT.settingsFromEnv : String(row.secretRef || ''))
        const hasPair = String(draft.accessKeyId || '').trim() !== ''
          && String(draft.accessKeySecret || '').trim() !== ''
        // Renaming restarts the plugin, so it is an explicit action rather than
        // a blur handler: a stray click into the field must not reload anything.
        const renamed = String(draft.name || '').trim() !== '' && String(draft.name || '').trim() !== row.name
        return h('section', { className: 'blu-card', key: 'account:' + row.id },
          h('div', { className: 'blu-head' },
            h('input', {
              className: 'blu-input blu-name',
              value: String(draft.name || ''),
              placeholder: TEXT.settingsNameLabel,
              title: TEXT.settingsNameHint,
              'aria-label': TEXT.settingsNameLabel,
              onChange: (event) => { setDraft(row.id, 'name', event.target.value) },
              // Enter commits the rename, so the obvious "type and hit Enter"
              // works; the button stays for mouse users.
              onKeyDown: (event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                if (renamed) saveName(row)
              },
            }),
            renamed
              ? h('button', {
                type: 'button',
                className: 'blu-btn',
                disabled: busy !== '',
                onClick: () => { saveName(row) },
              }, TEXT.settingsSaveName)
              : null,
            h('span', { className: 'blu-chip', 'data-ok': saved ? 'true' : 'false' },
              saved ? TEXT.settingsConfigured : TEXT.settingsUnconfigured),
            h('button', {
              type: 'button',
              className: 'blu-btn',
              'data-danger': confirmRemove === row.id ? 'true' : undefined,
              disabled: busy !== '' || !editable || accounts.length <= 1,
              title: accounts.length <= 1 ? TEXT.settingsLastAccount : undefined,
              onClick: () => {
                // Removing a row reloads the plugin, so it takes two clicks.
                if (confirmRemove !== row.id) {
                  setConfirmRemove(row.id)
                  return
                }
                removeAccount(row)
              },
            }, confirmRemove === row.id ? TEXT.settingsRemoveConfirm : TEXT.settingsRemoveAccount),
          ),
          h('label', { className: 'blu-field' },
            h('span', null, TEXT.settingsIdLabel),
            h('input', {
              className: 'blu-input',
              value: String(draft.accessKeyId || ''),
              placeholder: placeholderId,
              spellCheck: false,
              autoComplete: 'off',
              onChange: (event) => { setDraft(row.id, 'accessKeyId', event.target.value) },
            }),
          ),
          h('label', { className: 'blu-field' },
            h('span', null, TEXT.settingsSecretLabel),
            h('input', {
              className: 'blu-input',
              type: 'password',
              value: String(draft.accessKeySecret || ''),
              placeholder: placeholderSecret,
              autoComplete: 'new-password',
              onChange: (event) => { setDraft(row.id, 'accessKeySecret', event.target.value) },
            }),
          ),
          h('div', { className: 'blu-actions' },
            h('button', {
              type: 'button',
              className: 'blu-btn',
              'data-primary': 'true',
              disabled: busy !== '' || !hasPair,
              onClick: () => { saveKeys(row) },
            }, TEXT.settingsSaveKeys),
            h('button', {
              type: 'button',
              className: 'blu-btn',
              disabled: busy !== '' || !saved,
              onClick: () => { clearKeys(row) },
            }, TEXT.settingsClear),
            h('a', {
              className: 'blu-link',
              href: RAM_URL,
              target: '_blank',
              rel: 'noopener noreferrer',
            }, TEXT.settingsOpenRam),
          ),
          h('p', { className: 'blu-hint' }, TEXT.settingsKeysHint),
        )
      }

      function renderAliasCard() {
        return h('section', { className: 'blu-card', key: 'aliases' },
          h('div', { className: 'blu-head' },
            h('strong', null, TEXT.settingsAliasTitle),
            h('span', { className: 'blu-hint' }, keyRows.length === 0 ? '' : String(keyRows.length)),
          ),
          h('p', { className: 'blu-intro' }, TEXT.settingsAliasIntro),
          // The actions sit above the list on purpose: typing a name on the last
          // row must not mean scrolling to the bottom to save, and after a save
          // (which reloads the plugin) the page is already where the buttons are.
          h('div', { className: 'blu-actions', key: 'alias-actions' },
            h('input', {
              className: 'blu-input',
              value: manual,
              placeholder: TEXT.settingsAliasManual,
              onChange: (event) => { setManual(event.target.value) },
              onKeyDown: (event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                const id = manual.trim()
                if (id === '') return
                setAliases((previous) => (previous[id] === undefined ? { ...previous, [id]: '' } : previous))
                setManual('')
              },
            }),
            h('button', {
              type: 'button',
              className: 'blu-btn',
              disabled: busy !== '' || manual.trim() === '',
              onClick: () => {
                const id = manual.trim()
                if (id === '') return
                setAliases((previous) => (previous[id] === undefined ? { ...previous, [id]: '' } : previous))
                setManual('')
              },
            }, TEXT.settingsAliasAdd),
            h('button', {
              type: 'button',
              className: 'blu-btn',
              disabled: busy !== '',
              onClick: () => { loadKeys(true) },
            }, TEXT.settingsAliasRescan),
            h('button', {
              type: 'button',
              className: 'blu-btn',
              'data-primary': 'true',
              disabled: busy !== '' || !editable,
              onClick: () => { saveAliases() },
            }, TEXT.settingsAliasSave),
          ),
          keys.phase === 'loading' ? h('p', { className: 'blu-hint' }, TEXT.settingsAliasScanning) : null,
          keys.phase === 'ready' && keyRows.length === 0
            ? h('p', { className: 'blu-hint' }, TEXT.settingsAliasEmpty)
            : null,
          keys.phase === 'failed'
            ? h('p', { className: 'blu-note', 'data-kind': 'error' }, TEXT.settingsAliasFailed + keys.error)
            : null,
          keyRows.map((row) => h('div', { className: 'blu-alias', key: 'alias:' + row.id },
            h('code', null, '#' + row.id),
            h('input', {
              className: 'blu-input',
              value: String(aliases[row.id] || ''),
              placeholder: row.amount === null ? '' : String(money(row.amount, 'CNY') || ''),
              onChange: (event) => {
                const value = event.target.value
                setAliases((previous) => ({ ...previous, [row.id]: value }))
              },
            }),
          )),
          editable ? null : h('p', { className: 'blu-hint' }, TEXT.settingsNoEditor),
        )
      }

      return h('div', { className: 'blu-page', 'data-bailian-usage': 'settings' },
        h('style', { key: 'css' }, SETTINGS_CSS),
        h('h2', null, TEXT.settingsTitle),
        h('p', { className: 'blu-intro' }, TEXT.settingsIntro),
        snapshot.phase === 'loading' ? h('p', { className: 'blu-hint' }, TEXT.settingsLoading) : null,
        snapshot.phase === 'failed'
          ? h('section', { className: 'blu-card', key: 'failed' },
              h('p', { className: 'blu-note', 'data-kind': 'error' }, TEXT.settingsFailed + snapshot.error),
              h('button', {
                type: 'button',
                className: 'blu-btn',
                onClick: () => { load() },
              }, TEXT.settingsRetry),
            )
          : null,
        note.text === '' ? null : h('p', { className: 'blu-note', 'data-kind': note.kind || 'ok', key: 'note' }, note.text),
        accounts.length === 0 ? null : h('div', { className: 'blu-toolbar', key: 'accounts-bar' },
          h('strong', null, TEXT.settingsAccountsTitle),
          h('span', { className: 'blu-hint' }, String(accounts.length)),
          h('button', {
            type: 'button',
            className: 'blu-btn',
            disabled: busy !== '' || !editable,
            onClick: () => { addAccount() },
          }, TEXT.settingsAddAccount),
        ),
        accounts.map(renderAccountCard),
        renderAliasCard(),
        h('p', { className: 'blu-hint', key: 'models' }, TEXT.settingsModelHint),
      )
    }

    function AliyunBalance() {
      /** All accounts' balances, read from the summary route. */
      const [summary, setSummary] = React.useState({ phase: 'idle' })
      /** The account whose 10-day chart the panel shows; persisted per browser. */
      const [accountId, setAccountId] = React.useState(() => readStoredAccount())
      /** The panel is pinned open: it closes on an outside click or Escape, not
       *  on mouse-out. Pinning removes the whole class of "the panel shrank and
       *  the pointer fell outside it" bugs the old hover-only panel fought. */
      const [pinned, setPinned] = React.useState(false)
      /** The small balances card, shown on hover. */
      const [cardOpen, setCardOpen] = React.useState(false)
      const [hovered, setHovered] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [anchorRect, setAnchorRect] = React.useState(null)
      const [usage, setUsage] = React.useState({ phase: 'idle' })
      const [detail, setDetail] = React.useState({ phase: 'idle', date: null, data: null })
      /** Which chart column the pointer is over, so the bars read as clickable. */
      const [hoveredDate, setHoveredDate] = React.useState(null)

      const alive = React.useRef(true)
      const lastAsked = React.useRef(0)
      const anchorRef = React.useRef(null)
      const usageAt = React.useRef(0)
      const openTimer = React.useRef(null)
      const closeTimer = React.useRef(null)
      /** Mirrors state that async callbacks outlive. */
      const pinnedRef = React.useRef(false)
      const accountRef = React.useRef(accountId)
      /** Bumped on every close or account switch, so a slow reply cannot land. */
      const detailSeq = React.useRef(0)

      accountRef.current = accountId
      pinnedRef.current = pinned

      /** Build a route URL with the selected account attached. */
      const withAccount = React.useCallback((base, sep) => {
        if (accountId === '') return base
        return base + (sep || '?') + 'account=' + encodeURIComponent(accountId)
      }, [accountId])

      const loadSummary = React.useCallback(async (force) => {
        try {
          const res = await fetch('/plugin/aliyun-balance/summary' + (force ? '?force=1' : ''), {
            headers: { accept: 'application/json' },
            cache: 'no-store',
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          if (!alive.current) return
          setSummary({ phase: 'ready', data })
          // Adopt the first account when nothing valid is stored, so the panel
          // and the chart always agree on which wallet is being shown.
          if (Array.isArray(data.accounts) && data.accounts.length > 0) {
            const known = data.accounts.some((row) => row.id === accountRef.current)
            if (!known) {
              accountRef.current = String(data.accounts[0].id)
              setAccountId(accountRef.current)
              storeAccount(accountRef.current)
            }
          }
        } catch (error) {
          if (alive.current) {
            setSummary({ phase: 'failed', message: String((error && error.message) || error) })
          }
        }
      }, [])

      const loadUsage = React.useCallback(async (force) => {
        // `force` skips both this client-side timestamp and the Host's cache: a
        // bill settles minutes after the spend, so a stale all-zero chart must
        // be replaceable without waiting out the TTL.
        if (!force && usageAt.current !== 0 && Date.now() - usageAt.current < USAGE_REFRESH_MS) return
        setUsage({ phase: 'loading' })
        try {
          const query = '?days=' + USAGE_DAYS + (force ? '&force=1' : '')
          const res = await fetch(withAccount('/plugin/aliyun-balance/usage' + query, '&'), {
            headers: { accept: 'application/json' },
            cache: 'no-store',
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          usageAt.current = Date.now()
          if (alive.current) setUsage({ phase: 'ready', data })
        } catch (error) {
          if (alive.current) setUsage({ phase: 'failed', message: String((error && error.message) || error) })
        }
      }, [withAccount])

      const forgetDetail = React.useCallback(() => {
        detailSeq.current += 1
        setDetail({ phase: 'idle', date: null, data: null })
      }, [])

      const openDetail = React.useCallback(async (date, force) => {
        if (!force && pinnedRef.current && detail.phase === 'ready' && detail.date === date) return
        const seq = ++detailSeq.current
        setDetail({ phase: 'loading', date, data: null })
        try {
          const res = await fetch(withAccount(
            '/plugin/aliyun-balance/detail?date=' + date + (force ? '&force=1' : ''),
            '&',
          ), {
            headers: { accept: 'application/json' },
            cache: 'no-store',
          })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const data = await res.json()
          if (alive.current && seq === detailSeq.current) setDetail({ phase: 'ready', date, data })
        } catch (error) {
          if (alive.current && seq === detailSeq.current) {
            setDetail({ phase: 'failed', date, message: String((error && error.message) || error) })
          }
        }
      }, [detail, withAccount])

      const closeDetail = React.useCallback(() => { forgetDetail() }, [forgetDetail])

      const openPanel = React.useCallback(() => {
        clearTimeout(openTimer.current)
        clearTimeout(closeTimer.current)
        setCardOpen(false)
        const el = anchorRef.current
        if (el !== null) setAnchorRect(el.getBoundingClientRect())
        pinnedRef.current = true
        setPinned(true)
        loadSummary(false)
        loadUsage(false)
      }, [loadSummary, loadUsage])

      const closePanel = React.useCallback(() => {
        pinnedRef.current = false
        setPinned(false)
        setHoveredDate(null)
        forgetDetail()
      }, [forgetDetail])

      const togglePanel = () => { if (pinnedRef.current) closePanel(); else openPanel() }

      /** Switching accounts re-reads the chart for the new wallet at once. */
      const switchAccount = React.useCallback((id) => {
        const next = String(id)
        if (next === accountRef.current) return
        accountRef.current = next
        setAccountId(next)
        storeAccount(next)
        usageAt.current = 0
        setUsage({ phase: 'idle' })
        forgetDetail()
      }, [forgetDetail])

      /** One click refreshes everything the widget shows. */
      const refreshAll = React.useCallback(async () => {
        if (Date.now() - lastAsked.current < FORCE_THROTTLE_MS) return
        lastAsked.current = Date.now()
        setBusy(true)
        try {
          await loadSummary(true)
          await loadUsage(true)
          if (detail.phase === 'ready' && detail.date !== null) await openDetail(detail.date, true)
        } finally {
          if (alive.current) setBusy(false)
        }
      }, [loadSummary, loadUsage, openDetail, detail])

      const scheduleCardOpen = () => {
        clearTimeout(closeTimer.current)
        clearTimeout(openTimer.current)
        openTimer.current = setTimeout(() => {
          if (pinnedRef.current) return
          const el = anchorRef.current
          if (el !== null) setAnchorRect(el.getBoundingClientRect())
          setCardOpen(true)
          // Cheap: one cached round trip on the Host, never a bill query.
          loadSummary(false)
        }, OPEN_DELAY_MS)
      }

      const scheduleCardClose = () => {
        clearTimeout(openTimer.current)
        clearTimeout(closeTimer.current)
        closeTimer.current = setTimeout(() => {
          if (pinnedRef.current) return
          setCardOpen(false)
        }, CLOSE_DELAY_MS)
      }

      React.useEffect(() => () => {
        clearTimeout(openTimer.current)
        clearTimeout(closeTimer.current)
      }, [])

      React.useEffect(() => {
        alive.current = true
        loadSummary(false)
        const timer = setInterval(() => { loadSummary(false) }, POLL_MS)
        return () => {
          alive.current = false
          clearInterval(timer)
        }
      }, [loadSummary])

      // Saving a key in Settings is a user action, so the pill re-reads at once
      // instead of waiting for the next poll tick.
      React.useEffect(() => {
        const listener = () => { loadSummary(true) }
        balanceListeners.add(listener)
        return () => { balanceListeners.delete(listener) }
      }, [loadSummary])

      // A pinned panel closes on an outside press or Escape — not on mouse-out,
      // so reading the chart never dismisses it by accident.
      // Switching accounts must re-read the chart: the cached series belongs to the
      // wallet that was on screen a moment ago. Only while the panel is open —
      // a stored-account change with no panel costs nothing.
      React.useEffect(() => {
        if (!pinnedRef.current) return
        usageAt.current = 0
        loadUsage(false)
      }, [accountId, loadUsage])

      React.useEffect(() => {
        if (!pinned) return undefined
        const onDown = (event) => {
          const node = event.target
          if (node !== null && node !== undefined && typeof node.closest === 'function'
            && node.closest('[data-bailian-usage]') !== null) return
          closePanel()
        }
        const onKey = (event) => { if (event.key === 'Escape') closePanel() }
        const doc = typeof document === 'undefined' ? null : document
        const win = typeof window === 'undefined' ? null : window
        if (doc !== null && typeof doc.addEventListener === 'function') {
          doc.addEventListener('mousedown', onDown, true)
          doc.addEventListener('keydown', onKey, true)
        } else if (win !== null && typeof win.addEventListener === 'function') {
          win.addEventListener('mousedown', onDown, true)
          win.addEventListener('keydown', onKey, true)
        }
        return () => {
          if (doc !== null && typeof doc.removeEventListener === 'function') {
            doc.removeEventListener('mousedown', onDown, true)
            doc.removeEventListener('keydown', onKey, true)
          } else if (win !== null && typeof win.removeEventListener === 'function') {
            win.removeEventListener('mousedown', onDown, true)
            win.removeEventListener('keydown', onKey, true)
          }
        }
      }, [pinned, closePanel])

      const rows = summary.phase === 'ready' && summary.data && Array.isArray(summary.data.accounts)
        ? summary.data.accounts
        : []
      const current = rows.find((row) => row.id === accountId) || rows[0] || null
      const currentId = current === null ? '' : String(current.id)
      const currency = (current !== null && current.currency) || 'CNY'
      const coupon = current !== null && current.ok === true && current.coupon ? current.coupon : {}
      const couponTotal = typeof coupon.total === 'number' && coupon.total > 0 ? coupon.total : null
      const available = current !== null && current.ok === true ? current.available : null

      let reading
      let title
      let readingValue = null
      if (current === null) {
        reading = summary.phase === 'failed' ? TEXT.failed : TEXT.loading
        title = summary.phase === 'failed' ? TEXT.tipFailed + String(summary.message || '') : TEXT.label
      } else if (current.configured === false) {
        reading = TEXT.unconfigured
        title = TEXT.tipConfigured
      } else if (current.ok !== true) {
        reading = TEXT.failed
        title = TEXT.tipFailed + String(current.error || summary.message || '')
      } else {
        const shown = couponTotal !== null ? couponTotal : available
        const text = money(shown, currency)
        reading = text === null ? TEXT.failed : text
        readingValue = text === null ? null : shown
        const expiry = day(coupon.expiresAt)
        title = [
          (current.name || '') + (couponTotal !== null
            ? ' · ' + TEXT.tipCoupon + ' ' + money(couponTotal, currency)
              + (coupon.count ? ' (' + coupon.count + ' ' + TEXT.tipCouponCount + ')' : '')
              + (expiry ? '，' + TEXT.tipExpires + ' ' + expiry : '')
            : ''),
          TEXT.tipClick,
        ].filter(Boolean).join('\n')
      }

      const alarm = readingValue === null
        ? null
        : readingValue <= DANGER_AT
          ? 'var(--dsw-alias-state-error-primary, #e5484d)'
          : readingValue <= WARN_AT
            ? 'var(--dsw-alias-state-error-secondary, #d97706)'
            : null

      // Positions are read from the pill, but the popovers must survive a
      // pointer that moves from the pill into them.
      const cardRect = anchorRect

      return h(React.Fragment, null,
        h('style', { key: 'css' }, '@keyframes dsh-aliyun-spin{to{transform:rotate(360deg)}}'),
        h('span', {
          key: 'group',
          ref: anchorRef,
          'data-bailian-usage': 'anchor',
          style: { display: 'inline-flex', alignItems: 'center', gap: 0, minWidth: 0 },
          onMouseEnter: () => { setHovered(true); scheduleCardOpen() },
          onMouseLeave: () => { setHovered(false); scheduleCardClose() },
        },
          h('button', {
            key: 'pill',
            type: 'button',
            title: createPortal === null ? title : undefined,
            'aria-label': (current === null ? TEXT.label : (current.name || TEXT.label)) + ' ' + reading,
            'aria-expanded': pinned,
            onClick: togglePanel,
            style: Object.assign(pillStyle(hovered || pinned || cardOpen), { paddingRight: '3px' }),
          },
            h(WalletIcon, null),
            // The account's own name replaces the generic "阿里云", so the pill
            // says whose money is on screen without opening anything.
            h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } },
              current === null ? TEXT.label : (current.name || TEXT.label)),
            h('span', {
              'aria-hidden': true,
              style: { color: 'var(--dsw-alias-separator-primary, currentColor)', margin: '0 2px', opacity: 0.7 },
            }, '·'),
            h('span', { style: alarm === null ? undefined : { color: alarm, fontWeight: 600 } }, reading),
          ),
          h('button', {
            key: 'refresh',
            type: 'button',
            title: TEXT.tipRefresh,
            'aria-label': TEXT.tipRefresh,
            'aria-busy': busy,
            disabled: busy,
            onClick: () => { refreshAll() },
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '18px',
              height: '18px',
              marginLeft: 0,
              padding: 0,
              border: 'none',
              borderRadius: 'var(--dsw-radius-sm, 4px)',
              background: 'transparent',
              color: 'var(--dsw-alias-label-tertiary, inherit)',
              cursor: busy ? 'default' : 'pointer',
              opacity: busy ? 0.35 : 0.75,
              flex: 'none',
            },
            onMouseEnter: (event) => {
              if (busy) return
              event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14))'
              event.currentTarget.style.opacity = '1'
            },
            onMouseLeave: (event) => {
              event.currentTarget.style.background = 'transparent'
              event.currentTarget.style.opacity = busy ? '0.35' : '0.75'
            },
          },
            h('svg', {
              viewBox: '0 0 16 16',
              width: 12,
              height: 12,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.6,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              'aria-hidden': true,
              style: busy ? { animation: 'dsh-aliyun-spin 0.9s linear infinite' } : undefined,
            },
              h('path', { d: 'M13.2 8a5.2 5.2 0 1 1-1.7-3.85' }),
              h('path', { d: 'M13.2 2.4v2.9h-2.9' }),
            ),
          ),
        ),
        renderBalanceCard(h, {
          open: cardOpen && !pinned && createPortal !== null,
          rect: cardRect,
          summary,
          currency,
          currentId,
          onEnter: () => { clearTimeout(closeTimer.current) },
          onLeave: scheduleCardClose,
          onPick: (id) => {
            // Switching from the card only re-points the pill; opening the
            // panel is the pill's own click. The card stays put so the
            // highlight moves under the pointer instead of vanishing.
            switchAccount(id)
          },
          portal: createPortal,
        }),
        renderUsagePanel(h, {
          open: pinned && createPortal !== null,
          rect: anchorRect,
          usage,
          detail,
          couponTotal,
          available,
          currency,
          expiry: day(coupon.expiresAt),
          hoveredDate,
          onHover: setHoveredDate,
          onEnter: () => { clearTimeout(closeTimer.current) },
          onLeave: scheduleCardClose,
          onSelect: openDetail,
          onBack: closeDetail,
          accounts: rows,
          accountId: currentId,
          onSwitch: switchAccount,
          onConsole: openConsole,
          onClose: closePanel,
          portal: createPortal,
        }),
      )
    }

    /** Remember the last wallet across reloads, tolerating browsers that block storage. */
    function readStoredAccount() {
      try {
        const value = window.localStorage.getItem('dsh-bailian-usage/account')
        return typeof value === 'string' ? value : ''
      } catch {
        return ''
      }
    }

    function storeAccount(id) {
      try {
        window.localStorage.setItem('dsh-bailian-usage/account', id)
      } catch {
        // Storage is optional: the widget just forgets the choice.
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'aliyun-balance',
          order: 40,
        }, AliyunBalance))
        // 模型选择器上的价格倍率：三处（模型按钮 / 根菜单「模型」行 / 模型列表每行）
        // 由宿主统一渲染同一次注册，所以这里只注册一次。
        ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
          name: 'conversation.input.model.label',
          id: 'model-price-ratio',
        }, ModelPriceLabel))
        // 设置里的「百炼用量」一页：装插件的人自己填 AccessKey、改 API Key 显示名。
        // 插槽由 settings 外壳声明，这里只登记一个页面。
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'bailian-usage',
          order: 40,
          label: () => TEXT.settingsNav,
        }, BailianSettings))
      },
    }
  },
})