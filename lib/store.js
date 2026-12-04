/**
 * dsh-daily-life · 落盘层
 *
 * 只管文件和格式，不碰 DSH。这样能在 node 里直接跑测试。
 *
 * 目录：
 *   日记/YYYY-MM-DD.md     一天一篇，同一天追加
 *   账本/YYYY.MM.md        一个月一本，表格 + 末尾余额
 *   索引.md                日期 / 条数 表
 *   .daily-life/           state.json + entries.jsonl（插件自己的账）
 */

import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/** 心情 → 能写多少。1、2 是「不好」，只准一句话。 */
export const MOOD_RULES = {
  1: { label: '很低', chars: 40, sentences: 1, section: false },
  2: { label: '有点低', chars: 60, sentences: 1, section: false },
  3: { label: '一般', chars: 220, sentences: 4, section: true },
  4: { label: '不错', chars: 500, sentences: 8, section: true },
  5: { label: '很好', chars: 900, sentences: 14, section: true },
}

const DEFAULT_INTRO = '这天的事记在下面。'

const DAY_PARTS = [
  [0, 5, '凌晨'],
  [5, 9, '早上'],
  [9, 11, '上午'],
  [11, 13, '中午'],
  [13, 17, '下午'],
  [17, 19, '傍晚'],
  [19, 24, '晚上'],
]

function pad(n) {
  return String(n).padStart(2, '0')
}

export function stampOf(date = new Date()) {
  return {
    day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
    at: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    hour: date.getHours(),
    minute: date.getMinutes(),
  }
}

export function dayParts(hour) {
  for (const [from, to, name] of DAY_PARTS) if (hour >= from && hour < to) return name
  return '晚上'
}

function safeRead(file, fallback = '') {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(safeRead(file, 'null')) ?? fallback
  } catch {
    return fallback
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

/** 原子写：先 .tmp 再 rename，断电不留半截。 */
export function atomicWrite(file, text) {
  ensureDir(path.dirname(file))
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, file)
}

function readJsonl(file) {
  const raw = safeRead(file)
  if (!raw) return []
  const rows = []
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t) continue
    try {
      rows.push(JSON.parse(t))
    } catch {
      // 坏行跳过
    }
  }
  return rows
}

/** 把正文压到「最多 n 句、最多 chars 字」。中文句号、问号、叹号、省略号都算断句。 */
export function clipSentences(text, sentences, chars) {
  let s = String(text ?? '').replace(/\r\n/g, '\n').trim()
  if (!s) return ''
  s = s.replace(/[ \t]+/g, ' ')
  const parts = s.match(/[^。！？!?…\n]+[。！？!?…]*/g) ?? [s]
  let out = parts.slice(0, Math.max(1, sentences)).join('').trim()
  if (out.length > chars) {
    out = out.slice(0, chars).replace(/[，,、；;：: \n]+$/, '')
    out += '…'
  }
  return out
}

/** 一句话：去掉换行，取第一句。 */
export function oneSentence(text, chars = 60) {
  const flat = String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .trim()
  return clipSentences(flat, 1, chars)
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '／')
    .trim()
}

function money(n) {
  return Number(n).toFixed(2)
}

// ---------------------------------------------------------------------------

function cleanName(value, fallback) {
  const s = String(value ?? '').trim()
  if (!s || s === '.' || s === '..' || /[\\/]/.test(s) || /^[.]/.test(s)) return fallback
  return s
}

export function createStore(options) {
  const dir = path.resolve(String(options?.dir || path.join(process.cwd(), '每日生活')))
  const ledgerDefault = Boolean(options?.ledgerMode)
  const intro = String(options?.intro ?? '').trim() || DEFAULT_INTRO
  const title = String(options?.title ?? '').trim() || '大肥鱼'
  const summaryAfter = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(options?.summaryAfter ?? '')) ? String(options.summaryAfter) : '21:00'
  const afterMinutes = Number(summaryAfter.slice(0, 2)) * 60 + Number(summaryAfter.slice(3))
  const names = {
    diary: cleanName(options?.diaryDir, '日记'),
    ledger: cleanName(options?.ledgerDir, '账本'),
    index: cleanName(options?.indexFile, '索引.md'),
  }

  const diaryDir = path.join(dir, names.diary)
  const ledgerDir = path.join(dir, names.ledger)
  const indexFile = path.join(dir, names.index)
  const stateDir = path.join(dir, '.daily-life')
  const stateFile = path.join(stateDir, 'state.json')
  const entriesFile = path.join(stateDir, 'entries.jsonl')

  function state() {
    return readJson(stateFile, {})
  }

  function saveState(patch) {
    const next = { ...state(), ...patch }
    atomicWrite(stateFile, JSON.stringify(next, null, 2) + '\n')
    return next
  }

  function ledgerMode() {
    const s = state()
    if (typeof s.ledgerMode === 'boolean') return { on: s.ledgerMode, source: '设置' }
    return { on: ledgerDefault, source: '插件配置' }
  }

  function setLedgerMode(on) {
    saveState({ ledgerMode: Boolean(on), ledgerChangedAt: stampOf().at })
    return ledgerMode()
  }

  // ---- 日记 ---------------------------------------------------------------

  function diaryFile(day) {
    return path.join(diaryDir, `${day}.md`)
  }

  function readDay(day) {
    if (!DAY_RE.test(String(day))) return null
    const file = diaryFile(day)
    if (!fs.existsSync(file)) return null
    return safeRead(file)
  }

  function entries(day) {
    return readJsonl(entriesFile).filter((row) => row?.day === day)
  }

  function record({ text, mood, moodNote, section, tags, now = new Date() }) {
    const body = String(text ?? '').trim()
    if (body.length < 2) return { ok: false, reason: '空的，没写。' }

    const m = Math.max(1, Math.min(5, Math.round(Number(mood) || 3)))
    const rule = MOOD_RULES[m]
    const s = stampOf(now)
    const title = String(section || '').trim() || dayParts(s.hour)
    const note = String(moodNote || '').trim()

    let written
    let form
    if (!rule.section) {
      // 心情不好：只留一句话，一行。
      written = oneSentence(body, rule.chars)
      form = '一句话'
    } else {
      written = clipSentences(body, rule.sentences, rule.chars)
      form = '分段'
    }
    if (!written) return { ok: false, reason: '压完是空的，没写。' }

    const file = diaryFile(s.day)
    const exists = fs.existsSync(file)
    const block = rule.section
      ? `## ${title} · ${note || rule.label}\n\n${written}\n`
      : `- ${s.time} · ${note || rule.label}：${written}\n`

    if (exists) {
      const prev = safeRead(file)
      const glue = prev.endsWith('\n\n') ? '' : prev.endsWith('\n') ? '\n' : '\n\n'
      fs.appendFileSync(file, glue + block + '\n', 'utf8')
    } else {
      atomicWrite(file, `${intro}\n\n${block}\n`)
    }

    const row = {
      day: s.day,
      at: s.at,
      time: s.time,
      mood: m,
      moodLabel: note || rule.label,
      form,
      chars: written.length,
      section: rule.section ? title : '',
      tags: Array.isArray(tags) ? tags.map(String) : [],
    }
    ensureDir(stateDir)
    fs.appendFileSync(entriesFile, JSON.stringify(row) + '\n', 'utf8')
    updateIndex([s.day])

    const summaryDone = Boolean(state().summaryDays?.[s.day])
    const tail =
      s.hour * 60 + s.minute >= afterMinutes && !summaryDone && rule.section
        ? `\n（${s.time} 了，今天的总结还没写：life_summary）`
        : ''

    return {
      ok: true,
      day: s.day,
      file,
      mood: m,
      form,
      written,
      chars: written.length,
      compressed: written.length < body.length,
      text: `记好了（心情 ${m} ${note || rule.label}，${form === '一句话' ? '只留一句' : `最多 ${rule.chars} 字`}）：${file}${tail}\n${written}`,
    }
  }

  function countEntries(day) {
    const fromLog = entries(day).filter((r) => r?.kind !== 'ledger').length
    if (fromLog > 0) return fromLog
    const content = readDay(day)
    if (!content) return 0
    return content
      .split(/\r?\n/)
      .filter((line) => /^## /.test(line) && !line.startsWith('## 今日总结')).length
  }

  // ---- 账本 ---------------------------------------------------------------

  function monthOf(day) {
    const [y, m] = String(day).split('-')
    return { file: path.join(ledgerDir, `${y}.${m}.md`), year: Number(y), month: Number(m) }
  }

  function readBalance(day) {
    const { file } = monthOf(day)
    if (!fs.existsSync(file)) return { balance: 0, exists: false, file }
    const lines = safeRead(file).split(/\r?\n/)
    let balance = 0
    for (const line of lines) {
      if (!/^\|\s*\d{4}-\d{2}-\d{2}\s*\|/.test(line)) continue
      const cells = line.split('|').map((x) => x.trim())
      const last = cells[cells.length - 2]
      const n = Number(last)
      if (Number.isFinite(n)) balance = n
    }
    const line = lines.find((l) => l.includes('当前余额'))
    if (line) {
      const match = line.match(/当前余额：\s*(-?\d+(?:\.\d+)?)\s*元/)
      if (match) balance = Number(match[1])
    }
    return { balance, exists: true, file }
  }

  function ledgerAdd({ kind, amount, reason, day, now = new Date() }) {
    const mode = ledgerMode()
    if (!mode.on) {
      return {
        ok: false,
        reason: '账本模式没开',
        text: '账本模式没开，这笔没记。想开就说一声（life_settings ledgerMode=true）。',
      }
    }
    const s = stampOf(now)
    const d = DAY_RE.test(String(day || '')) ? String(day) : s.day
    const value = Math.abs(Number(amount))
    if (!Number.isFinite(value) || value <= 0) return { ok: false, text: `金额不对：${amount}` }
    const k = /收|income|in|\+/.test(String(kind)) ? '收' : '支'
    const why = escapeCell(reason)
    if (!why) return { ok: false, text: '没写事由。' }

    const { file, year, month } = monthOf(d)
    ensureDir(ledgerDir)

    let lines
    if (!fs.existsSync(file)) {
      lines = [
        `# ${title} · ${year} 年 ${month} 月账本`,
        '',
        '每月一本，月初进 40，花一笔扣一笔，余额写在末尾。',
        '',
        '| 日期 | 收/支 | 金额 | 事由 | 余额 |',
        '| --- | --- | --- | --- | --- |',
      ]
    } else {
      lines = safeRead(file).split(/\r?\n/)
      while (lines.length && lines[lines.length - 1] === '') lines.pop()
    }

    const { balance: before } = readBalance(d)
    const delta = k === '收' ? value : -value
    const after = Math.round((before + delta) * 100) / 100
    const signed = k === '收' ? `+${money(value)}` : `-${money(value)}`
    const row = `| ${d} | ${k} | ${signed} | ${why} | ${money(after)} |`

    // 插在最后一行表格后面；余额行往后挪。
    let insertAt = lines.length
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      if (/^\|\s*\d{4}-\d{2}-\d{2}\s*\|/.test(lines[i])) {
        insertAt = i + 1
        break
      }
    }
    // 新表：插在分隔行后
    if (insertAt === lines.length) {
      const sep = lines.findIndex((l) => /^\|\s*---/.test(l))
      if (sep >= 0) insertAt = sep + 1
    }
    lines.splice(insertAt, 0, row)

    const balIdx = lines.findIndex((l) => l.includes('当前余额'))
    const nextBalance = `当前余额：${money(after)} 元`
    if (balIdx >= 0) {
      const tail = (lines[balIdx].match(/元(.*)$/)?.[1] ?? '，要撑到下个月 1 号。').trim()
      lines[balIdx] = `${nextBalance}${tail.startsWith('，') || tail.startsWith('。') ? '' : '，'}${tail}`
    } else {
      lines.push('', `${nextBalance}，要撑到下个月 1 号。`)
    }

    atomicWrite(file, lines.join('\n') + '\n')
    ensureDir(stateDir)
    fs.appendFileSync(
      entriesFile,
      JSON.stringify({ day: d, at: s.at, kind: 'ledger', ledgerKind: k, amount: value, reason: why, balance: after }) + '\n',
      'utf8',
    )

    return {
      ok: true,
      file,
      balance: after,
      text: `记上了：${k} ${signed} · ${why}\n余额 ${money(before)} → ${money(after)} 元\n${file}`,
    }
  }

  // ---- 总结 ---------------------------------------------------------------

  function summaryMaterial(day, now = new Date()) {
    const d = DAY_RE.test(String(day || '')) ? String(day) : stampOf(now).day
    const content = readDay(d)
    const rows = entries(d)
    const diaryRows = rows.filter((r) => r.kind !== 'ledger')
    const ledgerRows = rows.filter((r) => r.kind === 'ledger')
    const { balance, exists } = readBalance(d)
    return {
      day: d,
      exists: Boolean(content),
      entries: diaryRows,
      ledger: ledgerRows,
      balance: exists ? balance : null,
      content: content || '',
      count: countEntries(d),
      summaryDone: Boolean(state().summaryDays?.[d]),
    }
  }

  function writeSummary({ day, text, now = new Date() }) {
    const body = String(text ?? '').trim()
    if (body.length < 2) return { ok: false, text: '总结是空的，没写。' }
    const s = stampOf(now)
    const d = DAY_RE.test(String(day || '')) ? String(day) : s.day
    const file = diaryFile(d)
    const exists = fs.existsSync(file)
    const base = exists ? safeRead(file) : `${intro}\n`

    const lines = base.split(/\r?\n/)
    const start = lines.findIndex((l) => l.trim().startsWith('## 今日总结'))
    const block = ['## 今日总结', '', body, '']
    if (start >= 0) {
      let end = start + 1
      while (end < lines.length && !/^## /.test(lines[end])) end += 1
      lines.splice(start, end - start, ...block)
    } else {
      while (lines.length && lines[lines.length - 1] === '') lines.pop()
      lines.push('', ...block)
    }
    atomicWrite(file, lines.join('\n').replace(/\n{3,}$/, '\n\n'))
    saveState({ summaryDays: { ...(state().summaryDays || {}), [d]: s.at } })
    updateIndex([d])
    return { ok: true, file, day: d, chars: body.length, text: `总结写好了：${file}` }
  }

  // ---- 索引 ---------------------------------------------------------------

  function allDays() {
    if (!fs.existsSync(diaryDir)) return []
    return fs
      .readdirSync(diaryDir)
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n))
      .map((n) => n.slice(0, 10))
      .sort()
  }

  /**
   * 只刷新传进来的那几天，别的行原样留着。
   * 老日子的「条数」是当年流水算出来的，不能拿小标题数去重算，会改坏历史。
   */
  function updateIndex(days = []) {
    if (!fs.existsSync(indexFile)) return { ok: false, text: '没有 索引.md，跳过了' }

    const lines = safeRead(indexFile).split(/\r?\n/)
    const header = lines.findIndex((l) => /^\|\s*日期\s*\|\s*条数\s*\|/.test(l))
    if (header < 0) return { ok: false, text: '索引里没有「日期 / 条数」表，跳过了' }

    let start = header + 2
    if (!/^\|\s*-{3,}/.test(lines[header + 1] || '')) start = header + 1
    let end = start
    while (end < lines.length && lines[end].trim().startsWith('|')) end += 1

    const counts = new Map()
    for (let i = start; i < end; i += 1) {
      const m = lines[i].match(/^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*(.*?)\s*\|$/)
      if (m) counts.set(m[1], m[2])
    }

    const touched = new Set(days.filter((d) => DAY_RE.test(String(d))))
    for (const d of allDays()) if (!counts.has(d)) touched.add(d)
    for (const d of touched) {
      const n = countEntries(d)
      counts.set(d, n > 0 ? String(n) : '—')
    }

    const rows = [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([d, n]) => `| ${d} | ${n} |`)
    lines.splice(start, end - start, ...rows)

    for (let i = 0; i < lines.length; i += 1) {
      if (/共\s*\d+\s*天/.test(lines[i])) {
        lines[i] = lines[i].replace(/共\s*\d+\s*天/, `共 ${allDays().length} 天`)
        break
      }
    }

    atomicWrite(indexFile, `${lines.join('\n').replace(/\s+$/, '')}\n`)
    return { ok: true, days: counts.size }
  }

  // ---- 定时任务凭据 -------------------------------------------------------

  function planTaskFile() {
    return path.join(dir, '.daily-life', 'plan-task.json')
  }

  function readPlanTask() {
    const raw = readJson(planTaskFile(), null)
    return raw && typeof raw === 'object' ? raw : null
  }

  function savePlanTask(task) {
    fs.mkdirSync(path.dirname(planTaskFile()), { recursive: true })
    atomicWrite(planTaskFile(), `${JSON.stringify(task, null, 2)}\n`)
  }

  function clearPlanTask() {
    try {
      fs.rmSync(planTaskFile(), { force: true })
    } catch {
      // 删不掉就算了，下次覆盖
    }
  }

  // ---- 明日计划 -----------------------------------------------------------

  function plansFile() {
    return path.join(dir, '.daily-life', 'plans.json')
  }

  function readPlans() {
    const raw = readJson(plansFile(), null)
    const items = Array.isArray(raw?.items) ? raw.items : []
    const rejected = Array.isArray(raw?.rejected) ? raw.rejected : []
    return { items, rejected }
  }

  function savePlans(data) {
    fs.mkdirSync(path.dirname(plansFile()), { recursive: true })
    const body = {
      version: 1,
      items: data.items.slice(0, 500),
      rejected: data.rejected.slice(-100),
    }
    atomicWrite(plansFile(), `${JSON.stringify(body, null, 2)}\n`)
  }

  function nextDayOf(day) {
    const [y, m, d] = day.split('-').map(Number)
    const next = new Date(y, m - 1, d + 1, 12, 0, 0, 0)
    return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`
  }

  function listPlans() {
    return readPlans().items
  }

  function addPlan({ text, day, now = new Date() }) {
    const body = String(text ?? '').trim()
    if (body.length < 2) return { ok: false, text: '计划是空的，没写。' }
    const data = readPlans()
    const notes = data.rejected.slice()
    let finalText = body
    if (notes.length) {
      finalText += `\n\n${notes.map((n) => `（「${String(n.text).replace(/\s+/g, ' ').slice(0, 60)}」被用户拒绝了）`).join('\n')}`
      data.rejected = []
    }
    const s = stampOf(now)
    const item = {
      id: randomUUID(),
      day: DAY_RE.test(String(day || '')) ? String(day) : nextDayOf(s.day),
      createdAt: s.at,
      text: finalText,
      status: 'active',
    }
    data.items.unshift(item)
    savePlans(data)
    return { ok: true, plan: item, rejected: notes.map((n) => n.text) }
  }

  function deletePlan(id) {
    const data = readPlans()
    const at = data.items.findIndex((p) => p.id === id)
    if (at < 0) return { ok: false, text: '没找到这条计划。' }
    const [item] = data.items.splice(at, 1)
    data.rejected.push({ id: item.id, text: item.text, day: item.day, rejectedAt: stampOf().at })
    savePlans(data)
    return { ok: true, removed: item }
  }

  function clearPlans() {
    const data = readPlans()
    const at = stampOf().at
    for (const item of data.items) {
      data.rejected.push({ id: item.id, text: item.text, day: item.day, rejectedAt: at })
    }
    const count = data.items.length
    data.items = []
    savePlans(data)
    return { ok: true, count }
  }

  function planMaterial(day, now = new Date()) {
    const d = DAY_RE.test(String(day || '')) ? String(day) : stampOf(now).day
    const m = summaryMaterial(d, now)
    const { rejected } = readPlans()
    return {
      day: d,
      tomorrow: nextDayOf(d),
      summary: m.summaryDone ? String(m.content).split('## 今日总结').pop().trim() : '',
      content: m.content,
      count: m.count,
      rejected,
      plans: listPlans(),
    }
  }

  // ---- 状态 ---------------------------------------------------------------

  function status(now = new Date()) {
    const s = stampOf(now)
    const mode = ledgerMode()
    const today = countEntries(s.day)
    const { balance, exists } = readBalance(s.day)
    const last = allDays().slice(-7)
    return {
      dir,
      names,
      intro,
      title,
      summaryAfter,
      day: s.day,
      ledgerMode: mode.on,
      ledgerSource: mode.source,
      todayCount: today,
      ledgerFile: exists ? monthOf(s.day).file : null,
      balance: exists ? balance : null,
      summaryDone: Boolean(state().summaryDays?.[s.day]),
      recent: last.map((d) => ({ day: d, count: countEntries(d) })),
    }
  }

  return {
    dir,
    names,
    intro,
    title,
    summaryAfter,
    diaryDir,
    ledgerDir,
    stateFile,
    ledgerMode,
    setLedgerMode,
    record,
    readDay,
    entries,
    countEntries,
    ledgerAdd,
    readBalance,
    summaryMaterial,
    writeSummary,
    listPlans,
    addPlan,
    deletePlan,
    clearPlans,
    planMaterial,
    readPlanTask,
    savePlanTask,
    clearPlanTask,
    updateIndex,
    status,
  }
}
