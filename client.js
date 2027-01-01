// dsh-prompt-scheduler — browser half.
//
// What is scheduled here is the SEND ACTION, not a message: at the chosen time
// this plugin presses send for you, so the message that leaves the composer is
// whatever is in it at that moment. Nothing about the text is stored by this
// plugin; setting or cancelling a timer never touches the composer. Only a
// successful send clears the draft, exactly as DSH's own send action does.
//
// Two seats:
//   conversation.input.right  the small clock button beside the send action
//   shell.overlay             the anchored popover (no mask, does not steal focus)
//
// The Host half only persists the deadline and computes peak/off-peak facts; the
// press itself has to happen here, in the page that owns the composer.
window.__ModuleLoader__.load({
  id: 'dsh-prompt-scheduler',
  factory(require) {
    var React = require('react')
    var h = React.createElement

    var API_PREFIX = '/__dsh-prompt-scheduler'
    var HEADER = { 'x-dsh-prompt-scheduler': '1' }
    var POPOVER_WIDTH = 320
    var EDGE = 8
    // 轮询只负责"对账"（另一个标签页/工具改了定时、或页面睡醒后补一次）。
    // 定时精度由本地 setTimeout 保证，所以没有定时时完全不需要 5 秒一次：
    // 5s × 常驻 = 720 次/小时；60s 时只有 60 次/小时（-92%）。
    var POLL_IDLE_MS = 60000
    var POLL_ARMED_MS = 15000
    var RETRY_MS = 5000
    var GRACE_MS = 5 * 60 * 1000
    var PRESETS_TTL_MS = 30000
    var DRAFT_GUARD_WINDOW_MS = 5000

    // ---------------------------------------------------------------- dictionaries
    var DICT = {
      zh: {
        button: '定时发送',
        buttonArmed: '已定时自动发送（点击查看）',
        title: '到点自动按发送',
        hint: '到点会替你在输入框里按一次发送——发的是届时输入框里的内容。',
        emptyHint: '输入框为空时不会发送，定时会自动取消。',
        modeOffpeak: '谷时',
        modeCustom: '自定义',
        nowOffpeak: '现在是谷价，约 1 分钟后按发送',
        edgeOffpeak: '距峰时不足 1 分钟，下一次谷时：',
        nextOffpeak: '下一次谷时：',
        nowBase: '当前渠道按平价计费。',
        armedAt: '将于 {time} 自动按发送',
        set: '设定',
        change: '改时间',
        cancelTimer: '取消定时',
        close: '关闭',
        created: '已设定，到点自动按发送',
        changed: '时间已更新',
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
        keepRunning: '需保持 DSH 页面打开',
        loading: '读取中…',
        errPrefix: '失败：',
        notReady: '定时服务未就绪，重启 DSH 后重试。',
        invalidFuture: '请选择未来的时间',
        invalidTime: '请输入有效的时间',
        missed: '已错过，定时已取消',
        skippedEmpty: '到点时输入框为空，已跳过',
        commandTimer: '定时发送…',
        commandTimerDesc: '到点替你按下发送',
        commandTimerOff: '取消定时发送',
        commandTimerOffDesc: '撤销当前的定时发送',
        minute: ' 分钟',
        hour: ' 小时',
        day: ' 天',
        gapLeft: '（',
        gapRight: '后）',
        othersPending: '其他会话还有 {n} 个定时（最近 {time}）——到点也会替你发送。',
        othersPendingLegacy: '其他会话还有 {n} 个定时（最近 {time}）——旧版 dsh 只能尝试发送，可能切换当前会话。',
        settingsTitle: '定时发送',
        settingsVersion: '版本',
        settingsConfig: '配置文件',
        settingsLog: '事件日志',
        settingsTimer: '定时数据',
        settingsRecent: '最近事件',
        settingsCopy: '复制',
        settingsCopied: '已复制',
        settingsRefresh: '刷新',
        settingsNoEvents: '暂无事件',
        settingsHint: '改配置可在这里保存（写入 config.json，立即生效）；复杂字段仍走文件。',
        settingsTimeZone: '时区',
        settingsFollowSystem: '跟随系统',
        settingsHolidays: '节假日（YYYY-MM-DD，每行一个）',
        settingsSave: '保存',
        settingsReset: '恢复默认',
        settingsSaved: '已保存并生效',
        settingsSaveFailed: '保存失败：',
        pickDate: '选择日期',
        pickTime: '选择时间',
        confirmPick: '确定',
        prevMonth: '上一月',
        nextMonth: '下一月',
      },
      en: {
        button: 'Send later',
        buttonArmed: 'Timed send armed (open)',
        title: 'Press send at a time',
        hint: 'At that time this plugin presses send for you — whatever is in the composer then gets sent.',
        emptyHint: 'An empty composer is skipped and the timer is cancelled.',
        modeOffpeak: 'Off-peak',
        modeCustom: 'Custom',
        nowOffpeak: 'Off-peak now — presses send in about a minute',
        edgeOffpeak: 'Peak starts within a minute. Next off-peak:',
        nextOffpeak: 'Next off-peak:',
        nowBase: 'This channel bills a flat rate.',
        armedAt: 'Presses send at {time}',
        set: 'Arm timer',
        change: 'Change time',
        cancelTimer: 'Cancel timer',
        close: 'Close',
        created: 'Armed — will press send automatically',
        changed: 'Time updated',
        cancelled: 'Timer cancelled',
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
        keepRunning: 'The DSH page must stay open',
        loading: 'Loading…',
        errPrefix: 'Failed: ',
        notReady: 'Scheduler unavailable — restart DSH and retry.',
        invalidFuture: 'Pick a future time',
        invalidTime: 'Enter a valid time',
        missed: 'Missed — timer cancelled',
        skippedEmpty: 'Composer was empty — skipped',
        commandTimer: 'Schedule a send…',
        commandTimerDesc: 'Press send for you at a set time',
        commandTimerOff: 'Cancel scheduled send',
        commandTimerOffDesc: 'Drop the armed timer',
        minute: ' min',
        hour: ' h',
        day: ' d',
        gapLeft: ' (',
        gapRight: ')',
        othersPending: 'Other sessions still hold {n} timer(s) (next {time}); they will be sent too.',
        othersPendingLegacy: 'Other sessions still hold {n} timer(s) (next {time}); this dsh build can only try, and may switch the open session.',
        settingsTitle: 'Timed send',
        settingsVersion: 'Version',
        settingsConfig: 'Config file',
        settingsLog: 'Event log',
        settingsTimer: 'Timer data',
        settingsRecent: 'Recent events',
        settingsCopy: 'Copy',
        settingsCopied: 'Copied',
        settingsRefresh: 'Refresh',
        settingsNoEvents: 'No events yet',
        settingsHint: 'Edited values are saved to config.json and apply immediately; complex fields still live in the file.',
        settingsTimeZone: 'Time zone',
        settingsFollowSystem: 'Follow system',
        settingsHolidays: 'Holidays (YYYY-MM-DD, one per line)',
        settingsSave: 'Save',
        settingsReset: 'Reset to defaults',
        settingsSaved: 'Saved and applied',
        settingsSaveFailed: 'Save failed: ',
        pickDate: 'Pick a date',
        pickTime: 'Pick a time',
        confirmPick: 'Done',
        prevMonth: 'Previous month',
        nextMonth: 'Next month',
      },
    }

    // ---------------------------------------------------------------- styles
    var STYLE = '' +
      '.psx-btn{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:999px;background:var(--dsw-specific-selector,transparent);color:var(--dsw-alias-label-secondary);cursor:pointer;position:relative;font-size:0;line-height:0;flex:none;transition:background-color var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease),color var(--ds-transition-duration,.2s) var(--ds-ease-in-out,ease)}' +
      '@media (hover: hover){.psx-btn:hover{background:var(--dsw-alias-interactive-bg-hover-solid,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}}' +
      '.psx-btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-brand-primary));outline-offset:1px}' +
      '.psx-btn::after{content:"";position:absolute;inset:-8px;border-radius:999px}.psx-btn[data-open="true"]{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}' +
      '.psx-dot{position:absolute;top:1px;right:1px;width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 2px var(--dsw-alias-bg-base);pointer-events:none}' +
      '.psx-pop{position:fixed;z-index:1200;display:flex}' +
      '.psx-card{cursor:grab;-webkit-app-region:no-drag}' +
      '.psx-head{touch-action:none}' +
      '.psx-card[data-dragging="true"]{cursor:grabbing;user-select:none}' +
      '.psx-pop>.psx-card{max-height:100%}' +
      '.psx-card{box-sizing:border-box;width:320px;max-width:calc(100vw - 16px);max-height:min(72vh,520px);overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:8px;padding:12px;animation:psx-in .1s ease-out;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-2);box-shadow:var(--dsw-elevation-prominent,0 3px 8px rgba(0,0,0,.06));color:var(--dsw-alias-label-primary);font-size:13px;line-height:18px}' +
      '.psx-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
      '.psx-title{font-size:13px;font-weight:500;color:var(--dsw-alias-label-primary)}' +
      '.psx-iconbtn{display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;flex:none}' +
      '@media (hover: hover){.psx-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary)}}' +
      '.psx-muted{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-other{color:var(--dsw-alias-state-warn-primary)}' +
      '.psx-set{display:flex;flex-direction:column;gap:8px;font-size:12px;line-height:17px}' +
      '.psx-set-head{display:flex;align-items:center;gap:8px}.psx-set-head strong{margin-right:auto}' +
      '.psx-set-row{display:flex;align-items:center;gap:8px}' +
      '.psx-set-k{width:72px;flex:none;color:var(--dsw-alias-label-secondary)}' +
      '.psx-set-v{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-mono,ui-monospace,monospace);font-size:11px}' +
      '.psx-set-form{display:flex;flex-direction:column;gap:6px;margin-top:2px}' +
      '.psx-set-field{display:flex;align-items:flex-start;gap:8px}.psx-set-field .psx-set-k{padding-top:5px}' +
      '.psx-set-input{flex:1;min-width:0}' +
      '.psx-set-area{flex:1;min-width:0;height:auto;padding:6px 8px;resize:vertical;line-height:17px}' +
      '.psx-set-actions{display:flex;gap:8px;padding-left:80px}' +
      '.psx-set-events ul{margin:4px 0 0;padding-left:16px}.psx-set-events li{margin:2px 0}' +
      '.psx-armed{display:flex;align-items:center;flex-wrap:wrap;gap:4px;font-size:13px;line-height:18px}' +
      '.psx-armed>b{font-variant-numeric:tabular-nums;font-weight:600}' +
      '.psx-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
      '.psx-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}' +
      '.psx-seg>button{height:24px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary));font:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer;transition:background-color var(--ds-transition-duration,.15s) var(--ds-ease-in-out,ease),color var(--ds-transition-duration,.15s) var(--ds-ease-in-out,ease)}' +
      '.psx-seg>button[aria-selected="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-soft,0 1px 2px rgba(0,0,0,.06))}' +
      '.psx-input{box-sizing:border-box;height:28px;padding:0 6px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;outline:none;color-scheme:light dark}' +
      '.psx-input:focus{border-color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary))}.psx-input{transition:border-color var(--ds-transition-duration,.15s) var(--ds-ease-in-out,ease)}' +
      '.psx-field{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;font-variant-numeric:tabular-nums;transition:border-color var(--ds-transition-duration,.15s) var(--ds-ease-in-out,ease),background-color var(--ds-transition-duration,.15s) var(--ds-ease-in-out,ease)}' +
      '@media (hover: hover){.psx-field:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}}' +
      '.psx-field[data-open="true"]{border-color:var(--dsw-alias-state-business-primary,var(--dsw-alias-brand-primary))}' +
      '.psx-field>svg{opacity:.7;flex:none}' +
      '.psx-panel{margin-top:6px;padding:8px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-1)}' +
      '.psx-cal-head{display:flex;align-items:center;justify-content:space-between;gap:4px;margin-bottom:4px}' +
      '.psx-cal-label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-primary)}' +
      '.psx-cal-nav{display:grid;place-items:center;width:22px;height:22px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:13px;line-height:1}' +
      '@media (hover: hover){.psx-cal-nav:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}}' +
      '.psx-cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}' +
      '.psx-cal-wd{display:grid;place-items:center;height:20px;font-size:10px;line-height:14px;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary))}' +
      '.psx-cal-day{height:26px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1;cursor:pointer;font-variant-numeric:tabular-nums}' +
      '@media (hover: hover){.psx-cal-day:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2))}}' +
      '.psx-cal-day[aria-selected="true"]{background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff)}' +
      '.psx-cal-day[data-today="true"]{box-shadow:inset 0 0 0 1px var(--dsw-alias-brand-primary)}' +
      '.psx-wheel{display:flex;gap:6px;height:84px;position:relative}' +
      '.psx-wheel::before{content:"";position:absolute;left:2px;right:2px;top:28px;height:28px;border-radius:var(--dsw-radius-sm,6px);border-top:0.5px solid var(--dsw-alias-border-l4);border-bottom:0.5px solid var(--dsw-alias-border-l4);pointer-events:none;z-index:0}' +
      '.psx-wheel-col{flex:1;overflow-y:auto;scroll-snap-type:y mandatory;scrollbar-width:none;padding:28px 0;position:relative;z-index:1;overscroll-behavior:contain;-webkit-mask-image:linear-gradient(transparent,#000 18%,#000 82%,transparent);mask-image:linear-gradient(transparent,#000 18%,#000 82%,transparent)}' +
      '.psx-wheel-col::-webkit-scrollbar{display:none}' +
      '.psx-wheel-item{display:grid;place-items:center;height:28px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer;scroll-snap-align:center;font-variant-numeric:tabular-nums;width:100%}' +
      '.psx-wheel-item[aria-selected="true"]{color:var(--dsw-alias-label-primary);font-weight:600}' +
      '.psx-wheel-foot{display:flex;justify-content:flex-end;margin-top:6px}' +
      '.psx-chip{display:inline-flex;align-items:center;padding:1px 7px;border:0;border-radius:999px;font-size:11px;line-height:16px;font-weight:500;white-space:nowrap}' +
      '.psx-chip.ok{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}' +
      '.psx-chip.warn{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}' +
      '.psx-chip.flat{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}' +
      '.psx-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap;min-width:0}' +
      '.psx-foot-note{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}' +
      '.psx-foot-right{display:flex;align-items:center;gap:6px;flex:0 0 auto;margin-left:auto}' +
      '.psx-btn-primary{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary));color:var(--dsw-alias-label-primary-foreground,#fff);font:inherit;font-size:12px;line-height:18px;font-weight:500;cursor:pointer}' +
      '.psx-btn-primary:disabled{opacity:.4;cursor:not-allowed}' +
      '.psx-btn-ghost{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}' +
      '@media (hover: hover){.psx-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-1))}}' +
      '.psx-btn-danger{color:var(--dsw-alias-state-error-primary)}' +
      '.psx-msg{font-size:12px;line-height:17px}' +
      '.psx-msg.err{color:var(--dsw-alias-state-error-primary)}' +
      '.psx-msg.ok{color:var(--dsw-alias-state-success-primary)}' +
      '@keyframes psx-in{from{opacity:0;transform:scale(.99)}to{opacity:1;transform:none}}' +
      '@media (prefers-reduced-motion: reduce){.psx-btn,.psx-iconbtn,.psx-btn-ghost,.psx-btn-primary{transition:none}.psx-card{animation:none}}' +
      // Touch layouts: dsh's responsive rules put a 16px floor on text fields
      // under a coarse pointer (iOS focus zoom) and keep tap targets generous.
      '@media (pointer: coarse) and (hover: none){.psx-card{width:min(340px,calc(100vw - 20px));max-height:min(58vh,460px);padding:14px}.psx-input{height:40px;font-size:16px}.psx-field{height:40px;padding:0 12px;font-size:14px}.psx-cal-day{height:34px;font-size:14px}.psx-btn-primary,.psx-btn-ghost{height:40px;padding:0 16px;font-size:14px}.psx-seg>button{height:36px;font-size:13px}.psx-iconbtn{width:36px;height:36px}}'

    // ---------------------------------------------------------------- plugin context
    var pluginCtx = null
    var capability = { conversationScope: null }
    var background = { busy: false, queue: [], previous: null }
    // 会话 -> 最近一次见到的草稿文本（仅内存，仅用于"不切视图静默发送"）。
    var draftMirror = {}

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
      return React.useCallback(function (key) {
        var d = DICT[lang] || DICT.zh
        return d[key] !== undefined ? d[key] : key
      }, [lang])
    }

    // ---------------------------------------------------------------- store
    var store = {
      state: { open: false, sessionId: null, draft: '', anchor: null, timer: null, otherTimers: [], rev: 0 },
      listeners: new Set(),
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
    function closePopover() { patch({ open: false }) }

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
            var err = new Error((data && (data.message || data.code)) || ('HTTP ' + res.status))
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

    // ---------------------------------------------------------------- host reads
    /**
     * 峰谷快照缓存 30 秒：卡片反复开关时不必每次都问 Host。
     * 快照里只有相位/窗口这类慢变数据，30 秒的偏差对"选谷时"没有影响。
     * v0.6.0 起 /presets 与 /phase 合并成 /snapshot（带 date/time 时结果在 target）。
     */
    var presetsCache = { at: 0, data: null }
    function loadPresets() {
      if (presetsCache.data && Date.now() - presetsCache.at < PRESETS_TTL_MS) {
        return Promise.resolve(presetsCache.data)
      }
      return callHost('/snapshot', {}).then(function (data) {
        presetsCache = { at: Date.now(), data: data }
        return data
      })
    }

    /**
     * 所有"清掉这条 deadline"的地方都走这里：路径与可选 reason 只在一处，
     * 换路由/加参数时不会漏改（历史上这里有 4 个各自拼路径的调用点）。
     */
    function requestTimerClear(sessionId, reason) {
      var payload = { sessionId: sessionId }
      if (reason) payload.reason = reason
      return callHost('/timer/clear', payload)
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
      if (hours < 24) return hours + d.hour + (rest ? ' ' + rest + d.minute : '')
      return Math.floor(hours / 24) + d.day
    }
    function displayWhen(date, time) { return String(date || '') + ' ' + shortClock(time) }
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

    // ---------------------------------------------------------------- icons
    function ClockIcon(size) {
      var s = size || 16
      return h('svg', { width: s, height: s, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 8, cy: 8.6, r: 5.4, stroke: 'currentColor', strokeWidth: 1.4 }),
        h('path', { d: 'M8 5.6v3.1l2.3 1.5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M5.7 3.1 4.6 1.9M10.3 3.1l1.1-1.2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })
      )
    }
    function CalendarIcon(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 2.6, y: 3.6, width: 10.8, height: 9.8, rx: 2, stroke: 'currentColor', 'stroke-width': 1.3 }),
        h('path', { d: 'M2.6 6.6 H13.4 M5.6 2.6 V4.6 M10.4 2.6 V4.6', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' })
      )
    }
    function CloseIcon() {
      return h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M3.5 3.5l9 9M12.5 3.5l-9 9', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })
      )
    }

    // ---------------------------------------------------------------- pressing send
    // The press has to hit the real composer action: click its send button, and
    // fall back to a synthetic Enter on the editor when no labelled button exists.
    function visible(element) {
      if (!element || !element.getBoundingClientRect) return false
      var rect = element.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    }
    function composerCard() {
      return document.querySelector('[data-composer-card]')
    }
    function labelledSendButton(scope) {
      var root = scope || document
      var nodes = root.querySelectorAll('button, [role="button"]')
      var best = null
      var bestScore = -1
      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i]
        if (node.classList && (node.classList.contains('psx-btn') || node.classList.contains('psx-card'))) continue
        if (node.disabled) continue
        if (!visible(node)) continue
        var name = String(node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || '')
        if (!/发送|send|submit|提交/i.test(name)) continue
        var rect = node.getBoundingClientRect()
        // Prefer the candidate closest to the bottom-right corner of the card.
        var score = rect.bottom + rect.right / 10
        if (score > bestScore) { bestScore = score; best = node }
      }
      return best
    }
    function composerEditor() {
      var card = composerCard()
      if (card) {
        var inside = card.querySelector('[contenteditable="true"]')
        if (inside && visible(inside)) return inside
      }
      var nodes = document.querySelectorAll('[contenteditable="true"]')
      var best = null
      var bestTop = -1
      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i]
        if (!visible(node)) continue
        var rect = node.getBoundingClientRect()
        if (rect.top < (window.innerHeight || 768) * 0.3) continue
        if (rect.top > bestTop) { bestTop = rect.top; best = node }
      }
      return best
    }
    function pressSend() {
      var card = composerCard()
      var button = card ? labelledSendButton(card) : null
      if (!button) button = labelledSendButton(document)
      if (button) {
        try { button.click(); return 'button' } catch (e) { /* fall through */ }
      }
      var editor = composerEditor()
      if (editor) {
        try {
          editor.focus()
          editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true }))
          return 'enter'
        } catch (e) { /* fall through */ }
      }
      return ''
    }

    // ---------------------------------------------------------------- timer engine
    var engine = {
      timeout: null,
      firing: false,
      sessionId: null,
      firingWatch: null,
      pollTimer: null,
      syncing: null,
      syncQueued: false,
      reportedOthers: null,
      foreignTimer: null,
    }

    /**
     * 火控锁的唯一写入口：开锁时挂一个看门狗。
     * 到点按发送这条路上有几次网络往返，任何一次异常没收敛都会让 firing 永远为 true，
     * 之后到这里就被 `if (engine.firing) return` 挡掉——表现是"定时还在、但永远不再发"。
     */
    function holdFiring(on) {
      if (engine.firingWatch !== null) { clearTimeout(engine.firingWatch); engine.firingWatch = null }
      engine.firing = !!on
      if (on) {
        engine.firingWatch = setTimeout(function () {
          engine.firingWatch = null
          engine.firing = false
          try { syncTimer() } catch (e) { /* 下一轮轮询会再试 */ }
        }, 15000)
      }
    }

    function clearEngineTimer() {
      if (engine.timeout !== null) { clearTimeout(engine.timeout); engine.timeout = null }
    }
    /**
     * 给"别的会话最早的 deadline"单独上本地闹钟。
     *
     * 以前只靠当前会话的轮询（空闲 60 秒一次）去顺带发现别人的定时，
     * 实测到点晚了 28 秒（events.log: latencyMs 28039）。现在精确到点，
     * 闹钟响了就重新同步一次，由 handleForeignDeadlines 去执行。
     */
    function armForeignTimer(others) {
      if (engine.foreignTimer !== null) {
        clearTimeout(engine.foreignTimer)
        engine.foreignTimer = null
      }
      if (!others || others.length === 0) return
      var earliest = null
      for (var i = 0; i < others.length; i += 1) {
        var item = others[i]
        if (!item || typeof item.fireAtMs !== 'number') continue
        if (earliest === null || item.fireAtMs < earliest) earliest = item.fireAtMs
      }
      if (earliest === null) return
      var delay = Math.max(0, earliest - Date.now()) + 80
      if (delay > 60000) return // 超过一分钟交给下一次轮询，避免长时间挂着一个定时器
      engine.foreignTimer = setTimeout(function () {
        engine.foreignTimer = null
        syncTimer()
      }, delay)
    }

    function armEngine() {
      clearEngineTimer()
      var timer = store.state.timer
      if (timer && store.state.sessionId) {
        var delay = timer.fireAtMs - Date.now()
        if (delay > 0) {
          engine.timeout = setTimeout(function () { fireNow('timer') }, Math.min(delay, 0x7fffffff))
        }
      }
      // Overdue timers are handled by the poll loop (grace + retries).
      // 定时状态变了 → 轮询节奏也跟着变（有没有定时决定 15s / 60s）。
      schedulePoll()
    }

    /**
     * 自适应轮询：有定时 15s、没定时 60s。用 setTimeout 链而不是 setInterval，
     * 这样节奏可变、也不会在上一次请求还没回来时叠加。
     */
    function schedulePoll(delay) {
      if (engine.pollTimer !== null) clearTimeout(engine.pollTimer)
      var hasOtherTimers = (store.state.otherTimers || []).length > 0
      var wait = typeof delay === 'number' ? delay : store.state.timer || hasOtherTimers ? POLL_ARMED_MS : POLL_IDLE_MS
      engine.pollTimer = setTimeout(pollTick, Math.max(0, wait))
    }
    function pollTick() {
      engine.pollTimer = null
      if (document.hidden) { schedulePoll(); return }
      syncTimer().then(function () { schedulePoll() }, function () { schedulePoll() })
    }
    // 多标签页抢占：同一 deadline 只有第一个标签页真的提交；其他标签页见到标记就只记一条
    // claimed-elsewhere 并清掉 deadline。标记里带本标签页自己的 id，这样同一标签页在
    // press-failed 后重试仍然算自己人（旧实现把重试误判成"别的标签页已发"）。
    var fireTabId = null
    function ownFireTabId() {
      if (fireTabId) return fireTabId
      try {
        var stored = window.sessionStorage.getItem('psx:fire-tab')
        if (stored) { fireTabId = stored; return fireTabId }
      } catch (e) { /* storage unavailable */ }
      fireTabId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
      try { window.sessionStorage.setItem('psx:fire-tab', fireTabId) } catch (e) { /* ignore */ }
      return fireTabId
    }
    function claimFire(sessionId, fireAtMs) {
      try {
        var prefix = 'psx:fire:' + sessionId + ':'
        var key = prefix + fireAtMs
        var storage = window.localStorage
        var existing = storage.getItem(key)
        if (existing) return existing.split('|')[0] === ownFireTabId()
        for (var i = storage.length - 1; i >= 0; i -= 1) {
          var existingKey = storage.key(i)
          if (existingKey && existingKey.indexOf(prefix) === 0) storage.removeItem(existingKey)
        }
        storage.setItem(key, ownFireTabId() + '|' + String(Date.now()))
        return true
      } catch (e) {
        return true
      }
    }

    function finishClear() {
      var sessionId = store.state.sessionId
      // 成功/失败都要解锁并收起卡片：定时已经没了，卡片继续停在"打开"状态只会让下一次
      // 点击变成"先关掉一个看不见的卡片"，看起来就像按钮失灵。
      var done = function () {
        holdFiring(false)
        patch({ timer: null, open: false, rev: store.state.rev + 1 })
        armEngine()
      }
      try {
        requestTimerClear(sessionId).then(done, done)
      } catch (e) {
        done()
      }
    }
    /**
     * 到点结局回报：Host 只记一行事件日志，不改 timer.json、不做副作用。
     * 这是"发没发、为什么没发"的唯一直接证据，所以每个分支都要报。
     */
    function reportFire(sessionId, timer, outcome, method, detail) {
      if (!sessionId) return
      var payload = { sessionId: sessionId, outcome: outcome }
      if (timer && typeof timer.fireAtMs === 'number') {
        payload.fireAtMs = timer.fireAtMs
        payload.latencyMs = Date.now() - timer.fireAtMs
      }
      if (method) payload.method = method
      if (detail) payload.detail = detail
      try {
        callHost('/timer/report', payload).catch(function () { /* host half may be reloading */ })
      } catch (e) { /* reporting must never break the fire path */ }
    }

    /**
     * 用户抢在定时之前自己把消息发了：立刻作废这条定时。
     * 不这么做的话，到点它会去按发送，把**那时候输入框里的内容**（可能是刚打了一半的字）发出去，
     * 而用户显然已经用行动表示"我不等了"。
     */
    function cancelForManualSend() {
      var sessionId = store.state.sessionId
      var timer = store.state.timer
      if (!sessionId || !timer) return
      try {
        console.info('[prompt-scheduler] manual send detected, timer cancelled', {
          fireAtMs: timer.fireAtMs,
          earlyByMs: timer.fireAtMs - Date.now(),
        })
      } catch (e) { /* no console */ }
      try {
        requestTimerClear(sessionId, 'manual-send').catch(function () { /* host half may be reloading */ })
      } catch (e) { /* clearing is best effort */ }
      clearEngineTimer()
      patch({ timer: null, open: false, rev: store.state.rev + 1 })
    }

    function fireNow(reason) {
      if (engine.firing) return
      var timer = store.state.timer
      var sessionId = store.state.sessionId
      if (!timer || !sessionId) return
      var overdue = Date.now() - timer.fireAtMs
      if (reason !== 'timer' && overdue <= -1000) return
      if (overdue > GRACE_MS) {
        // Too late to mean anything: drop the timer instead of sending stale input.
        holdFiring(true)
        reportFire(sessionId, timer, 'skipped-overdue', '', 'overdue ' + Math.round(overdue / 1000) + 's')
        finishClear()
        return
      }
      if (!String(store.state.draft || '').trim()) {
        holdFiring(true)
        reportFire(sessionId, timer, 'skipped-empty', '', 'composer was empty')
        finishClear()
        return
      }
      // Hold the lock across press → clear so a concurrent poll cannot press twice.
      holdFiring(true)
      if (!claimFire(sessionId, timer.fireAtMs)) {
        reportFire(sessionId, timer, 'claimed-elsewhere', '', 'another tab owned the deadline')
        finishClear()
        return
      }
      var method = pressSend()
      if (!method) {
        // 当前视图没有可点的发送键（例如面板切走/输入区未挂载）或点击/Enter 都没命中：
        // 只要 DSH 的按会话输入机可用，就改走它提交同一会话的草稿——仍然是"按发送"，
        // 不依赖 DOM，也不会留下一条被误报为失败的定时。
        var legacyPressFailed = function (reason) {
          reportFire(sessionId, timer, 'press-failed', '', reason || 'send button and Enter fallback both missed')
          holdFiring(false)
        }
        var activeTarget = { sessionId: sessionId, fireAtMs: timer.fireAtMs }
        var started = tryComposerSubmit(activeTarget, function (reason) {
          legacyPressFailed('send button and Enter fallback both missed; composer input unavailable: ' + reason)
        }, function (outcome) {
          holdFiring(false)
          if (outcome === 'sent' || outcome === 'skipped-empty' || outcome === 'skipped-overdue') {
            if (store.state.timer && store.state.timer.fireAtMs === timer.fireAtMs) {
              patch({ timer: null, open: false, rev: store.state.rev + 1 })
              armEngine()
            }
          }
        })
        if (started) return
        legacyPressFailed()
        return
      }
      reportFire(sessionId, timer, 'sent', method, '')
      finishClear()
    }
    /**
     * 拉一次 Host 上的 deadline。并发调用会被合并成一次（点击、轮询、可见性经常撞在一起），
     * 返回 Promise 以便调用方接着调度。
     */
    /** 取 uiWorkspace（懒解析；老版本或测试环境可能没有）。 */
    function workspaceNav() {
      try {
        return pluginCtx && pluginCtx.get ? pluginCtx.get('uiWorkspace') : undefined
      } catch (e) {
        return undefined
      }
    }

    /** 当前 dsh 是否提供按会话 composer 输入机（0.2.2-rc.* 起；0.2.1-rc.5 没有）。 */
    function composerInputAvailable() {
      try {
        var sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : null
        var conversation = pluginCtx && pluginCtx.get ? pluginCtx.get('conversation') : null
        return !!(
          sessions && typeof sessions.retain === 'function' && typeof sessions.binding === 'function' &&
          conversation && conversation.input && typeof conversation.input.for === 'function'
        )
      } catch (e) {
        return false
      }
    }

    // ---------------------------------------------------------------- draft move guard
    // DSH 0.4's workspace picker on the new-conversation page moves the current blank
    // Session's draft into the target workspace's blank Session: it clears the source
    // draft and overwrites whatever draft the target already had. Timers send each
    // Session's own persisted draft, so after that move one timer fires empty and
    // another sends the wrong text. DSH exposes no hook to decline that move, so we
    // observe the conversation-draft persistence writes and undo that destructive
    // overwrite: both Sessions keep the drafts they had before the switch.
    //
    // Deliberately narrow:
    //   - only localStorage keys `dsh.conversation.<sessionId>`;
    //   - only when a Session is cleared and, within a few seconds, the exact same
    //     draft snapshot appears in another Session;
    //   - only for blank Sessions (the new-conversation workspace picker);
    //   - only when the source had no attachments (DSH owns their file previews and
    //     rebinds them internally; plain text, references, quotes and command chips
    //     are restored intact from the stored DraftSnapshot).
    var draftMoveGuard = {
      installed: false,
      originalSetItem: null,
      wrappedSetItem: null,
      restoring: 0,
      sourceClears: {},
      timers: [],
    }
    var draftAttachmentCount = {}

    function guardStableJson(value) {
      if (value === null || typeof value !== 'object') return JSON.stringify(value)
      if (Array.isArray(value)) {
        var arr = []
        for (var i = 0; i < value.length; i += 1) arr.push(guardStableJson(value[i]))
        return '[' + arr.join(',') + ']'
      }
      var keys = Object.keys(value).sort()
      var out = []
      for (var j = 0; j < keys.length; j += 1) out.push(JSON.stringify(keys[j]) + ':' + guardStableJson(value[keys[j]]))
      return '{' + out.join(',') + '}'
    }
    function guardDraftOf(conversation) {
      if (!conversation || typeof conversation !== 'object') return null
      var candidate = conversation.draft
      if (typeof candidate === 'string') return { raw: candidate, text: candidate }
      if (candidate && typeof candidate === 'object' && typeof candidate.text === 'string') return { raw: candidate, text: candidate.text }
      return null
    }
    function guardSameDraft(a, b) {
      if (!a || !b) return false
      return guardStableJson(a) === guardStableJson(b)
    }
    function guardClone(value) {
      try { return JSON.parse(JSON.stringify(value)) } catch (e) { return value }
    }
    function guardParse(raw) {
      if (!raw) return null
      try { var value = JSON.parse(raw); return value && typeof value === 'object' ? value : null } catch (e) { return null }
    }
    function guardWriteDraft(storage, sessionId, draftRaw) {
      var key = CONVERSATION_DRAFT_PREFIX + sessionId
      var conversation = guardParse(storage.getItem(key))
      if (!conversation) conversation = { draft: { text: '', references: [] }, view: null, viewRequest: null }
      conversation.draft = draftRaw
      var original = draftMoveGuard.originalSetItem
      if (original) original.call(storage, key, JSON.stringify(conversation))
      else storage.setItem(key, JSON.stringify(conversation))
    }
    function guardSessionIsBlank(sessionId) {
      try {
        var sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : null
        var snapshot = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function' ? sessions.list.getSnapshot() : null
        var row = snapshot && snapshot.byId ? snapshot.byId[sessionId] : null
        if (!row) return true
        return row.blank === true
      } catch (e) {
        return true
      }
    }
    function guardRestoreShell(sessionId, draftRaw) {
      var sessions = null
      var conversation = null
      try {
        sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : null
        conversation = pluginCtx && pluginCtx.get ? pluginCtx.get('conversation') : null
      } catch (e) { return }
      if (!sessions || typeof sessions.retain !== 'function' || typeof sessions.binding !== 'function' ||
          !conversation || !conversation.input || typeof conversation.input.for !== 'function') return
      var ref = null
      try { ref = sessions.retain(sessionId, { source: 'draft', connection: false }) } catch (e) { return }
      function release() {
        try {
          if (ref && typeof ref.release === 'function') ref.release()
          else if (ref && typeof ref.releaseReference === 'function') ref.releaseReference()
        } catch (e) { /* best effort */ }
        ref = null
      }
      Promise.resolve(ref && ref.ready !== undefined ? ref.ready : undefined).then(function () {
        try {
          var binding = sessions.binding(sessionId)
          if (!binding || !binding.ctx) return
          var input = conversation.input.for(binding.ctx)
          if (!input || !input.state || typeof input.state.getSnapshot !== 'function' || typeof input.setDraft !== 'function') return
          var snap = input.state.getSnapshot()
          if (snap && snap.phase && snap.phase !== 'plain' && snap.phase !== 'claimed') return
          draftMoveGuard.restoring += 1
          try { input.setDraft(draftRaw) } finally { draftMoveGuard.restoring -= 1 }
        } catch (e) { /* best effort */ }
        release()
      }, release)
    }
    function guardScheduleRestore(sessionId, draftRaw) {
      var timer = setTimeout(function () {
        var at = draftMoveGuard.timers.indexOf(timer)
        if (at >= 0) draftMoveGuard.timers.splice(at, 1)
        guardRestoreShell(sessionId, draftRaw)
      }, 30)
      draftMoveGuard.timers.push(timer)
    }
    function guardAfterDraftWrite(storage, key, oldRaw, newRaw) {
      if (draftMoveGuard.restoring > 0) return
      if (key.indexOf(CONVERSATION_DRAFT_PREFIX) !== 0) return
      var sessionId = key.slice(CONVERSATION_DRAFT_PREFIX.length)
      if (!sessionId) return
      var oldDraft = guardDraftOf(guardParse(oldRaw))
      var newDraft = guardDraftOf(guardParse(newRaw))
      if (!oldDraft && !newDraft) return
      var now = Date.now()
      var oldText = oldDraft ? oldDraft.text : ''
      var newText = newDraft ? newDraft.text : ''
      if (newText !== '') delete draftMoveGuard.sourceClears[sessionId]
      if (oldText !== '' && newText === '') {
        draftMoveGuard.sourceClears[sessionId] = { draft: guardClone(oldDraft.raw), at: now }
        return
      }
      if (newText === '' || !newDraft) return
      if (oldDraft && guardSameDraft(oldDraft.raw, newDraft.raw)) return
      var sourceId = ''
      var pending = draftMoveGuard.sourceClears
      var ids = Object.keys(pending)
      for (var i = 0; i < ids.length; i += 1) {
        var id = ids[i]
        if (id === sessionId) continue
        var entry = pending[id]
        if (!entry || now - entry.at > DRAFT_GUARD_WINDOW_MS) { delete pending[id]; continue }
        if (!guardSameDraft(entry.draft, newDraft.raw)) continue
        if (draftAttachmentCount[id] !== 0) continue
        if (!guardSessionIsBlank(id) || !guardSessionIsBlank(sessionId)) continue
        var sourceDraft = guardDraftOf(guardParse(storage.getItem(CONVERSATION_DRAFT_PREFIX + id)))
        if (sourceDraft && sourceDraft.text !== '') continue
        sourceId = id
        break
      }
      if (!sourceId) return
      var pendingEntry = pending[sourceId]
      delete pending[sourceId]
      var targetDraft = oldDraft ? guardClone(oldDraft.raw) : { text: '', references: [] }
      var sourceDraftRaw = guardClone(pendingEntry.draft)
      var previousRestoring = draftMoveGuard.restoring
      draftMoveGuard.restoring += 1
      try {
        guardWriteDraft(storage, sessionId, targetDraft)
        guardWriteDraft(storage, sourceId, sourceDraftRaw)
      } finally {
        draftMoveGuard.restoring = previousRestoring
      }
      guardScheduleRestore(sessionId, targetDraft)
      guardScheduleRestore(sourceId, sourceDraftRaw)
    }
    function installDraftMoveGuard() {
      if (draftMoveGuard.installed) return
      var proto = null
      try { proto = window.Storage && window.Storage.prototype } catch (e) { proto = null }
      if (!proto || typeof proto.setItem !== 'function') return
      var original = proto.setItem
      draftMoveGuard.originalSetItem = original
      var wrapped = function (key, value) {
        if (draftMoveGuard.restoring > 0) return original.apply(this, arguments)
        var oldRaw = null
        var isLocalDraft = false
        try {
          isLocalDraft = this === window.localStorage && typeof key === 'string' && key.indexOf(CONVERSATION_DRAFT_PREFIX) === 0
          if (isLocalDraft) oldRaw = this.getItem(key)
        } catch (e) { isLocalDraft = false }
        var result = original.apply(this, arguments)
        if (isLocalDraft) {
          try { guardAfterDraftWrite(this, key, oldRaw, String(value)) } catch (e) { /* never break draft writes */ }
        }
        return result
      }
      draftMoveGuard.wrappedSetItem = wrapped
      proto.setItem = wrapped
      draftMoveGuard.installed = true
    }
    function uninstallDraftMoveGuard() {
      if (!draftMoveGuard.installed) return
      try {
        // Only unwind our own wrapper: another plugin may have patched setItem after us.
        if (window.Storage && window.Storage.prototype && draftMoveGuard.originalSetItem &&
            window.Storage.prototype.setItem === draftMoveGuard.wrappedSetItem) {
          window.Storage.prototype.setItem = draftMoveGuard.originalSetItem
        }
      } catch (e) { /* best effort */ }
      for (var i = 0; i < draftMoveGuard.timers.length; i += 1) clearTimeout(draftMoveGuard.timers[i])
      draftMoveGuard.timers = []
      draftMoveGuard.sourceClears = {}
      draftMoveGuard.originalSetItem = null
      draftMoveGuard.wrappedSetItem = null
      draftMoveGuard.installed = false
    }

    /** DSH 按会话持久化的 composer 草稿键（与 ui-conversation 的 readConversationDraft 同源）。 */
    var CONVERSATION_DRAFT_PREFIX = 'dsh.conversation.'
    /**
     * 清掉某个会话在浏览器里的持久化草稿。
     *
     * 自己用输入机 submit 一个未挂载的会话时，DSH 的提交机会把内存里的草稿清空，但只有已挂载的
     * ConversationView 才绑定了持久化回调；目标会话没挂载时，localStorage 里仍留着旧文本。
     * 下次打开就会“复活”。这里只清 draft，保留 view / viewRequest 等会话内其它偏好；
     * 本函数不转发草稿文本（提交由 DSH 输入机完成）。
     */
    function clearPersistedDraft(sessionId) {
      try {
        var key = CONVERSATION_DRAFT_PREFIX + sessionId
        var raw = window.localStorage.getItem(key)
        if (!raw) return false
        var parsed = JSON.parse(raw)
        if (!parsed || typeof parsed !== 'object') return false
        parsed.draft = { text: '', references: [] }
        draftMoveGuard.restoring += 1
        try { window.localStorage.setItem(key, JSON.stringify(parsed)) } finally { draftMoveGuard.restoring -= 1 }
        return true
      } catch (e) {
        return false
      }
    }

    /**
     * 给别的会话到点按发送：走 DSH 自己按会话的输入机（conversation.input.for(binding.ctx).submit）。
     *
     * 这条路径和用户在目标会话里按发送键走的是同一个提交机：排队/steer 政策、斜杠命令、
     * 引用序列化、成功后清草稿都由 DSH 自己完成。区别只是不经 DOM、不切视图，因此多个会话
     * 可以在同一时刻各自提交自己的草稿。它不保存消息快照：文本来自目标会话当时已持久化的草稿
     * （与打开它时 DSH 自己会恢复的内容一致）。
     *
     * @returns true 表示已接管（成功/失败都会自己上报）；false 表示当前 DSH 没有这套接口，
     *          调用方应退回旧的静默 / 切视图路径。
     */
    function tryComposerSubmit(item, onFallback, onDone) {
      if (!item || !item.sessionId) return false
      var sessions = null
      var conversation = null
      try {
        sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : null
        conversation = pluginCtx && pluginCtx.get ? pluginCtx.get('conversation') : null
      } catch (e) {
        return false
      }
      if (
        !sessions || typeof sessions.retain !== 'function' || typeof sessions.binding !== 'function' ||
        !conversation || !conversation.input || typeof conversation.input.for !== 'function'
      ) {
        capability.lastSilentReason = 'conversation.input facade unavailable'
        return false
      }

      var ref = null
      try {
        ref = sessions.retain(item.sessionId, { source: 'draft', connection: false })
      } catch (e) {
        capability.lastSilentReason = 'sessions.retain threw: ' + ((e && e.message) || e)
        return false
      }
      var settled = false
      var unsubscribe = null
      var timeout = null
      function release() {
        try {
          if (ref && typeof ref.release === 'function') ref.release()
          else if (ref && typeof ref.releaseReference === 'function') ref.releaseReference()
        } catch (e) { /* best effort */ }
        ref = null
      }
      function cleanup() {
        if (timeout !== null) { clearTimeout(timeout); timeout = null }
        if (unsubscribe) { try { unsubscribe() } catch (e) { /* ignore */ } unsubscribe = null }
      }
      function clearDeadline(outcome) {
        if (outcome !== 'sent' && outcome !== 'skipped-empty' && outcome !== 'skipped-overdue') return
        try {
          var reason = outcome === 'sent' ? 'fired-input' : outcome
          var done = function () { try { syncTimer() } catch (e) { /* next poll */ } }
          var pending = requestTimerClear(item.sessionId, reason)
          if (pending && typeof pending.then === 'function') pending.then(done, done)
          else done()
        } catch (e) { /* next poll retries the clear */ }
      }
      function finish(outcome, method, detail) {
        if (settled) return
        settled = true
        cleanup()
        reportFire(item.sessionId, item, outcome, method, detail)
        if (outcome === 'sent') {
          clearPersistedDraft(item.sessionId)
          try { delete draftMirror[item.sessionId] } catch (e) { /* ignore */ }
        }
        clearDeadline(outcome)
        if (outcome === 'press-failed' && engine.reportedOthers) {
          // 让 5 秒后的下一轮同步还有机会重试（仍受 5 分钟宽限约束）。
          // 不立刻删标记：并发触发的 syncTimer 会在一瞬间重复提交同一份草稿。
          var retryKey = item.sessionId + ':' + item.fireAtMs
          setTimeout(function () {
            try {
              if (engine.reportedOthers) delete engine.reportedOthers[retryKey]
              syncTimer()
            } catch (e) { /* next poll */ }
          }, RETRY_MS)
        }
        release()
        if (typeof onDone === 'function') {
          try { onDone(outcome) } catch (e) { /* finishing must not break reporting */ }
        }
      }
      function fallbackAfterStart(reason) {
        if (settled) return
        settled = true
        cleanup()
        release()
        capability.lastSilentReason = reason
        if (typeof onFallback === 'function') onFallback(reason)
      }

      Promise.resolve(ref.ready).then(function () {
        if (settled) return
        var binding = null
        var input = null
        try { binding = sessions.binding(item.sessionId) } catch (e) { binding = null }
        if (!binding || !binding.ctx) { fallbackAfterStart('no bound session after retain'); return }
        try {
          input = conversation.input.for(binding.ctx)
          if (!input || typeof input.submit !== 'function' || !input.state || typeof input.state.getSnapshot !== 'function') {
            fallbackAfterStart('conversation.input.for returned no usable input'); return
          }
        } catch (e) {
          fallbackAfterStart('conversation.input.for threw: ' + ((e && e.message) || e)); return
        }
        var snapshot = input.state.getSnapshot()
        var original = String(snapshot.draft || '')
        var overdue = Date.now() - item.fireAtMs
        if (overdue > GRACE_MS) {
          finish('skipped-overdue', '', 'overdue ' + Math.round(overdue / 1000) + 's')
          return
        }
        if (!original.trim()) {
          finish('skipped-empty', '', 'composer was empty')
          return
        }
        if (snapshot.phase && snapshot.phase !== 'plain') {
          finish('press-failed', '', 'composer is busy (' + snapshot.phase + ')')
          return
        }
        var seenBusy = false
        try {
          unsubscribe = input.state.subscribe(function () {
            if (settled) return
            var current = input.state.getSnapshot()
            if (current.phase !== 'plain') { seenBusy = true; return }
            if (!seenBusy) return
            var textNow = String(current.draft || '')
            // 成功：DSH 的 commit-draft 清空草稿；若用户在往返期间又敲了纯后缀，草稿会变成后缀。
            // 失败（Host 拒绝/传输异常）则原草稿保留，并可能在 notices 里留下错误。
            var accepted = textNow.trim() === '' || textNow !== original
            if (accepted) {
              finish('sent', 'composer-input', 'submitted through the target session composer')
            } else {
              var why = ''
              try {
                var notice = input.notices && typeof input.notices.getSnapshot === 'function' ? input.notices.getSnapshot() : null
                if (notice && notice.text) why = ': ' + String(notice.text).slice(0, 160)
              } catch (e) { /* ignore */ }
              finish('press-failed', '', 'composer kept the draft' + why)
            }
          })
        } catch (e) {
          finish('press-failed', '', 'watching composer state failed: ' + ((e && e.message) || e))
          return
        }
        timeout = setTimeout(function () {
          if (!settled) finish('press-failed', '', 'composer submission did not settle in 15s')
        }, 15000)
        try {
          input.submit('queue', 'click')
        } catch (e) {
          finish('press-failed', '', 'composer input submit threw: ' + ((e && e.message) || e))
        }
      }, function (error) {
        fallbackAfterStart('session retain not ready: ' + ((error && error.message) || error))
      })
      return true
    }

    /** 旧路径：先试带草稿镜像的直连 prompt，再排队等切视图点按钮。 */
    function dispatchForeignLegacy(item) {
      var silentTaken = trySilentSend(item, function () {})
      if (silentTaken) return
      if (capability.lastSilentReason) {
        try { reportFire(item.sessionId, item, 'skipped-inactive', '', 'silent path unavailable: ' + capability.lastSilentReason) } catch (e) { /* ignore */ }
        capability.lastSilentReason = ''
      }
      background.queue.push(item)
      drainBackgroundQueue()
    }

    /**
     * 属于别的会话、已经到点的定时。
     *
     * 优先让目标会话自己的 composer 输入机提交（不依赖视图挂载，多个会话可同时提交）；
     * 老版本没有那套接口时，才退回"切到目标会话点真实按钮再切回"的串行旧路径。
     */
    function handleForeignDeadlines(others) {
      if (!others || others.length === 0) return
      if (engine.reportedOthers === null) engine.reportedOthers = {}
      var nowMs = Date.now()
      for (var i = 0; i < others.length; i += 1) {
        var item = others[i]
        if (!item || !item.sessionId || !(item.fireAtMs <= nowMs)) continue
        var key = item.sessionId + ':' + item.fireAtMs
        if (engine.reportedOthers[key]) continue
        engine.reportedOthers[key] = true
        if (!claimFire(item.sessionId, item.fireAtMs)) {
          reportFire(item.sessionId, item, 'claimed-elsewhere', '', 'another tab owned the deadline')
          try {
            var clearedElsewhere = requestTimerClear(item.sessionId, 'claimed-elsewhere')
            if (clearedElsewhere && typeof clearedElsewhere.then === 'function') clearedElsewhere.then(syncTimer, syncTimer)
          } catch (e) { /* next poll */ }
          continue
        }
        // 新路径：目标会话自己的输入机；拿不到接口/句柄时再退回旧路径。
        var started = tryComposerSubmit(item, function () { dispatchForeignLegacy(item) })
        if (!started) dispatchForeignLegacy(item)
      }
    }

    function drainBackgroundQueue() {
      if (background.busy) return
      var next = background.queue.shift()
      if (!next) return
      background.busy = true
      sendInForeignSession(next, function () {
        background.busy = false
        drainBackgroundQueue()
      })
    }

    /**
     * 目标会话是否"可寻址"：sessions.list 里有它才说明它是一个真实会话。
     * 空白会话（还没发过第一条消息）不在列表里——对它 openSession 可能反而新建一个空白会话，
     * 造成"新对话消失 / 又出现一份草稿和定时"的副作用。
     * 查不到就当作"不知道"，不阻止发送（避免误伤）。
     */
    function sessionAddressable(sessionId) {
      try {
        var sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : undefined
        if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return true
        var snapshot = sessions.list.getSnapshot()
        var byId = snapshot && snapshot.byId
        if (!byId) return true
        return !!byId[sessionId]
      } catch (e) {
        return true
      }
    }

    /**
     * 尝试"不切视图"地发送到指定会话。
     *
     * 路径：sessions.binding(sessionId) 拿到会话句柄 → handle.prompt([{type:'text',text}], 'queue')。
     * dsh 自己的"手动发送"最终也走 session.prompt（conversation.send() 内部就是它）。
     * 文本来自我们在 composer 里镜像的草稿（仅内存）。
     *
     * 返回 true 表示已接管（成败都会自己上报）；false 表示不可用，调用方回退到"切过去发"。
     */
    function trySilentSend(item, done) {
      var text = ''
      try { text = String(draftMirror[item.sessionId] || '') } catch (e) { text = '' }
      if (!text.trim()) { capability.lastSilentReason = 'no mirrored draft for ' + item.sessionId; return false }
      var sessions = null
      try {
        sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : null
      } catch (e) {
        return false
      }
      if (!sessions || typeof sessions.binding !== 'function') { capability.lastSilentReason = 'sessions.binding unavailable'; return false }

      // 关键：未打开的会话"没有"会话对象（binding 返回空记录）。conversation 自己用
      // sessions.retain(address, { source, connection:false }) 来持有草稿会话——
      // retain 之后 binding(sessionId).session 才存在，才能 prompt。
      var release = null
      if (typeof sessions.retain === 'function' && item.sessionId) {
        try {
          release = sessions.retain(item.sessionId, { source: 'draft', connection: false })
        } catch (e) {
          try {
            release = sessions.retain(item.sessionId, {})
          } catch (e2) {
            capability.lastSilentReason = 'sessions.retain threw: ' + ((e2 && e2.message) || e2)
            return false
          }
        }
      }
      function releaseRetention() {
        try {
          if (typeof release === 'function') release()
          else if (release && typeof release.release === 'function') release.release()
        } catch (e) { /* best effort */ }
        release = null
      }
      var handle = null
      try {
        handle = sessions.binding(item.sessionId)
      } catch (e) {
        return false
      }
      // binding(id) 返回的是"绑定记录"：{ sessionId, session, eventSource, ctx }，
      // 真正的会话对象在 .session 上（prompt 在它身上）。老/新结构都兼容。
      var target = null
      try {
        if (handle && typeof handle.prompt === 'function') target = handle
        else if (handle && handle.session) target = handle.session
      } catch (e) {
        target = null
      }
      if (!target || typeof target.prompt !== 'function') {
        releaseRetention()
        capability.lastSilentReason =
          'no session.prompt (binding keys: ' +
          (function () { try { return Object.keys(handle || {}).join(',') } catch (e) { return '?' } })() +
          ')'
        return false
      }

      var settled = false
      function success() {
        if (settled) return
        settled = true
        releaseRetention()
        try { reportFire(item.sessionId, item, 'sent', 'silent', 'sent without switching views') } catch (e) { /* ignore */ }
        try { requestTimerClear(item.sessionId, 'fired-silent').catch(function () {}) } catch (e) { /* ignore */ }
        try { delete draftMirror[item.sessionId] } catch (e) { /* ignore */ }
        done()
      }
      function fallback(reason) {
        if (settled) return
        settled = true
        releaseRetention()
        // 静默路径不可用：交回"切过去发"的实现，并保留一句说明。
        sendInForeignSession(item, done, reason)
      }
      try {
        var result = target.prompt([{ type: 'text', text: text }], 'queue')
        if (result && typeof result.then === 'function') {
          result.then(function (value) {
            if (value && value.ok === false) fallback('session.prompt returned ' + (value.error && value.error.code))
            else success()
          }, function (error) {
            fallback('session.prompt failed: ' + ((error && error.message) || error))
          })
        } else {
          success()
        }
      } catch (e) {
        fallback('session.prompt threw: ' + ((e && e.message) || e))
        return true
      }
      return true
    }

    function sendInForeignSession(item, done, fallbackReason) {
      var nav = workspaceNav()
      var previous = background.previous || store.state.sessionId
      var finished = false

      function restore() {
        if (previous && nav && typeof nav.openSession === 'function' && previous !== item.sessionId) {
          try { nav.openSession(previous) } catch (e) { /* ignore */ }
        }
        background.previous = null
        done()
      }

      function finish(outcome, method, detail) {
        if (finished) return
        finished = true
        try { reportFire(item.sessionId, item, outcome, method, detail) } catch (e) { /* best effort */ }
        if (outcome === 'sent') {
          try { requestTimerClear(item.sessionId, 'fired-background').catch(function () {}) } catch (e) { /* ignore */ }
        }
        setTimeout(restore, 350)
      }

      if (!nav || typeof nav.openSession !== 'function' || !store.state.sessionId) {
        finish('skipped-inactive', '', 'cannot switch sessions here')
        return
      }
      if (document.hidden) {
        finish('skipped-inactive', '', 'page is in the background')
        return
      }
      if (!sessionAddressable(item.sessionId)) {
        // 空白/已删除的会话：切换没有意义（还会新建空白会话），直接明确告知并清掉这条 deadline。
        try { requestTimerClear(item.sessionId, 'skipped-inactive').catch(function () {}) } catch (e) { /* ignore */ }
        finish('skipped-inactive', '', 'target session is blank or no longer listed')
        return
      }

      background.previous = previous
      try {
        nav.openSession(item.sessionId)
      } catch (e) {
        finish('press-failed', '', 'openSession threw: ' + ((e && e.message) || e))
        return
      }

      var startedAt = Date.now()
      function poll() {
        if (finished) return
        if (Date.now() - startedAt > 1800) {
          finish('press-failed', '', 'composer did not become ready')
          return
        }
        if (store.state.sessionId === item.sessionId && composerCard() && labelledSendButton(document)) {
          if (!String(store.state.draft || '').trim()) {
            finish('skipped-empty', '', 'target session draft is empty')
            return
          }
          var method = pressSend()
          finish(method ? 'sent' : 'press-failed', method, 'sent from a background session' + (fallbackReason ? ' (silent fallback: ' + fallbackReason + ')' : ''))
          return
        }
        setTimeout(poll, 100)
      }
      setTimeout(poll, 120)
    }

    function syncTimer() {
      var sessionId = store.state.sessionId
      if (!sessionId) return Promise.resolve()
      engine.sessionId = sessionId
      if (engine.syncing) {
        engine.syncQueued = true
        return engine.syncing
      }
      engine.syncing = callHost('/timer', { sessionId: sessionId }).then(function (data) {
        if (store.state.sessionId !== sessionId) return
        var timer = data && data.timer ? data.timer : null
        var others = data && Array.isArray(data.otherTimers) ? data.otherTimers : []
        patch({ timer: timer, otherTimers: others })
        armEngine()
        armForeignTimer(others)
        handleForeignDeadlines(others)
        if (timer && Date.now() >= timer.fireAtMs) fireNow('poll')
      }).catch(function () { /* host half may be reloading */ }).then(function () {
        engine.syncing = null
        if (engine.syncQueued) {
          engine.syncQueued = false
          schedulePoll(0)
        }
      })
      return engine.syncing
    }
    /**
     * 只读能力探测：不改变任何状态。
     * 用来确认 dsh 客户端是否允许第三方插件（1）拿到 sessions 服务；
     * （2）拿到 scoped conversation 的 prompt（手动点击最终走的就是它）；
     * （3）草稿是否持久化在 localStorage（能读就能清）。
     */
    function probeCapabilities() {
      var out = {
        sessions: false,
        sessionMethods: [],
        scopeMethods: [],
        scopedPrompt: false,
        conversationService: '',
        conversationMethods: [],
        conversationScope: false,
        scopedPromptViaInject: false,
        uiWorkspace: '',
        openSession: '',
        composerProps: capability.composerProps || [],
        sessionKeys: capability.sessionKeys || [],
        sessionPrompt: capability.sessionPrompt || '',
        inputActions: capability.inputActions || [],
        sessionsBinding: '',
        sessionsRetain: '',
        sessionsSubagentAddress: '',
        bindingType: '',
        bindingPrompt: '',
        bindingKeys: [],
        bindingSessionPrompt: '',
        bindingSessionKeys: [],
        sessionsListType: '',
        sessionsListShape: [],
        managerKeys: [],
        managerBinding: '',
        conversationDraftKeys: [],
        draftKey: '',
        draftShape: [],
        draftKeys: [],
        error: '',
      }
      function keysOf(value) {
        try { return value ? Object.keys(value).slice(0, 24) : [] } catch (e) { return [] }
      }
      function protoOf(value) {
        try {
          var proto = value && Object.getPrototypeOf(value)
          return proto ? Object.getOwnPropertyNames(proto).slice(0, 24) : []
        } catch (e) { return [] }
      }
      var sessionId = store.state.sessionId || ''
      try {
        var sessions = pluginCtx && pluginCtx.get ? pluginCtx.get('sessions') : undefined
        out.sessions = !!sessions
        out.sessionMethods = keysOf(sessions)
        out.sessionsBinding = typeof sessions.binding
        out.sessionsRetain = typeof sessions.retain
        out.sessionsSubagentAddress = typeof sessions.subagentAddress
        if (sessions && typeof sessions.binding === 'function' && sessionId) {
          try {
            var handle0 = sessions.binding(sessionId)
            out.bindingType = typeof handle0
            out.bindingPrompt = handle0 ? typeof handle0.prompt : 'none'
            out.bindingKeys = keysOf(handle0)
            try {
              var sessionObj = handle0 && handle0.session
              out.bindingSessionPrompt = sessionObj ? typeof sessionObj.prompt : 'no-session-field'
              out.bindingSessionKeys = keysOf(sessionObj)
            } catch (e1) {
              out.bindingSessionError = String((e1 && e1.message) || e1)
            }
          } catch (e0) {
            out.bindingError = String((e0 && e0.message) || e0)
          }
        }
        out.sessionsListType = typeof sessions.list
        out.sessionsListShape = keysOf(sessions.list)
        out.managerKeys = keysOf(sessions.manager)
        out.managerBinding = sessions.manager ? typeof sessions.manager.binding : 'none'
        if (sessions && sessionId && typeof sessions.scope === 'function') {
          var scoped = sessions.scope(sessionId)
          out.scopeMethods = keysOf(scoped)
          try {
            var conv = scoped && scoped.conversation
            out.scopedPrompt = !!(conv && typeof conv.prompt === 'function')
          } catch (e) {
            out.scopeError = String((e && e.message) || e)
          }
        }
      } catch (e) {
        out.error = String((e && e.message) || e)
      }
      try {
        var conversationService = pluginCtx && pluginCtx.get ? pluginCtx.get('conversation') : undefined
        out.conversationService = typeof conversationService
        out.conversationMethods = keysOf(conversationService).concat(protoOf(conversationService)).slice(0, 32)
        out.conversationPrompt = conversationService && typeof conversationService.prompt
        var workspace = pluginCtx && pluginCtx.get ? pluginCtx.get('uiWorkspace') : undefined
        out.uiWorkspace = typeof workspace
        out.openSession = workspace && typeof workspace.openSession === 'function' ? 'function' : typeof (workspace && workspace.openSession)
      } catch (e2) {
        out.serviceError = String((e2 && e2.message) || e2)
      }
      try {
        var injected = capability.conversationScope
        out.conversationScope = !!injected
        if (injected && typeof injected.get === 'function') {
          var scopedConv = injected.get('conversation')
          out.injectedConversation = typeof scopedConv
          out.injectedPrompt = scopedConv && typeof scopedConv.prompt
        }
        if (injected && sessionId && typeof injected.get === 'function') {
          try {
            var sessions2 = injected.get('sessions')
            if (sessions2 && typeof sessions2.scope === 'function') {
              var scoped2 = sessions2.scope(sessionId)
              var conv2 = scoped2 && scoped2.conversation
              out.scopedPromptViaInject = !!(conv2 && typeof conv2.prompt === 'function')
            }
          } catch (e5) {
            out.injectedScopeError = String((e5 && e5.message) || e5)
          }
        }
      } catch (e3) {
        out.injectError = String((e3 && e3.message) || e3)
      }
      try {
        if (typeof localStorage !== 'undefined') {
          var prefix = 'dsh.conversation.session-'
          for (var i = 0; i < localStorage.length; i += 1) {
            var key = localStorage.key(i)
            if (!key) continue
            if (key.indexOf(prefix) === 0) {
              out.conversationDraftKeys.push(key.slice(prefix.length, prefix.length + 60))
              if (sessionId && key === prefix + sessionId) {
                out.draftKey = key
                var raw = localStorage.getItem(key)
                if (raw) {
                  try {
                    var parsed = JSON.parse(raw)
                    out.draftShape = keysOf(parsed)
                    if (parsed && parsed.state) out.draftStateShape = keysOf(parsed.state)
                    if (parsed && parsed.state && parsed.state.draft !== undefined) out.draftKind = typeof parsed.state.draft
                  } catch (e4) {
                    out.draftShapeError = String((e4 && e4.message) || e4)
                  }
                }
              }
            }
            if (key.indexOf('draft') >= 0 || (sessionId && key.indexOf(sessionId) >= 0)) {
              out.draftKeys.push(key.slice(0, 100))
            }
          }
        }
      } catch (e6) {
        out.draftKeysError = String((e6 && e6.message) || e6)
      }
      // 实际渲染尺寸：判定"控件偏高"是全局样式覆盖，还是我们的 CSS。
      try {
        var measure = function (selector) {
          var el = document.querySelector(selector)
          if (!el) return null
          var rect = el.getBoundingClientRect()
          var style = window.getComputedStyle(el)
          return {
            w: Math.round(rect.width * 10) / 10,
            h: Math.round(rect.height * 10) / 10,
            height: style.height,
            minHeight: style.minHeight,
            padding: style.padding,
            fontSize: style.fontSize,
            radius: style.borderRadius,
          }
        }
        out.styles = {
          card: measure('.psx-card'),
          field: measure('.psx-field'),
          input: measure('.psx-input'),
          primary: measure('.psx-btn-primary'),
          ghost: measure('.psx-btn-ghost'),
          seg: measure('.psx-seg > button'),
          wheel: measure('.psx-wheel'),
        }
      } catch (e7) {
        out.stylesError = String((e7 && e7.message) || e7)
      }
      return out
    }

    function startEngine(ctx) {
      ctx.effect(function () {
        schedulePoll(0)

        function onVisible() {
          if (document.hidden) return
          // Self-heal: state says open but no card is mounted (a render threw, or the
          // host remounted the overlay). Clear it so the next click opens instead of
          // closing something invisible.
          try {
            if (store.state.open && !document.querySelector('.psx-pop')) patch({ open: false })
          } catch (e) { /* no document */ }
          syncTimer()
        }
        document.addEventListener('visibilitychange', onVisible)
        window.addEventListener('focus', onVisible)
        return function () {
          clearEngineTimer()
          if (engine.pollTimer !== null) { clearTimeout(engine.pollTimer); engine.pollTimer = null }
          if (engine.foreignTimer !== null) { clearTimeout(engine.foreignTimer); engine.foreignTimer = null }
          document.removeEventListener('visibilitychange', onVisible)
          window.removeEventListener('focus', onVisible)
        }
      }, 'prompt-scheduler: timer engine')
      try {
        window.__psxPromptSchedulerDebug = function () {
          return {
            timer: store.state.timer,
            sessionId: store.state.sessionId,
            draftEmpty: !String(store.state.draft || '').trim(),
            sendButton: !!labelledSendButton(),
            editor: !!composerEditor(),
            commands: { enabled: commands.enabled, registered: commands.registered.slice(), error: commands.error },
            // 排查"点了没反应"用：open 说有卡片、overlayInDom 说实际有没有渲染出来。
            firing: engine.firing,
            open: !!store.state.open,
            overlayInDom: !!document.querySelector('.psx-pop'),
            anchor: store.state.anchor,
            // 能力探测（用于评估"后台会话静默发送"是否可行）：dsh 客户端是否暴露 sessions 服务、
            // 当前会话能否拿到带 prompt 的 conversation 绑定、草稿是否落在 localStorage 里。
            capabilities: probeCapabilities(),
          }
        }
      } catch (e) { /* non-browser context */ }
    }

    // ---------------------------------------------------------------- anchored position
    function PopoverPosition(props) {
      var [pos, setPos] = React.useState(null)
      var posRef = React.useRef(null)
      var cardRef = React.useRef(null)
      var [drag, setDrag] = React.useState({ x: 0, y: 0 })
      var dragRef = React.useRef(null)

      // layout effect：位置在浏览器绘制之前算好，避免"先出现在错误位置再跳过去"。
      var useLayout = React.useLayoutEffect || React.useEffect
      useLayout(function () {
        function place() {
          var anchor = props.anchor
          var el = cardRef.current
          if (!anchor || !el) { setPos(null); posRef.current = null; return }
          var viewportWidth = window.innerWidth || 1024
          var viewportHeight = window.innerHeight || 768
          var width = Math.min(POPOVER_WIDTH, viewportWidth - EDGE * 2)
          var left = Math.max(EDGE, Math.min(anchor.left + anchor.width / 2 - width / 2, viewportWidth - width - EDGE))

          // 关键：用**内容高度**（scrollHeight）而不是当前渲染高度（offsetHeight）。
          // offsetHeight 已经被 max-height 夹过，用它反推 max-height 会形成
          // "夹紧 → 变矮 → 换一侧 → 放开 → 变高 → 再换回来" 的死循环（表现为卡片上下抽搐）。
          var contentHeight = Math.max(el.scrollHeight || 0, 120)
          var spaceAbove = anchor.top - EDGE * 2
          var spaceBelow = viewportHeight - anchor.bottom - EDGE * 2

          // 卡片优先放在锚点**上方**（composer 在窗口底部，这是 dsh 自己的弹出方向）。
          // 关键做法：位置用**底边**表达（bottom = 视口高 - 锚点上沿 + EDGE），
          // 内容变高时只会向上生长，不会因为"高度变了"而重算一个不同的 top ——
          // 这是"展开面板时抽搐/闪跳"的根因修法。
          var spaceAbove = anchor.top - EDGE * 2
          var spaceBelow = viewportHeight - anchor.bottom - EDGE * 2
          var below = spaceAbove < Math.min(contentHeight, 200)
          var next
          if (below) {
            next = {
              left: left,
              width: width,
              edge: 'top',
              offset: anchor.bottom + EDGE,
              maxHeight: Math.max(120, Math.min(spaceBelow + EDGE * 2, viewportHeight - EDGE * 2)),
            }
          } else {
            next = {
              left: left,
              width: width,
              edge: 'bottom',
              offset: viewportHeight - anchor.top + EDGE,
              maxHeight: Math.max(120, Math.min(spaceAbove + EDGE * 2, viewportHeight - EDGE * 2)),
            }
          }
          var prev = posRef.current
          if (prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.width - next.width) < 0.5 && Math.abs(prev.offset - next.offset) < 0.5 && Math.abs(prev.maxHeight - next.maxHeight) < 0.5 && prev.edge === next.edge) return
          posRef.current = next
          setPos(next)
        }
        place()
        var frame = requestAnimationFrame(place)
        window.addEventListener('resize', place)
        // 内容尺寸变化（开关月历 / 滚轮 / 文案换行）后重新定位。
        var observer = null
        var pending = null
        if (typeof ResizeObserver === 'function' && cardRef.current) {
          observer = new ResizeObserver(function () {
            // 合并同一帧内的多次尺寸变化，避免"重排 → 观察器 → 再重排"的连锁。
            if (pending !== null) return
            pending = requestAnimationFrame(function () {
              pending = null
              place()
            })
          })
          observer.observe(cardRef.current)
        }
        return function () {
          cancelAnimationFrame(frame)
          if (pending !== null) cancelAnimationFrame(pending)
          window.removeEventListener('resize', place)
          if (observer) observer.disconnect()
        }
      }, [props.anchor])

      // 整卡拖拽：默认贴着 composer，但允许拖开（避免挡住正文）。
      // 用 window 级监听 + pointercancel/blur 兜底：元素级 pointer capture 在指针移出窗口
      // （比如拖到标题栏）时可能收不到 pointerup，会卡在"拖拽中"状态，表现为
      // "卡片拖不动、dsh 窗口开始被拖、叉叉也点不了"。
      var dragState = React.useRef(null)
      var dragListeners = React.useRef(null)

      function finishDrag() {
        var bound = dragListeners.current
        if (bound) {
          window.removeEventListener('pointermove', bound.move, true)
          window.removeEventListener('pointerup', bound.up, true)
          window.removeEventListener('pointercancel', bound.up, true)
          window.removeEventListener('blur', bound.up)
          dragListeners.current = null
        }
        dragState.current = null
        var el = cardRef.current
        if (el) el.removeAttribute('data-dragging')
      }

      React.useEffect(function () {
        return function () { finishDrag() }
      }, [])

      function onDragMove(event) {
        var state = dragState.current
        var el = cardRef.current
        if (!state || !el) return
        if (event.pointerId !== undefined && state.pointerId !== undefined && event.pointerId !== state.pointerId) return
        // 鼠标键已松开（可能发生在窗口外，收不到 pointerup）→ 结束拖拽。
        if (event.pointerType === 'mouse' && event.buttons === 0) { finishDrag(); return }
        var viewportWidth = window.innerWidth || 1024
        var viewportHeight = window.innerHeight || 768
        var left = Math.min(Math.max(EDGE, state.left + (event.clientX - state.startX)), Math.max(EDGE, viewportWidth - state.width - EDGE))
        var top = Math.min(Math.max(EDGE, state.top + (event.clientY - state.startY)), Math.max(EDGE, viewportHeight - state.height - EDGE))
        setDrag({ x: state.baseX + (left - state.left), y: state.baseY + (top - state.top) })
        if (event.cancelable) event.preventDefault()
      }

      function onPointerDown(event) {
        if (event.pointerType === 'mouse' && event.button !== 0) return
        var target = event.target
        if (target instanceof Element) {
          if (target.closest('button, input, .psx-wheel-col, .psx-panel, .psx-seg, .psx-field')) return
          // 触摸时从标题栏拖，其余区域留给滚动
          if (event.pointerType === 'touch' && !target.closest('.psx-head')) return
        }
        var el = cardRef.current
        if (!el) return
        var rect = el.getBoundingClientRect()
        dragState.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          baseX: drag.x,
          baseY: drag.y,
        }
        el.setAttribute('data-dragging', 'true')
        if (event.cancelable) event.preventDefault()
        function up() { finishDrag() }
        window.addEventListener('pointermove', onDragMove, true)
        window.addEventListener('pointerup', up, true)
        window.addEventListener('pointercancel', up, true)
        window.addEventListener('blur', up)
        dragListeners.current = { move: onDragMove, up: up }
      }

      return h('div', {
        className: 'psx-pop',
        onPointerDown: onPointerDown,
        style: {
          left: pos ? pos.left : -9999,
          width: pos ? pos.width : POPOVER_WIDTH,
          maxHeight: pos ? pos.maxHeight : undefined,
          top: pos && pos.edge === 'top' ? pos.offset : 'auto',
          bottom: pos && pos.edge === 'bottom' ? pos.offset : 'auto',
          visibility: pos ? 'visible' : 'hidden',
          transform: drag.x === 0 && drag.y === 0 ? undefined : 'translate3d(' + drag.x + 'px,' + drag.y + 'px,0)',
        },
        ref: cardRef,
      }, props.children)
    }

    // ---------------------------------------------------------------- composer control
    /**
     * 打开卡片（按钮与悬浮按钮共用）。只开不关：关闭靠 Esc / 点外部 / 右上角 ×。
     * 开关式遇到"状态说开着但没渲染"会吃掉一次点击，看起来像按钮失灵。
     */
    function openCard(anchor) {
      var rendered = false
      try { rendered = !!document.querySelector('.psx-pop') } catch (e) { rendered = false }
      try {
        console.info('[prompt-scheduler] button click', {
          open: !!store.state.open,
          rendered: rendered,
          timer: store.state.timer ? store.state.timer.fireAtMs : null,
          firing: engine.firing,
        })
      } catch (e) { /* no console */ }
      syncTimer()
      patch({
        open: true,
        // 锚点绝不能是 null：null 会让卡片停在视口外（left/top = -9999）。
        anchor: anchor || composerAnchorRect(),
      })
    }

    /** 按钮外观（槽位内与悬浮层共用同一份，避免两处样式漂移）。 */
    function renderButtonFace(props) {
      var label = props.armed ? props.t('buttonArmed') : props.t('button')
      return h('button', {
        className: 'psx-btn',
        'data-dsh-prompt-scheduler': 'button',
        type: 'button',
        title: label,
        'aria-label': label,
        'aria-haspopup': 'dialog',
        'aria-expanded': props.open ? 'true' : 'false',
        'data-open': props.open ? 'true' : 'false',
        onClick: props.onClick,
      }, ClockIcon(16), props.armed ? h('span', { className: 'psx-dot', 'aria-hidden': 'true' }) : null)
    }

    function ComposerButton(props) {
      // 只记录形状：用于判断 dsh 是否把会话对象（带 prompt）传进输入框组件。
      try {
        capability.composerProps = props ? Object.keys(props).slice(0, 32) : []
        capability.sessionKeys = props && props.session ? Object.keys(props.session).slice(0, 32) : []
        capability.sessionPrompt = props && props.session ? typeof props.session.prompt : 'no-session'
        capability.inputActions = props && props.inputActions ? Object.keys(props.inputActions).slice(0, 32) : []
      } catch (e) { capability.propsError = String((e && e.message) || e) }
      var t = useT()
      var state = useStore()
      var sessionId = props && props.sessionId ? props.sessionId : null
      var btnRef = React.useRef(null)
      var draft = ''
      var phase = ''
      var attachmentCount = 0
      try {
        if (props && typeof props.useInput === 'function') {
          draft = props.useInput(function (input) { return (input && input.draft) || '' }) || ''
          // dsh 的 composer 状态机：'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending'。
          // 'sending' 出现 = 用户（或我们的 pressSend）真的发出了一条消息。
          phase = props.useInput(function (input) { return (input && input.phase) || '' }) || ''
          attachmentCount = props.useInput(function (input) { return input && Array.isArray(input.attachmentIds) ? input.attachmentIds.length : 0 }) || 0
        }
      } catch (e) { draft = ''; phase = ''; attachmentCount = 0 }

      React.useEffect(function () {
        if (sessionId && store.state.sessionId !== sessionId) {
          patch({ sessionId: sessionId, timer: null })
          syncTimer()
        }
      }, [sessionId])

      React.useEffect(function () {
        try { if (sessionId) draftMirror[sessionId] = draft } catch (e) { /* ignore */ }
        patch({ draft: draft })
        // A draft that becomes non-empty can complete an overdue press.
        if (store.state.timer && String(draft || '').trim()) fireNow('draft')
      }, [draft])

      React.useEffect(function () {
        try { if (sessionId) draftAttachmentCount[sessionId] = attachmentCount } catch (e) { /* ignore */ }
      }, [sessionId, attachmentCount])

      // 用户自己提前把消息发了 → 定时立刻作废。
      // 否则到点会去按发送，把**那时候输入框里的内容**（可能是刚打了一半的字）发出去。
      // 只在"进入 sending 的那一刻"触发：我们的 pressSend 走这条路时 engine.firing 已经是 true，会跳过。
      var prevPhase = React.useRef(phase)
      React.useEffect(function () {
        var previous = prevPhase.current
        prevPhase.current = phase
        if (phase !== 'sending' || previous === 'sending') return
        if (engine.firing) return
        if (!store.state.timer || !store.state.sessionId) return
        cancelForManualSend()
      }, [phase])

      var [rect, setRect] = React.useState(null)
      var openPopover = function (event) {
        // 每点必打一行：排查"点不动"时，有这行 = 我们收到了点击（问题在渲染/定位），
        // 没有这行 = 点击根本没到按钮（宿主把工具行禁用了）。别删，成本只有一行 console.
        var anchor = null
        try {
          var btnRect = event.currentTarget.getBoundingClientRect()
          // Anchor above the composer CARD, not above the button: the button sits
          // inside the card, so a button-anchored card would cover the draft text.
          var card = event.currentTarget.closest ? event.currentTarget.closest('[data-composer-card]') : null
          var cardRect = card ? card.getBoundingClientRect() : null
          anchor = cardRect
            ? { left: btnRect.left, top: cardRect.top, bottom: cardRect.bottom, width: btnRect.width, height: cardRect.height }
            : { left: btnRect.left, top: btnRect.top, bottom: btnRect.bottom, width: btnRect.width, height: btnRect.height }
        } catch (e) {
          anchor = null
        }
        openCard(anchor)
      }

      var armed = !!(state.timer && state.sessionId === sessionId)
      // 位置说明：dsh composer 右侧顺序固定为 input.right → input.model → input.activity → 发送键，
      // 槽位按钮必然在模型选择左边。曾尝试放到 overlay 层锚定发送键，但与语音输入按钮重合，已撤回
      // （见 DECISIONS D18）——位置由宿主决定，插件不抢。
      return renderButtonFace({ t: t, armed: armed, open: !!state.open, onClick: openPopover })
    }

    // ---------------------------------------------------------------- popover
    function OverlayHost() {
      var state = useStore()
      var t = useT()
      if (!state.open) return null
      // 锚点缺失时给一个兜底位置，卡片宁可位置不完美，也不能渲染到视口外。
      var anchor = state.anchor || composerAnchorRect()
      return h(PopoverPosition, { anchor: anchor },
        h('div', { className: 'psx-card', role: 'dialog', 'aria-modal': 'false', 'aria-label': t('title'), 'data-dsh-prompt-scheduler': 'card' }, h(ScheduleCard))
      )
    }

    // ---------------------------------------------------------------- date / time pickers
    // 原生 <input type="date"/"time"> 的弹层由浏览器绘制，圆角与密度和 dsh 不一致；
    // 这里自绘：日期=月历网格，时间=两列 scroll-snap 滚轮，样式全部走 dsh token。
    var WHEEL_ITEM = 28

    function pad2s(n) { return (n < 10 ? '0' : '') + n }

    function ymdParts(text) {
      var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(text || ''))
      if (!m) return null
      return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }
    }
    function ymdText(y, m, d) { return y + '-' + pad2s(m) + '-' + pad2s(d) }
    function monthDays(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate() }
    function monthFirstWeekday(y, m) { return new Date(Date.UTC(y, m - 1, 1)).getUTCDay() }
    function localYmd(now) {
      return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }
    }
    function intlLocale(lang) { return lang === 'zh' ? 'zh-CN' : 'en-US' }
    function displayDateText(value) { return String(value || '').replace(/-/g, '/') }

    function useEscape(onClose) {
      React.useEffect(function () {
        function onKey(event) {
          if (event.key !== 'Escape') return
          event.stopPropagation()
          onClose()
        }
        document.addEventListener('keydown', onKey, true)
        return function () { document.removeEventListener('keydown', onKey, true) }
      }, [])
    }

    function CalendarPicker(props) {
      var t = props.t
      var lang = props.lang
      var selected = ymdParts(props.value)
      var start = selected || localYmd(new Date())
      var [view, setView] = React.useState({ y: start.y, m: start.m })
      var today = localYmd(new Date())
      useEscape(props.onClose)

      var weekdayFmt = React.useMemo(function () {
        return new Intl.DateTimeFormat(intlLocale(lang), { weekday: 'narrow' })
      }, [lang])
      var monthFmt = React.useMemo(function () {
        return new Intl.DateTimeFormat(intlLocale(lang), { year: 'numeric', month: 'long' })
      }, [lang])

      var firstWeekday = monthFirstWeekday(view.y, view.m)
      var total = monthDays(view.y, view.m)
      var cells = []
      for (var i = 0; i < firstWeekday; i += 1) cells.push(null)
      for (var day = 1; day <= total; day += 1) cells.push(day)

      function shift(delta) {
        var m = view.m + delta
        var y = view.y
        if (m < 1) { m = 12; y -= 1 } else if (m > 12) { m = 1; y += 1 }
        setView({ y: y, m: m })
      }

      return h('div', { className: 'psx-panel', role: 'dialog', 'aria-label': t('pickDate') },
        h('div', { className: 'psx-cal-head' },
          h('button', { type: 'button', className: 'psx-cal-nav', 'aria-label': t('prevMonth'), onClick: function () { shift(-1) } }, '\u2039'),
          h('span', { className: 'psx-cal-label' }, monthFmt.format(new Date(Date.UTC(view.y, view.m - 1, 1)))),
          h('button', { type: 'button', className: 'psx-cal-nav', 'aria-label': t('nextMonth'), onClick: function () { shift(1) } }, '\u203a')
        ),
        h('div', { className: 'psx-cal-grid' },
          [0, 1, 2, 3, 4, 5, 6].map(function (index) {
            return h('span', { key: 'wd' + index, className: 'psx-cal-wd' },
              weekdayFmt.format(new Date(Date.UTC(2024, 0, 7 + index))))
          })
        ),
        h('div', { className: 'psx-cal-grid' },
          cells.map(function (value, index) {
            if (!value) return h('span', { key: 'blank' + index })
            var text = ymdText(view.y, view.m, value)
            var isSelected = selected && selected.y === view.y && selected.m === view.m && selected.d === value
            var isToday = today.y === view.y && today.m === view.m && today.d === value
            return h('button', {
              key: text,
              type: 'button',
              className: 'psx-cal-day',
              'aria-selected': isSelected ? 'true' : 'false',
              'data-today': isToday ? 'true' : 'false',
              onClick: function () { props.onPick(text) },
            }, String(value))
          })
        )
      )
    }

    function WheelPicker(props) {
      var t = props.t
      var current = /^(\d{1,2}):(\d{2})/.exec(String(props.value || '')) || []
      var initialHour = current[1] === undefined ? 0 : Number(current[1])
      var initialMinute = current[2] === undefined ? 0 : Number(current[2])
      var [hour, setHour] = React.useState(initialHour)
      var [minute, setMinute] = React.useState(initialMinute)
      var hourRef = React.useRef(null)
      var minuteRef = React.useRef(null)
      useEscape(props.onClose)

      function haptic() {
        // 手机上换一行轻微震一下；桌面/不支持时静默跳过。
        try {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(6)
        } catch (e) { /* ignore */ }
      }
      function indexOf(el) {
        if (!el) return 0
        var total = Math.floor(el.scrollHeight / WHEEL_ITEM)
        return Math.max(0, Math.min(Math.round(el.scrollTop / WHEEL_ITEM), Math.max(0, total - 1)))
      }

      // 滚动/点选让 hour/minute 变化后，立刻把值回给卡片（上方时间实时更新，不必等"确定"）。
      React.useEffect(function () {
        if (props.onChange) props.onChange(pad2s(hour) + ':' + pad2s(minute))
      }, [hour, minute])

      React.useEffect(function () {
        if (hourRef.current) hourRef.current.scrollTop = initialHour * WHEEL_ITEM
        if (minuteRef.current) minuteRef.current.scrollTop = initialMinute * WHEEL_ITEM

        /**
         * 滚动驱动选中。这里**不接管**滚动：触摸惯性、鼠标滚轮、触控板全部交给浏览器原生处理，
         * 我们只在滚动停下后把"最近一行"设为选中（并轻微震动）。
         *
         * 之前自己实现 pointer 拖拽 + 惯性，和浏览器原生滚动抢事件，
         * 结果是触摸刨动卡顿、时间被夹到 00/59 —— 那套已删除。
         */
        function bindScroll(el, setValue, maxIndex) {
          if (!el) return function () {}
          var timer = null
          function onScroll() {
            if (timer !== null) clearTimeout(timer)
            timer = setTimeout(function () {
              // 用行高换算最近一行，并按实际项数夹紧（含 padding 时 scrollHeight 会多出上下留白，
              // 不能用 scrollHeight / 行高 当上限，否则会夹成错误的 0 或最后一项）。
              var index = Math.max(0, Math.min(Math.round(el.scrollTop / WHEEL_ITEM), maxIndex))
              setValue(function (prev) {
                if (prev === index) return prev
                haptic()
                return index
              })
            }, 80)
          }
          el.addEventListener('scroll', onScroll, { passive: true })
          return function () {
            if (timer !== null) clearTimeout(timer)
            el.removeEventListener('scroll', onScroll)
          }
        }

        var offHourScroll = bindScroll(hourRef.current, setHour, 23)
        var offMinuteScroll = bindScroll(minuteRef.current, setMinute, 59)
        return function () {
          offHourScroll()
          offMinuteScroll()
        }
      }, [])

      function column(values, selectedValue, onSelect, ref) {
        return h('div', { className: 'psx-wheel-col', ref: ref },
          values.map(function (value) {
            return h('button', {
              key: value,
              type: 'button',
              className: 'psx-wheel-item',
              'aria-selected': value === selectedValue ? 'true' : 'false',
              onClick: function () {
                onSelect(value)
                haptic()
                if (ref.current && typeof ref.current.scrollTo === 'function') {
                  ref.current.scrollTo({ top: value * WHEEL_ITEM, behavior: 'smooth' })
                } else if (ref.current) {
                  ref.current.scrollTop = value * WHEEL_ITEM
                }
              },
            }, pad2s(value))
          })
        )
      }

      var hours = []
      for (var hi = 0; hi < 24; hi += 1) hours.push(hi)
      var minutes = []
      for (var mi = 0; mi < 60; mi += 1) minutes.push(mi)

      return h('div', { className: 'psx-panel', role: 'dialog', 'aria-label': t('pickTime') },
        h('div', { className: 'psx-wheel' },
          column(hours, hour, setHour, hourRef),
          column(minutes, minute, setMinute, minuteRef)
        ),
        h('div', { className: 'psx-wheel-foot' },
          h('button', {
            type: 'button',
            className: 'psx-btn-primary',
            onClick: function () { props.onPick(pad2s(hour) + ':' + pad2s(minute)) },
          }, t('confirmPick'))
        )
      )
    }

    function ScheduleCard() {
      var t = useT()
      var state = useStore()
      var [cfg, setCfg] = React.useState(null)
      var [mode, setMode] = React.useState('offpeak')
      var [date, setDate] = React.useState('')
      var [time, setTime] = React.useState('')
      var [editing, setEditing] = React.useState(!state.timer)
      var [phase, setPhase] = React.useState(null)
      var [busy, setBusy] = React.useState(false)
      var [loading, setLoading] = React.useState(true)
      var [error, setError] = React.useState('')
      var [ok, setOk] = React.useState('')
      var [picker, setPicker] = React.useState('')
      var lang = useLang()
      var cardRef = React.useRef(null)

      var timer = state.timer

      var load = React.useCallback(function () {
        setLoading(true)
        return Promise.all([
          loadPresets(),
          callHost('/timer', { sessionId: state.sessionId }),
        ]).then(function (results) {
          var nextCfg = results[0] || null
          var nextTimer = (results[1] && results[1].timer) || null
          setCfg(nextCfg)
          patch({ timer: nextTimer })
          armEngine()
          if (nextTimer) {
            setMode('custom')
            setDate(dateOf(nextTimer.fireAtMs))
            setTime(clockOf(nextTimer.fireAtMs))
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
          // 判定"是否点在卡片上"必须用外层 .psx-card：内层 div 不含卡片 padding，
          // 点/拖在 padding 上会被误判成"点外部"而直接关闭。
          if (event.target instanceof Element && event.target.closest('.psx-card, .psx-btn')) return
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
        var handle = setTimeout(function () {
          callHost('/snapshot', { date: date, time: clock }).then(function (res) {
            if (!alive) return
            // v0.6.0：目标时刻的相位在 target 里；旧 Host 会直接返回相位对象，做一次兼容。
            setPhase(res && res.target ? res.target : (res && res.phase ? res : null))
          }).catch(function (err) {
            if (alive) setPhase({ error: messageOf(err, t) })
          })
        }, 200)
        return function () { alive = false; clearTimeout(handle) }
      }, [mode, date, time, t])

      var phaseNow = cfg ? cfg.phaseNow : null
      var nextOffpeak = cfg ? cfg.nextOffPeak : null
      var customPhase = phase && !phase.error ? phase : null
      var customPast = customPhase && typeof customPhase.minutesUntil === 'number' && customPhase.minutesUntil < 1
      var targetTime = mode === 'offpeak' ? (nextOffpeak ? shortClock(nextOffpeak.time) : '') : shortClock(time)
      var targetDate = mode === 'offpeak' ? (nextOffpeak ? nextOffpeak.date : '') : date
      var canSubmit = !busy && !loading && !!state.sessionId && (mode === 'offpeak' ? !!nextOffpeak : (!!date && !!normalizeClock(time) && !customPast))

      var submit = function () {
        if (busy || !canSubmit) return
        setBusy(true)
        setError('')
        setOk('')
        var payload = { sessionId: state.sessionId }
        if (mode === 'offpeak') payload.when = 'offpeak'
        else { payload.date = date; payload.time = normalizeClock(time) }
        callHost('/timer/set', payload).then(function (res) {
          var nextTimer = (res && res.timer) || null
          patch({ timer: nextTimer, rev: store.state.rev + 1 })
          if (nextTimer) {
            setMode('custom')
            setDate(dateOf(nextTimer.fireAtMs))
            setTime(clockOf(nextTimer.fireAtMs))
          }
          setEditing(false)
          setOk(timer ? t('changed') : t('created'))
          armEngine()
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      var cancelTimer = function () {
        if (busy) return
        setBusy(true)
        setError('')
        requestTimerClear(state.sessionId).then(function () {
          patch({ timer: null, rev: store.state.rev + 1 })
          armEngine()
          setEditing(true)
          setOk(t('cancelled'))
        }).catch(function (err) {
          setError(t('errPrefix') + messageOf(err, t))
        }).then(function () { setBusy(false) })
      }

      var armedLine = timer && !editing
        ? h('div', null,
            h('div', { className: 'psx-armed' },
              // ClockIcon is a plain function that RETURNS an element: pass the result
              // itself. Wrapping it again (h(ClockIcon(14))) hands React an object as
              // the element type -> minified React error #130, which dsh reports as
              // "slot entry crashed in 'shell.overlay'" and drops for good.
              ClockIcon(14),
              h('span', null, t('armedAt').split('{time}')[0]),
              h('b', null, clockOf(timer.fireAtMs)),
              h('span', null, t('armedAt').split('{time}')[1] || '')
            ),
            h('p', { className: 'psx-muted', style: { margin: '6px 0 0' } }, t('hint') + ' ' + t('emptyHint'))
          )
        : null

      var detail = []
      if (!editing && !timer) {
        if (!cfg) detail.push(h('p', { key: 'loading', className: 'psx-muted', style: { margin: 0 } }, t('loading')))
      }
      if (editing) {
        if (mode === 'offpeak') {
          if (!cfg) detail.push(h('p', { key: 'loading', className: 'psx-muted', style: { margin: 0 } }, t('loading')))
          else if (phaseNow && phaseNow.phase === 'base') detail.push(h('p', { key: 'base', className: 'psx-muted', style: { margin: 0 } }, t('nowBase')))
          else if (nextOffpeak && typeof nextOffpeak.minutesUntil === 'number' && nextOffpeak.minutesUntil <= 2) {
            detail.push(h('p', { key: 'now', className: 'psx-muted', style: { margin: 0 } }, t('nowOffpeak')))
          } else if (nextOffpeak && phaseNow && phaseNow.phase === 'offpeak') {
            detail.push(h('p', { key: 'edge', className: 'psx-muted', style: { margin: 0 } }, t('edgeOffpeak') + ' ' + displayWhen(nextOffpeak.date, nextOffpeak.time)))
          } else if (nextOffpeak) {
            detail.push(h('p', { key: 'next', className: 'psx-muted', style: { margin: 0 } },
              t('nextOffpeak') + ' ' + displayWhen(nextOffpeak.date, nextOffpeak.time) +
              (nextOffpeak.minutesUntil > 0 ? t('gapLeft') + humanGap(nextOffpeak.minutesUntil) + t('gapRight') : '')))
          }
        } else if (customPhase) {
          if (customPast) detail.push(h('p', { key: 'past', className: 'psx-msg err', style: { margin: 0 } }, t('invalidFuture')))
          else if (customPhase.phase === 'peak' && customPhase.nextOffPeak) {
            detail.push(h('p', { key: 'peak', className: 'psx-muted', style: { margin: 0 } }, t('customPeakHint') + ' ' + displayWhen(customPhase.nextOffPeak.date, customPhase.nextOffPeak.time)))
          } else if (customPhase.weekend) {
            detail.push(h('p', { key: 'weekend', className: 'psx-muted', style: { margin: 0 } }, t('customWeekendNote')))
          } else if (customPhase.holiday) {
            detail.push(h('p', { key: 'holiday', className: 'psx-muted', style: { margin: 0 } }, t('customHolidayNote')))
          }
        } else if (phase && phase.error) {
          detail.push(h('p', { key: 'phaseErr', className: 'psx-msg err', style: { margin: 0 } }, phase.error))
        }
      }

      var sourceText = cfg && cfg.source === 'cost-meter' ? t('ruleCostMeter') : cfg && cfg.source === 'plugin-config' ? t('ruleConfig') : t('ruleBuiltin')

      var chip = customPhase
        ? h('span', { className: phaseChipClass(customPhase.phase) }, phaseLabel(t, customPhase.phase))
        : null

      var otherTimers = state.otherTimers || []
      var displayDate = date || (nextOffpeak ? String(nextOffpeak.date || '') : '')
      var displayTime = time || (nextOffpeak ? shortClock(nextOffpeak.time) : '')

      var editorBody = editing
        ? [
            h('div', { key: 'seg', className: 'psx-row' },
              h('div', { className: 'psx-seg', role: 'tablist', 'aria-label': t('title') },
                h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === 'offpeak'), onClick: function () { setMode('offpeak'); setError(''); setOk('') } }, t('modeOffpeak')),
                h('button', { type: 'button', role: 'tab', 'aria-selected': String(mode === 'custom'), onClick: function () { setMode('custom'); setError(''); setOk('') } }, t('modeCustom'))
              )
            ),
            mode === 'custom'
              ? h('div', { key: 'custom', className: 'psx-row' },
                  h('button', {
                    type: 'button',
                    className: 'psx-field',
                    'data-open': String(picker === 'date'),
                    'aria-haspopup': 'dialog',
                    'aria-expanded': String(picker === 'date'),
                    'aria-label': t('pickDate'),
                    onClick: function () { setPicker(picker === 'date' ? '' : 'date') },
                  },
                    CalendarIcon(12),
                    h('span', null, displayDate ? displayDateText(displayDate) : t('pickDate'))
                  ),
                  h('button', {
                    type: 'button',
                    className: 'psx-field',
                    'data-open': String(picker === 'time'),
                    'aria-haspopup': 'dialog',
                    'aria-expanded': String(picker === 'time'),
                    'aria-label': t('pickTime'),
                    onClick: function () { setPicker(picker === 'time' ? '' : 'time') },
                  },
                    ClockIcon(12),
                    h('span', null, displayTime ? shortClock(displayTime) : t('pickTime'))
                  ),
                  chip
                )
              : null,
            mode === 'custom' && picker === 'date'
              ? h(CalendarPicker, {
                  key: 'calendar',
                  t: t,
                  lang: lang,
                  value: displayDate,
                  onPick: function (value) { setDate(value); setPicker(''); setError(''); setOk('') },
                  onClose: function () { setPicker('') },
                })
              : null,
            mode === 'custom' && picker === 'time'
              ? h(WheelPicker, {
                  key: 'wheel',
                  t: t,
                  value: displayTime,
                  // 滚动即改值：上方时间与"接下来会设成几点"实时一致。
                  onChange: function (value) { setTime(value); setError(''); setOk('') },
                  onPick: function (value) { setTime(value); setPicker(''); setError(''); setOk('') },
                  onClose: function () { setPicker('') },
                })
              : null,
          ]
        : []

      return h('div', { ref: cardRef },
        h('div', { className: 'psx-head' },
          h('span', { className: 'psx-title' }, t('title')),
          h('button', { type: 'button', className: 'psx-iconbtn', 'aria-label': t('close'), title: t('close'), onClick: closePopover }, CloseIcon())
        ),
        armedLine,
        armedLine ? null : h('p', { className: 'psx-muted', style: { margin: 0 } }, t('hint')),
        armedLine ? null : editorBody,
        armedLine ? null : detail,
        // 别的会话还挂着定时：明确告知"不会被执行"，避免静默失效。
        otherTimers.length > 0
          ? h('p', { className: 'psx-muted psx-other', style: { margin: 0 } },
              t(composerInputAvailable() ? 'othersPending' : 'othersPendingLegacy')
                .replace('{n}', String(otherTimers.length))
                .replace('{time}', clockOf(otherTimers[0].fireAtMs)))
          : null,
        error ? h('p', { className: 'psx-msg err', role: 'alert', style: { margin: 0 } }, error) : null,
        ok ? h('p', { className: 'psx-msg ok', role: 'status', style: { margin: 0 } }, ok) : null,
        h('div', { className: 'psx-foot' },
          h('span', { className: 'psx-foot-note', title: ((cfg && cfg.offPeakNote) || t('ruleFallback')) + ' · ' + sourceText },
            t('keepRunning') + ' · ' + sourceText),
          h('div', { className: 'psx-foot-right' },
            armedLine ? h('button', { type: 'button', className: 'psx-btn-ghost psx-btn-danger', disabled: busy, onClick: cancelTimer }, t('cancelTimer')) : null,
            armedLine
              ? h('button', { type: 'button', className: 'psx-btn-ghost', onClick: function () { setEditing(true); setOk('') } }, t('change'))
              : h('button', { type: 'button', className: 'psx-btn-primary', disabled: !canSubmit, onClick: submit }, busy ? t('loading') : t('set'))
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

    // ---------------------------------------------------------------- composer command menu
    /** Composer card rectangle, or a viewport-relative fallback when the card is absent. */
    function composerAnchorRect() {
      try {
        var card = document.querySelector('[data-composer-card]')
        var rect = card ? card.getBoundingClientRect() : null
        if (rect && rect.width) return { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
      } catch (e) { /* no document in this context */ }
      var width = (typeof window !== 'undefined' && window.innerWidth) || 1024
      var height = (typeof window !== 'undefined' && window.innerHeight) || 768
      return { left: width / 2, top: height - 140, bottom: height - 140, width: 0, height: 0 }
    }

    function sessionIdOf(session) {
      var id = session && session.sessionId ? String(session.sessionId) : ''
      return id || store.state.sessionId
    }

    function openFromCommand(session) {
      patch({ open: true, sessionId: sessionIdOf(session), anchor: composerAnchorRect() })
      syncTimer()
    }

    function clearFromCommand(session) {
      var sessionId = sessionIdOf(session)
      if (!sessionId) return
      requestTimerClear(sessionId).then(function () {
        if (store.state.sessionId === sessionId) patch({ timer: null, rev: store.state.rev + 1 })
        armEngine()
      }).catch(function () { /* host half may be reloading */ })
    }

    // Client commands are ON by default. Verified on dsh 0.2.2-rc.1: the rows land at
    // the END of the "commands" section of the shared `/` and `+` menu, so in the
    // empty-query list they sit below the fold and need a scroll; typing `/t…`
    // reaches them immediately. Kill switch:
    //   localStorage.setItem('psx:commands', 'off'); location.reload()
    var commands = { enabled: false, registered: [], error: '' }

    function commandsEnabled() {
      try { return window.localStorage.getItem('psx:commands') !== 'off' } catch (e) { return true }
    }

    /**
     * dsh 设置页里的「定时发送」小节：只读诊断。
     * 配置与日志属于二级功能，放在设置里比塞进 composer 旁的卡片更合适。
     */
    /** 常用时区选项（不追求全集；系统时区始终是第一项）。 */
    var COMMON_TIME_ZONES = [
      'Asia/Shanghai',
      'Asia/Tokyo',
      'Asia/Singapore',
      'UTC',
      'Europe/London',
      'Europe/Berlin',
      'America/New_York',
      'America/Los_Angeles',
    ]

    function SettingsSection() {
      var t = useT()
      var [info, setInfo] = React.useState(null)
      var [events, setEvents] = React.useState([])
      var [copied, setCopied] = React.useState('')
      var [draftZone, setDraftZone] = React.useState('')
      var [systemZone, setSystemZone] = React.useState('')
      var [draftHolidays, setDraftHolidays] = React.useState('')
      var [saving, setSaving] = React.useState(false)
      var [message, setMessage] = React.useState('')

      function applyConfigData(data) {
        if (!data || !data.config) return
        var overrides = data.overrides || {}
        // 空串 = 跟随系统；有覆盖值时展示覆盖值。
        setDraftZone(overrides.timeZone === undefined || overrides.timeZone === null ? '' : overrides.timeZone)
        setSystemZone(data.systemTimeZone || '')
        var holidays = Array.isArray(overrides.peakHolidays)
          ? overrides.peakHolidays
          : Array.isArray(data.config.peakHolidays)
            ? data.config.peakHolidays
            : []
        setDraftHolidays(holidays.join('\n'))
      }

      function saveConfig() {
        setSaving(true)
        setMessage('')
        callHost('/settings/config/set', {
          timeZone: draftZone,
          peakHolidays: draftHolidays,
        }).then(function (data) {
          setSaving(false)
          if (data && data.ok) {
            applyConfigData(data)
            setMessage(t('settingsSaved'))
          } else {
            setMessage(t('settingsSaveFailed') + ((data && (data.code || data.message)) || 'unknown'))
          }
        }, function () {
          setSaving(false)
          setMessage(t('settingsSaveFailed') + 'host-unreachable')
        })
      }

      function resetConfig() {
        setSaving(true)
        setMessage('')
        callHost('/settings/config/reset', {}).then(function (data) {
          setSaving(false)
          if (data && data.ok) {
            applyConfigData(data)
            setMessage(t('settingsSaved'))
          }
        }, function () {
          setSaving(false)
          setMessage(t('settingsSaveFailed') + 'host-unreachable')
        })
      }

      function load() {
        callHost('/diagnostics', {}).then(function (data) {
          if (data) setInfo(data)
        }, function () { /* host 未就绪时留给刷新 */ })
        callHost('/events', { limit: 8 }).then(function (data) {
          setEvents((data && data.events) || [])
        }, function () { /* ignore */ })
        callHost('/settings/config', {}).then(function (data) {
          applyConfigData(data)
        }, function () { /* ignore */ })
      }
      React.useEffect(function () { load() }, [])

      function copy(label, value) {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(value).then(function () {
              setCopied(label)
              setTimeout(function () { setCopied('') }, 1200)
            }, function () { /* 剪贴板不可用时静默 */ })
          }
        } catch (e) { /* ignore */ }
      }

      function row(key, label, value) {
        return h('div', { className: 'psx-set-row' },
          h('span', { className: 'psx-set-k' }, label),
          h('code', { className: 'psx-set-v', title: value }, value),
          h('button', {
            type: 'button',
            className: 'psx-btn-ghost psx-set-copy',
            onClick: function () { copy(key, value) },
          }, copied === key ? t('settingsCopied') : t('settingsCopy'))
        )
      }

      if (!info) {
        return h('div', { className: 'psx-set' }, h('p', { className: 'psx-muted', style: { margin: 0 } }, t('loading')))
      }

      return h('div', { className: 'psx-set' },
        h('div', { className: 'psx-set-head' },
          h('strong', null, t('settingsTitle')),
          h('span', { className: 'psx-muted' }, t('settingsVersion') + ' ' + info.version),
          h('button', { type: 'button', className: 'psx-btn-ghost psx-set-copy', onClick: load }, t('settingsRefresh'))
        ),
        row('config', t('settingsConfig'), info.configPattern),
        row('log', t('settingsLog'), info.logPath),
        row('timer', t('settingsTimer'), info.timerPath),
        h('p', { className: 'psx-muted psx-set-hint', style: { margin: 0 } }, t('settingsHint')),
        h('div', { className: 'psx-set-form' },
          h('label', { className: 'psx-set-field' },
            h('span', { className: 'psx-set-k' }, t('settingsTimeZone')),
            h('select', {
              className: 'psx-input psx-set-input',
              value: draftZone,
              onChange: function (event) { setDraftZone(event.target.value) },
            },
              h('option', { value: '' }, t('settingsFollowSystem') + (systemZone ? ' (' + systemZone + ')' : '')),
              COMMON_TIME_ZONES.map(function (zone) {
                return h('option', { key: zone, value: zone }, zone)
              }),
              draftZone && COMMON_TIME_ZONES.indexOf(draftZone) === -1
                ? h('option', { key: draftZone, value: draftZone }, draftZone)
                : null
            )
          ),
          h('label', { className: 'psx-set-field' },
            h('span', { className: 'psx-set-k' }, t('settingsHolidays')),
            h('textarea', {
              className: 'psx-input psx-set-area',
              value: draftHolidays,
              rows: 3,
              spellCheck: false,
              onChange: function (event) { setDraftHolidays(event.target.value) },
            })
          ),
          h('div', { className: 'psx-set-actions' },
            h('button', { type: 'button', className: 'psx-btn-primary', disabled: saving, onClick: saveConfig }, saving ? t('loading') : t('settingsSave')),
            h('button', { type: 'button', className: 'psx-btn-ghost', disabled: saving, onClick: resetConfig }, t('settingsReset'))
          ),
          message ? h('p', { className: 'psx-muted', style: { margin: 0 } }, message) : null
        ),
        h('div', { className: 'psx-set-events' },
          h('span', { className: 'psx-muted' }, t('settingsRecent')),
          events.length
            ? h('ul', null, events.map(function (event, index) {
                var when = event && typeof event.ms === 'number' ? new Date(event.ms).toLocaleTimeString() : ''
                var what = (event && event.kind ? event.kind : '?') + (event && event.outcome ? ' · ' + event.outcome : '')
                return h('li', { key: index }, h('span', { className: 'psx-muted' }, when + '  '), what)
              }))
            : h('p', { className: 'psx-muted', style: { margin: '2px 0 0' } }, t('settingsNoEvents'))
        )
      )
    }

    function registerCommands(ctx) {
      if (!commandsEnabled() || !ctx || typeof ctx.inject !== 'function') return
      commands.enabled = true
      try {
        ctx.inject(['commandUi'], function (scope) { setupCommands(scope) })
      } catch (e) {
        commands.error = 'inject: ' + (e && e.message ? e.message : String(e))
      }
    }

    function setupCommands(scope) {
      try {
        var commandUi = scope.get ? scope.get('commandUi') : null
        if (!commandUi || typeof commandUi.register !== 'function') {
          commands.error = 'commandUi unavailable'
          return
        }
        scope.effect(function () {
          var disposers = []
          function add(contribution) {
            try {
              disposers.push(commandUi.register(contribution))
              commands.registered.push(contribution.name)
            } catch (e) {
              commands.error = contribution.name + ': ' + (e && e.message ? e.message : String(e))
              console.warn('[prompt-scheduler] command "' + contribution.name + '" not registered: ' + (e && e.message ? e.message : e))
            }
          }
          // The host reads row copy and availability on every candidate pass, so
          // each one answers with a safe value instead of propagating a throw.
          function text(key) {
            try { return tr(key) } catch (e) { return '' }
          }
          add({
            name: 'timer',
            label: function () { return text('commandTimer') },
            description: function () { return text('commandTimerDesc') },
            available: function () { return true },
            ui: { kind: 'action', run: function (session) { try { openFromCommand(session) } catch (e) { /* never break the menu */ } } },
          })
          add({
            name: 'timer-off',
            label: function () { return text('commandTimerOff') },
            description: function () { return text('commandTimerOffDesc') },
            available: function () { try { return !!store.state.timer } catch (e) { return false } },
            ui: { kind: 'action', run: function (session) { try { clearFromCommand(session) } catch (e) { /* never break the menu */ } } },
          })
          return function () {
            disposers.forEach(function (dispose) { try { if (typeof dispose === 'function') dispose() } catch (e) { /* already gone */ } })
          }
        }, 'prompt-scheduler: commands')
      } catch (e) {
        commands.error = 'setup: ' + (e && e.message ? e.message : String(e))
      }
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
        // No `label`: the owner may project entry labels as text somewhere; this
        // control is icon-only by design.
        return slots.register({
          name: 'conversation.input.right',
          id: 'prompt-scheduler-button',
          order: 90,
        }, ComposerButton)
      })
      slots.inject('settings.section', function () {
        return slots.register({
          name: 'settings.section',
          id: 'prompt-scheduler',
          order: 80,
          label: tr('settingsTitle'),
        }, SettingsSection)
      })
      slots.inject('shell.overlay', function () {
        return slots.register({
          name: 'shell.overlay',
          id: 'prompt-scheduler',
          order: 60,
        }, OverlayHost)
      })

      ctx.effect(function () {
        installDraftMoveGuard()
        return function () { uninstallDraftMoveGuard() }
      }, 'prompt-scheduler: draft move guard')

      registerCommands(ctx)
      startEngine(ctx)

      // 懒注入：只有 dsh 真的提供 'conversation' 服务时回调才会跑。
      // 用来判断"能否对指定会话直接 prompt（静默发送）"，注入失败不影响插件其余部分。
      if (typeof ctx.inject === 'function') {
        try {
          ctx.inject(['conversation'], function (scope) {
            capability.conversationScope = scope
          })
        } catch (e) { /* optional service */ }
      }
    }

    return {
      inject: ['slots'],
      apply: apply,
    }
  },
})
