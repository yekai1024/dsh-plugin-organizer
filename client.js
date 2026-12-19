window.__ModuleLoader__.load({
  id: 'dsh-plugin-organizer',
  factory(require) {
    const { createElement: h, useState, useEffect, useRef } = require('react')
    const dragType = 'application/x-dsh-plugin-organizer-package'
    const api = () => new URL('/api/plugin-organizer/layout', document.baseURI)
    const cssUrl = () => new URL('/api/plugin-organizer/styles.css', document.baseURI)
    const reposApi = names => new URL('/api/plugin-organizer/repos?pkgs=' + encodeURIComponent(names.join(',')), document.baseURI)
    // Update checks reuse the host pluginManager's own listVersions/updateBundle contract (the
    // same surface the official detail page drives): listVersions asks the registry with the
    // host's registry plan and reads compatibility/deprecation per newer version, and
    // updateBundle installs with rollback. Answers are cached per tab session for half an hour.
    const UPDATES_CACHE_KEY = 'dsh-plugin-organizer.updates.v1'
    const UPDATES_CACHE_TTL = 30 * 60 * 1000
    function updatesCacheRead() {
      try {
        const raw = JSON.parse(sessionStorage.getItem(UPDATES_CACHE_KEY) || 'null')
        return raw && typeof raw.checkedAt === 'number' && Date.now() - raw.checkedAt < UPDATES_CACHE_TTL && raw.entries && typeof raw.entries === 'object'
          ? raw.entries : null
      } catch { return null }
    }
    function updatesCacheWrite(entries) {
      try { sessionStorage.setItem(UPDATES_CACHE_KEY, JSON.stringify({ checkedAt: Date.now(), entries })) } catch {}
    }
    function forgetCachedUpdate(name) {
      try {
        const cached = JSON.parse(sessionStorage.getItem(UPDATES_CACHE_KEY) || 'null')
        if (!cached?.entries) return
        delete cached.entries[name]
        sessionStorage.setItem(UPDATES_CACHE_KEY, JSON.stringify(cached))
      } catch {}
    }

    // The newest version the host can safely install in place of the installed one: the first
    // listed version (newest first) that declares a bundle, accepts the running DSH version,
    // and is neither deprecated nor a prerelease — the official detail page's candidate rule.
    function updateCandidateOf(list) {
      return list && list.status === 'listed'
        ? list.versions.find(v => v.bundle && v.incompatible === undefined && v.deprecated === undefined && !v.prerelease)
        : undefined
    }
    // Host-announced update steps, in the order updateBundle runs them.
    const UPD_STEP_TEXT = {
      checking: ['正在检查新版本…', 'Checking…'],
      removing: ['正在移除旧版本…', 'Removing the old version…'],
      installing: ['正在安装新版本…', 'Installing the new version…'],
      restoring: ['正在恢复旧版本…', 'Restoring the old version…'],
    }
    // GitHub mark (octocat silhouette, 16x16) for the per-card repository link.
    const GITHUB_PATH = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z'
    async function layout(op) {
      const res = await fetch(api(), op ? { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(op) } : {cache:'no-store'})
      const result = await res.json()
      if (!res.ok) throw Error(result.error || 'load')
      return result
    }
    // `settings.section` ids are inconsistent across plugins: some use the full package name,
    // others a short id (qwenwork, streamfold, user-agent-settings, ...). The slot carries no
    // package metadata, so derive candidate ids from the package name and match them against
    // the ids actually registered in `settings.section`. Longest candidate wins (most specific).
    const SECTION_PREFIXES = ['dsh-', 'asuta-']
    const SECTION_SUFFIXES = ['-connect', '-plugin', '-settings', '-bundle']
    function sectionCandidates(name) {
      const forms = new Set([name, name.replace(/^@[^/]+\//, '')])
      let changed = true
      while (changed) {
        changed = false
        for (const f of [...forms]) {
          for (const p of SECTION_PREFIXES) if (f.startsWith(p) && f.length > p.length && !forms.has(f.slice(p.length))) { forms.add(f.slice(p.length)); changed = true }
          for (const s of SECTION_SUFFIXES) if (f.endsWith(s) && f.length > s.length && !forms.has(f.slice(0, -s.length))) { forms.add(f.slice(0, -s.length)); changed = true }
          if (!f.startsWith('dsh-') && !forms.has('dsh-' + f)) { forms.add('dsh-' + f); changed = true }
        }
      }
      return [...forms].sort((a, b) => b.length - a.length)
    }
    function Artwork({ pkg }) {
      const src = pkg.meta?.icon
      const [broken, setBroken] = useState(null)
      return src && src !== broken
        ? h('img', { src, alt:'', draggable:false, onError: () => setBroken(src) })
        : h('span', { 'aria-hidden': true }, (pkg.title.replace(/^@[^/]+\//, '')[0] || '◇').toUpperCase())
    }
    // Enabled in the same sense the card's status uses: switched on and not missing/broken.
    function isEnabled(p) {
      return !!p.enabled && !p.error && p.availability !== 'missing'
    }
    // Remembered bulk-update scope: the split button's main half repeats the last choice, so the
    // preference survives reloads. An unreadable store falls back to the full scope.
    const BULK_SCOPE_KEY = 'dsh-plugin-organizer.bulk-scope.v1'
    function readBulkScope() {
      try { return localStorage.getItem(BULK_SCOPE_KEY) === 'enabled' ? 'enabled' : 'all' } catch { return 'all' }
    }
    function rememberBulkScope(scope) {
      try { localStorage.setItem(BULK_SCOPE_KEY, scope) } catch {}
    }
    // Split button, shaped like the host's primary action: the left half runs the remembered scope
    // at once, the arrow half opens the scope menu. The menu keeps the host Menu's card, row
    // height, and keyboard contract (arrows walk, Escape returns focus, outside press dismisses).
    function BulkUpdateMenu({ options, locked, progress, tr }) {
      const [open, setOpen] = useState(false)
      const [scope, setScope] = useState(readBulkScope)
      const rootRef = useRef(null)
      const toggleRef = useRef(null)
      const itemsRef = useRef([])
      const menuId = 'pt-bulk-update-menu'
      const current = options.find(option => option.key === scope) || options[0]
      const anyAvailable = options.some(option => !option.disabled)
      const mainDisabled = locked || !current || current.disabled
      const menuDisabled = locked || !anyAvailable
      const unavailable = tr('当前范围没有可更新的插件', 'No plugins in this scope have updates.')
      function close(restoreFocus) {
        setOpen(false)
        if (restoreFocus) toggleRef.current?.focus()
      }
      function start(option) {
        if (locked || !option || option.disabled) return
        setOpen(false)
        option.onSelect()
      }
      function choose(option) {
        if (option.disabled) return
        setScope(option.key)
        rememberBulkScope(option.key)
        close(true)
        option.onSelect()
      }
      useEffect(() => {
        if (!open) return
        const first = options.findIndex(option => !option.disabled)
        if (first >= 0) itemsRef.current[first]?.focus()
      }, [open])
      useEffect(() => {
        if (!open) return
        const onPointerDown = event => {
          if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
        }
        const onWindowBlur = () => setOpen(false)
        document.addEventListener('pointerdown', onPointerDown)
        window.addEventListener('blur', onWindowBlur)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          window.removeEventListener('blur', onWindowBlur)
        }
      }, [open])
      useEffect(() => { if (locked && open) setOpen(false) }, [locked, open])
      function focusItem(event) {
        const enabled = options.map((option, index) => option.disabled ? -1 : index).filter(index => index >= 0)
        if (!enabled.length) return
        const position = enabled.indexOf(itemsRef.current.indexOf(event.target))
        let next = position
        if (event.key === 'Home') next = 0
        else if (event.key === 'End') next = enabled.length - 1
        else if (event.key === 'ArrowDown') next = position < 0 ? 0 : (position + 1) % enabled.length
        else if (event.key === 'ArrowUp') next = position < 0 ? enabled.length - 1 : (position - 1 + enabled.length) % enabled.length
        else return
        event.preventDefault()
        itemsRef.current[enabled[next]]?.focus()
      }
      function onMenuKeyDown(event) {
        if (event.key === 'Escape') { event.preventDefault(); close(true) }
        else if (event.key === 'Tab') {
          event.preventDefault()
          if (event.shiftKey) close(true)
          else if (event.target instanceof HTMLElement && event.target.getAttribute('role') === 'menuitemradio') event.target.click()
          else close(true)
        }
        else focusItem(event)
      }
      function openOnArrow(event) {
        if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || menuDisabled || open) return
        event.preventDefault()
        setOpen(true)
      }
      const label = progress || (current ? current.label + (current.count ? ' (' + current.count + ')' : '') : tr('批量更新', 'Bulk update'))
      return h('span', { className:'pt-bulk', ref:rootRef, role:'group', 'aria-label': tr('批量更新', 'Bulk update') },
        h('button', { type:'button', className:'pt-new pt-bulkmain', disabled: mainDisabled,
          'aria-label': current ? current.label + ' · ' + label : label,
          title: mainDisabled ? (locked ? undefined : unavailable) : current?.label,
          onClick() { start(current) }, onKeyDown: openOnArrow }, label),
        h('button', { ref:toggleRef, type:'button', className:'pt-new pt-bulktoggle', disabled: menuDisabled,
          'aria-haspopup':'menu', 'aria-expanded': open, 'aria-controls': open ? menuId : undefined,
          'aria-label': tr('选择更新范围', 'Choose update scope'), title: tr('选择更新范围', 'Choose update scope'),
          onClick() { if (!menuDisabled) setOpen(value => !value) }, onKeyDown: openOnArrow },
          h('svg', { viewBox:'0 0 12 12', width:'12', height:'12', fill:'none', stroke:'currentColor',
            'stroke-width':'1.6', 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':true },
            h('path', { d:'m3 4.5 3 3 3-3' }))),
        open ? h('div', { className:'pt-bulkmenu', id:menuId, role:'menu', 'aria-label': tr('批量更新范围', 'Bulk update scope'), onKeyDown:onMenuKeyDown },
          options.map((option, index) => h('button', { key:option.key, ref:element => { itemsRef.current[index] = element },
            type:'button', role:'menuitemradio', 'aria-checked': option.key === current?.key ? 'true' : 'false',
            className:'pt-bulkitem', disabled: option.disabled, tabIndex:-1,
            title: option.disabled && !option.count ? tr('没有符合条件的可更新插件', 'No matching plugins have updates.') : undefined,
            onClick() { choose(option) } },
            h('span', { className:'pt-bulkitemlabel' }, option.label),
            h('span', { className:'pt-bulkitemcount' }, option.count),
            // Every row reserves the check column, so the counts stay in one right-aligned column.
            h('span', { className:'pt-bulkitemslot', 'aria-hidden':true },
              option.key === current?.key ? h('svg', { viewBox:'0 0 12 12', width:'12', height:'12',
                fill:'none', stroke:'currentColor', 'stroke-width':'1.8', 'stroke-linecap':'round', 'stroke-linejoin':'round' },
                h('path', { d:'m2.5 6.2 2.4 2.4L9.5 3.8' })) : null)))) : null)
    }
    // The Git-source note lives behind an info mark beside the heading: it opens on hover or focus
    // and on click for touch, so the note no longer takes a row away from the toolbar.
    function GitSourceHint({ packages, repos, tr }) {
      const [open, setOpen] = useState(false)
      const rootRef = useRef(null)
      const panelId = 'pt-git-source-hint'
      useEffect(() => {
        if (!open) return
        const onPointerDown = event => {
          if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
        }
        const onKeyDown = event => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open])
      return h('span', { className:'pt-info', ref:rootRef,
        onPointerEnter() { setOpen(true) },
        onPointerLeave() { setOpen(false) },
        onFocus() { setOpen(true) },
        onBlur(event) { if (!(event.relatedTarget instanceof Node) || !rootRef.current?.contains(event.relatedTarget)) setOpen(false) } },
        h('button', { type:'button', className:'pt-infomark', 'aria-expanded': open, 'aria-controls': open ? panelId : undefined,
          'aria-label': tr('Git 来源插件说明', 'About Git-installed plugins'),
          onClick() { setOpen(value => !value) } },
          h('svg', { viewBox:'0 0 16 16', width:'14', height:'14', fill:'none', stroke:'currentColor',
            'stroke-width':'1.4', 'stroke-linecap':'round', 'aria-hidden':true },
            h('circle', { cx:'8', cy:'8', r:'6.2' }),
            h('path', { d:'M8 7.2v3.6' }),
            h('path', { d:'M8 4.9h.01' }))),
        open ? h('div', { className:'pt-infopanel', id:panelId, role:'note' },
          h('p', { className:'pt-infotext' },
            tr('以下 Git 来源插件不支持批量更新，请在仓库查看最新版本后手动更新：',
              'These Git-installed plugins can\'t be bulk-updated. Check their repositories for the latest version, then update manually:')),
          h('span', { className:'pt-gitlist' }, packages.map(p => {
            const repo = repos[p.name]
            return repo
              ? h('a', { key:p.name, className:'pt-gitchip pt-gitlink', href:repo, target:'_blank', rel:'noopener noreferrer',
                title: tr('在 GitHub 查看最新版本后手动更新', 'Check GitHub for the latest version, then update manually') + ' · ' + p.name },
                h('svg', { viewBox:'0 0 16 16', width:'11', height:'11', fill:'currentColor', 'aria-hidden':true },
                  h('path', { d: GITHUB_PATH })),
                h('span', null, p.title))
              : h('span', { key:p.name, className:'pt-gitchip', title:p.name }, h('span', null, p.title))
          }))) : null)
    }
    function makePage(ctx, view, tr) {
      return function TabsPage({ openPackage }) {
        const libState = useState(null); const lib = libState[0]; const setLib = libState[1]
        const pkgState = useState(null); const packages = pkgState[0]; const setPackages = pkgState[1]
        const errState = useState(''); const error = errState[0]; const setErr = errState[1]
        const tabState = useState(view.tab); const tab = tabState[0]; const setTab = tabState[1]
        const queryState = useState(view.query); const query = queryState[0]; const setQuery = queryState[1]
        const editState = useState(null); const edit = editState[0]; const setEdit = editState[1]
        const nameState = useState(''); const name = nameState[0]; const setName = nameState[1]
        const busyState = useState(false); const busy = busyState[0]; const setBusy = busyState[1]
        const overState = useState(undefined); const over = overState[0]; const setOver = overState[1]
        const reloadState = useState(0); const reload = reloadState[0]; const setReload = reloadState[1]
        const pendingState = useState(null); const pendingPkg = pendingState[0]; const setPendingPkg = pendingState[1]
        const configState = useState(() => new Set()); const configured = configState[0]; const setConfigured = configState[1]
        const sectionState = useState(() => new Set()); const sectionIds = sectionState[0]; const setSectionIds = sectionState[1]
        const repoState = useState({}); const repos = repoState[0]; const setRepos = repoState[1]
        const updState = useState({}); const updates = updState[0]; const setUpdates = updState[1]
        const scanState = useState(null); const scanning = scanState[0]; const setScanning = scanState[1]
        const runState = useState(null); const running = runState[0]; const setRunning = runState[1]
        const [batch, setBatch] = useState(null)
        const msgState = useState(null); const updateMsg = msgState[0]; const setUpdateMsg = msgState[1]
        const updatesRef = useRef({})
        const scanLock = useRef(false), updateBusy = useRef(false), toggleBusy = useRef(false)
        const appliedVersions = useRef(new Map())
        // Resolve a package to the real section id registered in Settings, or undefined.
        const sectionOf = name => {
          for (const candidate of sectionCandidates(name)) if (sectionIds.has(candidate)) return candidate
          return undefined
        }
        const sequence = useRef(0), lock = useRef(false), alive = useRef(false)
        const reading = useRef(null), refreshPending = useRef(false)
        function setUpdateEntries(fn) { updatesRef.current = fn(updatesRef.current); setUpdates(updatesRef.current) }
        // Ask the host for the newer versions of the named packages through a small worker pool:
        // each listVersions call performs real registry lookups, so a few workers balance speed
        // against hammering the registry. Answers land in `updates` and the per-tab cache.
        async function scanUpdates(items) {
          if (!items.length || scanLock.current || updateBusy.current) return
          scanLock.current = true
          setScanning({ current: 0, total: items.length })
          let index = 0
          const worker = async () => {
            while (index < items.length) {
              const { name, version } = items[index++]
              let list
              try {
                const answer = await ctx.remote.pluginManager.listVersions(name, {})
                list = answer.ok ? answer.value : { status:'refused', problem:'unknown', reason: answer.error?.message || 'unknown', attempts: [] }
              } catch (err) { list = { status:'refused', problem:'unknown', reason: err?.message || 'network', attempts: [] } }
              if (!alive.current) return
              setUpdateEntries(cur => ({ ...cur, [name]: { phase:'done', list, checkedAt: Date.now(), version } }))
              setScanning(s => s && { ...s, current: s.current + 1 })
            }
          }
          await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker))
          if (!alive.current) return
          setScanning(null)
          scanLock.current = false
          updatesCacheWrite(updatesRef.current)
        }
        function recheck() {
          if (!packages || busy || scanLock.current || updateBusy.current || toggleBusy.current) return
          setUpdateMsg(null)
          setUpdateEntries(() => ({}))
          try { sessionStorage.removeItem(UPDATES_CACHE_KEY) } catch {}
          void scanUpdates(packages.filter(p => p.update === 'registry'))
        }
        function updateOf(p, entries = updates) {
          const entry = entries[p.name]
          if (!p.version || p.update !== 'registry' || entry?.phase !== 'done' || entry.list?.installed !== p.version) return
          const target = updateCandidateOf(entry.list)
          if (target && target.version !== p.version) return { to: target.version, registry: entry.list.registry }
        }
        function updateStepText(run) {
          const pair = UPD_STEP_TEXT[run.step] || UPD_STEP_TEXT.checking
          return tr(pair[0], pair[1])
        }
        async function runUpdates(items, bulk = false) {
          if (updateBusy.current || scanLock.current || toggleBusy.current || lock.current) return
          const queue = items.flatMap(p => {
            const target = updateOf(p, updatesRef.current)
            return target ? [{ p, ...target }] : []
          })
          if (!queue.length) return
          // Updating this organizer can unload the page, so process it last.
          queue.sort((a, b) => Number(a.p.name === 'dsh-plugin-organizer') - Number(b.p.name === 'dsh-plugin-organizer'))

          updateBusy.current = true
          sequence.current++
          setUpdateMsg(null)
          const successes = [], failures = []
          try {
            for (const { p, to, registry } of queue) {
              if (!alive.current) break
              const from = p.version
              const requestId = globalThis.crypto?.randomUUID?.() || String(Date.now()) + '-' + Math.random()
              if (bulk) setBatch({ current: successes.length + failures.length + 1, total: queue.length })
              setRunning({ name: p.name, requestId, step: 'checking' })
              try {
                const answer = await ctx.remote.pluginManager.updateBundle(p.name, to, { requestId, registry })
                const value = answer.ok ? answer.value : undefined
                const application = value?.result?.application
                if (application !== 'applied' && application !== 'restart-required') {
                  throw Error(value?.result?.error?.diagnostic || value?.result?.error?.code || answer.error?.message
                    || tr('更新未完成。', 'Update did not complete.'))
                }
                successes.push({ title: p.title, from: value.from || from, to, restart: application === 'restart-required' })
                forgetCachedUpdate(p.name)
                if (!alive.current) break
                appliedVersions.current.set(p.name, { from, to })
                setUpdateEntries(cur => { const next = { ...cur }; delete next[p.name]; return next })
                setPackages(current => current.map(plugin => plugin.name === p.name ? { ...plugin, version: to } : plugin))
              } catch (err) {
                failures.push({ title: p.title, detail: err?.message || tr('更新未完成。', 'Update did not complete.') })
              }
            }
            if (!alive.current) return
            const pendingRestart = successes.filter(item => item.restart).map(item => item.title)
            const updated = successes[0]
            const summary = bulk ? tr('已更新 ' + successes.length + ' 个，失败 ' + failures.length + ' 个。',
              'Updated ' + successes.length + ' · Failed ' + failures.length + '.')
              : updated ? tr('已更新 ', 'Updated ') + updated.title + ' ' + updated.from + ' → ' + updated.to + tr('。', '.')
              : tr('更新失败。', 'Update failed.')
            const restart = !pendingRestart.length ? '' : bulk
              ? tr('重启 DeepSeek Harness 后，' + pendingRestart.join('、') + ' 的更新将生效。',
                'Restart DeepSeek Harness to apply updates for ' + pendingRestart.join(', ') + '.')
              : tr('重启 DeepSeek Harness 后生效。', 'Restart DeepSeek Harness to apply the update.')
            setUpdateMsg({ ok: !failures.length, text: [summary, restart].filter(Boolean).join(' '), failures })
          } finally {
            updateBusy.current = false
            if (alive.current) {
              setRunning(null)
              setBatch(null)
              void read()
            }
          }
        }
        async function read(keepSaveError) {
          if (!alive.current || updateBusy.current) return
          if (lock.current) { refreshPending.current = true; return }
          const seq = ++sequence.current
          reading.current = seq
          try {
            // DSH 0.3.0: the remote gateway enforces the declared `options` argument — pass {} for every bundle.
            const results = await Promise.all([layout(), ctx.remote.pluginManager.listBundles({})])
            const data = results[0], response = results[1]
            if (!response.ok) throw Error('load')
            if (seq !== sequence.current || !alive.current || lock.current) return
            const cards = response.value.filter(p => p.installed).map(p => {
              const applied = appliedVersions.current.get(p.name)
              // The host can briefly report the old version, especially when activation needs a restart.
              const version = applied && applied.from === p.version ? applied.to : p.version
              if (applied && applied.from !== p.version) appliedVersions.current.delete(p.name)
              return { ...p, version, title: (p.meta?.title && ctx.locale.resolveText(p.meta.title)) || p.name }
            })
            setPackages(cards.sort((a, b) => a.title.localeCompare(b.title)))
            setLib(data)
            // Best-effort GitHub lookup; card badges hide themselves when a package has no repo.
            const names = cards.map(p => p.name)
            if (names.length) {
              try {
                const repoRes = await fetch(reposApi(names), { cache: 'no-store' })
                if (repoRes.ok && seq === sequence.current && alive.current) setRepos(await repoRes.json())
              } catch {}
            }
            if (!keepSaveError && seq === sequence.current && alive.current) setErr('')
          } catch (err) { if (seq === sequence.current && alive.current) setErr(current => keepSaveError && current ? current : 'load') } finally { if (reading.current === seq) reading.current = null }
        }
        useEffect(() => {
          const refreshList = () => { void read() }
          alive.current = true
          refreshList()
          const off = ctx.remote.$on('plugin-manager/changed', refreshList)
          const reset = ctx.on('connection/reset', refreshList)
          window.addEventListener('focus', refreshList)
          return () => { alive.current = false; sequence.current++; scanLock.current = false; off(); reset(); window.removeEventListener('focus', refreshList) }
        }, [])
        useEffect(() => { if (reload) void read() }, [reload])
        // Seed the previous session's update checks; the packages effect below drops entries
        // that no longer match the installed version before rescanning what is left.
        useEffect(() => { const cached = updatesCacheRead(); if (cached) setUpdateEntries(() => cached) }, [])
        // Follow the host's announced steps of the running update so the card shows live progress.
        useEffect(() => {
          const offUpd = ctx.remote.$on('plugin-manager/update-state', progress => {
            setRunning(r => r && r.requestId === progress.requestId ? { ...r, step: progress.step } : r)
          })
          return offUpd
        }, [])
        // Mirror the official config ledger: bundle-level configuration is keyed by package name.
        useEffect(() => {
          const sync = () => {
            try {
              const keys = ctx.slots.entries('plugins.bundle.config').map(e => e.options.key).filter(Boolean)
              setConfigured(new Set(keys))
            } catch { setConfigured(new Set()) }
          }
          sync()
          try { return ctx.slots.subscribe('plugins.bundle.config', sync) } catch { return undefined }
        }, [])
        // Connect-style plugins register a page in the system Settings via `settings.section`,
        // keyed by their package name. Collect those ids so their cards can open Settings directly.
        useEffect(() => {
          const sync = () => {
            try {
              const ids = ctx.slots.entries('settings.section').map(e => e.options.id).filter(Boolean)
              setSectionIds(new Set(ids))
            } catch { setSectionIds(new Set()) }
          }
          sync()
          try { return ctx.slots.subscribe('settings.section', sync) } catch { return undefined }
        }, [])
        // Discard checks for packages that have left the list or changed installed version.
        useEffect(() => {
          if (!packages || scanLock.current || updateBusy.current) return
          const keep = {}
          for (const p of packages) {
            const e = updatesRef.current[p.name]
            if (p.update === 'registry' && e && (Object.hasOwn(e, 'version') ? e.version === p.version
              : e.list?.status !== 'listed' || e.list.installed === p.version)) keep[p.name] = e
          }
          if (Object.keys(keep).length !== Object.keys(updatesRef.current).length) setUpdateEntries(() => keep)
          void scanUpdates(packages.filter(p => p.update === 'registry' && !Object.hasOwn(keep, p.name)))
        }, [packages, scanning, running, batch])
        const term = query.trim().toLowerCase()
        // Virtual tabs: ALL (default) -> Ungrouped -> Updatable -> Disabled -> user groups. Fixed
        // order; virtual tabs accept drops on their grid but reassign membership only.
        const ALL_TAB = '__all__', ROOT_TAB = null, DISABLED_TAB = '__disabled__', UPD_TAB = '__update__'
        function switchTab(id) { setTab(id); view.tab = id; setQuery(''); view.query = ''; setEdit(null) }
        async function change(op) {
          if (lock.current || updateBusy.current) return
          refreshPending.current = refreshPending.current || reading.current !== null
          lock.current = true; setBusy(true); sequence.current++; setErr('')
          try {
            const data = await layout(op)
            if (!alive.current) return
            setLib(data); setEdit(null)
            if (op.type === 'remove' && tab === op.id) switchTab(null)
          } catch (e) {
            if (alive.current) setErr(e.message === 'duplicate' ? 'duplicate' : e.message === 'missing' ? 'missing' : 'save')
          } finally {
            lock.current = false
            const pending = refreshPending.current
            refreshPending.current = false
            if (alive.current) {
              setBusy(false)
              void read(true)
            }
          }
        }
        function dropProps(id) {
          return {
            'data-over': over === id ? 'yes' : undefined,
            onDragOver(e) { if (e.dataTransfer.types.includes(dragType)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(id) } },
            onDragLeave(e) { if (!e.currentTarget.contains(e.relatedTarget)) setOver(undefined) },
            onDrop(e) { e.preventDefault(); setOver(undefined); const pkg = e.dataTransfer.getData(dragType); if (packages && packages.some(p => p.name === pkg)) change({ type:'move', pkg, id }) }
          }
        }
        function editing(type, g) { if (updateBusy.current) return; setErr(''); setName(g ? g.name : ''); setEdit({ type, id: g ? g.id : undefined }) }
        function removing(g) { if (updateBusy.current) return; setErr(''); setName(g.name); setEdit({ type: 'remove', id: g.id }) }
        const groupOf = p => lib.groups.find(g => g.id === lib.members[p.name])
        const belongs = (p, id) => (groupOf(p) ? groupOf(p).id : null) === id
        // Toggle semantics mirror the official UI: read-only or errored-unavailable bundles cannot switch.
        function canToggle(p) { return !p.readOnlyReason && !(p.error && p.availability !== 'missing') && !(p.error && p.error.code === 'unsupported-platform') }
        // Open the bundle's detail page and keep its config section in view. The owner renders an
        // async detail document ABOVE the config and fills the form async too; both push the config
        // down after an early scroll. scrollIntoView is idempotent, so re-align on a short interval
        // until the detail has settled; any async content inserted above gets corrected next tick.
        // A real user scroll (wheel/touch/keys) takes over immediately and stops the re-aligning.
        function openConfig(name) {
          openPackage(name)
          const deadline = Date.now() + 8000
          let stopped = false
          const cleanup = () => {
            window.removeEventListener('wheel', stop)
            window.removeEventListener('touchstart', stop)
            window.removeEventListener('keydown', stop)
          }
          const stop = () => { stopped = true; cleanup() }
          window.addEventListener('wheel', stop, { passive:true })
          window.addEventListener('touchstart', stop, { passive:true })
          window.addEventListener('keydown', stop)
          const align = () => {
            if (stopped) return
            const target = document.querySelector('[data-plugin-config]')
            if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block:'start', behavior:'auto' })
            if (Date.now() < deadline) setTimeout(align, 100)
            else cleanup()
          }
          setTimeout(align, 0)
        }
        // Connect-style plugins own a page in the system Settings (`settings.section`, keyed by
        // package name). The settings shell publishes its state as a store seat on `sidebar.settings`;
        // `openSection(id)` opens the dialog straight on that page in one call. Fall back to clicking
        // the sidebar settings trigger if an older shell has no store seat / no openSection action.
        function openSection(id) {
          let seat
          try { seat = ctx.slots.entries('sidebar.settings')[0]?.store } catch {}
          let instance
          try { instance = seat && typeof seat.create === 'function' ? seat.create() : null } catch {}
          const openSectionAction = instance?.actions?.openSection
          if (typeof openSectionAction === 'function') {
            try { openSectionAction(id); return } catch {}
          }
          const openAction = instance?.actions?.open
          if (typeof openAction === 'function') {
            try { openAction(); return } catch {}
          }
          const trigger = document.querySelector('button[aria-haspopup="dialog"][aria-expanded]')
          if (trigger && typeof trigger.click === 'function') trigger.click()
        }
        function card(p) {
          const group = groupOf(p)
          const needsAttention = !!p.error || p.availability === 'missing'
          const disabled = !isEnabled(p)
          const status = needsAttention ? tr('异常', 'Needs attention') : disabled ? tr('已停用', 'Disabled') : tr('已启用', 'Enabled')
          const toggleable = canToggle(p)
          const toggling = pendingPkg === p.name
          const sid = sectionOf(p.name)
          const hasConfig = (configured.has(p.name) || sid !== undefined) && !disabled
          const target = updateOf(p)
          const mine = running?.name === p.name
          const installed = p.version || tr('版本未知', 'Unknown version')
          const version = showingUpdates && target ? installed + ' → ' + target.to : installed
          return h('article', { key: p.name, className:'pt-card', draggable: !busy && !upgradeInProgress && !toggling, 'data-pkg': p.name, 'data-disabled': disabled ? 'yes' : undefined,
            onDragStart(e) { e.dataTransfer.setData(dragType, p.name); e.dataTransfer.effectAllowed = 'move' },
            onDragEnd() { setOver(undefined) } },
            h('div', { className:'pt-cardbody', onClick: () => openPackage(p.name), title: p.name },
              h('span', { className:'pt-artwork' },
                h('span', { className:'pt-icon' }, h(Artwork, { pkg: p })),
                target && !showingUpdates ? h('button', { type:'button', className:'pt-upd',
                  'aria-label': tr('可更新', 'Updatable') + ' · ' + p.title,
                  title: installed + ' → ' + target.to,
                  onClick(e) { e.stopPropagation(); switchTab(UPD_TAB) } },
                  h('svg', { viewBox:'0 0 12 12', width:'11', height:'11', fill:'currentColor', 'aria-hidden':true },
                    h('path', { d:'M6 2 2.25 5.75l1 1L5.2 4.8v5h1.6v-5l1.95 1.95 1-1z' }))) : null),
              h('span', { className:'pt-copy' },
                h('strong', null, p.title),
                h('small', null, p.name)),
              h('span', { className:'pt-cardicons' },
                repos[p.name] ? h('a', { className:'pt-repo', href: repos[p.name], target:'_blank', rel:'noopener noreferrer', draggable: false,
                  'aria-label': 'GitHub · ' + p.title, title: 'GitHub',
                  onClick(e) { e.stopPropagation() } },
                  h('svg', { viewBox:'0 0 16 16', width:'14', height:'14', fill:'currentColor', 'aria-hidden':true },
                    h('path', { d: GITHUB_PATH }))) : null,
                hasConfig ? h('button', { type:'button', className:'pt-config',
                  'aria-label': tr('配置', 'Configure') + ' · ' + p.title,
                  title: tr('配置', 'Configure'),
                  onClick(e) { e.stopPropagation(); sid !== undefined ? openSection(sid) : openConfig(p.name) } },
                  h('svg', { viewBox:'0 0 24 24', width:'14', height:'14', fill:'none', stroke:'currentColor', 'stroke-width':'2', 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':true },
                    h('circle', { cx:'12', cy:'12', r:'3' }),
                    h('path', { d:'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.32 9c.14.36.43.64.79.79H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }))) : null)),
            h('div', { className:'pt-meta' },
              h('span', { className:'pt-status', title: status },
                h('i', { 'aria-hidden':true, 'data-ok': !disabled ? 'yes' : undefined, 'data-error': needsAttention ? 'yes' : undefined, 'data-busy': toggling ? 'yes' : undefined }), status),
              h('span', { className:'pt-version', title: version, 'data-update': showingUpdates && target ? 'yes' : undefined }, version),
              showingUpdates && target ? h('button', { type:'button', className:'pt-action pt-update', disabled: updatesLocked,
                'aria-label': (mine ? tr('更新中', 'Updating') : tr('更新', 'Update')) + ' · ' + p.title,
                onClick: () => { void runUpdates([p]) } }, tr('更新','Update')) : null),
            mine ? h('div', { className:'pt-cardprogress' }, updateStepText(running)) : null,
            h('footer', { className:'pt-cardfoot' },
              toggleable ? h('button', { type:'button', className:'pt-toggle', role:'switch', 'aria-checked': !disabled, 'aria-busy': toggling ? 'true' : undefined, 'aria-label': (disabled ? tr('启用','Enable') : tr('停用','Disable')) + ' · ' + p.title,
                'data-on': !disabled ? 'yes' : undefined, disabled: busy || !!pendingPkg || upgradeInProgress,
                title: disabled ? tr('启用','Enable') : tr('停用','Disable'),
                onClick(e) {
                  e.stopPropagation()
                  if (updateBusy.current || toggleBusy.current || lock.current) return
                  toggleBusy.current = true
                  setPendingPkg(p.name)
                  void Promise.resolve().then(() => ctx.remote.pluginManager.setBundleEnabled(p.name, disabled)).then(result => {
                    if (!alive.current) return
                    if (result && result.ok && (result.value.application === 'applied' || result.value.application === 'restart-required')) {
                      setReload(v => v + 1)
                    } else {
                      setErr('toggle')
                    }
                  }).catch(() => { if (alive.current) setErr('toggle') }).finally(() => {
                    toggleBusy.current = false
                    if (alive.current) setPendingPkg(null)
                  })
                } }) : null,
              h('select', { 'aria-label': tr('移动到','Move') + ' · ' + p.title, value: group ? group.id : '-root', disabled: busy || toggling || upgradeInProgress,
                onChange(e) { const next = e.target.value === '-root' ? null : e.target.value; if (next !== (group ? group.id : null)) change({ type:'move', pkg: p.name, id: next }) } },
                h('option', { value:'-root' }, tr('未分组','Ungrouped')),
                lib.groups.map(g => h('option', { key: g.id, value: g.id }, g.name)))))
          }
        // Tab bar: one tab per group plus Ungrouped. Click switches instantly; drop onto a tab reassigns; double-click renames.
        function tabButton(id, label, count) {
          const virtual = id === ALL_TAB || id === UPD_TAB || id === DISABLED_TAB
          return h('button', { key: id || 'root', type:'button', className:'pt-tab', role:'tab',
            'aria-selected': tab === id, 'data-active': tab === id ? 'yes' : undefined,
            ...(virtual ? {} : dropProps(id)),
            onClick() { switchTab(id) },
            disabled: busy && !edit,
            onDoubleClick() { if (id && !virtual) { const g = lib.groups.find(x => x.id === id); if (g) editing('rename', g) } } },
            h('span', { className:'pt-tablabel' }, label),
            h('span', { className:'pt-tabcount' }, count))
        }
        const showingUpdates = tab === UPD_TAB && !term
        const upgradeInProgress = !!running || !!batch
        const updatesLocked = busy || !!pendingPkg || !!scanning || upgradeInProgress
        const updatablePackages = packages ? packages.filter(p => updateOf(p)) : []
        const enabledUpdatablePackages = updatablePackages.filter(isEnabled)
        const visible = lib && packages ? packages.filter(p => term ? (p.title + ' ' + p.name).toLowerCase().includes(term)
          : tab === ALL_TAB ? true
          : tab === UPD_TAB ? !!updateOf(p)
          : tab === DISABLED_TAB ? !isEnabled(p)
          : belongs(p, tab)) : []
        const root = tr('未分组','Ungrouped'), disabledTab = tr('已停用','Disabled'), allTab = tr('全部','All'), updTab = tr('可更新','Updatable')
        const gitPackages = packages ? packages.filter(p => p.update === 'git') : []
        const countIn = id => id === UPD_TAB ? updatablePackages.length : packages ? packages.filter(p => id === ALL_TAB ? true : id === DISABLED_TAB ? !isEnabled(p) : belongs(p, id)).length : 0
        const activeName = tab === ALL_TAB ? allTab : tab === UPD_TAB ? updTab : tab === DISABLED_TAB ? disabledTab : (lib && lib.groups.find(g => g.id === tab) ? lib.groups.find(g => g.id === tab).name : root)
        const activeGroup = lib && tab && lib.groups.find(g => g.id === tab)
        const layoutLocked = busy || upgradeInProgress
        const batchProgress = batch ? tr('更新中 ', 'Updating ') + batch.current + '/' + batch.total : ''
        return h('section', { className:'pt-page' },
          h('header', { className:'pt-header' },
            h('input', { type:'search', className:'pt-search', 'aria-label': tr('搜索插件','Search plugins'), placeholder: tr('搜索插件…','Search plugins…'), value: query,
              onChange(e) { setQuery(e.target.value); view.query = e.target.value } }),
            activeGroup && !term ? h('span', { className:'pt-groupactions' },
              h('button', { type:'button', className:'pt-action', onClick: () => editing('rename', activeGroup), disabled: layoutLocked }, tr('重命名分组','Rename group')),
              h('button', { type:'button', className:'pt-action', 'data-danger':'yes', onClick: () => removing(activeGroup), disabled: layoutLocked }, tr('删除分组','Delete group'))) : null,
            h('button', { type:'button', className: showingUpdates ? 'pt-action' : 'pt-new', onClick: () => editing('create'), disabled: layoutLocked || !lib }, tr('新建分组','New group'))),
          edit ? h('form', { className:'pt-form', onSubmit(e) { e.preventDefault(); change(edit.type === 'remove' ? edit : { ...edit, name }) } },
            edit.type === 'remove'
              ? h('span', null, tr('删除此分组？其中的插件会移回未分组。','Remove this group? Its plugins return to Ungrouped.'), ' · ', name)
              : h('input', { autoFocus: true, required: true, maxLength: 64, value: name, 'aria-label': tr('分组名称','Group name'), placeholder: tr('分组名称','Group name'), onChange(e) { setName(e.target.value) } }),
            h('button', { type:'submit', className:'pt-new', disabled: layoutLocked || (edit.type !== 'remove' && !name.trim()) }, edit.type === 'remove' ? tr('删除','Remove') : tr('保存','Save')),
            h('button', { type:'button', className:'pt-action', onClick: () => setEdit(null) }, tr('取消','Cancel'))) : null,
          error ? h('div', { role:'alert', className:'pt-alert' },
            ({ load: tr('无法读取插件或分组。','Could not load plugins or groups.'), duplicate: tr('已有同名分组。','Group name already exists.'), missing: tr('分组已变更，请刷新。','Group changed. Refresh to continue.'), save: tr('未保存，请重试。','Could not save. Please retry.'), toggle: tr('切换未生效：该插件可能受管理保护，请到插件详情页操作。','Toggle did not apply: this plugin may be managed/protected. Use its detail page instead.'), invalid: tr('操作被拒绝：参数无效或会话过期，请刷新页面重试。','Operation rejected: invalid parameter or expired session. Refresh the page and retry.'), limit: tr('数量已达上限。','Limit reached.'), name: tr('名称无效。','Invalid name.'), order: tr('顺序无效。','Invalid order.') })[error],
            h('button', { type:'button', className:'pt-action', disabled: upgradeInProgress, onClick: () => setReload(v => v + 1) }, tr('刷新','Refresh'))) : null,
          updateMsg ? h('div', { role: updateMsg.ok ? 'status' : 'alert', className:'pt-alert', 'data-ok': updateMsg.ok ? 'yes' : undefined },
            h('div', { className:'pt-alerttext' },
              h('div', null, updateMsg.text),
              updateMsg.failures.length ? h('ul', { className:'pt-updateerrors' }, updateMsg.failures.map((failure, index) =>
                h('li', { key:index }, h('strong', null, failure.title), ' · ', failure.detail))) : null),
            h('button', { type:'button', className:'pt-action', onClick: () => setUpdateMsg(null) }, tr('关闭','Dismiss'))) : null,
          upgradeInProgress ? h('div', { className:'pt-live', 'data-compact': showingUpdates ? 'yes' : undefined, role:'status' },
            [batchProgress, running && running.name, running && updateStepText(running)].filter(Boolean).join(' · ')) : null,
          tab === DISABLED_TAB && !term ? h('p', { className:'pt-hint' }, tr('这里是全部已停用或异常的插件；拖动不会改变停用状态，只会调整其分组归属。','All disabled or errored plugins live here; dropping only changes group membership, never enable state.')) : null,
          !lib || !packages
            ? (!error ? h('p', { className:'pt-loading' }, tr('正在读取…','Loading…')) : null)
            : h('div', { className:'pt-body' },
              !term ? h('div', { className:'pt-tabbar', role:'tablist' },
                tabButton(ALL_TAB, allTab, countIn(ALL_TAB)),
                tabButton(ROOT_TAB, root, countIn(ROOT_TAB)),
                tabButton(UPD_TAB, updTab, countIn(UPD_TAB)),
                tabButton(DISABLED_TAB, disabledTab, countIn(DISABLED_TAB)),
                lib.groups.map(g => tabButton(g.id, g.name, countIn(g.id)))) : null,
              h('div', { className:'pt-sectionbar' },
                h('div', { className:'pt-titlewrap' },
                  h('div', { className:'pt-titlerow' },
                    h('h3', { className:'pt-heading' }, term ? tr('搜索结果','Search results') + ' · ' + visible.length
                      : showingUpdates ? updTab : activeName + ' · ' + visible.length),
                    showingUpdates && gitPackages.length ? h(GitSourceHint, { packages: gitPackages, repos, tr }) : null)),
                showingUpdates ? h('div', { className:'pt-updateactions' },
                  h('button', { type:'button', className:'pt-action', onClick: recheck, disabled: updatesLocked },
                    scanning ? tr('检查中 ', 'Checking ') + scanning.current + '/' + scanning.total : tr('检查更新', 'Check updates')),
                  h(BulkUpdateMenu, { tr, locked: updatesLocked, progress: batchProgress,
                    options: [
                      { key:'all', label: tr('全量更新', 'Update all'), count: updatablePackages.length,
                        disabled: updatesLocked || !updatablePackages.length, onSelect: () => { void runUpdates(updatablePackages, true) } },
                      { key:'enabled', label: tr('仅更新已启用', 'Enabled only'), count: enabledUpdatablePackages.length,
                        disabled: updatesLocked || !enabledUpdatablePackages.length, onSelect: () => { void runUpdates(enabledUpdatablePackages, true) } },
                    ] })) : null),
              h('div', { className:'pt-grid', ...(!term ? dropProps(tab) : {}) },
                visible.map(card),
                !visible.length ? h('p', { className:'pt-empty' }, term ? tr('没有匹配的插件。','No matching plugins.')
                  : showingUpdates ? (scanning ? tr('正在查找可用更新…', 'Looking for updates…') : tr('当前没有可用更新。', 'No updates available.'))
                  : tr('这里还没有插件。把插件卡片拖到上方标签页即可归类。','No plugins here yet. Drag plugin cards onto a tab above to group them.')) : null)))
      }
    }
    return { inject:['slots','locale','remote','remote.pluginManager'], apply(ctx) {
      const tr = (zh, en) => ctx.locale.getSnapshot().active.toLowerCase().startsWith('zh') ? zh : en
      const view = { tab: '__all__', query: '' }
      ctx.slots.inject('plugins.tab', () => ctx.slots.register({ name:'plugins.tab', id:'dsh-plugin-organizer', order: 101, label: () => tr('插件管理','Plugin Organizer') }, makePage(ctx, view, tr)))
      ctx.effect(() => {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.dataset.plugin = 'dsh-plugin-organizer'
        link.href = cssUrl().href
        document.head.appendChild(link)
      })
    } }
  }
})
