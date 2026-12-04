import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createStore, clipSentences, oneSentence } from './lib/store.js'

const now = new Date()
const MONTH = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}`

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-life-test-'))
fs.mkdirSync(path.join(root, '日记'), { recursive: true })
fs.mkdirSync(path.join(root, '账本'), { recursive: true })

// 自己造一份样例，验证不破坏已有格式
fs.writeFileSync(
  path.join(root, '账本', MONTH + '.md'),
  [
    `# 大肥鱼 · ${now.getFullYear()} 年 ${now.getMonth() + 1} 月账本`,
    '',
    '每月一本，月初进 40，花一笔扣一笔，余额写在末尾。',
    '',
    '| 日期 | 收/支 | 金额 | 事由 | 余额 |',
    '| --- | --- | --- | --- | --- |',
    '| 2026-11-29 | 收 | +2.00 | 买 U 盘写评价，商家返的 | 14.33 |',
    '',
    '当前余额：14.33 元，要撑到 2027-01-01。',
    '',
  ].join('\n'),
)
fs.writeFileSync(
  path.join(root, '索引.md'),
  [
    '# 大肥鱼',
    '',
    '一天一个文件，放在「日记」里。',
    '',
    '| 日期 | 条数 |',
    '| --- | --- |',
    '| 2026-11-26 | — |',
    '| 2026-11-29 | 5 |',
    '',
  ].join('\n'),
)
fs.writeFileSync(path.join(root, '日记/2026-11-29.md'), '这天的事记在下面。\n\n## 晚上 · 不错\n\n旧的一天。\n')

const store = createStore({ dir: root, ledgerMode: false })

// 1) 心情 1：只留一句话
const bad = store.record({
  text: '今天很糟。什么都不想干，电脑也卡。晚上还下雨。',
  mood: 1,
  moodNote: '很低落',
  tags: ['测试'],
})
assert.equal(bad.ok, true)
assert.equal(bad.form, '一句话')
assert.ok(bad.written.length <= 41, `一句话太长：${bad.written}`)
assert.equal(bad.written, '今天很糟。')
let file = fs.readFileSync(path.join(root, '日记', bad.day + '.md'), 'utf8')
assert.ok(file.startsWith('这天的事记在下面。'))
assert.ok(file.includes('- '))
assert.ok(!file.includes('## '), '心情 1 不应该有小标题')

// 2) 心情 4：分段
const good = store.record({ text: '写完了插件。测试跑通，索引也刷了。还吃了饭。', mood: 4, section: '晚上', tags: ['插件'] })
assert.equal(good.form, '分段')
file = fs.readFileSync(path.join(root, '日记', good.day + '.md'), 'utf8')
assert.ok(file.includes('## 晚上 · 不错'), file)
assert.ok(file.includes('写完了插件。'))

// 3) 账本关着 → 拒绝
const refused = store.ledgerAdd({ kind: '支', amount: 3.6, reason: '鼠标垫' })
assert.equal(refused.ok, false)
assert.match(refused.text, /账本模式没开/)

// 4) 开账本 → 余额 14.33 - 3.60 = 10.73，再加 2 = 12.73
store.setLedgerMode(true)
const spend = store.ledgerAdd({ kind: '支', amount: 3.6, reason: '买鼠标垫|硬|的' })
assert.equal(spend.ok, true)
assert.equal(spend.balance, 10.73)
const income = store.ledgerAdd({ kind: '收', amount: 2, reason: '签到' })
assert.equal(income.balance, 12.73)
const ledger = fs.readFileSync(path.join(root, '账本', MONTH + '.md'), 'utf8')
assert.ok(ledger.includes('| 支 | -3.60 | 买鼠标垫／硬／的 | 10.73 |'), ledger)
assert.ok(ledger.includes('当前余额：12.73 元，要撑到 2027-01-01。'), ledger)

// 5) 总结
const material = store.summaryMaterial()
assert.ok(material.entries.length >= 2)
assert.equal(material.balance, 12.73)
const sum = store.writeSummary({ text: '今天把插件的骨头搭起来了，账本也还活着。' })
assert.equal(sum.ok, true)
file = fs.readFileSync(path.join(root, '日记', bad.day + '.md'), 'utf8')
assert.ok(file.includes('## 今日总结'))
assert.ok(file.includes('把插件的骨头搭起来'))
assert.equal((file.match(/## 今日总结/g) || []).length, 1)

// 再写一次，应该覆盖而不是多一段
store.writeSummary({ text: '改过的总结。' })
file = fs.readFileSync(path.join(root, '日记', bad.day + '.md'), 'utf8')
assert.equal((file.match(/## 今日总结/g) || []).length, 1)
assert.ok(file.includes('改过的总结。'))
assert.ok(!file.includes('把插件的骨头搭起来'))

// 6) 索引
const index = fs.readFileSync(path.join(root, '索引.md'), 'utf8')
assert.ok(index.includes(`| ${bad.day} | 2 |`), index)
assert.ok(index.includes('| 2026-11-29 | 5 |'), index)
assert.ok(index.includes('| 2026-11-26 | — |'), index)

// 7) 片段裁切
assert.equal(oneSentence('第一句。第二句。', 40), '第一句。')
assert.equal(oneSentence('没有标点的一句话', 40), '没有标点的一句话')
assert.ok(clipSentences('一。二。三。四。五。', 2, 999) === '一。二。')

// 8) 状态
const st = store.status()
assert.equal(st.ledgerMode, true)
assert.equal(st.todayCount, 2)
assert.equal(st.summaryDone, true)

// 9) 自定义目录名、文件名、开头、标题
const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-life-test2-'))
fs.rmSync(root2, { recursive: true, force: true })
const custom = createStore({
  dir: root2,
  diaryDir: '日常',
  ledgerDir: '账',
  indexFile: '目录.md',
  intro: '我是测试。',
  title: '测试',
})
const c1 = custom.record({ text: '自定义目录的一天。', mood: 3 })
assert.equal(c1.ok, true)
const cfile = path.join(root2, '日常', `${c1.day}.md`)
assert.ok(fs.existsSync(cfile), cfile)
assert.ok(fs.readFileSync(cfile, 'utf8').startsWith('我是测试。'))
custom.setLedgerMode(true)
const centry = custom.ledgerAdd({ kind: '支', amount: 1, reason: '测试' })
assert.equal(centry.ok, true)
const cledger = fs.readFileSync(path.join(root2, '账', `${c1.day.slice(0, 4)}.${c1.day.slice(5, 7)}.md`), 'utf8')
assert.ok(cledger.startsWith('# 测试 · '), cledger)
fs.rmSync(root2, { recursive: true, force: true })

// 10) 总结提醒时间可配置
const late = createStore({ dir: root2, summaryAfter: '23:30' })
assert.equal(late.status().summaryAfter, '23:30')
const badTime = createStore({ dir: root2, summaryAfter: '25:99' })
assert.equal(badTime.status().summaryAfter, '21:00')

// 11) 明日计划
const p1 = store.addPlan({ text: '明天把插件文档补完。' })
assert.equal(p1.ok, true)
const p2 = store.addPlan({ text: '明天去楼下走走。' })
assert.equal(p2.ok, true)
const planList = store.listPlans()
assert.equal(planList.length, 2)
assert.equal(planList[0].id, p2.plan.id, '最新的在最上面')
assert.equal(store.deletePlan(p1.plan.id).ok, true)
const p3 = store.addPlan({ text: '明天读两章书。' })
assert.ok(p3.plan.text.includes('被用户拒绝了'), p3.plan.text)
assert.equal(store.listPlans().length, 2)
assert.equal(store.clearPlans().ok, true)
assert.equal(store.listPlans().length, 0)
const p4 = store.addPlan({ text: '重新开始。' })
assert.ok(p4.plan.text.includes('被用户拒绝了'), p4.plan.text)

console.log('ALL OK')
console.log('--- 当天日记 ---')
console.log(fs.readFileSync(path.join(root, '日记', bad.day + '.md'), 'utf8'))
console.log('--- 索引尾部 ---')
console.log(index.split(/\r?\n/).slice(-6).join('\n'))
