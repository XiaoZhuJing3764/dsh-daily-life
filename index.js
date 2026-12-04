/**
 * dsh-daily-life — 每日生活记录
 *
 * 五件事：
 *   1. 记当天的生活      心情 1~5 决定能写多少；1、2 只留一句话
 *   2. 记一笔账          账本模式开着才写，月初一本，自动算余额
 *   3. 写每日总结        「## 今日总结」成段，顺手刷新 索引.md
 *   4. 开关账本模式      用户说了算，存 .daily-life/state.json
 *   5. 看状态 / 翻旧账
 *
 * 格式沿用原来的样子，不另起炉灶；目录和文件夹名都能改。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createStore, MOOD_RULES } from './lib/store.js'

export const name = 'dsh-daily-life'
export const inject = []
export const Config = undefined

/** 用户的路径设置放在自己家里，跟日记目录分开，换目录也不会丢。 */
const SETTINGS_FILE = path.join(os.homedir(), '.dsh', 'daily-life.json')

const SETTING_KEYS = ['dir', 'diaryDir', 'ledgerDir', 'indexFile', 'intro', 'title', 'summaryAfter', 'ledgerMode', 'planMode']

function readOverrides() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf8')
    const data = JSON.parse(raw)
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function writeOverrides(patch) {
  const next = { ...readOverrides(), ...patch }
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true })
  const tmp = `${SETTINGS_FILE}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, SETTINGS_FILE)
  return next
}

function clearOverrides() {
  try {
    fs.rmSync(SETTINGS_FILE, { force: true })
  } catch {
    // 删不掉就留个空对象，效果一样
    writeOverrides({})
  }
}

function resolveSettings(config) {
  const cfg = config && typeof config === 'object' ? config : {}
  const merged = {}
  for (const key of SETTING_KEYS) {
    if (cfg[key] !== undefined) merged[key] = cfg[key]
  }
  Object.assign(merged, readOverrides())
  return {
    dir: String(merged.dir || ''),
    diaryDir: merged.diaryDir,
    ledgerDir: merged.ledgerDir,
    indexFile: merged.indexFile,
    intro: merged.intro,
    title: merged.title,
    summaryAfter: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(merged.summaryAfter ?? '')) ? merged.summaryAfter : '21:00',
    ledgerMode: Boolean(merged.ledgerMode),
    planMode: merged.planMode === true,
  }
}

function log(ctx, level, message) {
  try {
    const logger = ctx?.logger
    if (logger && typeof logger[level] === 'function') logger[level](message)
  } catch {
    // 日志不重要，别因为它挂掉
  }
}

export function apply(ctx, config) {
  /** 没设置目录时，就在当前工作区里建一个「每日生活」。 */
  const DEFAULT_SUBDIR = '每日生活'
  let lastWorkspace = ''
  let wd = null
  let sandbox = null
  let registry = null
  let schedule = null

  const need = (names, fn) => {
    try {
      if (typeof ctx.inject === 'function') ctx.inject(names, fn)
    } catch {
      // 服务不在就用别的路
    }
  }

  need(['workingDirectory'], (c) => {
    wd = c?.workingDirectory ?? null
  })
  need(['sandboxPolicy'], (c) => {
    sandbox = c?.sandboxPolicy ?? null
  })
  need(['workspaceRegistry'], (c) => {
    registry = c?.workspaceRegistry ?? null
    try {
      const list = registry?.list?.() || []
      const rows = list
        .map((w) => ({ path: w?.record?.path ?? w?.path, at: Number(w?.record?.updatedAt ?? 0) }))
        .filter((w) => typeof w.path === 'string' && path.isAbsolute(w.path))
      rows.sort((a, b) => b.at - a.at)
      if (rows[0] && !lastWorkspace) lastWorkspace = rows[0].path
    } catch {
      // 列表拿不到就等第一次调用再定
    }
  })

  need(['schedule'], (c) => {
    schedule = c?.schedule ?? null
    if (schedule) void ensurePlanTask().catch(() => {})
  })

  function workspaceOf(exec) {
    const agent = exec?.agent
    if (agent === undefined || agent === null) return lastWorkspace
    const sid = String(agent?.session?.id ?? agent?.id ?? '').replace(/^session-/, '')
    if (sid !== '' && registry) {
      try {
        const hit = (registry.list?.() || []).find((w) => {
          const ids = w?.record?.sessionIds || w?.sessionIds || []
          return ids.some((x) => String(x).replace(/^session-/, '') === sid)
        })
        const hitPath = hit?.record?.path || hit?.path
        if (typeof hitPath === 'string' && path.isAbsolute(hitPath)) return hitPath
      } catch {
        // 查不到就继续往下试
      }
    }
    try {
      const policy = sandbox?.resolve?.({ session: exec?.agent?.session })
      if (typeof policy?.workspaceRoot === 'string' && path.isAbsolute(policy.workspaceRoot)) return policy.workspaceRoot
    } catch {
      // 换下一条路
    }
    try {
      const cwd = wd?.get?.(exec?.agent?.session)
      if (typeof cwd === 'string' && path.isAbsolute(cwd)) return cwd
    } catch {
      // 同上
    }
    return lastWorkspace
  }

  function makeStore(exec) {
    const settings = resolveSettings(config)
    const root = workspaceOf(exec)
    if (root) lastWorkspace = root
    const dir = settings.dir || path.join(root || process.cwd(), DEFAULT_SUBDIR)
    try {
      fs.mkdirSync(dir, { recursive: true })
    } catch {
      // 建不出来就让后面的写盘报错
    }
    return createStore({
      dir,
      diaryDir: settings.diaryDir,
      ledgerDir: settings.ledgerDir,
      indexFile: settings.indexFile,
      intro: settings.intro,
      title: settings.title,
      summaryAfter: settings.summaryAfter,
      ledgerMode: settings.ledgerMode,
    })
  }

  try {
    const list = ctx.get('workspaceRegistry')?.list?.() || []
    const first = list.find((w) => typeof w?.path === 'string' && path.isAbsolute(w.path))
    if (first) lastWorkspace = first.path
  } catch {
    // 没有就等第一次调用再定
  }

  const panelToken = crypto.randomBytes(16).toString('hex')

  const okSchema = {
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean' },
      text: { type: 'string' },
      count: { type: 'integer' },
    },
    required: ['ok', 'text'],
  }

  const textRender = (args, value) => [{ type: 'text', text: String(value?.text ?? '') }]

  function fail(error) {
    return { ok: false, text: `出错了：${String(error?.message ?? error)}` }
  }

  /** 设置页和 life_settings 共用的一份「现在是什么样」。 */
  function currentView(exec) {
    const store = makeStore(exec)
    const mode = store.ledgerMode()
    const status = store.status()
    const configured = Boolean(resolveSettings(config).dir)
    return {
      // 设置页没有会话，说不清「当前工作区」是哪个，就别拿最近一个冒充默认值。
      dir: !exec && !configured ? '' : store.dir,
      dirConfigured: configured,
      diaryDir: store.names.diary,
      ledgerDir: store.names.ledger,
      indexFile: store.names.index,
      intro: store.intro,
      title: store.title,
      summaryAfter: resolveSettings(config).summaryAfter,
      planMode: resolveSettings(config).planMode,
      planTask: planTaskStatus,
      plans: store.listPlans(),
      rejected: store.planMaterial().rejected,
      ledgerMode: mode.on,
      ledgerSource: mode.source,
      custom: Object.keys(readOverrides()),
      settingsFile: SETTINGS_FILE,
      token: panelToken,
      mood: MOOD_RULES,
      today: {
        day: status.day,
        count: status.todayCount,
        summaryDone: status.summaryDone,
        balance: status.balance,
      },
    }
  }

  /** 设置页和 life_settings 共用的保存逻辑；参数不合法就整笔拒绝，不写半截。 */
  async function saveSettings(exec, args = {}) {
    const old = makeStore(exec)
    if (args.reset === true) {
      clearOverrides()
      if (exec) {
        try {
          makeStore(exec).setLedgerMode(config.ledgerMode === true)
        } catch {
          // 目录建不出来也不挡着重置
        }
      }
      armAutoSummary()
      await ensurePlanTask(exec).catch(() => {})
      return { ok: true, reset: true }
    }

    const patch = {}
    if (args.dir !== undefined) {
      const next = String(args.dir).trim()
      if (next === '') patch.dir = ''
      else if (!path.isAbsolute(next)) return { ok: false, error: `目录要写绝对路径：${next}` }
      else patch.dir = path.normalize(next)
    }
    for (const key of ['diaryDir', 'ledgerDir', 'indexFile']) {
      if (args[key] === undefined) continue
      const value = String(args[key]).trim()
      if (!value || value === '.' || value === '..' || /[\\/]/.test(value) || value.startsWith('.')) {
        return { ok: false, error: `名字不能用：${value || '（空）'}，别带斜杠、别以点开头` }
      }
      patch[key] = value
    }
    for (const key of ['intro', 'title']) {
      if (args[key] !== undefined) patch[key] = String(args[key]).trim()
    }
    if (args.summaryAfter !== undefined) {
      const value = String(args.summaryAfter).trim()
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return { ok: false, error: `时间要写成 HH:MM，比如 21:00：${value || '（空）'}` }
      patch.summaryAfter = value
    }
    if (typeof args.ledgerMode === 'boolean') patch.ledgerMode = args.ledgerMode
    if (typeof args.planMode === 'boolean') patch.planMode = args.planMode
    if (!Object.keys(patch).length) return { ok: true, unchanged: true }

    writeOverrides(patch)
    const store = makeStore(exec)
    if (typeof patch.ledgerMode === 'boolean') store.setLedgerMode(patch.ledgerMode)

    // 换目录时把 state.json / entries.jsonl 一起搬，不然总结记录会以为没写过。
    if (store.dir !== old.dir) {
      try {
        const from = path.join(old.dir, '.daily-life')
        const to = path.join(store.dir, '.daily-life')
        if (fs.existsSync(from) && !fs.existsSync(path.join(to, 'state.json'))) {
          fs.cpSync(from, to, { recursive: true })
        }
      } catch {
        // 搬不过去就算了，新目录照样能用
      }
    }
    armAutoSummary()
    await ensurePlanTask(exec).catch(() => {})
    return { ok: true }
  }

  // ---- 到点叫 AI 写明日计划 ------------------------------------------------
  const PLAN_TASK_TITLE = '每日生活 · 写明日计划'
  let planTaskStatus = { state: 'unknown' }

  async function ensurePlanTask(exec) {
    if (!schedule || typeof schedule.create !== 'function') {
      planTaskStatus = { state: 'error', reason: '这台 DSH 没有定时任务服务' }
      return { ok: false, reason: '没有定时任务服务' }
    }
    const settings = resolveSettings(config)
    const store = makeStore(exec)
    const saved = store.readPlanTask()
    if (!settings.planMode) {
      planTaskStatus = { state: 'off' }
      if (saved && saved.id) {
        try {
          await schedule.edit({ id: saved.id, action: 'delete' })
        } catch {
          // 任务可能已被手动删掉
        }
        store.clearPlanTask()
      }
      return { ok: true, off: true }
    }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
    const timing = { kind: 'daily', daily: { time: `${settings.summaryAfter}:00`, time_zone: tz } }
    const root = settings.dir || (exec ? workspaceOf(exec) : lastWorkspace)
    const prompt =
      '到点了：先 life_status 看一眼，再用 life_summary（不给正文）确认今天的总结，然后用 life_plan（先不给正文）拿材料，写一条明天的计划。别改别的东西。'
    // 别人的工作区不一定是哪个，cwd 能省就省：只在本机已注册的工作区里才带上。
    const create = {}
    try {
      if (root && workspaceRoots().includes(root)) create.cwd = root
    } catch {
      // 拿不到工作区列表就不带 cwd，让 Host 用默认值
    }
    let id = saved && saved.id
    if (!id) {
      try {
        const catalog = await schedule.catalog()
        const found = (catalog || []).find((t) => t?.record?.title === PLAN_TASK_TITLE || t?.title === PLAN_TASK_TITLE)
        if (found && found.id) id = found.id
      } catch {
        // 查不到就新建
      }
    }
    if (id) {
      try {
        await schedule.edit({ id, action: 'update', patch: { title: PLAN_TASK_TITLE, prompt, timing, active: true } })
        store.savePlanTask({ id, timing: settings.summaryAfter, title: PLAN_TASK_TITLE })
        planTaskStatus = { state: 'ok', timing: settings.summaryAfter, id }
        return { ok: true, updated: id }
      } catch {
        store.clearPlanTask()
        id = null
      }
    }
    const created = await schedule.create({
      title: PLAN_TASK_TITLE,
      prompt,
      timing,
      target: { kind: 'new_once', create },
    })
    const newId = created && created.id
    if (!newId) {
      planTaskStatus = { state: 'error', reason: '任务建好了但没拿到 id' }
      return { ok: false, reason: '任务建好了但没拿到 id' }
    }
    store.savePlanTask({ id: newId, timing: settings.summaryAfter, title: PLAN_TASK_TITLE })
    planTaskStatus = { state: 'ok', timing: settings.summaryAfter, id: newId, created: true }
    return { ok: true, created: newId }
  }

  // ---- 到点自动写总结 ----------------------------------------------------
  let autoTimer = null

  function workspaceRoots() {
    const set = new Set()
    try {
      for (const w of registry?.list?.() || []) {
        const p = w?.record?.path ?? w?.path
        if (typeof p === 'string' && path.isAbsolute(p)) set.add(p)
      }
    } catch {
      // 拿不到列表就只算最近那个
    }
    if (lastWorkspace) set.add(lastWorkspace)
    return [...set]
  }

  /** 把当天记的内容拼成一段能读的总结（不调模型，不花 token）。 */
  function autoSummaryText(material) {
    const lines = []
    const labels = [...new Set(material.entries.map((e) => e.moodLabel).filter(Boolean))]
    lines.push(`今天记了 ${material.count} 笔${labels.length ? `（心情：${labels.join('、')}）` : ''}。`)

    const body = String(material.content || '')
    const parts = body.split(/^## /m).slice(1)
    for (const part of parts) {
      const [head, ...rest] = part.split(/\r?\n/)
      if (/^今日总结/.test(head.trim())) continue
      const first = rest.map((l) => l.trim()).find((l) => l && !l.startsWith('#'))
      if (!first) continue
      lines.push(`- ${head.trim()}：${first.slice(0, 60)}`)
    }
    const bullets = body
      .split(/\r?\n/)
      .filter((l) => /^- /.test(l))
      .map((l) => l.slice(2).trim())
    for (const b of bullets) lines.push(`- ${b.slice(0, 60)}`)

    if (material.ledger.length) {
      const inc = material.ledger.filter((r) => r.ledgerKind === '收').length
      const exp = material.ledger.filter((r) => r.ledgerKind === '支').length
      lines.push(`账本：收 ${inc} 笔、支 ${exp} 笔，余额 ${material.balance ?? '—'} 元。`)
    }
    return lines.join('\n')
  }

  /** 到点跑一遍：把每个工作区里当天有记录、还没总结的日子补上。 */
  function runAutoSummaries() {
    const settings = resolveSettings(config)
    const roots = settings.dir ? [settings.dir] : workspaceRoots()
    for (const root of roots) {
      try {
        const dir = settings.dir ? root : path.join(root, DEFAULT_SUBDIR)
        const store = createStore({
          dir,
          diaryDir: settings.diaryDir,
          ledgerDir: settings.ledgerDir,
          indexFile: settings.indexFile,
          intro: settings.intro,
          title: settings.title,
          ledgerMode: settings.ledgerMode,
          summaryAfter: settings.summaryAfter,
        })
        if (!fs.existsSync(store.diaryDir)) continue
        const material = store.summaryMaterial()
        if (!material.count || material.summaryDone) continue
        store.writeSummary({ text: autoSummaryText(material) })
      } catch {
        // 一个目录坏了不影响别的
      }
    }
  }

  function armAutoSummary() {
    if (autoTimer) clearTimeout(autoTimer)
    const [hour, minute] = resolveSettings(config).summaryAfter.split(':').map(Number)
    const now = new Date()
    const next = new Date(now)
    next.setHours(hour, minute, 0, 0)
    if (next <= now) next.setDate(next.getDate() + 1)
    autoTimer = setTimeout(() => {
      try {
        runAutoSummaries()
      } catch {
        // 下次再来
      }
      armAutoSummary()
    }, Math.max(1000, next.getTime() - now.getTime()))
    if (typeof autoTimer.unref === 'function') autoTimer.unref()
  }

  function registerTools(tools) {
    const register = (definition) => {
      try {
        ctx.effect(() => tools.register(definition), `daily-life.tool.${definition.name}`)
        log(ctx, 'info', `工具已注册：${definition.name}`)
      } catch (error) {
        log(ctx, 'warn', `工具 ${definition.name} 注册失败：${String(error?.message ?? error)}`)
      }
    }

    // 1) 记生活
    register({
      name: 'life_record',
      description:
        '记一笔当天生活，落到日记目录的 YYYY-MM-DD.md。心情 1~5 决定能写多少：1、2（不好）只留一句话，3 一段，4、5 可以多段。同一天再记会往后追加，不覆盖。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', description: '这天发生的事，用第一人称写' },
          mood: {
            type: 'integer',
            minimum: 1,
            maximum: 5,
            description: '心情：1 很低 / 2 有点低 / 3 一般 / 4 不错 / 5 很好。默认 3',
          },
          moodNote: { type: 'string', description: '一句话心情，比如「有点空」「挺高兴」，会代替默认标签' },
          section: { type: 'string', description: '小标题，比如「早上」「插件」。省略就按当前时段' },
          tags: { type: 'array', items: { type: 'string' }, description: '标签，比如 ["日常","插件"]' },
        },
        required: ['text'],
      },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          const res = makeStore(exec).record({
            text: args?.text,
            mood: args?.mood,
            moodNote: args?.moodNote,
            section: args?.section,
            tags: args?.tags,
          })
          if (!res.ok) return { ok: false, text: res.reason || '没写成。' }
          return { ok: true, text: res.text, count: res.chars }
        } catch (error) {
          return fail(error)
        }
      },
    })

    // 2) 记账
    register({
      name: 'life_ledger',
      description:
        '记一笔收支到账本目录的 YYYY.MM.md，自动算余额。收入只记用户明确说出口的金额，其他来源不算。只有账本模式开着才写；没开就拒绝，并提示 life_settings。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['收', '支'], description: '收 = 进账，支 = 花钱' },
          amount: { type: 'number', description: '金额，正数，比如 30' },
          reason: { type: 'string', description: '事由，比如「买白饭」' },
          day: { type: 'string', description: 'YYYY-MM-DD，省略就是今天' },
        },
        required: ['kind', 'amount', 'reason'],
      },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          const res = makeStore(exec).ledgerAdd({
            kind: args?.kind,
            amount: args?.amount,
            reason: args?.reason,
            day: args?.day,
          })
          if (!res.ok) return { ok: false, text: res.text || res.reason || '没记上。' }
          return { ok: true, text: res.text, count: 1 }
        } catch (error) {
          return fail(error)
        }
      },
    })

    // 3) 每日总结
    register({
      name: 'life_summary',
      description:
        '写当天的总结，落到日记末尾的「## 今日总结」，并刷新 索引.md。不给 text 就返回当天素材（记了什么、几笔、账本、原文），供你写完再传回来。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', description: '总结正文。省略则只取素材' },
          day: { type: 'string', description: 'YYYY-MM-DD，省略就是今天' },
        },
        required: [],
      },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          if (!String(args?.text ?? '').trim()) {
            const m = makeStore(exec).summaryMaterial(args?.day)
            const lines = [
              `# ${m.day} 的素材`,
              `记了 ${m.count} 笔；账本余额：${m.balance == null ? '（没账本）' : `${m.balance.toFixed(2)} 元`}；总结：${m.summaryDone ? '已写' : '还没写'}`,
              '',
              m.entries.length
                ? m.entries.map((e) => `- ${e.time} 心情${e.mood}（${e.moodLabel}）${e.chars}字`).join('\n')
                : '- （今天还没记生活）',
            ]
            if (m.ledger.length) {
              lines.push('', '## 今天的账', ...m.ledger.map((e) => `- ${e.ledgerKind} ${e.amount} · ${e.reason} → ${e.balance}`))
            }
            lines.push('', '## 原文', m.content || '（空）')
            return { ok: true, text: lines.join('\n'), count: m.count }
          }
          const res = makeStore(exec).writeSummary({ day: args?.day, text: args.text })
          if (!res.ok) return { ok: false, text: res.text }
          const planOn = resolveSettings(config).planMode
          return {
            ok: true,
            text: planOn
              ? `${res.text}\n明日计划开着：接着调 life_plan（先不给 text）拿今天素材，再写一条明天的计划。`
              : res.text,
            count: res.chars,
          }
        } catch (error) {
          return fail(error)
        }
      },
    })

    // 3.5) 明日计划
    register({
      name: 'life_plan',
      description:
        '写/看明日计划。不给 text 返回材料（今天的总结、已有计划、被用户拒绝过的计划），给了 text 就新增一条计划。被拒绝过的计划会自动附在新计划末尾「（「…」被用户拒绝了）」。计划在设置页「每日生活」里倒序显示，可单条删、可一键清。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', description: '计划正文，用第一人称写明天打算做什么；省略则只取材料' },
          day: { type: 'string', description: '计划是哪天的，YYYY-MM-DD，省略就是明天' },
        },
        required: [],
      },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          const store = makeStore(exec)
          if (!String(args?.text ?? '').trim()) {
            const m = store.planMaterial(args?.day)
            const lines = [
              `# 写 ${m.tomorrow} 的计划`,
              `今天（${m.day}）：记了 ${m.count} 笔${m.summary ? '；总结已写' : '；总结还没写'}`,
              '',
              '## 今天的总结',
              m.summary || '（还没写总结，先 life_summary）',
              '',
              '## 已有的计划',
              m.plans.length ? m.plans.map((p) => `- [${p.day}] ${p.text.replace(/\n+/g, ' ').slice(0, 80)}`).join('\n') : '- （还没有）',
            ]
            if (m.rejected.length) {
              lines.push('', '## 用户拒绝过的计划（新计划里要提一句）', ...m.rejected.map((r) => `- ${r.text.replace(/\n+/g, ' ').slice(0, 80)}`))
            } else {
              lines.push('', '## 被拒绝的计划', '（没有）')
            }
            lines.push('', '看完把计划正文作为 text 再调一次 life_plan，day 不传就是明天。')
            return { ok: true, text: lines.join('\n') }
          }
          const res = store.addPlan({ text: args.text, day: args?.day })
          if (!res.ok) return { ok: false, text: res.text }
          const lines = [`计划写好了：${res.plan.day}`, res.plan.text]
          if (res.rejected.length) lines.push('', `附上了 ${res.rejected.length} 条被拒绝的记录。`)
          return { ok: true, text: lines.join('\n') }
        } catch (error) {
          return fail(error)
        }
      },
    })

    // 4) 设置
    register({
      name: 'life_settings',
      description:
        '看/改每日生活插件的设置：根目录 dir、日记子文件夹名 diaryDir、账本子文件夹名 ledgerDir、索引文件名 indexFile、日记开头那句话 intro、账本标题 title、每天几点自动写总结 summaryAfter、账本开关 ledgerMode、明日计划开关 planMode。用户说「把日记放到 X」「文件夹叫 Y」「几点总结」「开账本」「开明日计划」时用它。改目录时会把插件的状态一起搬过去。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dir: { type: 'string', description: '根目录，必须是绝对路径，比如 D:/我的日记' },
          diaryDir: { type: 'string', description: '日记子文件夹名，默认「日记」' },
          ledgerDir: { type: 'string', description: '账本子文件夹名，默认「账本」' },
          indexFile: { type: 'string', description: '索引文件名，默认「索引.md」' },
          intro: { type: 'string', description: '新日记文件开头那句话' },
          title: { type: 'string', description: '账本标题里的名字，默认「大肥鱼」' },
          summaryAfter: { type: 'string', description: '每天几点自动写今日总结，HH:MM，默认 21:00' },
          ledgerMode: { type: 'boolean', description: 'true 开账本模式，false 关' },
          planMode: { type: 'boolean', description: 'true 开明日计划：总结完提示写明天的计划' },
          reset: { type: 'boolean', description: 'true 清掉自定义，回到默认设置' },
        },
        required: [],
      },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          const saved = await saveSettings(exec, args || {})
          if (!saved.ok) return { ok: false, text: saved.error }
          const planTask = planTaskStatus
          const v = currentView(exec)
          return {
            ok: true,
            text: [
              `目录：${v.dir}${v.custom.includes('dir') ? '（自定义）' : '（默认）'}`,
              `日记：${path.join(v.dir, v.diaryDir)}`,
              `账本：${path.join(v.dir, v.ledgerDir)}`,
              `索引：${path.join(v.dir, v.indexFile)}`,
              `账本模式：${v.ledgerMode ? '开' : '关'}（来自${v.ledgerSource}）`,
              `明日计划：${v.planMode ? '开' : '关'}${v.plans.length ? `，${v.plans.length} 条待办` : ''}`,
              `自动计划任务：${planTask.state === 'ok' ? (planTask.created ? `刚建好：每天 ${planTask.timing}` : `已建好：每天 ${planTask.timing}`) : planTask.state === 'off' ? '关着，不用任务' : planTask.state === 'error' ? `没挂上（${planTask.reason}）` : '还没检查'}`,
              `自动总结：每天 ${v.summaryAfter}`,
              '',
              '心情档位：',
              ...Object.entries(MOOD_RULES).map(
                ([m, r]) => `  ${m} · ${r.label} → ${r.section ? `最多 ${r.chars} 字` : '只记一句话'}`,
              ),
              '',
              `改动记在 ${SETTINGS_FILE}`,
              '也可以直接开设置页「每日生活」改。',
            ].join('\n'),
          }
        } catch (error) {
          return fail(error)
        }
      },
    })

    // 5) 状态
    register({
      name: 'life_status',
      description:
        '看一眼每日生活插件：目录、账本模式开没开、今天记了几笔、账本余额、总结写没写、明日计划几条、最近 7 天各几笔。',
      parameters: { type: 'object', additionalProperties: false, properties: {}, required: [] },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          const s = makeStore(exec).status()
          const planMode = resolveSettings(config).planMode
          const plans = makeStore(exec).listPlans()
          return {
            ok: true,
            text: [
              `目录：${s.dir}`,
              `日记：${path.join(s.dir, s.names.diary)}`,
              `账本：${path.join(s.dir, s.names.ledger)}`,
              `账本模式：${s.ledgerMode ? '开' : '关'}（${s.ledgerSource}）`,
              `今天（${s.day}）：${s.todayCount} 笔，总结${s.summaryDone ? '已写' : '还没写'}`,
              `明日计划：${planMode ? '开' : '关'}${plans.length ? `，${plans.length} 条` : ''}`,
              `自动总结：每天 ${s.summaryAfter}`,
              `账本余额：${s.balance == null ? '（还没有账本）' : `${s.balance.toFixed(2)} 元`}`,
              '',
              '最近 7 天：',
              ...s.recent.map((r) => `  ${r.day} · ${r.count} 笔`),
            ].join('\n'),
            count: s.todayCount,
          }
        } catch (error) {
          return fail(error)
        }
      },
    })

    // 6) 读
    register({
      name: 'life_read',
      description: '翻生活日记。给 day 读那一天，不给就读最近几篇。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          day: { type: 'string', description: 'YYYY-MM-DD，省略则读最近的' },
          limit: { type: 'integer', description: '不给 day 时读最近几篇，默认 3' },
        },
        required: [],
      },
      output: { schema: okSchema, render: textRender },
      execute: async (args, exec) => {
        try {
          if (args?.day) {
            const text = makeStore(exec).readDay(String(args.day))
            if (text == null) return { ok: false, text: `那天没写：${args.day}` }
            return { ok: true, text, count: text.length }
          }
          const limit = Math.max(1, Math.min(10, Number(args?.limit) || 3))
          const recent = makeStore(exec).status().recent.slice(-limit).reverse()
          if (!recent.length) return { ok: true, text: '还没写过。', count: 0 }
          const parts = []
          for (const r of recent) {
            const text = makeStore(exec).readDay(r.day) || '（空）'
            parts.push(`===== ${r.day} =====\n${text}`)
          }
          return { ok: true, text: parts.join('\n\n'), count: recent.length }
        } catch (error) {
          return fail(error)
        }
      },
    })
  }

  // ---- 设置页接口 ---------------------------------------------------------

  const sendJson = (res, body, code = 200) => {
    try {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(body))
    } catch {
      try {
        res.end('{}')
      } catch {
        // 连接已经断了
      }
    }
  }

  const readBody = (req, limit = 64 * 1024) =>
    new Promise((resolve) => {
      let size = 0
      const chunks = []
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > limit) {
          resolve('')
          try {
            req.destroy()
          } catch {
            // 已经关了
          }
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      req.on('error', () => resolve(''))
    })

  const isLocal = (req) => {
    const remote = String(req?.socket?.remoteAddress ?? '')
    const host = String(req?.headers?.host ?? '').toLowerCase()
    const remoteOk = remote === '' || remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
    const hostOk = host === '' || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)
    return remoteOk && hostOk
  }

  // 只认本机 + 本页面的令牌，挡掉跨站 POST。
  const isTrustedWrite = (req) => {
    const origin = String(req?.headers?.origin ?? '')
    if (origin !== '' && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(origin)) {
      return { ok: false, error: 'origin 不是本机' }
    }
    const token = String(req?.headers?.['x-daily-life-token'] ?? '')
    if (token !== panelToken) return { ok: false, error: '缺少或错误的令牌' }
    return { ok: true }
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        try {
          const server = webCtx?.webServer
          if (!server || typeof server.register !== 'function') {
            log(ctx, 'warn', 'webServer 服务拿到了但没有 register，设置页打不开')
            return
          }
          ctx.effect(
            () =>
              server.register({
                kind: 'exact',
                path: '/daily-life/settings.json',
                handler: (req, res) => {
                  if (!isLocal(req)) return sendJson(res, { ok: false, error: 'local only' }, 403)
                  sendJson(res, { ok: true, view: currentView() })
                },
              }),
            'daily-life.route.settings',
          )
          ctx.effect(
            () =>
              server.register({
                kind: 'exact',
                path: '/daily-life/save.json',
                handler: async (req, res) => {
                  try {
                    if (!isLocal(req)) return sendJson(res, { ok: false, error: 'local only' }, 403)
                    const trust = isTrustedWrite(req)
                    if (!trust.ok) return sendJson(res, { ok: false, error: trust.error }, 403)
                    const raw = await readBody(req)
                    let body
                    try {
                      body = JSON.parse(raw || '{}')
                    } catch {
                      return sendJson(res, { ok: false, error: 'JSON 不合法' }, 400)
                    }
                    const saved = await saveSettings(undefined, body && typeof body === 'object' ? body : {})
                    if (!saved.ok) return sendJson(res, { ok: false, error: saved.error }, 400)
                    sendJson(res, { ok: true, view: currentView() })
                  } catch (error) {
                    sendJson(res, { ok: false, error: String(error?.message ?? error) }, 500)
                  }
                },
              }),
            'daily-life.route.save',
          )
          ctx.effect(
            () =>
              server.register({
                kind: 'exact',
                path: '/daily-life/plan-delete.json',
                handler: async (req, res) => {
                  try {
                    if (!isLocal(req)) return sendJson(res, { ok: false, error: 'local only' }, 403)
                    const trust = isTrustedWrite(req)
                    if (!trust.ok) return sendJson(res, { ok: false, error: trust.error }, 403)
                    const raw = await readBody(req)
                    let body
                    try {
                      body = JSON.parse(raw || '{}')
                    } catch {
                      return sendJson(res, { ok: false, error: 'JSON 不合法' }, 400)
                    }
                    const result = makeStore(undefined).deletePlan(String(body?.id || ''))
                    if (!result.ok) return sendJson(res, { ok: false, error: result.text }, 404)
                    sendJson(res, { ok: true, view: currentView() })
                  } catch (error) {
                    sendJson(res, { ok: false, error: String(error?.message ?? error) }, 500)
                  }
                },
              }),
            'daily-life.route.plan-delete',
          )
          ctx.effect(
            () =>
              server.register({
                kind: 'exact',
                path: '/daily-life/plans-clear.json',
                handler: async (req, res) => {
                  try {
                    if (!isLocal(req)) return sendJson(res, { ok: false, error: 'local only' }, 403)
                    const trust = isTrustedWrite(req)
                    if (!trust.ok) return sendJson(res, { ok: false, error: trust.error }, 403)
                    const result = makeStore(undefined).clearPlans()
                    sendJson(res, { ok: true, count: result.count, view: currentView() })
                  } catch (error) {
                    sendJson(res, { ok: false, error: String(error?.message ?? error) }, 500)
                  }
                },
              }),
            'daily-life.route.plans-clear',
          )
          log(ctx, 'info', '设置页接口就绪：/daily-life/{settings,save,plan-delete,plans-clear}.json')
        } catch (error) {
          log(ctx, 'warn', `设置页接口挂载失败：${String(error?.message ?? error)}`)
        }
      })
    }
  } catch (error) {
    log(ctx, 'warn', `请求 webServer 依赖失败：${String(error?.message ?? error)}`)
  }

  // tools 服务不一定先就绪，等它
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], (toolCtx) => {
        try {
          const tools = toolCtx?.tools
          if (!tools || typeof tools.register !== 'function') {
            log(ctx, 'warn', 'tools 服务拿到了但没有 register，工具不会出现')
            return
          }
          registerTools(tools)
        } catch (error) {
          log(ctx, 'warn', `工具注册失败：${String(error?.message ?? error)}`)
        }
      })
    }
  } catch (error) {
    log(ctx, 'warn', `请求 tools 依赖失败：${String(error?.message ?? error)}`)
  }

  ctx.effect(() => {
    try {
      runAutoSummaries()
    } catch {
      // 开机补一次没写的
    }
    armAutoSummary()
    void ensurePlanTask().catch(() => {})
    return () => {
      if (autoTimer) clearTimeout(autoTimer)
    }
  }, 'daily-life.auto-summary')

  ctx.effect(() => () => {
    log(ctx, 'info', 'dsh-daily-life 卸载')
  }, 'daily-life.dispose')
}
