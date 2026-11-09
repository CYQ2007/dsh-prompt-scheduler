// dsh-prompt-scheduler — browser half.
//
// Loaded by dsh-client-modules from /plugins/dsh-prompt-scheduler/client.js and
// registered as a lazy factory whose id equals the package name.
//
// Two seats:
//   conversation.input.right  the small clock button beside the send action
//   shell.overlay             the anchored popover (no mask, does not steal focus)
//
// The prompt itself always lives in the normal composer: this plugin only
// decides WHEN the already-written message is submitted, and the Host half
// delivers it through the ordinary prompt path — never the reminder engine.
window.__ModuleLoader__.load({
  id: 'dsh-prompt-scheduler',
  factory(require) {
    var React = require('react')
    var h = React.createElement

    var API_PREFIX = '/__dsh-prompt-scheduler'
    var HEADER = { 'x-dsh-prompt-scheduler': '1' }
    var POPOVER_WIDTH = 320
    var EDGE = 8

    // ---------------------------------------------------------------- dictionaries
    var DICT = {
      zh: {
        button: '定时发送',
        buttonPending: '已定时发送（点击查看）',
        title: '定时发送',
        draftEmpty: '先在输入框写好内容，再到点自动发送。',
        modeOffpeak: '谷时',
        modeCustom: '自定义',
        nowOffpeak: '现在是谷价，约 1 分钟后自动发送',
        edgeOffpeak: '距峰时不足 1 分钟，下一次谷时：',
        nextOffpeak: '下一次谷时：',
        nowBase: '当前渠道按平价计费。',
        pendingAt: '已定时：',
        preview: '内容：',
        replaceHint: '输入框内容与已定时的不一样，设定即替换。',
        set: '设定定时',
        replace: '替换定时',
        cancelTimer: '取消定时',
        close: '关闭',
        confirmTitle: '这条消息已定时发送',
        confirmBody: '将在 {time} 自动发送。现在手动发送会立即发出并取消定时。',
        sendNow: '立即发送并取消定时',
        keepTimer: '保留定时',
        created: '已设定，到点自动发送',
        replaced: '已替换',
        cancelled: '已取消定时',
        chipPeak: '峰价时段',
        chipOffpeak: '谷价时段',
        chipFlat: '平价',
        customHint: '选日期和时间',
        customPeakHint: '峰价时段可发，但费用更高；下一次谷时：',
        customWeekendNote: '周末全天按谷价计费。',
        customHolidayNote: '法定节假日全天按谷价计费。',
        ruleCostMeter: '峰谷规则取自 cost-meter',
        ruleBuiltin: '峰谷规则：DeepSeek 官方',
        ruleConfig: '峰谷窗口按本插件配置',
        ruleFallback: '峰时：北京时间 09:00–12:00、14:00–18:00；其余时段、周末与节假日全天谷价。',
        keepRunning: '需保持 DSH 运行',
        loading: '读取中…',
        errPrefix: '失败：',
        notReady: '定时服务未就绪，重启 DSH 后重试。',
        invalidFuture: '请选择未来的时间',
        invalidTime: '请输入有效的时间',
        deleteFailed: '取消失败：',
        after: '后',
        minute: '分钟',
        hour: '小时',
        day: '天',
      },
      en: {
        button: 'Send later',
        buttonPending: 'Scheduled send (open)',
        title: 'Send later',
        draftEmpty: 'Write the message in the composer first.',
        modeOffpeak: 'Off-peak',
        modeCustom: 'Custom',
        nowOffpeak: 'Off-peak now — sends in about a minute',
        edgeOffpeak: 'Peak starts within a minute. Next off-peak:',
        nextOffpeak: 'Next off-peak:',
        nowBase: 'This channel bills a flat rate.',
        pendingAt: 'Scheduled: ',
        preview: 'Message: ',
        replaceHint: 'The composer differs from the scheduled message — setting replaces it.',
        set: 'Schedule',
        replace: 'Replace schedule',
        cancelTimer: 'Cancel schedule',
        close: 'Close',
        confirmTitle: 'This message is scheduled',
        confirmBody: 'It will be sent at {time}. Sending now sends it immediately and cancels the schedule.',
        sendNow: 'Send now and cancel schedule',
        keepTimer: 'Keep schedule',
        created: 'Scheduled — sends automatically',
        replaced: 'Replaced',
        cancelled: 'Schedule cancelled',
        chipPeak: 'Peak price',
        chipOffpeak: 'Off-peak price',
        chipFlat: 'Flat',
        customHint: 'Pick a date and time',
        customPeakHint: 'Peak costs more. Next off-peak:',
        customWeekendNote: 'Weekends bill at the off-peak price all day.',
        customHolidayNote: 'Holidays bill at the off-peak price all day.',
        ruleCostMeter: 'Peak rules read from cost-meter',
        ruleBuiltin: 'Peak rules: DeepSeek official',
        ruleConfig: 'Peak windows from this plugin config',
        ruleFallback: 'Peak: 09:00–12:00 and 14:00–18:00 Beijing; everything else, weekends and holidays are off-peak.',
        keepRunning: 'DSH must stay running',
        loading: 'Loading…',
        errPrefix: 'Failed: ',
        notReady: 'Scheduler unavailable — restart DSH and retry.',
        invalidFuture: 'Pick a future time',
        invalidTime: 'Enter a valid time',
        deleteFailed: 'Cancel failed: ',
        after: '',
        minute: ' min',
        hour: 'h ',
        day: 'd ',
      },
    }

    // ---------------------------------------------------------------- styles
    var STYLE = '' +
      '.psx-btn{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:999px;background:var(--dsw-specific-selector,transparent);color:var(--dsw-alias-label-primary);cursor:pointer;position:relative;transition:background-color var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease)}' +
      '.psx-btn:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-2))}' +
      '.psx-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}' +
      '.psx-btn[data-open="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}' +
      '.psx-dot{position:absolute;top:1px;right:1px;width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px var(--dsw-alias-bg-base);pointer-events:none}' +
      '.psx-pop{position:fixed;z-index:1200;display:flex}' +
      '.psx-card{box-sizing:border-box;width:320px;max-height:min(72vh,520px);overflow:auto;display:flex;flex-direction:column;gap:10px;padding:12px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent,0 3px 8px rgba(0,0,0,.06));color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px}' +
      '.psx-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.psx-title{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary)}' +
      '.psx-iconbtn{display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}' +
      '.psx-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}' +
      '.psx-muted{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-dotline{display:flex;align-items:center;gap:6px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-dotline>b{font-weight:500;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}' +
      '.psx-preview{box-sizing:border-box;width:100%;max-height:54px;overflow:hidden;padding:6px 8px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4);font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}' +
      '.psx-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
      '.psx-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}' +
      '.psx-seg>button{height:24px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));font:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer}' +
      '.psx-seg>button[aria-selected="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft,0 1px 2px rgba(0,0,0,.06))}' +
      '.psx-input{box-sizing:border-box;height:28px;padding:0 6px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;outline:none;color-scheme:light dark}' +
      '.psx-input:focus{border-color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary))}' +
      '.psx-date{width:126px}.psx-time{width:96px}' +
      '.psx-chip{display:inline-flex;align-items:center;padding:1px 7px;border:0;border-radius:999px;font-size:11px;line-height:16px;font-weight:500;white-space:nowrap}' +
      '.psx-chip.ok{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}' +
      '.psx-chip.warn{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}' +
      '.psx-chip.flat{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}' +
      '.psx-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.psx-foot-right{display:flex;align-items:center;gap:6px;margin-left:auto}' +
      '.psx-btn-primary{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer}' +
      '.psx-btn-primary:disabled{opacity:.4;cursor:not-allowed}' +
      '.psx-btn-ghost{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}' +
      '.psx-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1))}' +
      '.psx-btn-danger{color:var(--dsw-alias-state-error-primary)}' +
      '.psx-msg{font-size:12px;line-height:17px}' +
      '.psx-msg.err{color:var(--dsw-alias-state-error-primary)}' +
      '.psx-msg.ok{color:var(--dsw-alias-state-success-primary)}' +
      '.psx-confirm-title{font-size:13px;font-weight:500}' +
      '.psx-confirm-body{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}' +
      '@media (prefers-reduced-motion: reduce){.psx-btn,.psx-iconbtn,.psx-btn-ghost,.psx-btn-primary{transition:none}}'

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

    function dict() { return DICT[readLang()] || DICT.zh }
    function tr(key) { var d = dict(); return d[key] !== undefined ? d[key] : key }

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
      // Stable identity: a fresh translator every render would retrigger effects.
      return React.useCallback(function (key) {
        var d = DICT[lang] || DICT.zh
        return d[key] !== undefined ? d[key] : key
      }, [lang])
    }

    // ---------------------------------------------------------------- store
    var store = {
      state: {
        open: false,
        sessionId: null,
        draft: '',
        anchor: null,
        rev: 0,
        confirm: null,
        status: null,
      },
      listeners: new Set(),
      guard: { composerEl: null, submitBtn: null, bypass: false },
      lastFocus: null,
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
    function closePopover() { patch({ open: false, confirm: null }) }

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

    // ---------------------------------------------------------------- display helpers
    function pad2(n) { return (n < 10 ? '0' : '') + n }
    function normalizeClock(clock) {
      var m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(clock || ''))
      if (!m) return ''
      return pad2(Number(m[1])) + ':' + pad2(Number(m[2])) + ':' + pad2(Number(m[3] || 0))
    }
    function shortClock(clock) {
      var n = normalizeClock(clock)
      return n ? n.slice(0, 5) : ''
    }
    function humanGap(minutes) {
      var d = dict()
      var m = Math.max(0, Math.round(Number(minutes) || 0))
      if (m < 60) return m + d.minute
      var hours = Math.floor(m / 60)
      var rest = m % 60
      if (hours < 24) return d.after === '' ? (hours + d.hour + (rest ? rest + d.minute : '')) : (hours + ' ' + d.hour + (rest ? ' ' + rest + d.minute : ''))
      return Math.floor(hours / 24) + d.day
    }
    function displayWhen(date, time) { return String(date || '') + ' ' + shortClock(time) }
    function localWhen(ms) {
      var date = new Date(ms)
      if (isNaN(date.getTime())) return String(ms || '')
      var today = new Date()
      var sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
      var clock = pad2(date.getHours()) + ':' + pad2(date.getMinutes())
      return sameDay ? clock : (pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()) + ' ' + clock)
    }
    function clockOf(ms) {
      var date = new Date(ms)
      if (isNaN(date.getTime())) return ''
      return pad2(date.getHours()) + ':' + pad2(date.getMinutes())
    }
    function dateOf(ms) {
      var date = new Date(ms)
      if (isNaN(date.getTime())) return ''
      return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate())
    }
    function phaseChipClass(phase) {
      if (phase === 'peak') return 'psx-chip warn'
      if (phase === 'offpeak') return 'psx-chip ok'
      return 'psx-chip flat'
    }
    function phaseLabel(t, phase) {
      return phase === 'peak' ? t('chipPeak') : phase === 'offpeak' ? t('chipOffpeak') : t('chipFlat')
    }
    function deriveTitle(text) {
      var line = String(text || '').split(/\r?\n/)[0].replace(/^[#>*\-\s]+/, '').trim()
      return line.length > 60 ? line.slice(0, 60) : line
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
      return h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3.5 3.5l9 9M12.5 3.5l-9 9', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })
      )
    }

    // ---------------------------------------------------------------- anchored position
    function PopoverPosition(props) {
      var [pos, setPos] = React.useState(null)
      var cardRef = React.useRef(null)

      React.useEffect(function () {
        function place() {
          var anchor = props.anchor
          if (!anchor || !cardRef.current) { setPos(null); return }
          var width = Math.min(POPOVER_WIDTH, (window.innerWidth || 1024) - EDGE * 2)
          var left = anchor.left + anchor.width / 2 - width / 2
          left = Math.max(EDGE, Math.min(left, (window.innerWidth || 1024) - width - EDGE))
          var height = cardRef.current.offsetHeight || 220
          var below = anchor.top - EDGE - height < EDGE
          var top = below ? anchor.bottom + EDGE : anchor.top - EDGE - height
          top = Math.max(EDGE, Math.min(top, (window.innerHeight || 768) - height - EDGE))
          setPos({ left: left, top: top, width: width })
        }
        place()
        var frame = requestAnimationFrame(place)
        window.addEventListener('resize', place)
        return function () { cancelAnimationFrame(frame); window.removeEventListener('resize', place) }
      }, [props.anchor])

      return h('div', {
        className: 'psx-pop',
        style: {
          left: pos ? pos.left : -9999,
          top: pos ? pos.top : -9999,
          width: pos ? pos.width : POPOVER_WIDTH,
        },
        ref: cardRef,
      }, props.children)
    }

    // ---------------------------------------------------------------- composer control
    function ComposerButton(props) {
      var t = useT()
      var state = useStore()
      var sessionId = props && props.sessionId ? props.sessionId : null
      var btnRef = React.useRef(null)
      var draft = ''
      try {
        if (props && typeof props.useInput === 'function') {
          draft = props.useInput(function (input) { return (input && input.draft) || '' }) || ''
        }
      } catch (e) { draft = '' }

      // Live draft mirror + composer DOM probe for the manual-send guard.
      React.useEffect(function () {
        if (state.open) patch({ draft: draft })
      }, [draft])

      React.useEffect(function () {
        var el = btnRef.current
        var composer = null
        for (var depth = 0; depth < 14 && el; depth += 1) {
          if (el.querySelector && el.querySelector('[contenteditable="true"]')) { composer = el; break }
          el = el.parentElement
        }
        store.guard.composerEl = composer
        store.guard.submitBtn = composer ? findSubmitButton(composer, btnRef.current) : null
        return function () { store.guard.composerEl = null; store.guard.submitBtn = null }
      }, [])

      React.useEffect(function () {
        if (!sessionId) return function () {}
        var alive = true
        function refresh() {
          callHost('/status', { sessionId: sessionId }).then(function (data) {
            if (alive) patch({ status: data, sessionId: sessionId })
          }).catch(function () { /* host half may be reloading */ })
        }
        refresh()
        var onFocus = function () { refresh() }
        window.addEventListener('focus', onFocus)
        return function () { alive = false; window.removeEventListener('focus', onFocus) }
      }, [sessionId, state.rev])

      var [rect, setRect] = React.useState(null)
      var openPopover = function (event) {
        var r = event.currentTarget.getBoundingClientRect()
        store.lastFocus = document.activeElement
        patch({
          open: !state.open,
          sessionId: sessionId,
          draft: draft,
          confirm: null,
          anchor: { left: r.left, top: r.top, width: r.width, bottom: r.bottom, height: r.height },
        })
      }

      var hasTask = !!(state.status && state.status.task)
      var label = hasTask ? t('buttonPending') : t('button')
      return h('button', {
        ref: btnRef,
        className: 'psx-btn',
        type: 'button',
        title: label,
        'aria-label': label,
        'aria-haspopup': 'dialog',
        'aria-expanded': state.open ? 'true' : 'false',
        'data-open': state.open ? 'true' : 'false',
        onClick: openPopover,
      }, ClockIcon(16), hasTask ? h('span', { className: 'psx-dot', 'aria-hidden': 'true' }) : null)
    }

    function findSubmitButton(composer, ownButton) {
      var buttons = composer.querySelectorAll('button')
      var candidate = null
      for (var i = 0; i < buttons.length; i += 1) {
        var btn = buttons[i]
        if (btn === ownButton) continue
        // Never treat our own seated control as the send action.
        if (btn.classList && btn.classList.contains('psx-btn')) continue
        if (btn.disabled) continue
        if (!(btn.offsetWidth || btn.offsetHeight)) continue
        var name = String(btn.getAttribute('aria-label') || btn.getAttribute('title') || btn.textContent || '')
        if (/发送|send|submit/i.test(name)) return btn
        candidate = btn
      }
      // The composer's submit action is the last visible button in its tool row.
      return candidate
    }

    // ---------------------------------------------------------------- manual-send guard
    // The guard is deliberately independent of any assumed composer ancestry: dsh
    // renders the composer through layers we do not control, so the only anchors
    // we trust are the click target's own attributes and the editor's geometry.
    function isComposerEditor(editor) {
      if (!(editor instanceof HTMLElement)) return false
      if (!(editor.offsetWidth || editor.offsetHeight)) return false
      var rect = editor.getBoundingClientRect()
      var viewport = window.innerHeight || 768
      // The main composer sits in the lower part of the frame; side panels and
      // settings sheets usually sit higher (or are not contenteditable at all).
      return rect.top > viewport * 0.3
    }

    function installSendGuard(ctx) {
      function blockerFor(event) {
        var status = store.state.status
        if (!status || !status.task) return null
        var target = event.target
        if (!(target instanceof HTMLElement)) return null
        // Never touch our own controls or the open card.
        if (target.closest('.psx-card') || target.closest('.psx-btn')) return null

        if (event.type === 'keydown') {
          if (event.key !== 'Enter' || event.shiftKey || event.altKey) return null
          if (event.isComposing) return null
          var editor = target.closest('[contenteditable="true"]')
          if (!editor || !isComposerEditor(editor)) return null
          var editorRect = editor.getBoundingClientRect()
          return {
            kind: 'enter',
            editor: editor,
            anchor: { left: editorRect.left, top: editorRect.top, width: editorRect.width, bottom: editorRect.bottom, height: editorRect.height },
          }
        }

        if (event.type === 'click') {
          var button = target.closest('button, [role="button"]')
          if (!button || button.disabled) return null
          var name = String(button.getAttribute('aria-label') || button.getAttribute('title') || button.textContent || '')
          if (!/发送|send|submit|提交/i.test(name)) return null
          var buttonRect = button.getBoundingClientRect()
          return {
            kind: 'click',
            button: button,
            anchor: { left: buttonRect.left, top: buttonRect.top, width: buttonRect.width, bottom: buttonRect.bottom, height: buttonRect.height },
          }
        }

        return null
      }

      function onEvent(event) {
        if (store.guard.bypass) return
        var hit = blockerFor(event)
        if (!hit) return
        event.preventDefault()
        event.stopImmediatePropagation()
        store.guard.pendingReplay = hit
        patch({
          open: true,
          confirm: { sessionId: store.state.sessionId, time: localWhen(store.state.status.task.fireAtMs) },
          anchor: hit.anchor,
          status: store.state.status,
        })
      }

      ctx.effect(function () {
        document.addEventListener('keydown', onEvent, true)
        document.addEventListener('click', onEvent, true)
        // Dev-only probe: `__psxPromptSchedulerDebug()` in DevTools tells whether the
        // guard sees a pending task and the composer controls.
        try {
          window.__psxPromptSchedulerDebug = function () {
            return {
              task: !!(store.state.status && store.state.status.task),
              composer: !!store.guard.composerEl,
              submit: !!store.guard.submitBtn,
              bypass: store.guard.bypass,
            }
          }
        } catch (e) { /* non-browser context */ }
        return function () {
          document.removeEventListener('keydown', onEvent, true)
          document.removeEventListener('click', onEvent, true)
          try { delete window.__psxPromptSchedulerDebug } catch (e) { /* ignore */ }
        }
      }, 'prompt-scheduler: manual send guard')
    }

    function replayManualSend() {
      var composer = store.guard.composerEl
      var pending = store.guard.pendingReplay
      var button = store.guard.submitBtn
      if (!button && pending && pending.button) button = pending.button
      if ((!button || (composer && !composer.contains(button))) && composer) button = findSubmitButton(composer, null)
      store.guard.bypass = true
      try {
        if (button) button.click()
        else if (pending && pending.kind === 'enter' && pending.editor) {
          pending.editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true }))
        }
      } catch (e) { /* host DOM may have changed */ }
      setTimeout(function () { store.guard.bypass = false }, 400)
    }

    // ---------------------------------------------------------------- popover shell
    function OverlayHost() {
      var state = useStore()
      var t = useT()
      if (!state.open) return null
      return h(PopoverPosition, { anchor: state.anchor },
        h('div', {
          className: 'psx-card',
          role: 'dialog',
          'aria-modal': 'false',
          'aria-label': t('title'),
        }, state.confirm ? h(ConfirmCard) : h(ScheduleCard))
      )
    }

    // ---------------------------------------------------------------- confirm card
    function ConfirmCard() {
      var t = useT()
      var state = useStore()
      var [busy, setBusy] = React.useState(false)
      var [error, setError] = React.useState('')

      var sendNow = function () {
        if (busy) return
        setBusy(true)
        setError('')
        var sessionId = state.confirm.sessionId || state.sessionId
        callHost('/cancel', { sessionId: sessionId }).then(function () {
          patch({ status: { task: null } })
          closePopover()
          replayManualSend()
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      React.useEffect(function () {
        var onKey = function (event) { if (event.key === 'Escape') { event.stopPropagation(); closePopover() } }
        document.addEventListener('keydown', onKey, true)
        return function () { document.removeEventListener('keydown', onKey, true) }
      }, [])

      return h(React.Fragment, null,
        h('div', { className: 'psx-head' },
          h('span', { className: 'psx-confirm-title' }, t('confirmTitle')),
          h('button', { type: 'button', className: 'psx-iconbtn', 'aria-label': t('close'), title: t('close'), onClick: closePopover }, h(CloseIcon))
        ),
        h('p', { className: 'psx-confirm-body', style: { margin: 0 } },
          t('confirmBody').replace('{time}', state.confirm.time || '')),
        error ? h('p', { className: 'psx-msg err', role: 'alert', style: { margin: 0 } }, error) : null,
        h('div', { className: 'psx-foot' },
          h('button', { type: 'button', className: 'psx-btn-ghost', onClick: function () { closePopover() } }, t('keepTimer')),
          h('div', { className: 'psx-foot-right' },
            h('button', { type: 'button', className: 'psx-btn-primary', disabled: busy, onClick: sendNow }, t('sendNow'))
          )
        )
      )
    }

    // ---------------------------------------------------------------- schedule card
    function ScheduleCard() {
      var t = useT()
      var state = useStore()
      var [cfg, setCfg] = React.useState(null)
      var [status, setStatus] = React.useState(state.status || null)
      var [mode, setMode] = React.useState('offpeak')
      var [date, setDate] = React.useState('')
      var [time, setTime] = React.useState('')
      var [phase, setPhase] = React.useState(null)
      var [busy, setBusy] = React.useState(false)
      var [loading, setLoading] = React.useState(true)
      var [error, setError] = React.useState('')
      var [ok, setOk] = React.useState('')
      var cardRef = React.useRef(null)

      var draft = String(state.draft || '')
      var task = status && status.task ? status.task : null

      var load = React.useCallback(function () {
        setLoading(true)
        return Promise.all([
          callHost('/presets', {}),
          callHost('/status', { sessionId: state.sessionId }),
        ]).then(function (results) {
          var nextCfg = results[0] || null
          var nextStatus = results[1] || null
          setCfg(nextCfg)
          setStatus(nextStatus)
          patch({ status: nextStatus })
          if (nextStatus && nextStatus.task) {
            setMode('custom')
            setDate(dateOf(nextStatus.task.fireAtMs))
            setTime(clockOf(nextStatus.task.fireAtMs))
          } else if (nextCfg && nextCfg.nextOffPeak) {
            setDate(function (prev) { return prev || nextCfg.nextOffPeak.date })
            setTime(function (prev) { return prev || shortClock(nextCfg.nextOffPeak.time) })
          }
          setError('')
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setLoading(false) })
      }, [state.sessionId, t])

      React.useEffect(function () { load() }, [load])

      React.useEffect(function () {
        var onKey = function (event) { if (event.key === 'Escape') { event.stopPropagation(); closePopover() } }
        var onDown = function (event) {
          if (cardRef.current && cardRef.current.contains(event.target)) return
          var btn = store.guard.composerEl && event.target instanceof HTMLElement
            ? event.target.closest('.psx-btn') : null
          if (btn) return
          closePopover()
        }
        document.addEventListener('keydown', onKey, true)
        document.addEventListener('mousedown', onDown, true)
        return function () {
          document.removeEventListener('keydown', onKey, true)
          document.removeEventListener('mousedown', onDown, true)
        }
      }, [])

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
        }, 200)
        return function () { alive = false; clearTimeout(timer) }
      }, [mode, date, time, t])

      var phaseNow = cfg ? cfg.phaseNow : null
      var nextOffpeak = cfg ? cfg.nextOffPeak : null
      var customPhase = phase && !phase.error ? phase : null
      var customPast = customPhase && typeof customPhase.minutesUntil === 'number' && customPhase.minutesUntil < 1
      var targetTime = mode === 'offpeak' ? (nextOffpeak ? shortClock(nextOffpeak.time) : '') : shortClock(time)
      var targetDate = mode === 'offpeak' ? (nextOffpeak ? nextOffpeak.date : '') : date
      var canSubmit = !busy && !loading && !!state.sessionId && draft.trim().length > 0 &&
        (mode === 'offpeak' ? !!nextOffpeak : (!!date && !!normalizeClock(time) && !customPast))

      var submit = function () {
        if (busy) return
        if (!draft.trim()) { setError(t('draftEmpty')); return }
        if (mode === 'custom' && (!date || !normalizeClock(time))) { setError(t('invalidTime')); return }
        if (mode === 'custom' && customPast) { setError(t('invalidFuture')); return }
        setBusy(true)
        setError('')
        setOk('')
        var payload = {
          sessionId: state.sessionId,
          prompt: draft,
          title: deriveTitle(draft) || t('title'),
          replace: !!task,
        }
        if (mode === 'offpeak') payload.when = 'offpeak'
        else { payload.date = date; payload.time = normalizeClock(time) }
        callHost('/create', payload).then(function (res) {
          var nextTask = res && res.task ? res.task : null
          setStatus(function (prev) { return Object.assign({}, prev, { task: nextTask }) })
          patch({ status: Object.assign({}, status, { task: nextTask }), rev: store.state.rev + 1 })
          setOk(task ? t('replaced') : t('created'))
          return load()
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      var cancelTask = function () {
        if (busy) return
        setBusy(true)
        setError('')
        callHost('/cancel', { sessionId: state.sessionId }).then(function () {
          setOk(t('cancelled'))
          return load()
        }).catch(function (err) {
          setError(t('deleteFailed') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      var pendingLine = task
        ? h('div', { className: 'psx-dotline' },
            h('span', null, t('pendingAt')),
            h('b', null, localWhen(task.fireAtMs)),
            h('span', { className: phaseChipClass(task.phase) }, phaseLabel(t, task.phase)))
        : null

      var detail = []
      if (task) {
        if (draft && draft !== task.prompt) detail.push(h('p', { key: 'diff', className: 'psx-muted', style: { margin: 0 } }, t('replaceHint')))
      } else if (mode === 'offpeak') {
        if (!cfg) detail.push(h('p', { key: 'loading', className: 'psx-muted', style: { margin: 0 } }, t('loading')))
        else if (phaseNow && phaseNow.phase === 'base') detail.push(h('p', { key: 'base', className: 'psx-muted', style: { margin: 0 } }, t('nowBase')))
        else if (nextOffpeak && typeof nextOffpeak.minutesUntil === 'number' && nextOffpeak.minutesUntil <= 2) {
          detail.push(h('p', { key: 'now', className: 'psx-muted', style: { margin: 0 } }, t('nowOffpeak')))
        } else if (nextOffpeak && phaseNow && phaseNow.phase === 'offpeak') {
          detail.push(h('p', { key: 'edge', className: 'psx-muted', style: { margin: 0 } }, t('edgeOffpeak') + ' ' + displayWhen(nextOffpeak.date, nextOffpeak.time)))
        } else if (nextOffpeak) {
          detail.push(h('p', { key: 'next', className: 'psx-muted', style: { margin: 0 } },
            t('nextOffpeak') + ' ' + displayWhen(nextOffpeak.date, nextOffpeak.time) +
            (nextOffpeak.minutesUntil > 0 ? '（' + humanGap(nextOffpeak.minutesUntil) + t('after') + '）' : '')))
        }
      }
      if (!task && mode === 'custom' && customPhase) {
        if (customPast) detail.push(h('p', { key: 'past', className: 'psx-msg err', style: { margin: 0 } }, t('invalidFuture')))
        else if (customPhase.phase === 'peak' && customPhase.nextOffPeak) {
          detail.push(h('p', { key: 'peak', className: 'psx-muted', style: { margin: 0 } }, t('customPeakHint') + ' ' + displayWhen(customPhase.nextOffPeak.date, customPhase.nextOffPeak.time)))
        } else if (customPhase.weekend) {
          detail.push(h('p', { key: 'weekend', className: 'psx-muted', style: { margin: 0 } }, t('customWeekendNote')))
        } else if (customPhase.holiday) {
          detail.push(h('p', { key: 'holiday', className: 'psx-muted', style: { margin: 0 } }, t('customHolidayNote')))
        }
      } else if (!task && mode === 'custom' && phase && phase.error) {
        detail.push(h('p', { key: 'phaseErr', className: 'psx-msg err', style: { margin: 0 } }, phase.error))
      }

      var ruleText = (cfg && cfg.offPeakNote) || t('ruleFallback')
      var sourceText = cfg && cfg.source === 'cost-meter' ? t('ruleCostMeter') : cfg && cfg.source === 'plugin-config' ? t('ruleConfig') : t('ruleBuiltin')

      var chip = customPhase
        ? h('span', { className: phaseChipClass(customPhase.phase) }, phaseLabel(t, customPhase.phase))
        : null

      var timeRow = mode === 'offpeak'
        ? null
        : h('div', { className: 'psx-row' },
            h('input', {
              className: 'psx-input psx-date', type: 'date', value: date, 'aria-label': t('customHint'),
              onChange: function (event) { setDate(event.target.value); setError(''); setOk('') },
            }),
            h('input', {
              className: 'psx-input psx-time', type: 'time', value: time, 'aria-label': t('customHint'),
              onChange: function (event) { setTime(event.target.value); setError(''); setOk('') },
            }),
            chip
          )

      return h('div', { ref: cardRef },
        h('div', { className: 'psx-head' },
          h('span', { className: 'psx-title' }, t('title')),
          h('button', { type: 'button', className: 'psx-iconbtn', 'aria-label': t('close'), title: t('close'), onClick: closePopover }, h(CloseIcon))
        ),
        pendingLine,
        h('div', { className: 'psx-preview', title: draft || '' }, draft || t('draftEmpty')),
        detail,
        task ? null : h('div', { className: 'psx-row' },
          h('div', { className: 'psx-seg', role: 'tablist', 'aria-label': t('title') },
            h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === 'offpeak'), onClick: function () { setMode('offpeak'); setError(''); setOk('') } }, t('modeOffpeak')),
            h('button', {
              type: 'button', role: 'tab', 'aria-selected': String(mode === 'custom'),
              onClick: function () { setMode('custom'); setError(''); setOk('') },
            }, t('modeCustom'))
          ),
          mode === 'custom' ? null : null
        ),
        task ? null : timeRow,
        error ? h('p', { className: 'psx-msg err', role: 'alert', style: { margin: 0 } }, error) : null,
        ok ? h('p', { className: 'psx-msg ok', role: 'status', style: { margin: 0 } }, ok) : null,
        h('div', { className: 'psx-foot' },
          h('span', { className: 'psx-muted', title: ruleText + ' · ' + sourceText }, t('keepRunning')),
          h('div', { className: 'psx-foot-right' },
            task ? h('button', { type: 'button', className: 'psx-btn-ghost psx-btn-danger', disabled: busy, onClick: cancelTask }, t('cancelTimer')) : null,
            h('button', { type: 'button', className: 'psx-btn-primary', disabled: !canSubmit, onClick: submit }, busy ? t('loading') : task ? t('replace') : t('set'))
          )
        )
      )
    }

    function messageOf(err, t) {
      var message = err && err.message ? String(err.message) : String(err)
      if (!message || /Failed to fetch|NetworkError|Load failed/i.test(message)) return t('notReady')
      var code = String((err && err.code) || '')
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
          order: 90,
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

      installSendGuard(ctx)
    }

    return {
      inject: ['slots'],
      apply: apply,
    }
  },
})
