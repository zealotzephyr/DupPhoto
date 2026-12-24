(() => {
  const state = {
    folders: [],
    quickFolders: [],
    scanId: null,
    scanning: false,
    pollTimer: null,
    result: null,
    filter: 'all',
    search: '',
    sortBy: 'reclaimable',
    visibleLimit: 30,
    selectedPaths: new Set(),
    compareGroupId: null,
    zoom100: false,
  };

  const els = {
    quickFolders: document.getElementById('quickFolders'),
    manualFolderInput: document.getElementById('manualFolderInput'),
    addManualFolderBtn: document.getElementById('addManualFolderBtn'),
    pickFolderBtn: document.getElementById('pickFolderBtn'),
    selectedFoldersList: document.getElementById('selectedFoldersList'),
    thresholdCard: document.getElementById('thresholdCard'),
    thresholdRange: document.getElementById('thresholdRange'),
    thresholdLabel: document.getElementById('thresholdLabel'),
    includeHiddenCheck: document.getElementById('includeHiddenCheck'),
    startScanBtn: document.getElementById('startScanBtn'),
    cancelScanBtn: document.getElementById('cancelScanBtn'),
    progressBox: document.getElementById('progressBox'),
    progressMessage: document.getElementById('progressMessage'),
    progressPercent: document.getElementById('progressPercent'),
    progressBar: document.getElementById('progressBar'),
    progressCurrentFile: document.getElementById('progressCurrentFile'),
    resultsSection: document.getElementById('resultsSection'),
    summaryGrid: document.getElementById('summaryGrid'),
    filterTabs: document.getElementById('filterTabs'),
    searchInput: document.getElementById('searchInput'),
    sortSelect: document.getElementById('sortSelect'),
    autoBestBtn: document.getElementById('autoBestBtn'),
    autoOldestBtn: document.getElementById('autoOldestBtn'),
    autoCleanNameBtn: document.getElementById('autoCleanNameBtn'),
    clearSelectionBtn: document.getElementById('clearSelectionBtn'),
    emptyState: document.getElementById('emptyState'),
    groupsContainer: document.getElementById('groupsContainer'),
    loadMoreWrap: document.getElementById('loadMoreWrap'),
    loadMoreBtn: document.getElementById('loadMoreBtn'),
    stickyBar: document.getElementById('stickyBar'),
    selectedCountText: document.getElementById('selectedCountText'),
    selectedSizeText: document.getElementById('selectedSizeText'),
    allSelectedWarning: document.getElementById('allSelectedWarning'),
    stickyClearBtn: document.getElementById('stickyClearBtn'),
    trashSelectedBtn: document.getElementById('trashSelectedBtn'),
    compareModal: document.getElementById('compareModal'),
    compareTitle: document.getElementById('compareTitle'),
    compareSubtitle: document.getElementById('compareSubtitle'),
    compareGrid: document.getElementById('compareGrid'),
    toggleZoomBtn: document.getElementById('toggleZoomBtn'),
    confirmModal: document.getElementById('confirmModal'),
    confirmMessage: document.getElementById('confirmMessage'),
    confirmDangerAlert: document.getElementById('confirmDangerAlert'),
    confirmTrashBtn: document.getElementById('confirmTrashBtn'),
    toastContainer: document.getElementById('toastContainer'),
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const val = bytes / 1024 ** i;
    return `${val.toFixed(i === 0 ? 0 : val >= 10 ? 1 : 2)} ${units[i]}`;
  }

  function formatDate(ms) {
    if (!ms) return '-';
    return new Date(ms).toLocaleString('th-TH', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function showToast(message, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function getScanMode() {
    const checked = document.querySelector('input[name="scanMode"]:checked');
    return checked ? checked.value : 'both';
  }

  function updateThresholdUI() {
    const mode = getScanMode();
    els.thresholdCard.classList.toggle('hidden', mode === 'exact');
    const val = Number(els.thresholdRange.value);
    let label = 'สมดุล';
    if (val <= 3) label = 'เข้มงวดมาก';
    else if (val >= 9) label = 'ยืดหยุ่น';
    els.thresholdLabel.textContent = `${label} (ค่า ${val})`;
  }

  function addFolder(folderPath) {
    const trimmed = String(folderPath || '').trim();
    if (!trimmed) return;
    const exists = state.folders.some((f) => f.toLowerCase() === trimmed.toLowerCase());
    if (!exists) {
      state.folders.push(trimmed);
      renderSelectedFolders();
    }
  }

  function removeFolder(idx) {
    state.folders.splice(idx, 1);
    renderSelectedFolders();
  }

  function renderSelectedFolders() {
    if (state.folders.length === 0) {
      els.selectedFoldersList.innerHTML =
        '<span class="folders-empty-hint">ยังไม่ได้เลือกโฟลเดอร์ — กดเลือกจากปุ่มด้านบนหรือปุ่ม "เลือกโฟลเดอร์..."</span>';
      return;
    }

    els.selectedFoldersList.innerHTML = state.folders
      .map(
        (folder, idx) => `
      <span class="folder-chip">
        <span>📂 ${escapeHtml(folder)}</span>
        <button type="button" data-remove-folder="${idx}" title="เอาออก">×</button>
      </span>
    `
      )
      .join('');
  }

  async function loadQuickFolders() {
    try {
      const res = await fetch('/api/quick-folders');
      const data = await res.json();
      state.quickFolders = data.folders || [];
      els.quickFolders.innerHTML = state.quickFolders
        .map(
          (item, idx) =>
            `<button class="quick-pill" type="button" data-quick-idx="${idx}">+ ${escapeHtml(item.label)}</button>`
        )
        .join('');
    } catch {
      // ignore
    }
  }

  async function handlePickFolder() {
    els.pickFolderBtn.disabled = true;
    els.pickFolderBtn.textContent = '⏳ กำลังเปิดหน้าต่างเลือกโฟลเดอร์...';
    try {
      const res = await fetch('/api/pick-folder', { method: 'POST' });
      const data = await res.json();
      const picked = Array.isArray(data.folders) ? data.folders : data.folder ? [data.folder] : [];
      for (const f of picked) {
        addFolder(f);
      }
    } catch {
      showToast('ไม่สามารถเปิดหน้าต่างเลือกโฟลเดอร์ได้ ลองวางพาธโดยตรงแทนนะครับ', 'error');
    } finally {
      els.pickFolderBtn.disabled = false;
      els.pickFolderBtn.textContent = '📁 เลือกโฟลเดอร์...';
    }
  }

  function setScanningUI(isScanning) {
    state.scanning = isScanning;
    els.startScanBtn.disabled = isScanning;
    els.cancelScanBtn.classList.toggle('hidden', !isScanning);
    els.progressBox.classList.toggle('hidden', !isScanning);
  }

  async function startScan() {
    if (state.folders.length === 0) {
      showToast('กรุณาเลือกโฟลเดอร์ที่ต้องการสแกนอย่างน้อย 1 โฟลเดอร์', 'error');
      return;
    }

    setScanningUI(true);
    state.selectedPaths.clear();
    state.visibleLimit = 30;
    els.resultsSection.classList.add('hidden');
    updateStickyBar();

    els.progressMessage.textContent = 'กำลังเริ่มต้นสแกน...';
    els.progressPercent.textContent = '0%';
    els.progressBar.style.width = '0%';
    els.progressCurrentFile.textContent = '';

    try {
      const res = await fetch('/api/scan/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folders: state.folders,
          mode: getScanMode(),
          threshold: Number(els.thresholdRange.value),
          includeHidden: els.includeHiddenCheck.checked,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'เริ่มสแกนไม่สำเร็จ');
      }
      state.scanId = data.scanId;
      pollScanStatus();
    } catch (err) {
      setScanningUI(false);
      showToast(err.message, 'error');
    }
  }

  async function pollScanStatus() {
    if (!state.scanId) return;
    clearTimeout(state.pollTimer);

    try {
      const res = await fetch(`/api/scan/status/${encodeURIComponent(state.scanId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'ไม่สามารถเช็คสถานะได้');

      const prog = data.progress || {};
      els.progressMessage.textContent = prog.message || 'กำลังสแกน...';
      els.progressCurrentFile.textContent = prog.currentFile || '';

      let pct = 0;
      if (prog.phase === 'discovering') {
        pct = 12;
      } else if (prog.totalFiles > 0) {
        pct = Math.min(98, Math.round((prog.scannedFiles / prog.totalFiles) * 100));
      }
      if (data.status === 'done') pct = 100;
      els.progressPercent.textContent = `${pct}%`;
      els.progressBar.style.width = `${pct}%`;

      if (data.status === 'done') {
        setScanningUI(false);
        state.result = data.result;
        applySmartSelection('best');
        renderResults();
        showToast(
          `สแกนเสร็จสิ้น! พบ ${data.result.summary.groupCount} กลุ่มซ้ำ จากรูปทั้งหมด ${data.result.summary.totalFiles.toLocaleString()} ไฟล์`
        );
        return;
      }

      if (data.status === 'cancelled') {
        setScanningUI(false);
        showToast('ยกเลิกการสแกนแล้ว', 'error');
        return;
      }

      if (data.status === 'error') {
        setScanningUI(false);
        showToast(data.error || 'เกิดข้อผิดพลาดระหว่างการสแกน', 'error');
        return;
      }

      state.pollTimer = setTimeout(pollScanStatus, 300);
    } catch (err) {
      setScanningUI(false);
      showToast(err.message, 'error');
    }
  }

  async function cancelScan() {
    if (!state.scanId) return;
    try {
      await fetch(`/api/scan/cancel/${encodeURIComponent(state.scanId)}`, { method: 'POST' });
    } catch {
      // ignore
    }
  }

  function buildFileLookup() {
    const map = new Map();
    if (!state.result) return map;
    for (const group of state.result.groups) {
      for (const file of group.files) {
        map.set(file.path, file);
      }
    }
    return map;
  }

  function hasAllFilesSelectedWarning() {
    if (!state.result) return false;
    for (const group of state.result.groups) {
      const selectedInGroup = group.files.filter((f) => state.selectedPaths.has(f.path)).length;
      if (selectedInGroup > 0 && selectedInGroup === group.files.length) {
        return true;
      }
    }
    return false;
  }

  function updateStickyBar() {
    const count = state.selectedPaths.size;
    if (count === 0) {
      els.stickyBar.classList.add('hidden');
      return;
    }

    const lookup = buildFileLookup();
    let totalBytes = 0;
    for (const p of state.selectedPaths) {
      const f = lookup.get(p);
      if (f) totalBytes += f.size || 0;
    }

    els.selectedCountText.textContent = `เลือกไว้ ${count.toLocaleString()} ไฟล์`;
    els.selectedSizeText.textContent = `(ประหยัดพื้นที่ ${formatBytes(totalBytes)})`;
    els.allSelectedWarning.classList.toggle('hidden', !hasAllFilesSelectedWarning());
    els.stickyBar.classList.remove('hidden');
  }

  function isCopyLikeFilename(name) {
    return /(\(\d+\)|\bcopy\b|สำเนา|คัดลอก|-edited)/i.test(name);
  }

  function applySmartSelection(strategy) {
    if (!state.result) return;
    state.selectedPaths.clear();

    if (strategy === 'clear') {
      renderGroups();
      updateStickyBar();
      return;
    }

    for (const group of state.result.groups) {
      if (group.files.length < 2) continue;
      const sorted = [...group.files];

      if (strategy === 'oldest') {
        sorted.sort((a, b) => {
          const ta = a.birthtimeMs || a.mtimeMs;
          const tb = b.birthtimeMs || b.mtimeMs;
          if (ta !== tb) return ta - tb;
          return b.size - a.size;
        });
      } else if (strategy === 'cleanName') {
        sorted.sort((a, b) => {
          const ca = isCopyLikeFilename(a.name) ? 1 : 0;
          const cb = isCopyLikeFilename(b.name) ? 1 : 0;
          if (ca !== cb) return ca - cb;
          const pxA = (a.width || 0) * (a.height || 0);
          const pxB = (b.width || 0) * (b.height || 0);
          if (pxB !== pxA) return pxB - pxA;
          return a.name.length - b.name.length;
        });
      } else {
        // 'best' (default): already sorted by resolution -> size -> oldest -> shortest path
      }

      // Keep sorted[0], select sorted[1..n-1] for trash
      for (let i = 1; i < sorted.length; i++) {
        state.selectedPaths.add(sorted[i].path);
      }
    }

    renderGroups();
    updateStickyBar();
  }

  function getFilteredGroups() {
    if (!state.result) return [];
    const q = state.search.trim().toLowerCase();

    const filtered = state.result.groups.filter((g) => {
      if (state.filter === 'exact' && g.matchType !== 'exact') return false;
      if (state.filter === 'similar' && g.matchType === 'exact') return false;
      if (q) {
        const hit = g.files.some(
          (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
        );
        if (!hit) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (state.sortBy === 'count') return b.count - a.count;
      if (state.sortBy === 'similarity') return b.minSimilarity - a.minSimilarity;
      return b.reclaimableBytes - a.reclaimableBytes;
    });

    return filtered;
  }

  function renderSummary() {
    if (!state.result) return;
    const s = state.result.summary;
    const secs = ((state.result.durationMs || 0) / 1000).toFixed(1);

    els.summaryGrid.innerHTML = `
      <div class="summary-card">
        <div class="label">รูปภาพที่สแกนทั้งหมด</div>
        <div class="value">${s.totalFiles.toLocaleString()} ไฟล์</div>
        <div class="label" style="margin-top:4px">ใช้เวลา ${secs} วินาที</div>
      </div>
      <div class="summary-card">
        <div class="label">กลุ่มภาพซ้ำ / คล้ายกัน</div>
        <div class="value">${s.groupCount.toLocaleString()} กลุ่ม</div>
        <div class="label" style="margin-top:4px">ซ้ำเป๊ะ ${s.exactGroupCount} • คล้ายกัน ${s.similarGroupCount}</div>
      </div>
      <div class="summary-card">
        <div class="label">จำนวนภาพส่วนเกินที่ลบได้</div>
        <div class="value">${s.duplicateFilesCount.toLocaleString()} ไฟล์</div>
      </div>
      <div class="summary-card highlight">
        <div class="label">พื้นที่ที่ประหยัดได้สูงสุด</div>
        <div class="value">${formatBytes(s.reclaimableBytes)}</div>
      </div>
    `;
  }

  function matchTypeBadge(group) {
    if (group.matchType === 'exact') {
      return '<span class="badge badge-exact">ซ้ำเป๊ะ 100%</span>';
    }
    if (group.matchType === 'mixed') {
      return `<span class="badge badge-mixed">ผสม (ซ้ำเป๊ะ + คล้าย ~${group.minSimilarity}%)</span>`;
    }
    return `<span class="badge badge-similar">ภาพคล้ายกัน ~${group.minSimilarity}%</span>`;
  }

  function renderGroups() {
    const groups = getFilteredGroups();
    els.emptyState.classList.toggle('hidden', groups.length > 0);

    const visible = groups.slice(0, state.visibleLimit);
    els.loadMoreWrap.classList.toggle('hidden', groups.length <= state.visibleLimit);
    if (groups.length > state.visibleLimit) {
      els.loadMoreBtn.textContent = `แสดงกลุ่มเพิ่มเติม (${visible.length}/${groups.length})`;
    }

    els.groupsContainer.innerHTML = visible
      .map((group) => {
        const selectedCount = group.files.filter((f) => state.selectedPaths.has(f.path)).length;
        const allSelected = selectedCount === group.files.length;

        const cardsHtml = group.files
          .map((file) => {
            const isTrash = state.selectedPaths.has(file.path);
            const thumbUrl = `/api/image/thumb?scanId=${encodeURIComponent(state.scanId)}&path=${encodeURIComponent(file.path)}&size=340`;
            const dims = file.width && file.height ? `${file.width}×${file.height}` : 'ไม่ทราบขนาด';

            return `
              <div class="photo-card ${isTrash ? 'is-trash' : 'is-keep'}" data-path="${escapeHtml(file.path)}">
                <div class="photo-thumb-wrap" data-compare-group="${escapeHtml(group.id)}">
                  <img src="${thumbUrl}" alt="${escapeHtml(file.name)}" loading="lazy" />
                  <span class="status-chip ${isTrash ? 'trash' : 'keep'}">
                    ${isTrash ? '🗑️ เลือกเพื่อลบ' : '✅ เก็บไว้'}
                  </span>
                  <span class="sim-chip">${file.exactMatch ? '100%' : `~${file.similarity}%`}</span>
                </div>
                <div class="photo-body">
                  <label class="photo-select-row">
                    <input
                      type="checkbox"
                      class="file-checkbox"
                      data-file-path="${escapeHtml(file.path)}"
                      ${isTrash ? 'checked' : ''}
                    />
                    <span class="photo-name" title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
                  </label>
                  <div class="photo-specs">
                    <span>${dims}</span>
                    <strong>${formatBytes(file.size)}</strong>
                  </div>
                  <div class="photo-path" title="${escapeHtml(file.path)}">${escapeHtml(file.dir)}</div>
                  <div class="photo-footer">
                    <span class="photo-date">${escapeHtml(formatDate(file.mtimeMs))}</span>
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost reveal-btn"
                      data-reveal-path="${escapeHtml(file.path)}"
                      title="เปิดดูไฟล์ใน Windows Explorer"
                    >
                      📂 เปิดโฟลเดอร์
                    </button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');

        return `
          <article class="group-card ${allSelected ? 'all-selected' : ''}" data-group-id="${escapeHtml(group.id)}">
            <div class="group-header">
              <div class="group-meta">
                ${matchTypeBadge(group)}
                <span class="group-stats">
                  ${group.count} รูป • ประหยัดได้ <strong>${formatBytes(group.reclaimableBytes)}</strong>
                </span>
                ${allSelected ? '<span class="badge badge-warn">⚠️ เลือกครบทุกไฟล์ในกลุ่ม</span>' : ''}
              </div>
              <button
                type="button"
                class="btn btn-sm btn-secondary compare-btn"
                data-compare-group="${escapeHtml(group.id)}"
              >
                🔎 เปรียบเทียบขนาดใหญ่
              </button>
            </div>
            <div class="photos-grid">${cardsHtml}</div>
          </article>
        `;
      })
      .join('');
  }

  function renderResults() {
    if (!state.result) return;
    els.resultsSection.classList.remove('hidden');
    renderSummary();
    renderGroups();
    updateStickyBar();
  }

  function openCompareModal(groupId) {
    if (!state.result) return;
    const group = state.result.groups.find((g) => g.id === groupId);
    if (!group) return;

    state.compareGroupId = groupId;
    els.compareTitle.textContent = `เปรียบเทียบภาพในกลุ่ม (${group.count} รูป)`;
    els.compareSubtitle.textContent =
      group.matchType === 'exact'
        ? 'ไฟล์ซ้ำกัน 100% ทุกไบต์'
        : `ภาพคล้ายกัน (ความเหมือนต่ำสุด ~${group.minSimilarity}%)`;

    renderCompareGrid(group);
    els.compareModal.classList.remove('hidden');
  }

  function renderCompareGrid(group) {
    els.compareGrid.innerHTML = group.files
      .map((file) => {
        const isTrash = state.selectedPaths.has(file.path);
        const fullUrl = `/api/image/full?scanId=${encodeURIComponent(state.scanId)}&path=${encodeURIComponent(file.path)}`;
        const dims = file.width && file.height ? `${file.width} × ${file.height} px` : '-';

        return `
          <div class="compare-item ${isTrash ? 'is-trash' : 'is-keep'}">
            <div class="compare-img-box ${state.zoom100 ? 'zoom-100' : ''}">
              <img src="${fullUrl}" alt="${escapeHtml(file.name)}" />
            </div>
            <div class="compare-meta">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong>${escapeHtml(file.name)}</strong>
                <span class="badge ${isTrash ? 'badge-warn' : 'badge-exact'}">
                  ${isTrash ? 'เลือกเพื่อลบ' : 'เก็บไว้'}
                </span>
              </div>
              <div>ความละเอียด: <strong>${dims}</strong> • ขนาด: <strong>${formatBytes(file.size)}</strong> • ความเหมือน: <strong>${file.exactMatch ? '100%' : `~${file.similarity}%`}</strong></div>
              <div>แก้ไขล่าสุด: ${escapeHtml(formatDate(file.mtimeMs))}</div>
              <div class="path-full">${escapeHtml(file.path)}</div>
              <div style="display:flex;gap:8px;margin-top:6px;">
                <button
                  type="button"
                  class="btn btn-sm ${isTrash ? 'btn-accent' : 'btn-danger'} compare-toggle-btn"
                  data-file-path="${escapeHtml(file.path)}"
                >
                  ${isTrash ? '✅ เปลี่ยนเป็น เก็บไว้' : '🗑️ เลือกเพื่อลบ'}
                </button>
                <button
                  type="button"
                  class="btn btn-sm btn-secondary reveal-btn"
                  data-reveal-path="${escapeHtml(file.path)}"
                >
                  📂 เปิดโฟลเดอร์
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function openConfirmTrashModal() {
    const count = state.selectedPaths.size;
    if (count === 0) return;

    const lookup = buildFileLookup();
    let totalBytes = 0;
    for (const p of state.selectedPaths) {
      const f = lookup.get(p);
      if (f) totalBytes += f.size || 0;
    }

    els.confirmMessage.innerHTML = `คุณกำลังจะย้ายรูปภาพจำนวน <strong>${count.toLocaleString()} ไฟล์</strong> (รวมขนาด <strong>${formatBytes(totalBytes)}</strong>) ไปยังถังขยะ Windows Recycle Bin`;
    els.confirmDangerAlert.classList.toggle('hidden', !hasAllFilesSelectedWarning());
    els.confirmModal.classList.remove('hidden');
  }

  async function executeTrashSelected() {
    const paths = [...state.selectedPaths];
    if (paths.length === 0 || !state.scanId) return;

    els.confirmTrashBtn.disabled = true;
    els.confirmTrashBtn.textContent = '⏳ กำลังย้ายไปถังขยะ...';

    try {
      const res = await fetch('/api/files/trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanId: state.scanId, paths }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'ย้ายไฟล์ไปถังขยะไม่สำเร็จ');
      }

      for (const item of data.deleted || []) {
        state.selectedPaths.delete(item.path);
      }

      if (data.updatedResult) {
        state.result = data.updatedResult;
      }

      els.confirmModal.classList.add('hidden');
      renderResults();

      const deletedCount = (data.deleted || []).length;
      const failedCount = (data.failed || []).length;
      showToast(
        `ย้าย ${deletedCount} ไฟล์ไป Recycle Bin สำเร็จ (ประหยัดพื้นที่ ${formatBytes(data.freedBytes)})`
      );
      if (failedCount > 0) {
        showToast(`มี ${failedCount} ไฟล์ที่ไม่สามารถย้ายได้`, 'error');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      els.confirmTrashBtn.disabled = false;
      els.confirmTrashBtn.textContent = 'ยืนยันย้ายไปถังขยะ';
    }
  }

  async function revealFile(filePath) {
    try {
      await fetch('/api/files/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scanId: state.scanId, path: filePath }),
      });
    } catch {
      // ignore
    }
  }

  // Event bindings
  els.quickFolders.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-idx]');
    if (!btn) return;
    const item = state.quickFolders[Number(btn.dataset.quickIdx)];
    if (item) addFolder(item.path);
  });

  els.addManualFolderBtn.addEventListener('click', () => {
    addFolder(els.manualFolderInput.value);
    els.manualFolderInput.value = '';
  });

  els.manualFolderInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addFolder(els.manualFolderInput.value);
      els.manualFolderInput.value = '';
    }
  });

  els.selectedFoldersList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-folder]');
    if (!btn) return;
    removeFolder(Number(btn.dataset.removeFolder));
  });

  els.pickFolderBtn.addEventListener('click', handlePickFolder);

  document.querySelectorAll('input[name="scanMode"]').forEach((radio) => {
    radio.addEventListener('change', updateThresholdUI);
  });
  els.thresholdRange.addEventListener('input', updateThresholdUI);

  els.startScanBtn.addEventListener('click', startScan);
  els.cancelScanBtn.addEventListener('click', cancelScan);

  els.filterTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    state.visibleLimit = 30;
    els.filterTabs.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderGroups();
  });

  els.searchInput.addEventListener('input', () => {
    state.search = els.searchInput.value;
    state.visibleLimit = 30;
    renderGroups();
  });

  els.sortSelect.addEventListener('change', () => {
    state.sortBy = els.sortSelect.value;
    renderGroups();
  });

  els.autoBestBtn.addEventListener('click', () => applySmartSelection('best'));
  els.autoOldestBtn.addEventListener('click', () => applySmartSelection('oldest'));
  els.autoCleanNameBtn.addEventListener('click', () => applySmartSelection('cleanName'));
  els.clearSelectionBtn.addEventListener('click', () => applySmartSelection('clear'));
  els.stickyClearBtn.addEventListener('click', () => applySmartSelection('clear'));

  els.loadMoreBtn.addEventListener('click', () => {
    state.visibleLimit += 30;
    renderGroups();
  });

  els.groupsContainer.addEventListener('change', (e) => {
    const cb = e.target.closest('.file-checkbox');
    if (!cb) return;
    const filePath = cb.dataset.filePath;
    if (cb.checked) {
      state.selectedPaths.add(filePath);
    } else {
      state.selectedPaths.delete(filePath);
    }
    renderGroups();
    updateStickyBar();
  });

  els.groupsContainer.addEventListener('click', (e) => {
    const revealBtn = e.target.closest('.reveal-btn');
    if (revealBtn) {
      revealFile(revealBtn.dataset.revealPath);
      return;
    }
    const compareTrigger = e.target.closest('[data-compare-group]');
    if (compareTrigger) {
      openCompareModal(compareTrigger.dataset.compareGroup);
    }
  });

  els.compareGrid.addEventListener('click', (e) => {
    const revealBtn = e.target.closest('.reveal-btn');
    if (revealBtn) {
      revealFile(revealBtn.dataset.revealPath);
      return;
    }
    const toggleBtn = e.target.closest('.compare-toggle-btn');
    if (toggleBtn) {
      const p = toggleBtn.dataset.filePath;
      if (state.selectedPaths.has(p)) {
        state.selectedPaths.delete(p);
      } else {
        state.selectedPaths.add(p);
      }
      const group = state.result?.groups.find((g) => g.id === state.compareGroupId);
      if (group) renderCompareGrid(group);
      renderGroups();
      updateStickyBar();
    }
  });

  els.toggleZoomBtn.addEventListener('click', () => {
    state.zoom100 = !state.zoom100;
    els.toggleZoomBtn.textContent = state.zoom100 ? '🔍 ย่อให้พอดีกรอบ' : '🔍 ซูม 100%';
    els.compareGrid.querySelectorAll('.compare-img-box').forEach((box) => {
      box.classList.toggle('zoom-100', state.zoom100);
    });
  });

  els.trashSelectedBtn.addEventListener('click', openConfirmTrashModal);
  els.confirmTrashBtn.addEventListener('click', executeTrashSelected);

  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (!closer) return;
    document.getElementById(closer.dataset.close)?.classList.add('hidden');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.compareModal.classList.add('hidden');
      els.confirmModal.classList.add('hidden');
    }
  });

  // Init
  updateThresholdUI();
  renderSelectedFolders();
  loadQuickFolders();
})();
