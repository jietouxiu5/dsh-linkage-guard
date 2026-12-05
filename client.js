/**
 * 联动检查守卫（Client 半）：会话视图与检查面板。
 *
 * 面板不自己维护状态：所有读写都走 `/linkage ...` 命令，Host 才是唯一来源。
 * 不自动轮询，避免每次刷新都往会话日志里追加命令事件；打开面板与点击按钮时各拉一次。
 */
window.__ModuleLoader__.load({
  id: 'dsh-linkage-guard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState } = React

    const NS = 'linkage.panel'

    /** 面板组件在模块作用域，Apply 时把 ctx 放这里供组件调用 Remote。 */
    let appCtx

    const zh = {
      panel: '联动检查',
      title: '联动检查',
      intro: '改动之后强制走完检查项：同类展示点、反向逻辑、持久化、索引缓存、文档配置、回归。没结算时运行时会提醒。',
      status: '状态',
      statusPending: '待检查',
      statusPassed: '已通过',
      statusFailed: '发现问题',
      statusWaived: '已豁免',
      statusIdle: '空闲',
      statusMissed: '有未结算的轮次',
      files: '待检查的改动',
      noFiles: '当前没有登记到改动文件。',
      filesHint: '改过文件却显示为空时，先点「刷新」；仍为空就用下面的命令手动扫描。',
      tools: '触发工具',
      nudges: '运行时提醒',
      run: '运行机械扫描',
      running: '扫描中',
      refresh: '刷新',
      copy: '复制',
      copied: '已复制',
      six: '检查项',
      sixEmpty: '还没有登记。模型应依次执行 run、record、finish。',
      itemPass: '通过',
      itemFail: '问题',
      itemNa: '无此类改动',
      itemTodo: '未登记',
      last: '上次检查',
      history: '历史',
      historyEmpty: '没有历史记录。',
      empty: '正在读取',
      failed: '读取失败',
      session: '会话',
      cwd: '工作目录',
      command: '命令等价',
      noSession: '没有可用的会话',
      scanTitle: '机械扫描结果',
      close: '关闭',
      verdictPassed: '通过',
      verdictFailed: '发现问题',
      verdictWaived: '豁免',
      verdictMissed: '未结算',
      statChecks: '通过',
      statWaived: '豁免',
      statMissed: '未结算',
    }

    const en = {
      panel: 'Linkage check',
      title: 'Linkage check',
      intro: 'Checklist after every change: same spots, inverse logic, persistence, index cache, docs config, regression. The runtime nudges you while one is unsettled.',
      status: 'Status',
      statusPending: 'Pending',
      statusPassed: 'Passed',
      statusFailed: 'Issues found',
      statusWaived: 'Waived',
      statusIdle: 'Idle',
      statusMissed: 'Unsettled turns',
      files: 'Pending changes',
      noFiles: 'No changed files recorded.',
      filesHint: 'If you changed a file and this stays empty, refresh. Otherwise run the scan below.',
      tools: 'Trigger tools',
      nudges: 'Runtime nudges',
      run: 'Run mechanical scan',
      running: 'Scanning',
      refresh: 'Refresh',
      copy: 'Copy',
      copied: 'Copied',
      six: 'Checklist',
      sixEmpty: 'Nothing recorded yet. The agent should run, record, then finish.',
      itemPass: 'pass',
      itemFail: 'issue',
      itemNa: 'no such changes',
      itemTodo: 'pending',
      last: 'Last check',
      history: 'History',
      historyEmpty: 'No history yet.',
      empty: 'Loading',
      failed: 'Failed to read',
      session: 'Session',
      cwd: 'Working directory',
      command: 'Command equivalents',
      noSession: 'No session available',
      scanTitle: 'Mechanical scan',
      close: 'Close',
      verdictPassed: 'passed',
      verdictFailed: 'issues',
      verdictWaived: 'waived',
      verdictMissed: 'unsettled',
      statChecks: 'checks',
      statWaived: 'waived',
      statMissed: 'unsettled',
    }

    const page = {
      boxSizing: 'border-box',
      height: '100%',
      overflow: 'auto',
      padding: '18px 22px 36px',
      background: 'var(--dsw-alias-bg-base)',
      color: 'var(--dsw-alias-label-primary)',
      font: 'inherit',
    }
    const column = { maxWidth: 980, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 14 }
    const toolbar = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 14,
      flexWrap: 'wrap',
      padding: '14px 16px',
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      borderRadius: 12,
    }
    const toolbarLeft = { display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flexWrap: 'wrap' }
    const statLine = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }
    const statChip = {
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      padding: '2px 8px',
      borderRadius: 999,
      background: 'var(--dsw-alias-bg-layer-2)',
      border: '1px solid var(--dsw-alias-border-l1)',
      fontSize: 11.5,
      color: 'var(--dsw-alias-label-secondary)',
    }
    const sectionTitle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }
    const sectionName = { fontSize: 13, fontWeight: 600, letterSpacing: '0.02em' }
    const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 10 }
    const itemCard = (color) => ({
      position: 'relative',
      padding: '12px 14px 12px 16px',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderLeft: `3px solid ${color}`,
      background: 'var(--dsw-alias-bg-layer-1)',
      borderRadius: 10,
      display: 'flex',
      flexDirection: 'column',
      gap: 6,
      minWidth: 0,
    })
    const itemHead = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }
    const itemName = { fontSize: 13, fontWeight: 600, lineHeight: 1.35 }
    const itemEvidence = {
      margin: 0,
      fontSize: 12,
      lineHeight: 1.6,
      color: 'var(--dsw-alias-label-secondary)',
      display: '-webkit-box',
      WebkitLineClamp: 3,
      WebkitBoxOrient: 'vertical',
      overflow: 'hidden',
    }
    const pill = (color) => ({
      flex: 'none',
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      padding: '2px 8px',
      borderRadius: 999,
      fontSize: 11,
      fontWeight: 600,
      color,
      border: `1px solid ${color}`,
      background: 'transparent',
    })
    const empty = {
      margin: 0,
      padding: '10px 12px',
      borderRadius: 8,
      border: '1px dashed var(--dsw-alias-border-l2)',
      fontSize: 12,
      lineHeight: 1.6,
      color: 'var(--dsw-alias-label-secondary)',
    }
    const fileRow = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      padding: '8px 2px',
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      fontSize: 12.5,
      lineHeight: 1.6,
    }
    const historyRow = {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      padding: '7px 2px',
      borderTop: '1px solid var(--dsw-alias-border-l1)',
      fontSize: 12,
    }
    const dot = (color) => h('span', {
      style: { width: 7, height: 7, borderRadius: '50%', background: color, flex: 'none', display: 'inline-block' },
    })
    const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 11.5 }
    const button = {
      flex: 'none',
      border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-primary)',
      borderRadius: 8,
      padding: '6px 12px',
      fontSize: 12,
      cursor: 'pointer',
    }
    const buttonPrimary = { ...button, border: '1px solid var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-brand-primary)' }
    const pre = {
      margin: '10px 0 0',
      padding: '12px 14px',
      borderRadius: 8,
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-primary)',
      border: '1px solid var(--dsw-alias-border-l1)',
      ...mono,
      lineHeight: 1.7,
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      maxHeight: 320,
      overflow: 'auto',
    }
    const note = { margin: 0, fontSize: 12, lineHeight: 1.6, color: 'var(--dsw-alias-state-warn-primary)' }
    const footer = { margin: '2px 0 0', fontSize: 11.5, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' }

    function statusOf(payload, t) {
      if (payload === null) return { key: 'loading', color: 'var(--dsw-alias-label-secondary)', text: t('empty') }
      const lastVerdict = payload.last?.verdict
      if (payload.pending !== null) {
        return {
          key: 'pending',
          color: 'var(--dsw-alias-state-warn-primary)',
          text: t('statusPending'),
          detail: `${payload.pending.files.length} ${t('files')} · ${t('nudges')} ${payload.pending.nudges}`,
        }
      }
      if (payload.stats?.missed > 0 && lastVerdict !== 'passed' && lastVerdict !== 'waived') {
        return { key: 'missed', color: 'var(--dsw-alias-state-danger-primary)', text: t('statusMissed'), detail: `${payload.stats.missed}` }
      }
      if (lastVerdict === 'passed') return { key: 'passed', color: 'var(--dsw-alias-state-success-primary)', text: t('statusPassed') }
      if (lastVerdict === 'failed') return { key: 'failed', color: 'var(--dsw-alias-state-danger-primary)', text: t('statusFailed') }
      if (lastVerdict === 'waived') return { key: 'waived', color: 'var(--dsw-alias-label-secondary)', text: t('statusWaived') }
      return { key: 'idle', color: 'var(--dsw-alias-label-secondary)', text: t('statusIdle') }
    }

    function verdictText(verdict, t) {
      if (verdict === 'passed') return t('verdictPassed')
      if (verdict === 'failed') return t('verdictFailed')
      if (verdict === 'waived') return t('verdictWaived')
      return t('verdictMissed')
    }

    function timeText(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return iso
      const p = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`
    }

    function LinkageView({ sessionId, t }) {
      const [payload, setPayload] = useState(null)
      const [message, setMessage] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [scan, setScan] = useState('')
      const [copied, setCopied] = useState(false)
      const [expandedItem, setExpandedItem] = useState(null)
      const [expandedHistory, setExpandedHistory] = useState(null)

      const run = useCallback(async (line) => {
        const result = await appCtx.remote.commands.execute(sessionId, line, [])
        if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
        if (result.value === undefined) throw new Error(`未知命令：${line}`)
        const outcome = result.value.result
        if (outcome.kind === 'error') throw new Error(outcome.text ?? '命令执行失败')
        return outcome.text ?? ''
      }, [sessionId])

      const reload = useCallback(async () => {
        if (sessionId === undefined) return
        setMessage(undefined)
        try {
          const text = await run('/linkage panel')
          setPayload(JSON.parse(text))
        } catch (error) {
          setPayload(null)
          setMessage(error instanceof Error ? error.message : String(error))
        }
      }, [run, sessionId])

      useEffect(() => {
        setPayload(null)
        setScan('')
        void reload()
      }, [reload])

      const doScan = async () => {
        if (sessionId === undefined || busy) return
        setBusy(true)
        setMessage(undefined)
        try {
          setScan(await run('/linkage check'))
          await reload()
        } catch (error) {
          setMessage(error instanceof Error ? error.message : String(error))
        } finally {
          setBusy(false)
        }
      }

      const copy = async () => {
        try {
          await navigator.clipboard.writeText(scan)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          setMessage('剪贴板不可用')
        }
      }

      const status = statusOf(payload, t)
      const pendingFiles = payload?.pending?.files ?? []
      const items = payload?.items ?? []
      const results = new Map((payload?.last?.items ?? []).map((item) => [item.id, item]))
      const history = payload?.history ?? []

      return h('div', { style: page }, h('div', { style: column }, [
        h('section', { key: 'bar', style: toolbar }, [
          h('div', { key: 'left', style: toolbarLeft }, [
            h('span', { key: 'state', style: pill(status.color) }, [
              dot(status.color),
              payload === null ? t('empty') : status.text,
            ]),
            h('span', { key: 'meta', style: statLine },
              payload === null
                ? t('empty')
                : payload.pending !== null
                  ? `${pendingFiles.length} 个文件待检查 · 已提醒 ${payload.pending.nudges} 次`
                  : payload.last === null
                    ? t('statusIdle')
                    : `${t('last')} ${timeText(payload.last.at)} · ${verdictText(payload.last.verdict, t)}`),
            payload === null ? null : h('span', { key: 'counts', style: statLine }, [
              h('span', { key: 'c', style: statChip }, `${t('statChecks')} ${payload.stats?.checks ?? 0}`),
              h('span', { key: 'w', style: statChip }, `${t('statWaived')} ${payload.stats?.waived ?? 0}`),
              h('span', { key: 'm', style: statChip }, `${t('statMissed')} ${payload.stats?.missed ?? 0}`),
            ]),
          ]),
          h('div', { key: 'actions', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
            h('button', { key: 'refresh', type: 'button', style: button, onClick: reload, disabled: sessionId === undefined || busy }, t('refresh')),
            h('button', { key: 'scan', type: 'button', style: buttonPrimary, onClick: doScan, disabled: sessionId === undefined || busy }, busy ? t('running') : t('run')),
          ]),
        ]),

        scan === ''
          ? null
          : h('section', { key: 'scan', style: { ...toolbar, flexDirection: 'column', alignItems: 'stretch' } }, [
            h('div', { key: 'head', style: sectionTitle }, [
              h('div', { key: 'name', style: sectionName }, t('scanTitle')),
              h('div', { key: 'actions', style: { display: 'flex', gap: 8 } }, [
                h('button', { key: 'copy', type: 'button', style: button, onClick: copy }, copied ? t('copied') : t('copy')),
                h('button', { key: 'close', type: 'button', style: button, onClick: () => setScan('') }, t('close')),
              ]),
            ]),
            h('pre', { key: 'body', style: pre }, scan),
          ]),

        h('section', { key: 'six', style: { display: 'flex', flexDirection: 'column', gap: 10 } }, [
          h('div', { key: 'head', style: sectionTitle }, [
            h('div', { key: 'name', style: sectionName }, t('six')),
            h('div', { key: 'hint', style: statLine }, results.size === 0 ? t('itemTodo') : `${results.size}/6`),
          ]),
          results.size === 0
            ? h('p', { key: 'empty', style: empty }, t('sixEmpty'))
            : h('div', { key: 'grid', style: grid }, items.map((item) => {
              const result = results.get(item.id)
              const color = result === undefined
                ? 'var(--dsw-alias-label-secondary)'
                : result.status === 'pass'
                  ? 'var(--dsw-alias-state-success-primary)'
                  : result.status === 'fail'
                    ? 'var(--dsw-alias-state-danger-primary)'
                    : 'var(--dsw-alias-label-secondary)'
              const text = result === undefined
                ? t('itemTodo')
                : result.status === 'pass'
                  ? t('itemPass')
                  : result.status === 'fail'
                    ? t('itemFail')
                    : t('itemNa')
              const open = expandedItem === item.id
              return h('div', {
                key: item.id,
                style: { ...itemCard(color), cursor: 'pointer' },
                onClick: () => setExpandedItem(open ? null : item.id),
              }, [
                h('div', { key: 'head', style: itemHead }, [
                  h('span', { key: 'name', style: itemName }, item.label),
                  h('span', { key: 'state', style: pill(color) }, text),
                ]),
                h('p', {
                  key: 'evidence',
                  style: open
                    ? { ...itemEvidence, display: 'block', WebkitLineClamp: 'unset', overflow: 'visible' }
                    : itemEvidence,
                }, result === undefined ? '（未登记）' : result.evidence),
              ])
            })),
        ]),

        h('section', { key: 'files', style: { ...toolbar, flexDirection: 'column', alignItems: 'stretch' } }, [
          h('div', { key: 'head', style: sectionTitle }, [
            h('div', { key: 'name', style: sectionName }, `${t('files')}（${pendingFiles.length}）`),
            payload?.pending?.tools?.length
              ? h('span', { key: 'tools', style: statLine }, t('tools') + '：', h('code', { style: mono }, payload.pending.tools.join('、')))
              : null,
          ]),
          pendingFiles.length === 0
            ? h('p', { key: 'empty', style: empty }, t('noFiles'))
            : h('div', { key: 'list' }, pendingFiles.map((file, index) => h('div', {
              key: `${file.path}-${index}`,
              style: { ...fileRow, borderTop: index === 0 ? 'none' : fileRow.borderTop },
            }, [
              h('code', { key: 'path', style: { ...mono, wordBreak: 'break-all' } }, file.display || file.path),
              h('span', { key: 'counts', style: { ...mono, flex: 'none', color: 'var(--dsw-alias-label-secondary)' } }, `+${file.added ?? 0} -${file.deleted ?? 0}`),
            ]))),
        ]),

        h('section', { key: 'history', style: { ...toolbar, flexDirection: 'column', alignItems: 'stretch' } }, [
          h('div', { key: 'head', style: sectionTitle }, [
            h('div', { key: 'name', style: sectionName }, t('history')),
            h('div', { key: 'hint', style: statLine }, `${history.length}`),
          ]),
          history.length === 0
            ? h('p', { key: 'empty', style: empty }, t('historyEmpty'))
            : h('div', { key: 'list' }, history.slice(0, 10).map((entry, index) => {
              const color = entry.verdict === 'passed'
                ? 'var(--dsw-alias-state-success-primary)'
                : entry.verdict === 'failed' || entry.verdict === 'missed'
                  ? 'var(--dsw-alias-state-danger-primary)'
                  : 'var(--dsw-alias-label-secondary)'
              const key = `${entry.at}-${index}`
              const open = expandedHistory === key
              const labels = new Map(items.map((item) => [item.id, item.label]))
              return h('div', {
                key,
                style: {
                  ...historyRow,
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  cursor: 'pointer',
                  borderTop: index === 0 ? 'none' : historyRow.borderTop,
                },
                onClick: () => setExpandedHistory(open ? null : key),
              }, [
                h('div', { key: 'line', style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } }, [
                  h('span', { key: 'left', style: { display: 'flex', alignItems: 'center', gap: 8 } }, [
                    dot(color),
                    h('code', { key: 'time', style: mono }, timeText(entry.at)),
                    h('span', { key: 'verdict' }, verdictText(entry.verdict, t)),
                  ]),
                  h('span', { key: 'files', style: { ...mono, flex: 'none', color: 'var(--dsw-alias-label-secondary)' } },
                    `${entry.files?.length ?? 0} files${entry.nudges ? ` · nudge ${entry.nudges}` : ''}`),
                ]),
                open
                  ? h('div', { key: 'detail', style: { display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 8 } }, [
                      ...(entry.items ?? []).map((it) => h('div', { key: `i-${it.id}`, style: { fontSize: 12, lineHeight: 1.6 } }, [
                        h('strong', { key: 'n' }, `${labels.get(it.id) ?? it.id}：`),
                        h('span', { key: 'e' }, `${it.status === 'pass' ? t('itemPass') : it.status === 'fail' ? t('itemFail') : t('itemNa')}。${it.evidence}`),
                      ])),
                      ...(entry.files ?? []).slice(0, 20).map((file, i) => h('code', {
                        key: `f-${i}`,
                        style: { ...mono, fontSize: 11.5, wordBreak: 'break-all', color: 'var(--dsw-alias-label-secondary)' },
                      }, `${file.path} +${file.added ?? 0} -${file.deleted ?? 0}`)),
                    ])
                  : null,
              ])
            })),
        ]),

        message === undefined ? null : h('p', { key: 'note', style: note }, message),
        h('p', { key: 'footer', style: footer }, `${t('command')}：/linkage status、panel、check、waive <理由>、history`),
      ]))
    }

    function apply(ctx) {
      appCtx = ctx
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'linkage-guard: dictionaries')
      const t = ctx.locale.bind(NS)

      ctx.effect(() => ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view',
        id: 'linkage',
        order: 20,
        locale: NS,
        label: () => t('panel'),
      }, LinkageView)), 'linkage-guard: conversation view')
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply,
    }
  },
})
