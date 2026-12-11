# dsh-bailian-usage

**阿里云百炼用量与余额挂件** —— 在 DSH 输入框下方显示代金券余额；悬停看各账号余额，点击看近 10 天用量与当天明细。

> 面向用阿里云百炼（通义千问平台）接入 DSH、并用代金券抵扣的用户：一眼看到还剩多少、这几天花了多少。
> **装完不用改任何文件**：在「设置 → 百炼用量」里填自己的只读 AccessKey 即可。

```
ME · ¥238.90  ⟳
```

## 功能

| 能力 | 说明 |
|---|---|
| **余额常驻** | 输入框下方一行，**直接写着当前账号名**（如 `ME · ¥238.90`），一眼看出显示的是谁的钱 |
| **悬浮看双账户** | 鼠标移上去浮出**玻璃质感**小卡片：两个账号（`ME` / `SG`）的余额并排，各自带「今日」消耗；只读余额接口，不拉账单 |
| **点击看 10 天** | 点胶囊打开固定面板：近 10 天柱状图（带 ¥ 刻度、数值、日期，今天标「今」）、合计、日均、按此速度券还能用几天、券抵扣、当前余额、到期日 |
| **切账号** | 两个地方可切：① 悬浮卡片里**点某一行**，胶囊立刻换成那个账号（不打开面板）；② 10 天面板顶部「ME / SG」胶囊。选择记在 localStorage |
| **点柱看明细** | 点某一天的柱子 → 当天消耗按 **API Key / 模型 / 计费项** 拆分，带占比条；**峰时（琥珀）与闲时（青绿）两色区分**，价格差一倍一眼看出；顶部保留一条迷你周图，标明你看的是哪天，**点它可换天**；底部「返回周视图」回去 |
| **固定打开** | 面板点开就固定，**点右上角 ×、点面板外或按 Esc** 才关——鼠标移开不会关，读图时不会手一抖就没了 |
| **手动刷新** | 点 `⟳` 一次刷新**全部**缓存（余额、10 天用量、当前明细），查询中图标旋转；账单结算有延迟，看到旧数字时按它 |
| **尺寸固定** | **600px 宽**；10 天视图恒 410px、明细恒 840px，换哪天都不会跳动，也不会出滚动条 |
| **低额变色** | ≤ ¥50 变橙，≤ ¥20 变红加粗 |
| **控制台入口** | 面板底部「在阿里云查看 ›」，一次打开卡券管理和百炼 API Key 两个页面 |
| **玻璃质感** | 面板与悬浮卡是半透明毛玻璃（`backdrop-filter`）；账号胶囊、关闭 `×`、返回、控制台入口都用圆角玻璃气泡 |
| **模型价格倍数** | 模型选择器里每个模型名后面带一个 `×N` 小标签，**以 DeepSeek V4.1 Flash 为基准**：`×1` 青绿、3 倍内灰、10 倍内琥珀、再贵红。模型按钮、菜单「模型」行、模型列表三处都有；悬停出「输入 / 缓存读 / 输出」三项倍数与权重。按**峰谷**自动换算（22:00–08:00 flash 半价，其余倍数翻倍） |
| **自助配置** | 「设置 → 百炼用量」一页：填 AccessKey、点「保存并验证」（**先真调一次阿里云，通过才入库**）、给 API Key 起显示名。**存下来立刻生效**，不用改 YAML、不用重启 |
| **增删账号** | 同一页「添加账号」新建一张卡（自动分配新引用名）；「移除账号」点两次确认。想同时看几个阿里云账号就加几个，胶囊/悬停卡/面板三处自动跟着多出条目 |

## 装完怎么配置（三步）

![设置页](docs/settings.png)

1. 打开 DSH → **设置**（左下角齿轮）→ 左侧导航里的 **百炼用量**
2. 在账号卡里填 **AccessKey ID**（`LTAI` 开头）和 **AccessKey Secret**，点 **保存并验证**
   - 没配过就显示「未配置」；已配过只显示掩码，输入框是空的（**密钥永远不回显**）
   - 验证不通过会直接告诉你阿里云的原话，不会把好用的旧 Key 覆盖掉
   - 去阿里云创建：RAM 控制台 → 用户 → 创建 AccessKey，权限只给 `AliyunBSSReadOnlyAccess`
3. 回到对话，胶囊立刻变成 `ME · ¥238.xx`（保存时已经通知挂件刷新，不用等轮询）

**同一页还能改名、加账号**：

- **增删账号**：账号列表上方「添加账号」→ 新增一张卡（自动分配新的引用名），填好密钥保存即可；卡片右上「移除账号」点两次才生效（第一次变「确认移除？」，删账号会重载插件，所以不给一键误删）
- 至少保留一个账号；删账号只删配置行，**已存的密钥不会自动删**——想彻底清掉先点「清除」
- 账号名（`ME` / `SG` 之类）就是卡片顶部那个输入框，直接改，**回车**或点旁边出现的「保存名称」生效（改名会重载插件，所以不自动保存）
- 「API Key 显示名」会自动列出**近 7 天账单里出现过的 Key ID**，填个名字保存，明细面板的「按 API Key」就显示这个名字；账单里还没出现过的 Key 可以手动加 ID，点「重新扫描」可随时强制重读账单（不用等 30 分钟缓存）\n- 这个卡片的**操作行在列表上方**：改完名字就地保存，不用滚到底部再点一次

> 模型用的百炼 API Key（`sk-ws-…`）**不在这里填**：那是模型线路，到「设置 → 模型」里加一条线路即可。这里只填查账单的只读 `LTAI` Key。

## 怎么申请密钥（含权限）

插件要两把**完全不同**的 Key，别混用：

| 项目 | 百炼 API Key | 阿里云 RAM AccessKey |
|---|---|---|
| 长相 | `sk-ws-…` | `LTAI5t…` |
| 干什么 | **调模型**（DeepSeek / 千问 / GLM） | **读账单**（余额、用量、明细） |
| 去哪申请 | 百炼控制台 → API-KEY | RAM 控制台 → 用户 |
| 填到哪 | DSH「设置 → 模型」的 API Key | 本插件「设置 → 百炼用量」 |
| 权限 | 由百炼工作空间决定 | 只需 `AliyunBSSReadOnlyAccess` |
| 本插件要用吗 | ❌ 不用，插件只读账单 | ✅ 必须 |

> 拿 `sk-ws-` 去查余额会被拒绝（`NotAuthorized`）——账单接口只认 RAM 的 `LTAI`；反过来 `LTAI` 也调不了模型。

### 一、百炼 API Key（`sk-ws-…`，给模型用）

1. 打开 <https://bailian.console.aliyun.com/>，用阿里云账号登录
2. 第一次进来会提示**开通百炼服务**，按提示开通（模型按量计费；学生认证 / 新用户常有代金券）
3. 找到 **API-KEY** 入口（通常在右上角用户头像旁，或「模型服务」下），先选定一个**业务空间 / 工作空间**
   - 不同工作空间各有各的 Key，账单也会按工作空间分开记
4. 点 **创建我的 API-KEY**，起个名字 → 复制
   - 形如 `sk-ws-xxxxxxxx…`，**只完整显示一次**；关掉就看不到了（丢了再建一个即可）
5. 回到 DSH → **设置 → 模型 → 添加模型提供方**，把 Key 粘进 API Key 输入框，endpoint 填百炼兼容地址：
   - 公共地址：`https://dashscope.aliyuncs.com/compatible-mode/v1`
   - 专属工作空间：`https://<工作空间ID>.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`
6. 保存后回到对话，在模型选择器里选这条线路

> 这一步**和本插件无关**（插件只读账单），但大多数人装它就是因为正在花百炼的钱，所以一并写在这里。

### 二、阿里云 RAM AccessKey（`LTAI…`，给账单用）

**不要用主账号的 AccessKey。** 建一个只读的 RAM 子用户：

1. 打开 <https://ram.console.aliyun.com/users>（RAM 控制台 → 身份管理 → 用户）
2. **创建用户** → 登录名随意（如 `dsh-billing-readonly`）→ 访问方式勾上 **OpenAPI 调用访问 / 使用永久 AccessKey 访问**
   （不勾就没有 AccessKey，只勾控制台密码是拿不到 Key 的）
3. 建好后点进该用户 → **认证管理 → AccessKey** → **创建 AccessKey**
   - 记下 **AccessKey ID**（`LTAI5t…`）与 **AccessKey Secret**
   - Secret **只显示一次**，关掉就没了；丢了只能禁用旧的再建新的（每个 RAM 用户最多 2 个）
4. 给这个用户**授权**：用户详情 → **权限管理 → 新增授权** → 搜索 `AliyunBSSReadOnlyAccess` → 选中 → 确定
   - 这是系统策略：只读余额 / 账单 / 代金券，**不能**改配置、不能花钱
   - ⚠️ RAM 控制台的「快速开始」会推荐 `PowerUserAccess`——**别用**，权限过大
5. 回到 DSH → **设置 → 百炼用量** → 填 ID + Secret → **保存并验证**
   - 插件会先用这对 Key 真调一次 `QueryAccountBalance`，**通过才写入**；不通过会显示阿里云的原话，且不会覆盖原来能用的 Key

#### 这个用户实际被允许做什么

插件只调这四个**只读**接口：

| 接口 | 用途 |
|---|---|
| `QueryAccountBalance` | 账户可用余额 / 现金 / 信控 |
| `QueryCashCoupons` | 代金券余额、张数、最近到期 |
| `QueryAccountBill` | 逐日消费汇总（近 10 天柱状图） |
| `QueryInstanceBill` | 当天明细（按 API Key / 模型 / 计费项） |

`AliyunBSSReadOnlyAccess` 一次覆盖全部四个。想更小可以自建策略，但**Action 名请在「权限策略 → 创建权限策略」的搜索框里选中**（搜 `QueryAccountBill` 这类接口名，控制台会补全正确的 `bss:` 前缀），不要手抄。

| 如果权限不全 | 现象 |
|---|---|
| 缺 `QueryAccountBill` | 柱状图报 `Forbidden` / `NotAuthorized`，余额仍正常 |
| 缺 `QueryCashCoupons` | 胶囊显示 ¥0.00（券读不到，会退回可用余额） |
| 误填 `sk-ws-` 模型 Key | `NotAuthorized`，账单接口不认模型 Key |

> 这几个都是查询接口，实测**不产生费用**（账单里只会出现模型推理的条目）；申请 RAM 用户本身也免费。

#### 安全提醒

- 一台机器一对 Key；**两台机器用两对**，谁不用了单独禁用，不影响别人
- 别截图、别贴聊天：Secret 只在创建那一刻可见；万一泄露，立刻在 RAM 控制台**禁用**再新建
- 只读权限也建议配 IP 白名单（RAM 用户 → 认证管理 → 网络访问限制），只允许常用网络调用

## 手工配置（等价，适合批量部署）

不想点界面时，也可以直接写文件：在 `~/.dsh/.credentials.yaml` 的 `refs` 段加入

```yaml
refs:
  ALIYUN_BSS_ACCESS_KEY_ID: LTAI5t你的ID
  ALIYUN_BSS_ACCESS_KEY_SECRET: ...
```

刷新页面即可。账号显示名与 `keyAliases` 仍在 `cordis.patch.yml` 里，见下文。

## 价格倍数怎么算的

不是只比输入价。DSH 每一轮都要重放整段上下文，**缓存读占了 97% 的 token**，
所以按近 14 天两个账号的**真实 token 构成**加权（缓存 97.0% / 输入 2.7% / 输出 0.3%）：

| 模型 | 峰时倍数 | 闲时倍数 |
|---|---|---|
| `deepseek-v4.1-flash-1017` | ×1（基准） | ×1 |
| `qwen3-coder-flash` | ×2 | ×4 |
| `qwen3.8-max` | ×16 | ×32 |
| `glm-5.3` | ×19 | ×38 |
| `kimi-k3` | ×24 | ×48 |
| `glm-5.3-prime` | ×38 | ×77 |

单价来自**账单里的 `ListPrice` 实测**（`工具\probe-model-prices.mjs` 一次读全），
没产生过账单的模型用百炼价目页。想改价格或改口径（比如只看输出价），
改 `client.js` 顶部的 `PRICE_PER_M` / `USAGE_WEIGHTS` 两个常量，**刷新页面即生效**，不用重启 DSH。

## 按 API Key 拆分

阿里云账单里的 `InstanceID` 形如 `<API Key ID>;<工作空间>;<模型>;<计费项>[;<调用方式>]`，
所以同一个接口就能拆出「哪个 Key 花的钱」。默认显示 `#1000001` 这样的 ID。

**推荐在设置页改**：「设置 → 百炼用量 → API Key 显示名」会自动列出近 7 天账单里出现过的 Key ID，填名字保存即可；「重新扫描」强制重读，不用等半小时缓存。

> 列表是空的？**只有用过模型才会产生账单**，新装的账号 7 天内没调用过就不会有 Key。用一次模型、点「重新扫描」就会出来；也可以直接手填 Key ID。

也可以写在配置里：

```yaml
- id: dsh-bailian-usage
  name: dsh-bailian-usage
  config:
    keyAliases:
      "1000001": DSH 桌面版
      "1000002": Codex 桌面版
```

Key ID 在百炼控制台的 **API-KEY** 页面「ID」列可以看到（上例是占位号，换成你自己的）。

## 与其他插件的区别

市面上已有一个同领域的 [`dsh-aliyun-balance`](https://github.com/wai549077/dsh-aliyun-balance)（第三方），两者定位不同：

| | dsh-aliyun-balance | **本插件** |
|---|---|---|
| 回答什么 | 还剩多少 | **还剩多少 + 花了多少** |
| 消费统计 | 明确不做 | **做了（近 10 天用量图）** |
| 界面 | 可拖动悬浮行 | 输入框下方胶囊 |

**互补，不冲突。** 本插件不复用它的代码，是独立实现。

## 安装

三种装法，任选其一。**都不需要手动往 `node_modules` 里拷文件**——DSH 有安装器。

**A. 从本地目录（最稳，无需联网）**

1. 把本目录放到一个**固定位置**，例如 `D:\plugins\dsh-bailian-usage`
   （别放临时目录或会被同步清理的位置——插件是**目录链接**安装的，源目录一挪就失效）
2. DSH → **插件** → **添加插件** → 选择本地目录 → 选中该文件夹

**B. 从 npm（暂未发布，下面是发布后的用法）**

```
DSH → 插件 → 添加插件 → 输入 dsh-bailian-usage
```

**C. 从 GitHub**

```
DSH → 插件 → 添加插件 → 粘贴 https://github.com/sybeau/dsh-bailian-usage
```

> 三种装法之后的配置步骤完全一样：装完打开设置页填 AccessKey。

3. 装完打开 **设置 → 百炼用量**，填自己的 AccessKey 并点「保存并验证」（见上文「装完怎么配置」）

> 装完第一次打开，胶囊会显示 `未配置`，鼠标移上去的提示也是让你去这个设置页——不用改任何文件。

## 凭据

只用**阿里云 RAM 子用户的只读 AccessKey**，权限建议 `AliyunBSSReadOnlyAccess`。

| 引用名 | 内容 |
|---|---|
| `ALIYUN_BSS_ACCESS_KEY_ID` | AccessKey ID |
| `ALIYUN_BSS_ACCESS_KEY_SECRET` | AccessKey Secret |

密钥只存在 DSH 凭据服务里，插件配置中只写引用名，响应里永不回显。
**第一次用**：装好后到「设置 → 百炼用量」里把这对 Key 粘进去，点「保存并验证」——插件会先真调一次阿里云，通过了才入库。

> 注意：这是 `LTAI` 开头的 RAM Key，**不是**百炼的 `sk-ws-` Key。后者用于调模型，查不了账单。

### 多个账号

想同时看几个阿里云账号的余额，在插件配置里写 `accounts`，每个账号各自指向一对引用名：

```yaml
- id: dsh-bailian-usage
  name: dsh-bailian-usage
  config:
    accounts:
      - id: me
        name: 我的
        accessKeyIdEnv: ALIYUN_BSS_SELF_ACCESS_KEY_ID
        accessKeySecretEnv: ALIYUN_BSS_SELF_ACCESS_KEY_SECRET
      - id: friend
        name: 同学
        accessKeyIdEnv: ALIYUN_BSS_ACCESS_KEY_ID
        accessKeySecretEnv: ALIYUN_BSS_ACCESS_KEY_SECRET
```

- 不写 `accounts` 时退回单账号模式，用上面那两个 `ALIYUN_BSS_*` 引用，账号名显示为「默认账号」
- 列表里**第一个是打开时显示的账号**；面板顶部会出现「我的 / 同学」切换胶囊（账号数 ≥ 2 时）
- 三条路由都接受 `?account=<id>`；不传或传了不存在的 id → 回落第一个账号
- 返回体带 `account: { id, name }` 与 `accounts: [{ id, name }]`

## 数据来源

| 路由 | 用途 | 上游接口 | 缓存 |
|---|---|---|---|
| `GET /plugin/aliyun-balance` | 余额 | `QueryAccountBalance` + `QueryCashCoupons` | 10 分钟 |
| `GET /plugin/aliyun-balance/summary` | **所有账号**的余额（一次拿全） | `QueryAccountBalance` + `QueryCashCoupons` × 每账号 | 60 秒软 TTL（过期后台刷新，读取不等） |
| `GET /plugin/aliyun-balance/usage?days=10` | 用量 | `QueryAccountBill`（**逐日，一天一次调用**） | 30 分钟 |
| `GET /plugin/aliyun-balance/detail?date=YYYY-MM-DD` | 明细 | `QueryInstanceBill`（当天） | 30 分钟 |
| `GET /plugin/aliyun-balance/settings` | 设置页读状态 | 凭据服务 `describe()`（只回掩码） | 不缓存 |
| `POST /plugin/aliyun-balance/settings` | 设置页写入 | 先 `QueryAccountBalance` 验证，再写凭据/配置 | 不缓存 |
| `GET /plugin/aliyun-balance/settings/keys` | 近 7 天出现过的 Key ID（`?force=1` 跳过缓存，`?days=N` 改窗口） | `QueryInstanceBill`（逐日，4 路并发） | 30 分钟（未配置密钥时**不缓存**） |

- 用量金额取 `PretaxGrossAmount`（当天消耗原价），同时返回 `DeductedByCoupons`（券抵扣）
- **10 天 = 10 次账单调用**：`Granularity: DAILY` 强制要求 `BillingDate`，接口没有范围查询；Host 用 4 路并发把它压到 1 秒内（串行约 3.7 秒）
- 三条路由都可加 `?account=<id>` 指定账号，见上文「多个账号」
- 请求由本机直接发往 `business.aliyuncs.com`，不经过 DeepSeek 服务器，不含对话内容
- 阿里云结算本身有延迟，数字不是实时的

## 已知限制

- 路由**没有鉴权**，只返回金额不返回密钥；DSH 默认只绑 `127.0.0.1`，**不要把端口暴露到公网**。
  设置页的写入路由同样无鉴权：能访问本机端口的进程可以替换那对 AccessKey（它只能写配置里指定的引用名，且新 Key 必须先通过阿里云验证），影响面等同于能直接改本机 `.credentials.yaml`
- 设置页改「账号名 / API Key 显示名」会重写本插件的配置行并热重载插件，界面会短暂等路由重新注册；改密钥本身不需要重启
- 用量图逐日查账单，10 天 = 10 次接口调用，因此缓存 30 分钟；悬浮只读余额，不会触发账单查询
- 券余额以阿里云返回为准，可能因结算延迟小幅波动
- 图表通过 `react-dom` 的 portal 渲染；若该模块不可用会自动退回原生 tooltip（无图表，其余功能正常）

## 目录

```
index.js            Host：BSS 签名查询、余额/用量/明细/设置路由、缓存
client.js           浏览器：胶囊、悬浮余额卡、10 天面板、明细、模型价格倍数、设置页
cordis.patch.yml    挂载行
icon.svg            图标
locale/{en,zh}.json 插件标题与描述
docs/DETAIL.md      插件详情页文档
docs/settings.png   设置页截图（README 用）
```

## License

MIT
