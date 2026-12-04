/**
 * client.js —— 设置页「每日生活」
 *
 * 一张表：根目录、日记文件夹、账本文件夹、索引文件名、开头那句、账本标题、账本开关。
 * 数据走宿主自己注册的 /daily-life/settings.json 和 /daily-life/save.json，
 * 不另起服务、不联网。
 */

window.__ModuleLoader__.load({
  id: 'dsh-daily-life',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback } = React

    const LINE = 'var(--dsw-alias-border-subtle, rgba(128,128,128,0.28))'
    const TEXT = 'var(--dsw-alias-text-primary, currentColor)'
    const MUTED = 'var(--dsw-alias-text-secondary, rgba(128,128,128,0.9))'
    const CARD = 'var(--dsw-alias-surface-subtle, rgba(128,128,128,0.06))'
    const ACCENT = 'var(--dsw-alias-accent-primary, #4b8bf5)'

    async function getJson(path) {
      const response = await fetch(path, { headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    async function postJson(path, body, token) {
      const headers = { 'content-type': 'application/json' }
      if (typeof token === 'string' && token !== '') headers['x-daily-life-token'] = token
      const response = await fetch(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
      return response.json()
    }

    const inputStyle = {
      width: '100%',
      boxSizing: 'border-box',
      padding: '7px 9px',
      borderRadius: 7,
      border: `1px solid ${LINE}`,
      background: 'var(--dsw-alias-surface-base, transparent)',
      color: TEXT,
      fontSize: 13,
      fontFamily: 'inherit',
    }

    function Field({ label, hint, children }) {
      return h(
        'label',
        { style: { display: 'grid', gap: 5, minWidth: 0 } },
        h('span', { style: { fontSize: 13, color: TEXT, fontWeight: 600 } }, label),
        children,
        hint ? h('span', { style: { fontSize: 12, color: MUTED } }, hint) : null,
      )
    }

    function DailyLifeSection() {
      const [view, setView] = useState(null)
      const [form, setForm] = useState(null)
      const [error, setError] = useState('')
      const [message, setMessage] = useState('')
      const [busy, setBusy] = useState(false)

      const applyView = useCallback((next) => {
        setView(next)
        setForm({
          dir: next.dirConfigured ? next.dir : '',
          diaryDir: next.diaryDir,
          ledgerDir: next.ledgerDir,
          indexFile: next.indexFile,
          intro: next.intro,
          title: next.title,
          summaryAfter: next.summaryAfter || '21:00',
          ledgerMode: Boolean(next.ledgerMode),
          planMode: Boolean(next.planMode),
        })
      }, [])

      useEffect(() => {
        let alive = true
        getJson('/daily-life/settings.json')
          .then((data) => {
            if (!alive) return
            if (!data || data.ok !== true || !data.view) throw new Error((data && data.error) || '读不到设置')
            applyView(data.view)
          })
          .catch((err) => {
            if (alive) setError(String((err && err.message) || err))
          })
        return () => {
          alive = false
        }
      }, [applyView])

      const setField = (key, value) => {
        setMessage('')
        setError('')
        setForm((prev) => (prev ? { ...prev, [key]: value } : prev))
      }

      const save = async (body) => {
        setBusy(true)
        setError('')
        setMessage('')
        try {
          const data = await postJson('/daily-life/save.json', body, view && view.token)
          if (!data || data.ok !== true) throw new Error((data && data.error) || '保存失败')
          applyView(data.view)
          const task = data.view && data.view.planTask
          const suffix = task && task.state === 'ok'
            ? `；定时任务已建好：每天 ${task.timing} 起一个会话写计划`
            : task && task.state === 'error'
              ? `；但定时任务没挂上：${task.reason}`
              : ''
          setMessage(`保存好了，现在就生效${suffix}`)
        } catch (err) {
          setError(String((err && err.message) || err))
        } finally {
          setBusy(false)
        }
      }

      const deletePlan = async (id) => {
        if (!window.confirm('删掉这条计划？下一条计划里会写一句「这条被用户拒绝了」。')) return
        setBusy(true)
        setError('')
        setMessage('')
        try {
          const data = await postJson('/daily-life/plan-delete.json', { id }, view && view.token)
          if (!data || data.ok !== true) throw new Error((data && data.error) || '删不掉')
          applyView(data.view)
          setMessage('删掉了')
        } catch (err) {
          setError(String((err && err.message) || err))
        } finally {
          setBusy(false)
        }
      }

      const clearPlans = async () => {
        if (!window.confirm('清空所有计划？清掉的会记进下一条计划。')) return
        setBusy(true)
        setError('')
        setMessage('')
        try {
          const data = await postJson('/daily-life/plans-clear.json', {}, view && view.token)
          if (!data || data.ok !== true) throw new Error((data && data.error) || '清不掉')
          applyView(data.view)
          setMessage('清空了')
        } catch (err) {
          setError(String((err && err.message) || err))
        } finally {
          setBusy(false)
        }
      }

      if (error && !form) {
        return h(
          'div',
          { style: { padding: '18px 20px', maxWidth: 760, color: TEXT } },
          h('div', { style: { fontSize: 14, fontWeight: 700, marginBottom: 8 } }, '每日生活'),
          h('div', { style: { fontSize: 13, color: MUTED } }, `设置页没打开：${error}`),
        )
      }

      if (!form || !view) {
        return h(
          'div',
          { style: { padding: '18px 20px', maxWidth: 760, color: MUTED, fontSize: 13 } },
          '正在读每日生活的设置……',
        )
      }

      const today = view.today || {}
      const custom = Array.isArray(view.custom) ? view.custom : []
      const plans = Array.isArray(view.plans) ? view.plans : []

      return h(
        'div',
        { style: { padding: '18px 20px 28px', maxWidth: 760, color: TEXT } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 4 } },
          h('div', { style: { fontSize: 15, fontWeight: 700 } }, '每日生活'),
          h(
            'div',
            { style: { fontSize: 12, color: MUTED } },
            `${today.day || ''} · 记了 ${today.count || 0} 笔 · 总结${today.summaryDone ? '已写' : '还没写'}` +
              (today.balance == null ? '' : ` · 余额 ${Number(today.balance).toFixed(2)} 元`),
          ),
        ),
        h(
          'div',
          { style: { fontSize: 12, color: MUTED, marginBottom: 16, lineHeight: 1.8 } },
          '改完点保存，插件下次落盘就用新目录。根目录留空就是当前工作区里的「每日生活」，第一次记的时候会自动建出来。',
        ),

        h(
          'div',
          { style: { display: 'grid', gap: 14 } },
          h(Field, { label: '根目录', hint: '留空就用当前工作区里的「每日生活」；也可以填绝对路径' }, h('input', {
            style: inputStyle,
            value: form.dir,
            placeholder: view.dir || '当前工作区/每日生活（第一次记录时自动创建）',
            spellCheck: false,
            onChange: (event) => setField('dir', event.target.value),
          })),
          h(
            'div',
            { style: { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' } },
            h(Field, { label: '日记文件夹' }, h('input', {
              style: inputStyle,
              value: form.diaryDir,
              onChange: (event) => setField('diaryDir', event.target.value),
            })),
            h(Field, { label: '账本文件夹' }, h('input', {
              style: inputStyle,
              value: form.ledgerDir,
              onChange: (event) => setField('ledgerDir', event.target.value),
            })),
            h(Field, { label: '索引文件名' }, h('input', {
              style: inputStyle,
              value: form.indexFile,
              onChange: (event) => setField('indexFile', event.target.value),
            })),
          ),
          h(Field, { label: '日记开头那句', hint: '新日记文件的第一行，留空就用默认那句' }, h('textarea', {
            style: { ...inputStyle, minHeight: 54, resize: 'vertical' },
            value: form.intro,
            onChange: (event) => setField('intro', event.target.value),
          })),
          h(Field, { label: '账本标题里的名字' }, h('input', {
            style: inputStyle,
            value: form.title,
            onChange: (event) => setField('title', event.target.value),
          })),
          h(
            Field,
            { label: '每天几点自动写总结', hint: '到点后插件会把当天记的内容整理成一段总结写进日记，不用再聊天触发' },
            h('input', {
              type: 'time',
              style: { ...inputStyle, maxWidth: 160 },
              value: form.summaryAfter,
              onChange: (event) => setField('summaryAfter', event.target.value),
            }),
          ),
          h(
            'label',
            { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: TEXT } },
            h('input', {
              type: 'checkbox',
              checked: Boolean(form.ledgerMode),
              onChange: (event) => setField('ledgerMode', event.target.checked),
            }),
            '开账本模式（记收支、自动算余额）',
          ),
          h(
            'div',
            { style: { marginTop: 6, fontSize: 12, color: MUTED, lineHeight: 1.6 } },
            '收入只记用户明确说出口的钱，其他来源不算。',
          ),
        ),

        h(
          'div',
          { style: { marginTop: 18, borderTop: `1px solid ${LINE}`, paddingTop: 14 } },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
            h('div', { style: { fontSize: 13, fontWeight: 700 } }, `明日计划（${plans.length}）`),
            h(
              'button',
              {
                type: 'button',
                disabled: busy || !plans.length,
                onClick: clearPlans,
                style: {
                  padding: '4px 10px',
                  borderRadius: 6,
                  border: `1px solid ${LINE}`,
                  background: 'transparent',
                  color: TEXT,
                  fontSize: 12,
                  cursor: busy || !plans.length ? 'default' : 'pointer',
                  opacity: busy || !plans.length ? 0.5 : 1,
                },
              },
              '清除全部',
            ),
          ),
          h(
            'label',
            { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: TEXT, marginTop: 10 } },
            h('input', {
              type: 'checkbox',
              checked: Boolean(form.planMode),
              onChange: (event) => setField('planMode', event.target.checked),
            }),
            '写总结后生成明日计划',
          ),
          h(
            'div',
            { style: { marginTop: 4, fontSize: 12, color: MUTED, lineHeight: 1.6 } },
            '开着时，保存后会自动在 DSH 里建一个每日定时任务，到点起一个会话，先确认今日总结、再写明天的计划；关掉开关会把这个任务删掉。删掉的计划会写进下一条：「…被用户拒绝了」。',
          ),
          h(
            'div',
            { style: { marginTop: 6, fontSize: 12, color: MUTED, lineHeight: 1.6 } },
            (() => {
              const task = view.planTask || {}
              if (task.state === 'ok') return `定时任务：已建好，每天 ${task.timing} 自动写计划`
              if (task.state === 'error') return `定时任务：没挂上（${task.reason}）`
              if (task.state === 'off') return '定时任务：关着，不用任务'
              return '定时任务：还没检查'
            })(),
          ),
          h(
            'div',
            { style: { marginTop: 10, display: 'grid', gap: 8 } },
            plans.length
              ? plans.map((p) =>
                  h(
                    'div',
                    {
                      key: p.id,
                      style: {
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: CARD,
                        border: `1px solid ${LINE}`,
                      },
                    },
                    h(
                      'div',
                      { style: { flex: 1, minWidth: 0 } },
                      h('div', { style: { fontSize: 11, color: MUTED, marginBottom: 2 } }, p.day),
                      h('div', { style: { fontSize: 13, color: TEXT, whiteSpace: 'pre-wrap', lineHeight: 1.6 } }, p.text),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        disabled: busy,
                        onClick: () => deletePlan(p.id),
                        style: {
                          padding: '3px 8px',
                          borderRadius: 6,
                          border: `1px solid ${LINE}`,
                          background: 'transparent',
                          color: MUTED,
                          fontSize: 12,
                          cursor: busy ? 'default' : 'pointer',
                        },
                      },
                      '删掉',
                    ),
                  ),
                )
              : h('div', { style: { fontSize: 12, color: MUTED } }, '还没有计划。'),
          ),
        ),

        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 18 } },
          h(
            'button',
            {
              type: 'button',
              disabled: busy,
              onClick: () => save(form),
              style: {
                padding: '7px 14px',
                borderRadius: 7,
                border: `1px solid ${ACCENT}`,
                background: ACCENT,
                color: '#fff',
                fontSize: 13,
                cursor: busy ? 'default' : 'pointer',
                opacity: busy ? 0.6 : 1,
              },
            },
            busy ? '保存中……' : '保存',
          ),
          h(
            'button',
            {
              type: 'button',
              disabled: busy,
              onClick: () => {
                if (window.confirm('恢复默认设置？日记和账本文件不会被删。')) save({ reset: true })
              },
              style: {
                padding: '7px 14px',
                borderRadius: 7,
                border: `1px solid ${LINE}`,
                background: 'transparent',
                color: TEXT,
                fontSize: 13,
                cursor: busy ? 'default' : 'pointer',
                opacity: busy ? 0.6 : 1,
              },
            },
            '恢复默认',
          ),
          error ? h('span', { style: { fontSize: 12, color: 'var(--dsw-alias-danger, #d9534f)' } }, error) : null,
          message ? h('span', { style: { fontSize: 12, color: MUTED } }, message) : null,
        ),

        h(
          'div',
          { style: { marginTop: 16, padding: '10px 12px', borderRadius: 8, background: CARD, border: `1px solid ${LINE}`, fontSize: 12, color: MUTED, lineHeight: 1.9 } },
          h('div', {}, `设置存在 ${view.settingsFile || '~/.dsh/daily-life.json'}`),
          h('div', {}, custom.length ? `自定义过：${custom.join('、')}` : '现在全是默认值'),
          h('div', {}, '心情决定体量：1/2 只记一句，3 一段，4/5 可以多段；这些话在记录时由模型来写。'),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            { name: 'settings.section', id: 'daily-life', order: 41, label: '每日生活' },
            DailyLifeSection,
          ),
        )
      },
    }
  },
})
