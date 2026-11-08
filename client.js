// dsh-prompt-scheduler — browser half.
//
// Loaded by dsh-client-modules from /plugins/dsh-prompt-scheduler/client.js and
// registered as a lazy factory whose id equals the package name. Two seats:
//   conversation.input.right  a compact clock control beside the submit action
//   shell.overlay             the dialog host (frame-wide layer, click-through
//                             until an entry opts back in with pointer-events)
//
// The flow is draft-first: the prompt is written in the normal composer, and
// this plugin only decides WHEN to send it. Peak/off-peak facts always come
// from the package's Host route (which mirrors dsh-cost-meter's schedule), so
// no pricing rule is duplicated in the browser.
window.__ModuleLoader__.load({
  id: 'dsh-prompt-scheduler',
  factory(require) {
    var React = require('react')
    var h = React.createElement

    var API_PREFIX = '/__dsh-prompt-scheduler'
    var HEADER = { 'x-dsh-prompt-scheduler': '1' }
    var PREFIX = 'psx-'

    // ---------------------------------------------------------------- dictionaries
    var DICT = {
      zh: {
        button: '定时发送',
        buttonNamed: '定时发送这条提示词',
        dialogTitle: '定时发送',
        dialogSub: '到点后 DSH 自动把这条提示词发回当前会话并开始执行。',
        promptLabel: '要发送的提示词',
        promptPlaceholder: '先在输入框写好，再到点自动发出去；也可以直接写在这里。',
        edit: '编辑',
        whenLabel: '发送时间',
        modeOffpeak: '谷时',
        modeCustom: '自定义',
        chipPeak: '峰价时段',
        chipOffpeak: '谷价时段',
        chipFlat: '平价',
        nowOffpeak: '现在就是谷价时段，约 1 分钟后发送。',
        nowOffpeakWeekend: '现在是周末 / 法定节假日，全天谷价，约 1 分钟后发送。',
        nextOffpeakLead: '当前峰价，下一次谷时：',
        edgeOffpeakLead: '距峰时不足 1 分钟，下一次谷时：',
        nowBase: '当前渠道未启用峰谷计价，按平价计费。',
        customHint: '选一个日期和时间',
        customTarget: '目标时段：',
        customPeakHint: '峰价时段可发，但费用更高；下一次谷时：',
        customWeekendNote: '周末全天按谷价计费。',
        customHolidayNote: '法定节假日全天按谷价计费。',
        sourceCostMeter: '峰谷规则取自 cost-meter',
        sourceBuiltin: '峰谷规则取自内置（DeepSeek 官方规则）',
        sourceConfig: '峰谷窗口按本插件配置',
        peakRuleFallback: '峰时：北京时间 09:00–12:00、14:00–18:00；其余时段、周末与法定节假日全天为谷价。',
        pendingTitle: '已有一条定时消息',
        pendingSub: '同一会话只排一条；改内容或时间会替换它，要排下一条请等这条发出后再写。',
        pendingPromptLabel: '已定时的这条消息',
        pendingAt: '将在',
        replace: '替换定时',
        cancelTimer: '取消定时',
        closeBtn: '关闭',
        useDraft: '改用输入框里的草稿',
        replaced: '已替换，将在',
        cancelled: '已取消这条定时消息。',
        alreadyScheduled: '本会话已有一条定时消息，先取消或替换它。',
        cancel: '取消',
        submit: '定时发送',
        submitting: '设定中…',
        created: '已设定，将在',
        createdTail: '自动发送。',
        close: '关闭',
        loading: '读取中…',
        errPrefix: '失败：',
        notReady: '定时服务未就绪（Host 半未加载），请重启 DSH 后重试。',
        keepRunning: '需要保持 DSH 运行；错过的任务会在下次启动时补发。',
        defaultTitle: '定时提示词',
        deleteFailed: '删除失败：',
        invalidFuture: '请选择未来的日期和时间',
        invalidTime: '请输入有效的日期和时间',
        emptyPrompt: '请输入要发送的提示词',
        after: '后',
        minute: '分钟',
        hour: '小时',
        day: '天',
      },
      en: {
        button: 'Send later',
        buttonNamed: 'Send this prompt later',
        dialogTitle: 'Send later',
        dialogSub: 'At the chosen time DSH sends this prompt back into this session and starts a turn.',
        promptLabel: 'Prompt to send',
        promptPlaceholder: 'Write it in the composer first, or type it here.',
        edit: 'Edit',
        whenLabel: 'Send at',
        modeOffpeak: 'Off-peak',
        modeCustom: 'Custom',
        chipPeak: 'Peak price',
        chipOffpeak: 'Off-peak price',
        chipFlat: 'Flat',
        nowOffpeak: 'Off-peak pricing right now — sends in about 1 minute.',
        nowOffpeakWeekend: 'Weekend / holiday: off-peak all day — sends in about 1 minute.',
        nextOffpeakLead: 'Peak pricing now. Next off-peak:',
        edgeOffpeakLead: 'Peak starts within a minute. Next off-peak:',
        nowBase: 'This channel bills a flat rate; peak/off-peak does not apply.',
        customHint: 'Pick a date and time',
        customTarget: 'Target window: ',
        customPeakHint: 'Peak costs more. Next off-peak:',
        customWeekendNote: 'Weekends bill at the off-peak price all day.',
        customHolidayNote: 'Public holidays bill at the off-peak price all day.',
        sourceCostMeter: 'Peak schedule read from cost-meter',
        sourceBuiltin: 'Peak schedule: built-in DeepSeek rules',
        sourceConfig: 'Peak windows from this plugin config',
        peakRuleFallback: 'Peak: 09:00–12:00 and 14:00–18:00 Beijing; everything else, weekends and public holidays are off-peak.',
        pendingTitle: 'A message is already scheduled',
        pendingSub: 'One scheduled message per session. Changing it replaces the pending one; write the next prompt after this one is delivered.',
        pendingPromptLabel: 'Scheduled message',
        pendingAt: 'Sends at',
        replace: 'Replace schedule',
        cancelTimer: 'Cancel schedule',
        closeBtn: 'Close',
        useDraft: 'Use the composer draft instead',
        replaced: 'Replaced. It will be sent at ',
        cancelled: 'The scheduled message was cancelled.',
        alreadyScheduled: 'This session already has one scheduled message — cancel or replace it first.',
        cancel: 'Cancel',
        submit: 'Send later',
        submitting: 'Scheduling…',
        created: 'Scheduled. It will be sent at ',
        createdTail: '.',
        close: 'Close',
        loading: 'Loading…',
        errPrefix: 'Failed: ',
        notReady: 'Schedule service unavailable (host half not loaded). Restart DSH and retry.',
        keepRunning: 'DSH must stay running; a missed task is delivered on the next launch.',
        defaultTitle: 'Scheduled prompt',
        deleteFailed: 'Delete failed: ',
        invalidFuture: 'Choose a date and time in the future.',
        invalidTime: 'Enter a valid date and time.',
        emptyPrompt: 'Enter the prompt to send',
        after: '',
        minute: ' min',
        hour: 'h ',
        day: 'd ',
      },
    }

    var STYLE = '' +
      '.psx-btn{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:999px;background:var(--dsw-specific-selector,transparent);color:var(--dsw-alias-label-primary);cursor:pointer;position:relative;transition:background-color var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease)}' +
      '.psx-btn:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-2))}' +
      '.psx-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}' +
      '.psx-dot{position:absolute;top:2px;right:2px;width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px var(--dsw-alias-bg-base);pointer-events:none}' +
      '.psx-backdrop{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:max(24px,var(--dsh-frame-top-clearance,24px)) 24px;background:var(--dsw-alias-bg-mask-1,rgba(0,0,0,.32));pointer-events:auto}' +
      '.psx-dialog{position:relative;z-index:1;display:flex;flex-direction:column;box-sizing:border-box;width:min(500px,100%);max-height:calc(100dvh - 48px);padding:0 0 24px;overflow:hidden;border:0;border-radius:var(--dsw-radius-panel,20px);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent,0 3px 8px rgba(0,0,0,.06));color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px}' +
      '.psx-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:22px 14px 12px 24px}' +
      '.psx-head-main{flex:1;min-width:0}' +
      '.psx-title{margin:0;font-size:16px;line-height:24px;font-weight:500;color:var(--dsw-alias-label-primary)}' +
      '.psx-sub{margin:4px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-iconbtn{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}' +
      '.psx-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}' +
      '.psx-body{display:flex;flex-direction:column;gap:18px;padding:0 24px;overflow:auto}' +
      '.psx-foot{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding:20px 24px 0}' +
      '.psx-label{display:block;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary);margin-bottom:8px}' +
      '.psx-labelrow{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:8px}' +
      '.psx-labelrow>.psx-label{margin-bottom:0}' +
      '.psx-editlink{border:0;background:transparent;color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary));font:inherit;font-size:12px;line-height:18px;cursor:pointer;padding:1px 6px;border-radius:var(--dsw-radius-sm,8px)}' +
      '.psx-editlink:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1))}' +
      '.psx-textarea{box-sizing:border-box;width:100%;min-height:112px;max-height:200px;padding:12px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:16px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:24px;resize:none;outline:none;transition:border-color .15s}' +
      '.psx-textarea::placeholder{color:var(--dsw-alias-label-dimmed,var(--dsw-alias-label-secondary))}' +
      '.psx-textarea:hover{border-color:var(--dsw-alias-border-l2)}' +
      '.psx-textarea:focus{border-color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary))}' +
      '.psx-preview{box-sizing:border-box;width:100%;padding:12px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:16px;background:var(--dsw-alias-bg-base);font-size:14px;line-height:24px;white-space:pre-wrap;overflow-wrap:anywhere;cursor:text}' +
      '.psx-preview span{display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}' +
      '.psx-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}' +
      '.psx-seg{display:inline-flex;align-items:center;gap:2px;padding:4px;border:0;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04));overflow:visible}' +
      '.psx-seg>button{height:28px;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));font:inherit;font-size:13px;line-height:20px;font-weight:500;cursor:pointer}' +
      '.psx-seg>button[aria-selected="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft,0 1px 2px rgba(0,0,0,.06))}' +
      '.psx-input{box-sizing:border-box;height:32px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;outline:none;color-scheme:light dark}' +
      '.psx-input:focus{border-color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary))}' +
      '.psx-time{width:118px}' +
      '.psx-date{width:150px}' +
      '.psx-muted{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-chip{display:inline-flex;align-items:center;padding:1px 8px;border:0;border-radius:999px;font-size:11px;line-height:17px;font-weight:500;white-space:nowrap}' +
      '.psx-chip.ok{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}' +
      '.psx-chip.warn{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}' +
      '.psx-chip.flat{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}' +
      '.psx-btn-primary{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 16px;border:0;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:14px;line-height:22px;font-weight:500;cursor:pointer}' +
      '.psx-btn-primary:disabled{opacity:.4;cursor:not-allowed}' +
      '.psx-btn-ghost{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 14px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,12px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer}' +
      '.psx-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1))}' +
      '.psx-msg{font-size:12px;line-height:18px}' +
      '.psx-inline-actions{display:inline-flex;align-items:center;gap:2px}' +
      '.psx-pending{display:block;margin:0;padding:8px 12px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-btn-danger{margin-right:auto;color:var(--dsw-alias-state-error-primary)}' +
      '.psx-msg.err{color:var(--dsw-alias-state-error-primary)}' +
      '.psx-done{display:flex;align-items:flex-start;gap:8px;padding:10px 12px;border-radius:var(--dsw-radius-md,12px);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary);font-size:13px;line-height:20px}' +
      '@media (prefers-reduced-motion: reduce){.psx-btn,.psx-textarea,.psx-iconbtn,.psx-btn-ghost,.psx-editlink{transition:none}}'

    // ---------------------------------------------------------------- plugin context
    var pluginCtx = null

    function readLang() {
      var active = ''
      try {
        var loc = pluginCtx && pluginCtx.get ? pluginCtx.get('locale') : undefined
        active = (loc && loc.getSnapshot && loc.getSnapshot().active) || ''
      } catch (e) { active = '' }
      if (!active) {
        try { active = (navigator.language || 'zh').toString() } catch (e) { active = 'zh' }
      }
      return /^zh/i.test(active) ? 'zh' : 'en'
    }

    function useLang() {
      var [lang, setLang] = React.useState(readLang)
      React.useEffect(function () {
        var off = null
        try {
          var loc = pluginCtx && pluginCtx.get ? pluginCtx.get('locale') : undefined
          if (loc && typeof loc.subscribe === 'function') off = loc.subscribe(function () { setLang(readLang()) })
        } catch (e) { /* locale is optional */ }
        return function () { if (typeof off === 'function') off() }
      }, [])
      return lang
    }

    function useT() {
      var lang = useLang()
      // Stable identity: a fresh translator every render would retrigger any
      // effect that depends on it and loop.
      return React.useCallback(function (key) {
        var dict = DICT[lang] || DICT.zh
        return dict[key] !== undefined ? dict[key] : key
      }, [lang])
    }

    // ---------------------------------------------------------------- tiny store
    var store = {
      state: { open: false, sessionId: null, draft: '', rev: 0 },
      listeners: new Set(),
      lastFocus: null,
      inputActions: null,
    }
    function patch(next) {
      store.state = Object.assign({}, store.state, next)
      store.listeners.forEach(function (fn) { try { fn() } catch (e) { /* listener is a component */ } })
    }
    function useStore() {
      var [snap, setSnap] = React.useState(store.state)
      React.useEffect(function () {
        var fn = function () { setSnap(store.state) }
        store.listeners.add(fn)
        return function () { store.listeners.delete(fn) }
      }, [])
      return snap
    }

    // ---------------------------------------------------------------- host calls
    function callHost(path, body) {
      var headers = Object.assign({ 'content-type': 'application/json' }, HEADER)
      return fetch(API_PREFIX + path, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body || {}),
        cache: 'no-store',
        credentials: 'same-origin',
      }).then(function (res) {
        return res.text().then(function (text) {
          var data = null
          try { data = text ? JSON.parse(text) : null } catch (e) { data = null }
          if (!res.ok) {
            var reason = (data && (data.message || data.code)) || ('HTTP ' + res.status)
            var err = new Error(reason)
            err.code = data && data.code ? data.code : 'http_' + res.status
            throw err
          }
          if (data && data.ok === false) {
            var failure = new Error(data.message || data.code || 'failed')
            failure.code = data.code || 'failed'
            throw failure
          }
          return data || {}
        })
      })
    }

    // ---------------------------------------------------------------- display helpers (the Host owns the pricing rules)
    function pad2(n) { return (n < 10 ? '0' : '') + n }
    function normalizeClock(clock) {
      var m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(clock || ''))
      if (!m) return ''
      return pad2(Number(m[1])) + ':' + pad2(Number(m[2])) + ':' + pad2(Number(m[3] || 0))
    }
    function shortClock(clock) {
      var normalized = normalizeClock(clock)
      return normalized ? normalized.slice(0, 5) : ''
    }
    function humanGap(minutes) {
      var t = DICT[readLang()] || DICT.zh
      var m = Math.max(0, Math.round(Number(minutes) || 0))
      if (m < 60) return m + t.minute
      var hours = Math.floor(m / 60)
      var rest = m % 60
      if (hours < 24) return t.after === '' ? (hours + t.hour + (rest ? rest + t.minute : '')) : (hours + ' ' + t.hour + (rest ? ' ' + rest + t.minute : ''))
      return Math.floor(hours / 24) + t.day
    }
    function displayWhen(date, time) {
      return String(date || '') + ' ' + shortClock(time)
    }
    function fmtIso(iso) {
      var date = new Date(iso)
      if (isNaN(date.getTime())) return String(iso || '')
      return pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }
    function deriveTitle(text, fallback) {
      var line = String(text || '').split(/\r?\n/)[0].replace(/^[#>*\-\s]+/, '').trim()
      if (!line) line = fallback
      if (line.length > 60) line = line.slice(0, 60)
      return line
    }
    function phaseChipClass(phase) {
      if (phase === 'peak') return 'psx-chip warn'
      if (phase === 'offpeak') return 'psx-chip ok'
      return 'psx-chip flat'
    }

    // ---------------------------------------------------------------- icons
    function ClockIcon(size) {
      var s = size || 16
      return h('svg', { width: s, height: s, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8.6, r: 5.4, stroke: 'currentColor', strokeWidth: 1.4 }),
        h('path', { d: 'M8 5.6v3.1l2.3 1.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M5.7 3.1 4.6 1.9M10.3 3.1l1.1-1.2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })
      )
    }
    function CloseIcon() {
      return h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3.5 3.5l9 9M12.5 3.5l-9 9', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })
      )
    }

    // ---------------------------------------------------------------- composer control
    function ComposerButton(props) {
      var t = useT()
      var state = useStore()
      var sessionId = props && props.sessionId ? props.sessionId : null
      var draft = ''
      try {
        if (props && typeof props.useInput === 'function') {
          draft = props.useInput(function (input) { return (input && input.draft) || '' }) || ''
        }
      } catch (e) { draft = '' }
      var [pending, setPending] = React.useState(0)
      React.useEffect(function () {
        if (!sessionId) return function () {}
        var alive = true
        callHost('/list', { sessionId: sessionId }).then(function (data) {
          if (!alive) return
          var items = (data && data.items) || []
          setPending(items.filter(function (it) { return !it.status || it.status === 'active' }).length)
        }).catch(function () { if (alive) setPending(0) })
        return function () { alive = false }
      }, [sessionId, state.rev])
      var open = function () {
        // Remember the composer control so closing the dialog returns focus to it.
        store.lastFocus = document.activeElement
        store.inputActions = (props && props.inputActions) || null
        patch({ open: true, sessionId: sessionId, draft: draft })
      }
      var hasDraft = String(draft || '').trim().length > 0
      var label = hasDraft ? t('buttonNamed') : t('button')
      return h('button', {
        className: 'psx-btn',
        type: 'button',
        title: label,
        'aria-label': label,
        'aria-haspopup': 'dialog',
        onClick: open,
      }, ClockIcon(16), pending > 0 ? h('span', { className: 'psx-dot', 'aria-hidden': 'true' }) : null)
    }

    // ---------------------------------------------------------------- dialog host
    function OverlayHost() {
      var state = useStore()
      if (!state.open) return null
      // Keyed by session only: a rev bump (create/delete) must not remount the
      // dialog and lose its success state.
      return h(Dialog, { key: state.sessionId || 'none' })
    }

    function Dialog() {
      var t = useT()
      var state = useStore()
      var initialDraft = String(state.draft || '')
      var fromComposer = initialDraft.trim().length > 0
      var [cfg, setCfg] = React.useState(null)
      var [items, setItems] = React.useState(null)
      var [mode, setMode] = React.useState('offpeak')
      var [prompt, setPrompt] = React.useState(initialDraft)
      var [editing, setEditing] = React.useState(!fromComposer)
      var [date, setDate] = React.useState('')
      var [time, setTime] = React.useState('')
      var [phase, setPhase] = React.useState(null)
      var [busy, setBusy] = React.useState(false)
      var [loading, setLoading] = React.useState(true)
      var [error, setError] = React.useState('')
      var [done, setDone] = React.useState(null)
      var [usingDraft, setUsingDraft] = React.useState(fromComposer)
      var panelRef = React.useRef(null)
      var textRef = React.useRef(null)
      var pendingRef = React.useRef(null)

      // Single-slot model: at most one ACTIVE scheduled message per session. The
      // plugin never queues several prompts — the next prompt depends on the
      // previous reply, so it can only be written after this one is delivered.
      var pending = null
      if (Array.isArray(items)) {
        for (var pi = 0; pi < items.length; pi += 1) {
          var pendingCandidate = items[pi]
          if (pendingCandidate && (!pendingCandidate.status || pendingCandidate.status === 'active')) { pending = pendingCandidate; break }
        }
      }

      var close = function () { patch({ open: false }) }

      var load = React.useCallback(function () {
        setLoading(true)
        var jobs = [callHost('/presets', {})]
        if (state.sessionId) jobs.push(callHost('/list', { sessionId: state.sessionId }))
        return Promise.all(jobs).then(function (results) {
          var nextCfg = results[0] || null
          setCfg(nextCfg)
          setItems(results.length > 1 ? ((results[1] && results[1].items) || []) : [])
          var next = nextCfg && nextCfg.nextOffPeak
          if (next) {
            setDate(function (prev) { return prev || next.date })
            setTime(function (prev) { return prev || shortClock(next.time) })
          }
          setError('')
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setLoading(false) })
      }, [state.sessionId, t])

      React.useEffect(function () { load() }, [load])

      React.useEffect(function () {
        var onKey = function (event) {
          if (event.key === 'Escape') { event.stopPropagation(); close() }
        }
        document.addEventListener('keydown', onKey, true)
        return function () { document.removeEventListener('keydown', onKey, true) }
      }, [])

      React.useEffect(function () {
        return function () {
          var el = store.lastFocus
          store.lastFocus = null
          try { if (el && typeof el.focus === 'function') el.focus() } catch (e) { /* detached */ }
        }
      }, [])

      React.useEffect(function () {
        if (editing && textRef.current) {
          textRef.current.focus()
          try { textRef.current.setSelectionRange(textRef.current.value.length, textRef.current.value.length) } catch (e) { /* noop */ }
        } else if (panelRef.current) {
          panelRef.current.focus()
        }
      }, [editing])

      // Classify a custom target through the Host — window/weekend/holiday rules
      // live there, never in this file.
      React.useEffect(function () {
        if (mode !== 'custom') { setPhase(null); return function () {} }
        var clock = normalizeClock(time)
        if (!date || !clock) { setPhase(null); return function () {} }
        var alive = true
        var timer = setTimeout(function () {
          callHost('/phase', { date: date, time: clock }).then(function (res) {
            if (alive) setPhase(res)
          }).catch(function (err) {
            if (alive) setPhase({ error: messageOf(err, t) })
          })
        }, 220)
        return function () { alive = false; clearTimeout(timer) }
      }, [mode, date, time, t])

      React.useEffect(function () {
        if (!done) return function () {}
        var timer = setTimeout(function () { patch({ open: false }) }, 1600)
        return function () { clearTimeout(timer) }
      }, [done])

      // Adopt the pending record's own prompt whenever the pending identity
      // changes (first load, replace, another session) — never clobbering edits.
      React.useEffect(function () {
        var id = pending ? pending.id : null
        if (pendingRef.current === id) return
        pendingRef.current = id
        if (pending) {
          setPrompt(String(pending.prompt || pending.title || ''))
          setEditing(false)
          setUsingDraft(false)
        }
      }, [items])

      var phaseNow = (cfg && cfg.phaseNow) || null
      var nextOffpeak = (cfg && cfg.nextOffPeak) || null
      var customPhase = phase && !phase.error ? phase : null
      var customPast = customPhase && typeof customPhase.minutesUntil === 'number' && customPhase.minutesUntil < 1
      var canSubmit = !busy && !done && !loading && !!state.sessionId && String(prompt).trim().length > 0 &&
        (mode === 'offpeak' ? !!nextOffpeak : (!!date && !!normalizeClock(time) && !customPast))

      var submit = function () {
        if (busy || done) return
        if (!String(prompt).trim()) { setError(t('emptyPrompt')); return }
        if (mode === 'custom' && (!date || !normalizeClock(time))) { setError(t('invalidTime')); return }
        if (mode === 'custom' && customPast) { setError(t('invalidFuture')); return }
        setBusy(true)
        setError('')
        var replacing = !!pending
        var payload = {
          sessionId: state.sessionId,
          prompt: prompt,
          title: deriveTitle(prompt, t('defaultTitle')),
        }
        if (replacing) payload.replace = true
        if (mode === 'offpeak') payload.when = 'offpeak'
        else { payload.date = date; payload.time = normalizeClock(time) }
        callHost('/create', payload).then(function (res) {
          var record = res && res.record ? res.record : null
          var whenText = record && record.scheduledAt ? fmtIso(record.scheduledAt) : ''
          // The prompt moved from the composer into the scheduler: clear it there too.
          if (usingDraft && store.inputActions && typeof store.inputActions.setDraft === 'function') {
            try { store.inputActions.setDraft('') } catch (e) { /* composer may be unmounted */ }
            setUsingDraft(false)
          }
          setDone({ when: whenText, replace: replacing })
          patch({ rev: store.state.rev + 1 })
          return load()
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      var cancelTimer = function () {
        if (!pending || !state.sessionId || busy) return
        setBusy(true)
        setError('')
        callHost('/delete', { sessionId: state.sessionId, id: pending.id }).then(function () {
          patch({ rev: store.state.rev + 1 })
          setDone({ cancelled: true })
          return load()
        }).catch(function (err) {
          setError(t('deleteFailed') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      // ---- prompt block (preview first, textarea only when writing/editing)
      var promptLabelText = pending ? t('pendingPromptLabel') : t('promptLabel')
      var draftText = String(state.draft || '')
      var canUseDraft = !!pending && !usingDraft && draftText.trim().length > 0 && draftText !== prompt
      var promptBlock = []
      if (!editing) {
        var promptLinks = []
        if (canUseDraft) {
          promptLinks.push(h('button', {
            key: 'use-draft', type: 'button', className: 'psx-editlink',
            onClick: function () { setPrompt(draftText); setUsingDraft(true); setError('') },
          }, t('useDraft')))
        }
        promptLinks.push(h('button', {
          key: 'edit', type: 'button', className: 'psx-editlink',
          onClick: function () { setEditing(true) },
        }, t('edit')))
        promptBlock.push(h('div', { key: 'prompt' },
          h('div', { className: 'psx-labelrow' },
            h('span', { className: 'psx-label' }, promptLabelText),
            h('span', { className: 'psx-inline-actions' }, promptLinks)
          ),
          h('div', {
            className: 'psx-preview',
            onClick: function () { setEditing(true) },
            title: prompt,
          }, h('span', null, prompt || t('promptPlaceholder')))
        ))
      } else {
        promptBlock.push(h('div', { key: 'prompt' },
          h('label', { className: 'psx-label', htmlFor: PREFIX + 'prompt' }, promptLabelText),
          h('textarea', {
            id: PREFIX + 'prompt',
            ref: textRef,
            className: 'psx-textarea',
            placeholder: t('promptPlaceholder'),
            value: prompt,
            spellCheck: false,
            onChange: function (event) { setPrompt(event.target.value); setError('') },
          })
        ))
      }

      // ---- time block
      var offpeakDetail
      if (!cfg) offpeakDetail = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } }, t('loading'))
      else if (phaseNow && phaseNow.phase === 'base') offpeakDetail = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } }, t('nowBase'))
      else if (nextOffpeak && typeof nextOffpeak.minutesUntil === 'number' && nextOffpeak.minutesUntil <= 2 && phaseNow && phaseNow.phase !== 'base') {
        offpeakDetail = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } },
          phaseNow.weekend || phaseNow.holiday ? t('nowOffpeakWeekend') : t('nowOffpeak'))
      } else if (nextOffpeak && phaseNow && phaseNow.phase === 'offpeak') {
        // Still off-peak, but sending in a minute would land in peak.
        offpeakDetail = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } },
          t('edgeOffpeakLead') + ' ' + displayWhen(nextOffpeak.date, nextOffpeak.time) +
          (typeof nextOffpeak.minutesUntil === 'number' && nextOffpeak.minutesUntil > 0 ? '（' + humanGap(nextOffpeak.minutesUntil) + t('after') + '）' : ''))
      } else if (nextOffpeak) {
        offpeakDetail = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } },
          t('nextOffpeakLead') + ' ' + displayWhen(nextOffpeak.date, nextOffpeak.time) +
          (typeof nextOffpeak.minutesUntil === 'number' && nextOffpeak.minutesUntil > 0 ? '（' + humanGap(nextOffpeak.minutesUntil) + t('after') + '）' : ''))
      } else offpeakDetail = null

      var customChip = null
      var customLine = null
      if (customPhase) {
        customChip = h('span', { className: phaseChipClass(customPhase.phase) },
          customPhase.phase === 'peak' ? t('chipPeak') : customPhase.phase === 'offpeak' ? t('chipOffpeak') : t('chipFlat'))
        if (customPhase.phase === 'peak' && customPhase.nextOffPeak) {
          customLine = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } },
            t('customPeakHint') + ' ' + displayWhen(customPhase.nextOffPeak.date, customPhase.nextOffPeak.time))
        } else if (customPast) {
          customLine = h('p', { className: 'psx-msg err', style: { margin: '8px 0 0' } }, t('invalidFuture'))
        } else if (customPhase.weekend) {
          customLine = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } }, t('customWeekendNote'))
        } else if (customPhase.holiday) {
          customLine = h('p', { className: 'psx-muted', style: { margin: '8px 0 0' } }, t('customHolidayNote'))
        }
      } else if (phase && phase.error) {
        customLine = h('p', { className: 'psx-msg err', style: { margin: '8px 0 0' } }, phase.error)
      }

      var ruleText = (cfg && cfg.offPeakNote) || t('peakRuleFallback')
      var sourceText = cfg ? (cfg.source === 'cost-meter' ? t('sourceCostMeter') : cfg.source === 'plugin-config' ? t('sourceConfig') : t('sourceBuiltin')) : ''

      var timeBlock = h('div', { key: 'when' },
        h('label', { className: 'psx-label' }, t('whenLabel')),
        h('div', { className: 'psx-row' },
          h('div', { className: 'psx-seg', role: 'tablist', 'aria-label': t('whenLabel') },
            h('button', {
              type: 'button', role: 'tab', 'aria-selected': String(mode === 'offpeak'),
              onClick: function () { setMode('offpeak'); setError('') },
            }, t('modeOffpeak')),
            h('button', {
              type: 'button', role: 'tab', 'aria-selected': String(mode === 'custom'),
              onClick: function () {
                setMode('custom')
                if (!date && nextOffpeak) setDate(nextOffpeak.date)
                if (!time && nextOffpeak) setTime(shortClock(nextOffpeak.time))
                setError('')
              },
            }, t('modeCustom'))
          ),
          mode === 'custom' ? customChip : (phaseNow ? h('span', { className: phaseChipClass(phaseNow.phase) },
            phaseNow.phase === 'peak' ? t('chipPeak') : phaseNow.phase === 'offpeak' ? t('chipOffpeak') : t('chipFlat')) : null)
        ),
        mode === 'offpeak'
          ? offpeakDetail
          : h('div', { key: 'custom' },
            h('div', { className: 'psx-row', style: { marginTop: 8 } },
              h('input', {
                className: 'psx-input psx-date', type: 'date', value: date, 'aria-label': t('customHint'),
                onChange: function (event) { setDate(event.target.value); setError('') },
              }),
              h('input', {
                className: 'psx-input psx-time', type: 'time', value: time, 'aria-label': t('customHint'),
                onChange: function (event) { setTime(event.target.value); setError('') },
              })
            ),
            customLine
          ),
        h('p', { className: 'psx-muted', style: { margin: '10px 0 0' } }, ruleText + (sourceText ? ' · ' + sourceText : ''))
      )

      var body = []
      if (done) {
        body.push(h('div', { key: 'done', className: 'psx-done' },
          h('span', null, done.cancelled
            ? t('cancelled')
            : ((done.replace ? t('replaced') : t('created')) + ' ' + (done.when || '') + ' ' + t('createdTail')))))
      }
      if (pending) {
        body.push(h('p', { key: 'pending', className: 'psx-pending' }, t('pendingAt') + ' ' + fmtIso(pending.scheduledAt)))
      }
      body.push(promptBlock[0])
      body.push(timeBlock)
      if (error) body.push(h('p', { key: 'err', className: 'psx-msg err', role: 'alert' }, error))
      body.push(h('p', { key: 'keep', className: 'psx-muted', style: { margin: 0 } }, t('keepRunning')))

      return h('div', {
        className: 'psx-backdrop',
        onMouseDown: function (event) { if (event.target === event.currentTarget) close() },
      }, h('div', {
        className: 'psx-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('dialogTitle'),
        tabIndex: -1,
        ref: panelRef,
      },
      h('div', { className: 'psx-head' },
        h('div', { className: 'psx-head-main' },
          h('h2', { className: 'psx-title' }, pending ? t('pendingTitle') : t('dialogTitle')),
          h('p', { className: 'psx-sub' }, pending ? t('pendingSub') : t('dialogSub'))
        ),
        h('button', { type: 'button', className: 'psx-iconbtn', 'aria-label': t('close'), title: t('close'), onClick: close }, CloseIcon())
      ),
      h('div', { className: 'psx-body' }, body),
      h('div', { className: 'psx-foot' },
        pending ? h('button', { type: 'button', className: 'psx-btn-ghost psx-btn-danger', disabled: busy || !!done, onClick: cancelTimer }, t('cancelTimer')) : null,
        h('button', { type: 'button', className: 'psx-btn-ghost', onClick: close }, pending ? t('closeBtn') : t('cancel')),
        h('button', { type: 'button', className: 'psx-btn-primary', disabled: !canSubmit, onClick: submit }, busy ? t('submitting') : (pending ? t('replace') : t('submit')))
      )
      ))
    }

    function messageOf(err, t) {
      var message = err && err.message ? String(err.message) : String(err)
      if (!message || /Failed to fetch|NetworkError|Load failed/i.test(message)) return t('notReady')
      var code = String((err && err.code) || '')
      if (code === 'already_scheduled') return t('alreadyScheduled')
      if (/not_future/i.test(code) || /future/i.test(message)) return t('invalidFuture')
      if (/invalid_time|invalid_rule/i.test(code)) return t('invalidTime')
      return message
    }

    // ---------------------------------------------------------------- apply
    function apply(ctx) {
      pluginCtx = ctx
      var slots = ctx.get('slots')
      if (slots === void 0 || slots === null) {
        console.error('[prompt-scheduler] slots service unavailable')
        return
      }
      ctx.effect(function () {
        var el = document.createElement('style')
        el.setAttribute('data-dsh-plugin', 'dsh-prompt-scheduler')
        el.textContent = STYLE
        document.head.appendChild(el)
        return function () { try { el.remove() } catch (e) { /* already gone */ } }
      }, 'prompt-scheduler: styles')

      slots.inject('conversation.input.right', function () {
        return slots.register({
          name: 'conversation.input.right',
          id: 'prompt-scheduler-button',
          order: 15,
          label: '定时发送',
        }, ComposerButton)
      })
      slots.inject('shell.overlay', function () {
        return slots.register({
          name: 'shell.overlay',
          id: 'prompt-scheduler',
          order: 60,
          label: '定时发送',
        }, OverlayHost)
      })
    }

    return {
      inject: ['slots'],
      apply: apply,
    }
  },
})
