/**
 * 联动检查守卫（Client 半）：会话视图与检查面板。
 *
 * 面板不自己维护状态：所有读写都走 `/linkage ...` 命令，Host 才是唯一来源。
 * 不自动轮询，避免每次刷新都往会话日志里追加命令事件；打开面板与点击按钮时各拉一次。
 *
 * 视觉：顶部环形进度 + 纵向检查项列表 + 文件标签 + 时间线历史。
 * 样式通过一次性注入的 <style> 提供（需要 hover、伪元素与渐变），类名统一 lg2- 前缀。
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
      archiveTitle: '归档',
      archiveCount: '条',
      archiveNone: '还没有归档会话',
      archiveSession: '会话',
      archiveCopy: '副本',
      archiveFileOk: '文件在',
      archiveFileBad: '文件缺失',
      archiveHashOk: '哈希匹配',
      archiveHashBad: '哈希不符',
      archiveMetaOk: 'meta 在',
      archiveMetaBad: 'meta 缺失',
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
      expandHint: '点击展开证据',
      recheck: '补检查',
      recheckAll: '全部补检查',
      rechecked: '已补',
      'item-same-spots': '同类展示点与同源问题',
      'item-reverse': '反向逻辑',
      'item-persistence': '持久化',
      'item-index': '索引与缓存',
      'item-archive': '归档',
      'item-docs': '文档与配置',
      'item-regression': '回归',
      changes: '改动',
      noPending: '当前没有待检查的改动',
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
      archiveTitle: 'Archive',
      archiveCount: 'items',
      archiveNone: 'No archived sessions yet',
      archiveSession: 'Session',
      archiveCopy: 'Copy',
      archiveFileOk: 'File present',
      archiveFileBad: 'File missing',
      archiveHashOk: 'Hash matches',
      archiveHashBad: 'Hash mismatch',
      archiveMetaOk: 'meta present',
      archiveMetaBad: 'meta missing',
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
      expandHint: 'Click to expand evidence',
      recheck: 'Recheck',
      recheckAll: 'Recheck all',
      rechecked: 'Rechecked',
      'item-same-spots': 'Same spots / same source',
      'item-reverse': 'Inverse logic',
      'item-persistence': 'Persistence',
      'item-index': 'Index and cache',
      'item-archive': 'Archive',
      'item-docs': 'Docs and config',
      'item-regression': 'Regression',
      changes: 'Changes',
      noPending: 'Nothing pending',
    }

    const STYLE_ID = 'dsh-linkage-guard-style'
    const RING_R = 38
    const RING_C = 2 * Math.PI * RING_R

    const CSS = `
      .lg2-page {
        box-sizing: border-box;
        height: 100%;
        overflow: auto;
        padding: 18px 22px 36px;
        background: var(--dsw-alias-bg-base);
        color: var(--dsw-alias-label-primary);
        font: inherit;
      }
      .lg2-column {
        max-width: 980px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 16px;
      }

      .lg2-hero {
        position: relative;
        display: flex;
        align-items: center;
        gap: 20px;
        flex-wrap: wrap;
        padding: 20px 22px;
        border-radius: 18px;
        border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, var(--dsw-alias-border-l1));
        background:
          radial-gradient(120% 160% at 0% 0%, color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent), transparent 55%),
          var(--dsw-alias-bg-layer-1);
        box-shadow: 0 18px 40px -30px color-mix(in srgb, var(--dsw-alias-label-primary) 52%, transparent);
        overflow: hidden;
      }
      .lg2-ring { position: relative; width: 92px; height: 92px; flex: none; }
      .lg2-ring svg { transform: rotate(-90deg); display: block; }
      .lg2-ring-track { stroke: color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent); }
      .lg2-ring-fill { stroke: var(--dsw-alias-state-success-primary); stroke-linecap: round; transition: stroke-dashoffset .6s ease; }
      .lg2-ring-label {
        position: absolute;
        inset: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
      }
      .lg2-ring-num { font-size: 21px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
      .lg2-ring-sub { font-size: 10.5px; color: var(--dsw-alias-label-secondary); }

      .lg2-hero-main { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
      .lg2-hero-status { display: flex; align-items: center; gap: 8px; }
      .lg2-dot { width: 8px; height: 8px; border-radius: 99px; flex: none; }
      .lg2-hero-title { font-size: 16.5px; font-weight: 650; letter-spacing: -.01em; }
      .lg2-hero-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .lg2-hero-stats { display: flex; gap: 20px; margin-top: 8px; flex-wrap: wrap; }
      .lg2-stat { display: flex; flex-direction: column; gap: 1px; }
      .lg2-stat b { font-size: 16.5px; font-weight: 650; font-variant-numeric: tabular-nums; }
      .lg2-stat span { font-size: 10.5px; color: var(--dsw-alias-label-secondary); letter-spacing: .02em; }
      .lg2-hero-actions { display: flex; align-items: center; gap: 8px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
      .lg2-lang {
        position: absolute;
        top: 12px;
        right: 14px;
        padding: 3px 10px;
        border-radius: 999px;
        border: 1px solid var(--dsw-alias-border-l1);
        background: transparent;
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
        font-family: inherit;
        cursor: pointer;
        transition: color .15s ease, border-color .15s ease;
      }
      .lg2-lang:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }

      .lg2-btn {
        padding: 7px 14px;
        border-radius: 999px;
        font-size: 12px;
        cursor: pointer;
        border: 1px solid var(--dsw-alias-border-l2);
        background: transparent;
        color: var(--dsw-alias-label-primary);
        transition: background .15s ease, border-color .15s ease;
        font: inherit;
      }
      .lg2-btn:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); }
      .lg2-btn:disabled { opacity: .55; cursor: default; }
      .lg2-btn-primary {
        background: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-bg-base);
        border-color: transparent;
        box-shadow: 0 8px 20px -12px var(--dsw-alias-brand-primary);
      }

      .lg2-block { display: flex; flex-direction: column; gap: 8px; }
      .lg2-archive { display: flex; flex-direction: column; gap: 6px; }
      .lg2-archive-title { font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere; }
      .lg2-archive .lg2-evidence { margin: 0; overflow-wrap: anywhere; }
      .lg2-block-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 12px;
        padding: 0 2px;
      }
      .lg2-block-head strong { font-size: 12.5px; font-weight: 600; }
      .lg2-block-head span { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }

      .lg2-rows {
        display: flex;
        flex-direction: column;
        border-radius: 16px;
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
        overflow: hidden;
      }
      .lg2-row {
        display: flex;
        gap: 12px;
        padding: 11px 14px;
        cursor: pointer;
        border-top: 1px solid color-mix(in srgb, var(--dsw-alias-border-l1) 60%, transparent);
        transition: background .15s ease;
      }
      .lg2-row:first-child { border-top: 0; }
      .lg2-row:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent); }
      .lg2-icon {
        width: 26px;
        height: 26px;
        border-radius: 9px;
        flex: none;
        display: grid;
        place-items: center;
        font-size: 12px;
        color: var(--dsw-alias-state-success-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
        border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 26%, transparent);
      }
      .lg2-row[data-state="fail"] .lg2-icon {
        color: var(--dsw-alias-state-danger-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-danger-primary) 14%, transparent);
        border-color: color-mix(in srgb, var(--dsw-alias-state-danger-primary) 28%, transparent);
      }
      .lg2-row[data-state="na"] .lg2-icon {
        color: var(--dsw-alias-label-secondary);
        background: color-mix(in srgb, var(--dsw-alias-label-secondary) 12%, transparent);
        border-color: color-mix(in srgb, var(--dsw-alias-label-secondary) 24%, transparent);
      }
      .lg2-row[data-state="todo"] .lg2-icon {
        color: var(--dsw-alias-label-secondary);
        background: transparent;
        border-color: var(--dsw-alias-border-l2);
      }
      .lg2-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .lg2-row-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .lg2-row-title b { font-size: 12.5px; font-weight: 600; }
      .lg2-verdict {
        font-size: 10.5px;
        line-height: 1.6;
        padding: 0 6px;
        border-radius: 99px;
        color: var(--dsw-alias-state-success-primary);
        border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent);
      }
      .lg2-verdict[data-state="fail"] {
        color: var(--dsw-alias-state-danger-primary);
        border-color: color-mix(in srgb, var(--dsw-alias-state-danger-primary) 40%, transparent);
      }
      .lg2-verdict[data-state="na"],
      .lg2-verdict[data-state="todo"] {
        color: var(--dsw-alias-label-secondary);
        border-color: var(--dsw-alias-border-l2);
      }
      .lg2-evidence {
        margin: 0;
        font-size: 11.5px;
        line-height: 1.55;
        color: var(--dsw-alias-label-secondary);
        display: -webkit-box;
        -webkit-line-clamp: 1;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      .lg2-row[data-open="true"] .lg2-evidence { display: block; -webkit-line-clamp: unset; overflow: visible; }
      .lg2-chev {
        flex: none;
        align-self: center;
        color: var(--dsw-alias-label-secondary);
        font-size: 11px;
        transition: transform .2s ease;
      }
      .lg2-row[data-open="true"] .lg2-chev { transform: rotate(90deg); }

      .lg2-files { display: flex; flex-wrap: wrap; gap: 7px; }
      .lg2-chip {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        max-width: 100%;
        padding: 6px 10px;
        border-radius: 10px;
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 11px;
      }
      .lg2-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lg2-chip em { font-style: normal; color: var(--dsw-alias-state-success-primary); flex: none; }
      .lg2-chip i { font-style: normal; color: var(--dsw-alias-state-danger-primary); flex: none; }
      .lg2-empty {
        margin: 0;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px dashed var(--dsw-alias-border-l2);
        font-size: 12px;
        color: var(--dsw-alias-label-secondary);
      }

      .lg2-timeline { display: flex; flex-direction: column; padding-left: 3px; }
      .lg2-tl {
        position: relative;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 0 7px 14px;
        font-size: 11.5px;
      }
      .lg2-tl::before {
        content: "";
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 1px;
        background: color-mix(in srgb, var(--dsw-alias-border-l1) 90%, transparent);
      }
      .lg2-tl::after {
        content: "";
        position: absolute;
        left: -2.5px;
        top: 50%;
        width: 6px;
        height: 6px;
        margin-top: -3px;
        border-radius: 99px;
        background: var(--dsw-alias-state-success-primary);
      }
      .lg2-tl[data-v="missed"]::after { background: var(--dsw-alias-state-danger-primary); }
      .lg2-tl[data-v="waived"]::after { background: var(--dsw-alias-label-secondary); }
      .lg2-tl time {
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        color: var(--dsw-alias-label-secondary);
        font-variant-numeric: tabular-nums;
      }
      .lg2-tl b { font-weight: 500; }
      .lg2-tl span { margin-left: auto; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }

      .lg2-scan {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 12px 14px;
        border-radius: 14px;
        border: 1px solid var(--dsw-alias-border-l1);
        background: var(--dsw-alias-bg-layer-1);
      }
      .lg2-scan pre {
        margin: 0;
        padding: 10px 12px;
        border-radius: 10px;
        background: var(--dsw-alias-bg-layer-2);
        border: 1px solid var(--dsw-alias-border-l1);
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 11.5px;
        line-height: 1.7;
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 320px;
        overflow: auto;
      }
      .lg2-note { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-state-warn-primary); }
      .lg2-footer { margin: 2px 0 0; font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
    `

    function ensureStyle() {
      if (document.getElementById(STYLE_ID)) return () => {}
      const el = document.createElement('style')
      el.id = STYLE_ID
      el.textContent = CSS
      document.head.appendChild(el)
      return () => { el.remove() }
    }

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

    function shortTime(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return iso
      const p = (n) => String(n).padStart(2, '0')
      return `${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`
    }

    function LinkageView({ sessionId, t: baseT }) {
      const [lang, setLang] = useState(null)
      const t = lang === null
        ? baseT
        : (key) => (lang === 'en' ? en : zh)[key] ?? baseT(key)
      const labelOf = (item) => {
        const key = `item-${item.id}`
        const translated = t(key)
        return translated === key ? item.label : translated
      }
      const [payload, setPayload] = useState(null)
      const [message, setMessage] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [scan, setScan] = useState('')
      const [copied, setCopied] = useState(false)
      const [openItem, setOpenItem] = useState(null)
      const [openHistory, setOpenHistory] = useState(null)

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

      const doRecheckAll = async () => {
        if (sessionId === undefined || busy) return
        setBusy(true)
        setMessage(undefined)
        try {
          setMessage(await run('/linkage recheck-all'))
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
      const done = results.size
      const total = items.length
      const offset = total === 0 ? RING_C : RING_C * (1 - done / total)

      const ring = h('div', { key: 'ring', className: 'lg2-ring' }, [
        h('svg', { key: 'svg', viewBox: '0 0 92 92', width: 92, height: 92 }, [
          h('circle', { key: 'track', className: 'lg2-ring-track', cx: 46, cy: 46, r: RING_R, fill: 'none', strokeWidth: 7 }),
          h('circle', { key: 'fill', className: 'lg2-ring-fill', cx: 46, cy: 46, r: RING_R, fill: 'none', strokeWidth: 7, strokeDasharray: RING_C, strokeDashoffset: offset }),
        ]),
        h('div', { key: 'label', className: 'lg2-ring-label' }, [
          h('span', { key: 'num', className: 'lg2-ring-num' }, `${done}/${total}`),
          h('span', { key: 'sub', className: 'lg2-ring-sub' }, t('six')),
        ]),
      ])

      const hero = h('section', { key: 'hero', className: 'lg2-hero' }, [
        h('button', {
          key: 'lang',
          type: 'button',
          className: 'lg2-lang',
          onClick: () => setLang(lang === 'en' ? 'zh' : 'en'),
        }, lang === 'en' ? '中文' : 'EN'),
        ring,
        h('div', { key: 'main', className: 'lg2-hero-main' }, [
          h('div', { key: 'status', className: 'lg2-hero-status' }, [
            h('span', { key: 'dot', className: 'lg2-dot', style: { background: status.color } }),
            h('span', { key: 'title', className: 'lg2-hero-title' }, payload === null ? t('empty') : status.text),
          ]),
          h('div', { key: 'meta', className: 'lg2-hero-meta' },
            payload === null
              ? t('empty')
              : payload.pending !== null
                ? `${pendingFiles.length} ${t('files')} · ${t('nudges')} ${payload.pending.nudges}`
                : payload.last === null
                  ? t('statusIdle')
                  : `${t('last')} ${timeText(payload.last.at)} · ${verdictText(payload.last.verdict, t)}`),
          payload === null
            ? null
            : h('div', { key: 'stats', className: 'lg2-hero-stats' }, [
                h('div', { key: 'c', className: 'lg2-stat' }, [h('b', null, String(payload.stats?.checks ?? 0)), h('span', null, t('statChecks'))]),
                h('div', { key: 'w', className: 'lg2-stat' }, [h('b', null, String(payload.stats?.waived ?? 0)), h('span', null, t('statWaived'))]),
                h('div', { key: 'm', className: 'lg2-stat' }, [h('b', null, String(payload.stats?.missed ?? 0)), h('span', null, t('statMissed'))]),
              ]),
        ]),
        h('div', { key: 'actions', className: 'lg2-hero-actions' }, [
          payload !== null && (payload.stats?.missed ?? 0) > 0
            ? h('button', { key: 'recheckAll', type: 'button', className: 'lg2-btn', onClick: doRecheckAll, disabled: sessionId === undefined || busy }, t('recheckAll'))
            : null,
          h('button', { key: 'scan', type: 'button', className: 'lg2-btn lg2-btn-primary', onClick: doScan, disabled: sessionId === undefined || busy }, busy ? t('running') : t('run')),
          h('button', { key: 'refresh', type: 'button', className: 'lg2-btn', onClick: reload, disabled: sessionId === undefined || busy }, t('refresh')),
        ]),
      ])

      const scanBlock = scan === '' ? null : h('section', { key: 'scan', className: 'lg2-scan' }, [
        h('div', { key: 'head', className: 'lg2-block-head' }, [
          h('strong', { key: 'name' }, t('scanTitle')),
          h('div', { key: 'actions', style: { display: 'flex', gap: 8 } }, [
            h('button', { key: 'copy', type: 'button', className: 'lg2-btn', onClick: copy }, copied ? t('copied') : t('copy')),
            h('button', { key: 'close', type: 'button', className: 'lg2-btn', onClick: () => setScan('') }, t('close')),
          ]),
        ]),
        h('pre', { key: 'body' }, scan),
      ])

      const checklist = h('section', { key: 'items', className: 'lg2-block' }, [
        h('div', { key: 'head', className: 'lg2-block-head' }, [
          h('strong', { key: 'name' }, t('six')),
          h('span', { key: 'hint' }, results.size === 0 ? t('itemTodo') : `${done}/${total}`),
        ]),
        items.length === 0
          ? h('p', { key: 'empty', className: 'lg2-empty' }, t('sixEmpty'))
          : h('div', { key: 'rows', className: 'lg2-rows' }, items.map((item) => {
            const result = results.get(item.id)
            const state = result === undefined ? 'todo' : result.status === 'pass' ? 'pass' : result.status === 'fail' ? 'fail' : 'na'
            const verdict = state === 'pass' ? t('itemPass') : state === 'fail' ? t('itemFail') : state === 'na' ? t('itemNa') : t('itemTodo')
            const open = openItem === item.id
            return h('div', {
              key: item.id,
              className: 'lg2-row',
              'data-state': state,
              'data-open': open ? 'true' : 'false',
              onClick: () => setOpenItem(open ? null : item.id),
            }, [
              h('div', { key: 'icon', className: 'lg2-icon' }, state === 'pass' ? '✓' : state === 'fail' ? '!' : '·'),
              h('div', { key: 'main', className: 'lg2-row-main' }, [
                h('div', { key: 'title', className: 'lg2-row-title' }, [
                  h('b', { key: 'name' }, labelOf(item)),
                  h('span', { key: 'verdict', className: 'lg2-verdict', 'data-state': state }, verdict),
                ]),
                h('p', { key: 'evidence', className: 'lg2-evidence' },
                  result === undefined ? t('itemTodo') : result.evidence),
              ]),
              h('span', { key: 'chev', className: 'lg2-chev' }, '›'),
            ])
          })),
      ])

      const filesBlock = h('section', { key: 'files', className: 'lg2-block' }, [
        h('div', { key: 'head', className: 'lg2-block-head' }, [
          h('strong', { key: 'name' }, t('changes')),
          h('span', { key: 'meta' }, `${pendingFiles.length} · ${payload?.pending?.tools?.length ? payload.pending.tools.join('、') : '无'}`),
        ]),
        pendingFiles.length === 0
          ? h('p', { key: 'empty', className: 'lg2-empty' }, t('noPending'))
          : h('div', { key: 'chips', className: 'lg2-files' }, pendingFiles.map((file, index) => h('span', {
            key: `${file.path}-${index}`,
            className: 'lg2-chip',
            title: file.display || file.path,
          }, [
            h('span', { key: 'p' }, (file.display || file.path).split(/[\\/]/).pop()),
            h('em', { key: 'a' }, `+${file.added ?? 0}`),
            h('i', { key: 'd' }, `-${file.deleted ?? 0}`),
          ]))),
      ])

      const historyBlock = h('section', { key: 'history', className: 'lg2-block' }, [
        h('div', { key: 'head', className: 'lg2-block-head' }, [
          h('strong', { key: 'name' }, t('history')),
          h('span', { key: 'hint' }, String(history.length)),
        ]),
        history.length === 0
          ? h('p', { key: 'empty', className: 'lg2-empty' }, t('historyEmpty'))
          : h('div', { key: 'tl', className: 'lg2-timeline' }, history.slice(0, 10).map((entry, index) => {
            const key = `${entry.at}-${index}`
            const open = openHistory === key
            const items2 = entry.items ?? []
            const labels = new Map(items.map((item) => [item.id, labelOf(item)]))
            return h('div', {
              key,
              className: 'lg2-tl',
              'data-v': entry.verdict,
              style: { cursor: 'pointer', flexDirection: 'column', alignItems: 'stretch' },
              onClick: () => setOpenHistory(open ? null : key),
            }, [
              h('div', { key: 'line', style: { display: 'flex', alignItems: 'center', gap: 10 } }, [
                h('time', { key: 't' }, shortTime(entry.at)),
                h('b', {
                  key: 'v',
                  style: entry.verdict === 'missed' && entry.rechecked === true
                    ? { color: 'var(--dsw-alias-state-success-primary)' }
                    : null,
                }, entry.verdict === 'missed' && entry.rechecked === true ? t('rechecked') : verdictText(entry.verdict, t)),
                h('span', { key: 'f' }, `${entry.files?.length ?? 0} files${entry.nudges ? ` · ${entry.nudges}` : ''}`),
              ]),
              open
                ? h('div', { key: 'detail', style: { display: 'flex', flexDirection: 'column', gap: 5, paddingTop: 6 } }, [
                    ...items2.map((it) => h('div', { key: `i-${it.id}`, style: { fontSize: 11.5, lineHeight: 1.6 } }, [
                      h('strong', { key: 'n' }, `${labels.get(it.id) ?? it.id}：`),
                      h('span', { key: 'e' }, `${it.status === 'pass' ? t('itemPass') : it.status === 'fail' ? t('itemFail') : t('itemNa')}。${it.evidence}`),
                    ])),
                    ...(entry.files ?? []).slice(0, 20).map((file, i) => h('code', {
                      key: `f-${i}`,
                      style: {
                        fontSize: 11,
                        fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                        color: 'var(--dsw-alias-label-secondary)',
                        wordBreak: 'break-all',
                      },
                    }, `${file.path} +${file.added ?? 0} -${file.deleted ?? 0}`)),
                    h('button', {
                      key: 'recheck',
                      type: 'button',
                      className: 'lg2-btn',
                      style: { alignSelf: 'flex-start', marginTop: 2 },
                      onClick: async (event) => {
                        event.stopPropagation()
                        try {
                          await run(`/linkage recheck ${entry.at}`)
                          await reload()
                        } catch (error) {
                          setMessage(error instanceof Error ? error.message : String(error))
                        }
                      },
                    }, t('recheck')),
                  ])
                : null,
            ])
          })),
      ])

      const archive = payload?.archive ?? null
      const archiveOkColor = 'var(--dsw-alias-state-success-primary)'
      const archiveBadColor = 'var(--dsw-alias-state-danger-primary)'
      const archiveBlock = payload === null || !archive?.configured ? null : h('section', { key: 'archive', className: 'lg2-block' }, [
        h('div', { key: 'head', className: 'lg2-block-head' }, [
          h('strong', { key: 'name' }, t('archiveTitle')),
          h('span', { key: 'count' }, `${archive?.count ?? 0} ${t('archiveCount')}`),
        ]),
        archive?.error
          ? h('p', { key: 'error', className: 'lg2-empty' }, archive.error)
          : !archive?.latest
            ? h('p', { key: 'empty', className: 'lg2-empty' }, t('archiveNone'))
            : h('div', { key: 'body', className: 'lg2-archive' }, [
              h('div', { key: 'title', className: 'lg2-archive-title' }, archive.latest.title || archive.latest.id || ''),
              h('p', { key: 'session', className: 'lg2-evidence' }, `${t('archiveSession')}：${archive.latest.id || '无'}`),
              h('p', { key: 'copy', className: 'lg2-evidence' }, `${t('archiveCopy')}：${archive.latest.path || '无'}`),
              h('div', { key: 'chips', className: 'lg2-files' }, [
                h('span', { key: 'time', className: 'lg2-chip' }, h('span', null, timeText(archive.latest.archivedAt))),
                h('span', { key: 'size', className: 'lg2-chip' }, h('span', null, `${archive.latest.bytes || '?'}B`)),
                h('span', { key: 'file', className: 'lg2-chip' }, h('em', { style: { color: archive.fileOk ? archiveOkColor : archiveBadColor } }, archive.fileOk ? t('archiveFileOk') : t('archiveFileBad'))),
                h('span', { key: 'hash', className: 'lg2-chip' }, h('em', { style: { color: archive.hashOk ? archiveOkColor : archiveBadColor } }, archive.hashOk ? t('archiveHashOk') : t('archiveHashBad'))),
                h('span', { key: 'meta', className: 'lg2-chip' }, h('em', { style: { color: archive.metaOk ? archiveOkColor : archiveBadColor } }, archive.metaOk ? t('archiveMetaOk') : t('archiveMetaBad'))),
              ]),
            ]),
      ])

      return h('div', { className: 'lg2-page' }, h('div', { className: 'lg2-column' }, [
        hero,
        scanBlock,
        archiveBlock,
        checklist,
        filesBlock,
        historyBlock,
        message === undefined ? null : h('p', { key: 'note', className: 'lg2-note' }, message),
        h('p', { key: 'footer', className: 'lg2-footer' }, `${t('command')}：/linkage status、panel、check、waive <理由>、history`),
      ]))
    }

    function apply(ctx) {
      appCtx = ctx
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'linkage-guard: dictionaries')
      ctx.effect(() => ensureStyle(), 'linkage-guard: styles')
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
