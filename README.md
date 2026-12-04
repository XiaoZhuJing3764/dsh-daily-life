# 每日生活 / Daily life log

[![npm version](https://img.shields.io/npm/v/dsh-daily-life.svg)](https://www.npmjs.com/package/dsh-daily-life)
[![npm license](https://img.shields.io/npm/l/dsh-daily-life.svg)](./LICENSE)

一个记录每天生活的插件。日记是主体，账本是可选项。

## 安装

装进 DSH 的 profile：

```bash
dsh plugin add dsh-daily-life
```

或者手动在 `~/.dsh/profiles/<profile>/package.json` 里加：

```json
{
  "dependencies": { "dsh-daily-life": "^1.3.1" },
  "dsh": { "profile": { "bundles": ["dsh-daily-life"] } }
}
```

然后重载 DSH。插件自带 `cordis.patch.yml`，会自动挂进插件树，设置页在「设置 → 每日生活」。

要求 Node.js >= 22。

## 它做什么

- **日记**：`日记/YYYY-MM-DD.md`，一天一篇；同一天再记就往后追加。
- **心情定体量**：心情 1~5 决定这一笔能写多少。1、2 只准一句话，3 一段，4、5 可以多段。这条规矩写在代码里，不靠模型自觉。
- **账本模式**：默认关闭。用户说「开账本」才记收支，写进 `账本/YYYY.MM.md`，自动维护余额。**收入只记用户明确说出口的钱**，其他来源不算。
- **每日总结**：到点（默认 21:00）插件自己把当天记的内容整理成 `## 今日总结` 写进日记，不用聊天触发；顺手刷新 `索引.md`。时间可以在设置页改。
- **明日计划**：可选。开着时，插件会在「每天几点」那个时间挂一个 DSH 定时任务，到点起一个会话，先确认今日总结，再写明天的计划；设置页里倒序显示所有计划，能单条删、能一键清。删掉的计划会写进下一条：「…被用户拒绝了」。保存后设置页会显示任务建没建上、每天几点；关掉开关会把这个定时任务一起删掉。

## 目录

默认长这样，目录、子文件夹名、索引文件名都能在设置页改：

```
<根目录>/
  日记/2026-11-29.md
  账本/2026.11.md
  索引.md
  .daily-life/state.json      # 账本模式、总结写过哪些天
  .daily-life/entries.jsonl   # 每笔记录的小账，索引计数用
```

## 工具

| 工具 | 干什么 |
| --- | --- |
| `life_record` | 记一笔当天生活：`text` + `mood`(1~5) + 可选 `moodNote` / `section` / `tags` |
| `life_ledger` | 记一笔收支：`kind`(收/支) + `amount` + `reason`；账本模式关着会拒绝 |
| `life_summary` | 不给 `text` 取当天素材；给了就写 `## 今日总结` |
| `life_plan` | 不给 `text` 取写计划的材料（今天总结 + 已有计划 + 被拒绝的记录）；给了就新增一条明日计划 |
| `life_settings` | 看 / 改根目录、子文件夹名、索引文件名、开头那句、账本标题、账本开关、明日计划开关 |
| `life_status` | 目录、账本模式、今天几笔、余额、计划开关、最近 7 天 |
| `life_read` | 翻日记，读某一天或最近几篇 |

## 设置页

打开 DSH 的「设置 → 每日生活」，可以直接填根目录、日记文件夹、账本文件夹、索引文件名、开头那句、账本标题，勾「开账本模式」「写总结后生成明日计划」，点「保存」就生效；「恢复默认」清掉自定义。页面和 `life_settings` 写的是同一份设置（`~/.dsh/daily-life.json`）。计划列表就在这页下方，最新的在最上面。

## 心情档位

| 心情 | 标签 | 体量 |
| --- | --- | --- |
| 1 | 很低 | 只记一句话（≤40 字） |
| 2 | 有点低 | 只记一句话（≤60 字） |
| 3 | 一般 | 最多 220 字 |
| 4 | 不错 | 最多 500 字 |
| 5 | 很好 | 最多 900 字 |

## 配置

`cordis.patch.yml` 里是默认值：

- `summaryAfter`：每天几点自动写今日总结，`HH:MM`，默认 `21:00`
- `dir`：根目录（默认留空 = 当前工作区里的 `每日生活`，不存在会自动建）
- `diaryDir` / `ledgerDir` / `indexFile`：子文件夹和索引文件名（默认 `日记` / `账本` / `索引.md`）
- `intro`：新日记开头那句话
- `title`：账本标题里的名字
- `ledgerMode`：账本模式的默认值
- `planMode`：明日计划的默认值（默认 `false`，可以在设置页勾）

运行时用 `life_settings` 改（比如「日记放到 D 盘，文件夹叫日常」），改动记在 `~/.dsh/daily-life.json`，换目录时 `.daily-life/` 的状态会一起搬过去；`life_settings reset=true` 回到默认。

## 边界

- 只写 `dir` 下面：日记文件夹、账本文件夹、索引文件、`.daily-life/`。目录换成哪就只碰哪。
- 不删任何已有内容；追加、覆盖 `## 今日总结`、刷新索引表的行。
- 不联网，不调模型。总结的正文由调用它的模型写；插件自己不带定时任务。
