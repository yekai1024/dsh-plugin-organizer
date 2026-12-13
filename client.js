window.__ModuleLoader__.load({
  id: 'dsh-plugin-organizer',
  factory(require) {
    const { createElement: h, useState, useEffect, useRef } = require('react')
    const dragType = 'application/x-dsh-plugin-organizer-package'
    const api = () => new URL('/api/plugin-organizer/layout', document.baseURI)
    const cssUrl = () => new URL('/api/plugin-organizer/styles.css', document.baseURI)
    const reposApi = names => new URL('/api/plugin-organizer/repos?pkgs=' + encodeURIComponent(names.join(',')), document.baseURI)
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
      const src = pkg.meta?.icon, broken = useState(null)[0], setBroken = useState(null)[1]
      return src && src !== broken
        ? h('img', { src, alt:'', draggable:false, onError: () => setBroken(src) })
        : h('span', { 'aria-hidden': true }, (pkg.title.replace(/^@[^/]+\//, '')[0] || '◇').toUpperCase())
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
        // Resolve a package to the real section id registered in Settings, or undefined.
        const sectionOf = name => {
          for (const candidate of sectionCandidates(name)) if (sectionIds.has(candidate)) return candidate
          return undefined
        }
        const sequence = useRef(0), lock = useRef(false), alive = useRef(false)
        const reading = useRef(null), refreshPending = useRef(false)
        async function read(keepSaveError) {
          if (!alive.current) return
          if (lock.current) { refreshPending.current = true; return }
          const seq = ++sequence.current
          reading.current = seq
          try {
            // DSH 0.3.0: the remote gateway enforces the declared `options` argument — pass {} for every bundle.
            const results = await Promise.all([layout(), ctx.remote.pluginManager.listBundles({})])
            const data = results[0], response = results[1]
            if (!response.ok) throw Error('load')
            if (seq !== sequence.current || !alive.current || lock.current) return
            const cards = response.value.filter(p => p.installed).map(p => ({ ...p, title: (p.meta?.title && ctx.locale.resolveText(p.meta.title)) || p.name }))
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
            if (!keepSaveError) setErr('')
          } catch (err) { if (seq === sequence.current && alive.current) setErr(current => keepSaveError && current ? current : 'load') } finally { if (reading.current === seq) reading.current = null }
        }
        useEffect(() => {
          const refreshList = () => { void read() }
          alive.current = true
          refreshList()
          const off = ctx.remote.$on('plugin-manager/changed', refreshList)
          const reset = ctx.on('connection/reset', refreshList)
          window.addEventListener('focus', refreshList)
          return () => { alive.current = false; sequence.current++; off(); reset(); window.removeEventListener('focus', refreshList) }
        }, [reload])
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
        const term = query.trim().toLowerCase()
        // Virtual tabs: ALL (default) -> Ungrouped -> Disabled -> user groups. Fixed order; virtual tabs accept drops but reassign membership only.
        const ALL_TAB = '__all__', ROOT_TAB = null, DISABLED_TAB = '__disabled__'
        function switchTab(id) { setTab(id); view.tab = id; setQuery(''); view.query = ''; setEdit(null) }
        async function change(op) {
          if (lock.current) return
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
        function editing(type, g) { setErr(''); setName(g ? g.name : ''); setEdit({ type, id: g ? g.id : undefined }) }
        function removing(g) { setErr(''); setName(g.name); setEdit({ type: 'remove', id: g.id }) }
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
          const disabled = !(p.enabled && !p.error && p.availability !== 'missing')
          const status = disabled ? (p.error || p.availability === 'missing' ? tr('异常', 'Needs attention') : tr('已停用', 'Disabled')) : tr('已启用', 'Enabled')
          const toggleable = canToggle(p)
          const toggling = pendingPkg === p.name
          const sid = sectionOf(p.name)
          const hasConfig = (configured.has(p.name) || sid !== undefined) && !disabled
          return h('article', { key: p.name, className:'pt-card', draggable: !busy && !toggling, 'data-pkg': p.name, 'data-disabled': disabled ? 'yes' : undefined,
            onDragStart(e) { e.dataTransfer.setData(dragType, p.name); e.dataTransfer.effectAllowed = 'move' },
            onDragEnd() { setOver(undefined) } },
            h('div', { className:'pt-cardbody', onClick: () => openPackage(p.name), title: p.name },
              h('span', { className:'pt-icon' }, h(Artwork, { pkg: p })),
              h('span', { className:'pt-copy' },
                h('strong', null, p.title),
                h('small', null, p.name)),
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
                  h('path', { d:'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.32 9c.14.36.43.64.79.79H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }))) : null),
            h('span', { className:'pt-status', title: status },
              h('i', { 'data-ok': !disabled ? 'yes' : undefined, 'data-busy': toggling ? 'yes' : undefined }), status),
            toggleable ? h('button', { type:'button', className:'pt-toggle', role:'switch', 'aria-checked': !disabled, 'aria-busy': toggling ? 'true' : undefined, 'aria-label': (disabled ? tr('启用','Enable') : tr('停用','Disable')) + ' · ' + p.title,
              'data-on': !disabled ? 'yes' : undefined, disabled: busy || toggling,
              title: disabled ? tr('启用','Enable') : tr('停用','Disable'),
              onClick(e) {
                e.stopPropagation()
                const target = disabled // switch to the opposite of the displayed state: enabled card -> disable, disabled card -> enable
                setPendingPkg(p.name)
                void Promise.resolve(ctx.remote.pluginManager.setBundleEnabled(p.name, target)).then(result => {
                  if (result && result.ok && (result.value.application === 'applied' || result.value.application === 'restart-required')) {
                    setReload(v => v + 1)
                  } else {
                    setErr('toggle')
                  }
                }).catch(() => setErr('toggle')).finally(() => setPendingPkg(null))
              } }) : null,
            h('footer', { className:'pt-cardfoot' },
              h('select', { 'aria-label': tr('移动到','Move') + ' · ' + p.title, value: group ? group.id : '-root', disabled: busy || toggling,
                onChange(e) { const next = e.target.value === '-root' ? null : e.target.value; if (next !== (group ? group.id : null)) change({ type:'move', pkg: p.name, id: next }) } },
                h('option', { value:'-root' }, tr('未分组','Ungrouped')),
                lib.groups.map(g => h('option', { key: g.id, value: g.id }, g.name)))))
          }
        // Tab bar: one tab per group plus Ungrouped. Click switches instantly; drop onto a tab reassigns; double-click renames.
        function tabButton(id, label, count) {
          const virtual = id === ALL_TAB || id === DISABLED_TAB
          return h('button', { key: id || 'root', type:'button', className:'pt-tab', role:'tab',
            'aria-selected': tab === id, 'data-active': tab === id ? 'yes' : undefined,
            ...(virtual ? {} : dropProps(id)),
            onClick() { switchTab(id) },
            disabled: busy && !edit,
            onDoubleClick() { if (id && !virtual) { const g = lib.groups.find(x => x.id === id); if (g) editing('rename', g) } } },
            h('span', { className:'pt-tablabel' }, label),
            h('span', { className:'pt-tabcount' }, count))
        }
        const visible = lib && packages ? packages.filter(p => term ? (p.title + ' ' + p.name).toLowerCase().includes(term)
          : tab === ALL_TAB ? true
          : tab === DISABLED_TAB ? !(p.enabled && !p.error && p.availability !== 'missing')
          : belongs(p, tab)) : []
        const root = tr('未分组','Ungrouped'), disabledTab = tr('已停用','Disabled'), allTab = tr('全部','All')
        const countIn = id => packages ? packages.filter(p => id === ALL_TAB ? true : id === DISABLED_TAB ? !(p.enabled && !p.error && p.availability !== 'missing') : belongs(p, id)).length : 0
        const activeName = tab === ALL_TAB ? allTab : tab === DISABLED_TAB ? disabledTab : (lib && lib.groups.find(g => g.id === tab) ? lib.groups.find(g => g.id === tab).name : root)
        const activeGroup = lib && tab && lib.groups.find(g => g.id === tab)
        return h('section', { className:'pt-page' },
          h('header', { className:'pt-header' },
            h('input', { type:'search', className:'pt-search', placeholder: tr('搜索插件…','Search plugins…'), value: query,
              onChange(e) { setQuery(e.target.value); view.query = e.target.value } }),
            activeGroup && !term ? h('span', { className:'pt-groupactions' },
              h('button', { type:'button', className:'pt-action', onClick: () => editing('rename', activeGroup), disabled: busy }, tr('重命名分组','Rename group')),
              h('button', { type:'button', className:'pt-action', 'data-danger':'yes', onClick: () => removing(activeGroup), disabled: busy }, tr('删除分组','Delete group'))) : null,
            h('button', { type:'button', className:'pt-new', onClick: () => editing('create'), disabled: busy || !lib }, tr('新建分组','New group'))),
          edit ? h('form', { className:'pt-form', onSubmit(e) { e.preventDefault(); change(edit.type === 'remove' ? edit : { ...edit, name }) } },
            edit.type === 'remove'
              ? h('span', null, tr('删除此分组？其中的插件会移回未分组。','Remove this group? Its plugins return to Ungrouped.'), ' · ', name)
              : h('input', { autoFocus: true, required: true, maxLength: 64, value: name, 'aria-label': tr('分组名称','Group name'), placeholder: tr('分组名称','Group name'), onChange(e) { setName(e.target.value) } }),
            h('button', { type:'submit', disabled: busy || (edit.type !== 'remove' && !name.trim()) }, edit.type === 'remove' ? tr('删除','Remove') : tr('保存','Save')),
            h('button', { type:'button', onClick: () => setEdit(null) }, tr('取消','Cancel'))) : null,
          error ? h('div', { role:'alert', className:'pt-alert' },
            ({ load: tr('无法读取插件或分组。','Could not load plugins or groups.'), duplicate: tr('已有同名分组。','Group name already exists.'), missing: tr('分组已变更，请刷新。','Group changed. Refresh to continue.'), save: tr('未保存，请重试。','Could not save. Please retry.'), toggle: tr('切换未生效：该插件可能受管理保护，请到插件详情页操作。','Toggle did not apply: this plugin may be managed/protected. Use its detail page instead.'), invalid: tr('操作被拒绝：参数无效或会话过期，请刷新页面重试。','Operation rejected: invalid parameter or expired session. Refresh the page and retry.'), limit: tr('数量已达上限。','Limit reached.'), name: tr('名称无效。','Invalid name.'), order: tr('顺序无效。','Invalid order.') })[error],
            h('button', { type:'button', onClick: () => setReload(reload + 1) }, tr('刷新','Refresh'))) : null,
          tab === DISABLED_TAB && !term ? h('p', { className:'pt-hint' }, tr('这里是全部已停用或异常的插件；拖动不会改变停用状态，只会调整其分组归属。','All disabled or errored plugins live here; dropping only changes group membership, never enable state.')) : null,
          !lib || !packages
            ? (!error ? h('p', { className:'pt-loading' }, tr('正在读取…','Loading…')) : null)
            : h('div', { className:'pt-body' },
              !term ? h('div', { className:'pt-tabbar', role:'tablist' },
                tabButton(ALL_TAB, allTab, countIn(ALL_TAB)),
                tabButton(ROOT_TAB, root, countIn(ROOT_TAB)),
                tabButton(DISABLED_TAB, disabledTab, countIn(DISABLED_TAB)),
                lib.groups.map(g => tabButton(g.id, g.name, countIn(g.id)))) : null,
              h('h3', { className:'pt-heading' }, term ? tr('搜索结果','Search results') + ' · ' + visible.length : activeName + ' · ' + visible.length),
              h('div', { className:'pt-grid', ...(!term ? dropProps(tab) : {}) },
                visible.map(card),
                !visible.length ? h('p', { className:'pt-empty' }, term ? tr('没有匹配的插件。','No matching plugins.') : tr('这里还没有插件。把插件卡片拖到上方标签页即可归类。','No plugins here yet. Drag plugin cards onto a tab above to group them.')) : null)))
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
