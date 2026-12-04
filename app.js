/**
 * INTERACTIVE WEEKLY TO-DO LIST PLANNER (app.js)
 * Faithful interactive version of To Do List.png with:
 * - Green, Yellow, Orange task highlighting (via compact Color ▾ dropdown)
 * - Streamlined Actions ▾ dropdown (Subtask, Notes, Habit, Pin, Future Date / Unknown, Complete, Delete)
 * - Indented Subtasks underneath main tasks (collapsible on screen, always expanded when printed)
 * - Task & Subtask Notes modal (textarea for pasting/typing notes + clickable 📝 Notes badge)
 * - Future date ('>') scheduling with "Unknown" date option (fills all days with '>' until changed)
 * - Arbitrary 7-day range picker that dynamically updates the 7 day letters (M, T, W, T, F, S, S)
 * - Clickable day headers to check off a day and mark that entire vertical column as black
 * - Habit tasks (↻) that appear every day (all 7 days marked '•') and are automatically pinned
 * - Pinned tasks (📌) that persist week-to-week
 * - Collapsible top menu (hides entire top bar, stats & hints so only the To-Do List is shown)
 * - List name replaces "TO DO LIST" heading and automatically scales down so it never overflows
 * - Overlay suppression when hovering over / typing in a task textbox
 * - Automatic task text font-size scaling with length so the whole task name is always visible
 * - Single-page borderless print support (no top header / bottom footer, always fits on 1 page)
 * - Drag-and-drop task reordering + Alt+Up/Down keyboard reordering
 * - Auto-expanding rows beyond default 24 lines
 * - Comprehensive Task History Log with one-click task restoration
 * - Full Undo/Redo system & keyboard shortcuts
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'interactive_todo_planner_v1';
  const DEFAULT_ROW_COUNT = 24;
  const MAX_UNDO_STEPS = 100;


  const DEFAULT_DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const DEFAULT_DAY_NAMES = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday'
  ];

  const JS_DAY_TO_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  const JS_DAY_TO_NAME = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday'
  ];

  // =========================================================================
  // APPLICATION STATE & UNDO/REDO STACKS
  // =========================================================================
  let state = {
    onboarding: 'new',
    activeListId: '',
    topMenuCollapsed: false,
    lists: [],
    history: []
  };

  let undoStack = [];
  let redoStack = [];
  let activeStamp = 'choose'; // 'choose' | '•' | 'X' | '>' | '—' | ''
  let activeFilter = 'all';

  // Interaction tracking variables

  let popoverTarget = null; // { rowId, dayIndex }
  let dateModalTargetRowId = null;
  let notesModalTargetRowId = null;
  let listModalMode = 'create'; // 'create' | 'rename'
  let selectedListColor = '#2563eb';
  let textEditPreSnapshot = null;
  let textEditCommitted = false;

  // =========================================================================
  // HELPERS, DATE MATH & ID GENERATION
  // =========================================================================
  function uid(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function toLocalISODate(d) {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function parseLocalISODate(isoStr) {
    if (!isoStr || typeof isoStr !== 'string' || isoStr.toLowerCase() === 'unknown') return null;
    const parts = isoStr.split('-');
    if (parts.length !== 3) return null;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    const dt = new Date(y, m, d);
    return isNaN(dt.getTime()) ? null : dt;
  }

  function addDaysToDate(dateObj, days) {
    const dt = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    dt.setDate(dt.getDate() + days);
    return dt;
  }

  function getMondayOfCurrentWeek(refDate = new Date()) {
    const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
    const dayOfWeek = d.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    d.setDate(d.getDate() + diffToMonday);
    return d;
  }

  function computeSevenDayRange(startDateObj) {
    const start = new Date(
      startDateObj.getFullYear(),
      startDateObj.getMonth(),
      startDateObj.getDate()
    );
    const end = addDaysToDate(start, 6);

    const fmt = (dt) => dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const weekLabel = `${fmt(start)} – ${fmt(end)}, ${end.getFullYear()}`;

    const dayLetters = [];
    const dayNames = [];
    const dayDates = [];
    const dayIsoDates = [];

    for (let i = 0; i < 7; i++) {
      const cur = addDaysToDate(start, i);
      const jsDay = cur.getDay();
      dayLetters.push(JS_DAY_TO_LETTER[jsDay]);
      dayNames.push(JS_DAY_TO_NAME[jsDay]);
      dayDates.push(`${cur.getMonth() + 1}/${cur.getDate()}`);
      dayIsoDates.push(toLocalISODate(cur));
    }

    return {
      weekStartDate: toLocalISODate(start),
      weekEndDate: toLocalISODate(end),
      weekLabel,
      dayLetters,
      dayNames,
      dayDates,
      dayIsoDates
    };
  }

  function getListSevenIsoDates(list) {
    let startDt = parseLocalISODate(list?.weekStartDate);
    if (!startDt) {
      startDt = getMondayOfCurrentWeek(new Date());
    }
    const isoDates = [];
    for (let i = 0; i < 7; i++) {
      isoDates.push(toLocalISODate(addDaysToDate(startDt, i)));
    }
    return isoDates;
  }

  function createBlankRow(overrides = {}) {
    return {
      id: uid('row'),
      text: '',
      completedText: '',
      completed: false,
      highlight: '', // '' | 'green' | 'yellow' | 'orange'
      pinned: false,
      habit: false,
      isSubtask: false,
      parentId: '',
      subtasksCollapsed: false,
      notes: '',
      deferredDate: '', // 'YYYY-MM-DD' | 'unknown' | ''
      deferredNote: '',
      deferredStartCol: 0,
      days: ['', '', '', '', '', '', ''],
      ...overrides
    };
  }

  function isRowOccupied(row) {
    if (!row) return false;
    if (Object.keys(row.outsideWeekMarks || {}).length) return true;
    if (row.text && row.text.trim() !== '') return true;
    if (row.completed) return true;
    if (row.pinned) return true;
    if (row.habit) return true;
    if (row.isSubtask) return true;
    if (row.notes && row.notes.trim() !== '') return true;
    if (row.deferredDate) return true;
    if (Array.isArray(row.days) && row.days.some((d) => d !== '')) return true;
    return false;
  }

  function normalizeListSchema(list) {
    if (!list) return;
    if (!list.name || typeof list.name !== 'string') {
      list.name = 'TO DO LIST';
    }
    if (!Array.isArray(list.dayDates) || list.dayDates.length !== 7) {
      list.dayDates = ['', '', '', '', '', '', ''];
    }
    if (!Array.isArray(list.dayLetters) || list.dayLetters.length !== 7) {
      list.dayLetters = [...DEFAULT_DAY_LETTERS];
    }
    if (!Array.isArray(list.dayNames) || list.dayNames.length !== 7) {
      list.dayNames = [...DEFAULT_DAY_NAMES];
    }
    if (!Array.isArray(list.checkedDays) || list.checkedDays.length !== 7) {
      list.checkedDays = [false, false, false, false, false, false, false];
    }
    if (typeof list.weekStartDate !== 'string') {
      list.weekStartDate = '';
    }
    if (Array.isArray(list.rows)) {
      list.rows.forEach((r) => {
        if (typeof r.habit !== 'boolean') r.habit = false;
        if (r.habit) r.pinned = true;
        if (typeof r.isSubtask !== 'boolean') r.isSubtask = false;
        if (typeof r.parentId !== 'string') r.parentId = '';
        if (typeof r.subtasksCollapsed !== 'boolean') r.subtasksCollapsed = false;
        if (typeof r.notes !== 'string') r.notes = '';
      });
    }
    ensureEnoughRows(list);
  }

  function createNewListObject(name, weekLabel = '', color = '#2563eb', initialRows = null) {
    const rows = Array.isArray(initialRows) ? initialRows : [];
    while (rows.length < DEFAULT_ROW_COUNT) {
      rows.push(createBlankRow());
    }
    const list = {
      id: uid('list'),
      name: name || 'TO DO LIST',
      color: color || '#2563eb',
      weekLabel: weekLabel || '',
      weekStartDate: '',
      dayLetters: [...DEFAULT_DAY_LETTERS],
      dayNames: [...DEFAULT_DAY_NAMES],
      dayDates: ['', '', '', '', '', '', ''],
      checkedDays: [false, false, false, false, false, false, false],
      rows
    };
    normalizeListSchema(list);
    return list;
  }

  function getActiveList() {
    let list = state.lists.find((l) => l.id === state.activeListId);
    if (!list && state.lists.length > 0) {
      state.activeListId = state.lists[0].id;
      list = state.lists[0];
    }
    return list;
  }

  function ensureEnoughRows(list) {
    if (!list || !Array.isArray(list.rows)) return 0;
    let added = 0;
    while (list.rows.length < DEFAULT_ROW_COUNT) {
      list.rows.push(createBlankRow());
      added++;
    }
    while (
      list.rows.length >= 2 &&
      (isRowOccupied(list.rows[list.rows.length - 1]) ||
        isRowOccupied(list.rows[list.rows.length - 2]))
    ) {
      list.rows.push(createBlankRow());
      added++;
    }
    return added;
  }

  function formatShortDate(isoDate) {
    if (!isoDate) return '';
    if (String(isoDate).toLowerCase() === 'unknown') return 'Unknown';
    const d = parseLocalISODate(isoDate);
    if (!d) return isoDate;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatRelativeOrTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  }

  // =========================================================================
  // AUTOMATIC TEXT SCALING: TASK INPUTS & SHEET TITLE ("TO DO LIST" / CUSTOM NAME)
  // =========================================================================
  function fitTaskInputFontSize(inputEl, maxFontPx = 18, minFontPx = 6.5) {
    if (!inputEl) return;
    const text = inputEl.value || '';
    if (!text) {
      inputEl.style.fontSize = '';
      return;
    }

    const clientW = inputEl.clientWidth;
    if (clientW <= 20) {
      if (text.length > 55) {
        const est = Math.max(
          minFontPx,
          Math.min(maxFontPx, +(maxFontPx * (55 / text.length)).toFixed(1))
        );
        inputEl.style.fontSize = `${est}px`;
      } else {
        inputEl.style.fontSize = '';
      }
      return;
    }

    inputEl.style.fontSize = `${maxFontPx}px`;
    if (inputEl.scrollWidth <= clientW) {
      inputEl.style.fontSize = '';
      inputEl.scrollLeft = 0;
      return;
    }

    let low = minFontPx;
    let high = maxFontPx;
    for (let i = 0; i < 8; i++) {
      const mid = +((low + high) / 2).toFixed(2);
      inputEl.style.fontSize = `${mid}px`;
      if (inputEl.scrollWidth <= clientW) {
        low = mid;
      } else {
        high = mid;
      }
    }

    const finalPx = Math.max(minFontPx, +(low - 0.1).toFixed(1));
    inputEl.style.fontSize = `${finalPx}px`;
    inputEl.scrollLeft = 0;
  }

  function fitAllTaskInputFontSizes() {
    document.querySelectorAll('#todoTableBody .task-input').forEach((inp) => {
      fitTaskInputFontSize(inp, 18, 6.5);
    });
  }

  /**
   * Scales the main sheet title (#sheetMainTitle, which replaces "TO DO LIST" with the list name)
   * so that long list names automatically shrink to fit without overflowing or crowding "WEEK:".
   */
  function fitSheetTitleFontSize(maxFontPx = 86, minFontPx = 22) {
    const titleEl = document.getElementById('sheetMainTitle');
    const headerEl = document.getElementById('sheetHeader');
    const boxEl = document.getElementById('sheetTitleBox');
    if (!titleEl || !headerEl || !boxEl) return;

    const maxBoxW = Math.max(180, Math.floor(headerEl.clientWidth * 0.57));
    titleEl.style.setProperty('--screen-title-size', `${maxFontPx}px`);

    if (titleEl.scrollWidth <= maxBoxW) {
      return;
    }

    let low = minFontPx;
    let high = maxFontPx;
    for (let i = 0; i < 8; i++) {
      const mid = +((low + high) / 2).toFixed(2);
      titleEl.style.setProperty('--screen-title-size', `${mid}px`);
      if (titleEl.scrollWidth <= maxBoxW) {
        low = mid;
      } else {
        high = mid;
      }
    }

    const finalPx = Math.max(minFontPx, +(low - 0.2).toFixed(1));
    titleEl.style.setProperty('--screen-title-size', `${finalPx}px`);
  }

  // =========================================================================
  // PERSISTENCE (localStorage)
  // =========================================================================
  function loadState() {
    try {
      const raw = window.plannerAccounts.load(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.lists) && parsed.lists.length > 0) {
          state = {
            activeListId: parsed.activeListId || parsed.lists[0].id,
            topMenuCollapsed: Boolean(parsed.topMenuCollapsed),
            onboarding: ['completed', 'skipped'].includes(parsed.onboarding) ? parsed.onboarding : 'new',
            domino: parsed.domino || {},
          taskOnly: parsed.taskOnly === true,
          plannerStyle: ['compact', 'comfortable'].includes(parsed.plannerStyle) ? parsed.plannerStyle : 'comfortable',
            overlayActions: Array.isArray(parsed.overlayActions) ? parsed.overlayActions : [],
            lists: parsed.lists,
            history: Array.isArray(parsed.history) ? parsed.history : []
          };
          state.lists.forEach((l) => normalizeListSchema(l));
          return;
        }
      }
    } catch (err) {
      console.error('Failed to load state from localStorage:', err);
    }

    // Default initial list is titled "TO DO LIST" so the main sheet header reads "TO DO LIST"
    const defaultList = createNewListObject('TO DO LIST', '', '#222226');
    state = {
      onboarding: 'new',
      activeListId: defaultList.id,
      topMenuCollapsed: false,
      lists: [defaultList],
      history: []
    };
    saveState();
  }

  function saveState() {
    try {
      window.plannerAccounts.save(STORAGE_KEY, state);
      flashSaveIndicator();
      window.dispatchEvent(new Event("domino-save"));
    } catch (err) {
      document.getElementById('saveIndicator').textContent = 'Device storage unavailable — export a backup';
      console.error('Failed to save state to localStorage:', err);
    }
  }

  function flashSaveIndicator() {
    const el = document.getElementById('saveIndicator');
    if (!el) return;
    el.innerHTML = '<span class="save-dot"></span> Saved just now';
  }

  // =========================================================================
  // COLLAPSE / EXPAND ENTIRE TOP MENU
  // =========================================================================
  function applyTopMenuCollapseState() {
    document.body.classList.toggle('top-menu-collapsed', Boolean(state.topMenuCollapsed));
  }

  function toggleTopMenuCollapsed() {
    state.topMenuCollapsed = !state.topMenuCollapsed;
    applyTopMenuCollapseState();
    saveState();
    fitSheetTitleFontSize();
    fitAllTaskInputFontSizes();
  }

  // =========================================================================
  // UNDO / REDO ENGINE
  // =========================================================================
  function pushUndoSnapshot(actionLabel, explicitSnapshot = null) {
    const snapshotState = explicitSnapshot ? explicitSnapshot : deepClone(state);
    undoStack.push({
      label: actionLabel || 'Action',
      snapshot: snapshotState
    });
    if (undoStack.length > MAX_UNDO_STEPS) {
      undoStack.shift();
    }
    redoStack = [];
    updateUndoRedoButtons();
  }

  function performUndo() {
    if (undoStack.length === 0) return;
    const entry = undoStack.pop();
    redoStack.push({
      label: entry.label,
      snapshot: deepClone(state)
    });
    state = deepClone(entry.snapshot);
    state.lists.forEach((l) => normalizeListSchema(l));
    applyTopMenuCollapseState();
    saveState();
    renderAll();
    updateUndoRedoButtons();
    showToast(`Undid: ${entry.label}`, false);
  }

  function performRedo() {
    if (redoStack.length === 0) return;
    const entry = redoStack.pop();
    undoStack.push({
      label: entry.label,
      snapshot: deepClone(state)
    });
    state = deepClone(entry.snapshot);
    state.lists.forEach((l) => normalizeListSchema(l));
    applyTopMenuCollapseState();
    saveState();
    renderAll();
    updateUndoRedoButtons();
    showToast(`Redid: ${entry.label}`, false);
  }

  function updateUndoRedoButtons() {
    const undoBtn = document.getElementById('undoBtn');
    const redoBtn = document.getElementById('redoBtn');
    if (undoBtn) {
      undoBtn.disabled = undoStack.length === 0;
      const lastUndo = undoStack[undoStack.length - 1];
      undoBtn.title = lastUndo
        ? `Undo "${lastUndo.label}" (Ctrl+Z)`
        : 'Nothing to undo (Ctrl+Z)';
    }
    if (redoBtn) {
      redoBtn.disabled = redoStack.length === 0;
      const lastRedo = redoStack[redoStack.length - 1];
      redoBtn.title = lastRedo
        ? `Redo "${lastRedo.label}" (Ctrl+Y)`
        : 'Nothing to redo (Ctrl+Y)';
    }
  }

  // =========================================================================
  // HISTORY LOG MANAGEMENT
  // =========================================================================
  function addHistoryEntry({ type, row, list, customText }) {
    const textToSave = (customText ?? row.text ?? row.completedText ?? '').trim();
    if (!textToSave) return;
    const entry = {
      id: uid('hist'),
      type, // 'completed' | 'deleted' | 'deferred' | 'reset'
      text: textToSave,
      listId: list.id,
      listName: list.name,
      rowId: row.id,
      highlight: row.highlight || '',
      pinned: Boolean(row.pinned),
      habit: Boolean(row.habit),
      isSubtask: Boolean(row.isSubtask),
      parentId: row.parentId || '',
      notes: row.notes || '',
      deferredDate: row.deferredDate || '',
      deferredNote: row.deferredNote || '',
      days: Array.isArray(row.days) ? [...row.days] : ['', '', '', '', '', '', ''],
      timestamp: Date.now(),
      restored: false
    };
    state.history.unshift(entry);
    if (state.history.length > 300) {
      state.history.length = 300;
    }
  }

  function restoreTaskFromHistory(historyId) {
    const item = state.history.find((h) => h.id === historyId);
    if (!item) return;

    const list = getActiveList();
    if (!list) return;

    pushUndoSnapshot(`Restore task "${item.text}"`);

    let targetRow = list.rows.find((r) => r.id === item.rowId);
    if (
      targetRow &&
      ((targetRow.completed && !targetRow.text.trim()) || !isRowOccupied(targetRow))
    ) {
      targetRow.completed = false;
      targetRow.text = item.text;
      targetRow.completedText = '';
      if (!targetRow.highlight && item.highlight) targetRow.highlight = item.highlight;
      if (item.habit) {
        targetRow.habit = true;
        targetRow.pinned = true;
      } else if (item.pinned) {
        targetRow.pinned = true;
      }
      if (!targetRow.notes && item.notes) targetRow.notes = item.notes;
      if (!targetRow.deferredDate && item.deferredDate) {
        targetRow.deferredDate = item.deferredDate;
        targetRow.deferredNote = item.deferredNote || '';
      }
      if (targetRow.days.every((d) => !d) && Array.isArray(item.days)) {
        targetRow.days = [...item.days];
      }
    } else {
      targetRow = list.rows.find((r) => !isRowOccupied(r));
      if (!targetRow) {
        targetRow = createBlankRow();
        list.rows.push(targetRow);
      }
      targetRow.completed = false;
      targetRow.text = item.text;
      targetRow.completedText = '';
      targetRow.highlight = item.highlight || '';
      targetRow.habit = Boolean(item.habit);
      targetRow.pinned = Boolean(item.pinned || item.habit);
      targetRow.notes = item.notes || '';
      targetRow.deferredDate = item.deferredDate || '';
      targetRow.deferredNote = item.deferredNote || '';
      targetRow.days = Array.isArray(item.days) ? [...item.days] : ['', '', '', '', '', '', ''];
    }

    if (targetRow.habit) {
      for (let i = 0; i < 7; i++) {
        if (!targetRow.days[i]) targetRow.days[i] = '•';
      }
    }

    item.restored = true;
    ensureEnoughRows(list);
    saveState();
    renderAll();

    requestAnimationFrame(() => {
      const tr = document.querySelector(`tr[data-row-id="${targetRow.id}"]`);
      if (tr) {
        tr.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        const inp = tr.querySelector('.task-input');
        if (inp) inp.focus();
      }
    });

    showToast(`Restored "${item.text}" to ${list.name}`, true);
  }

  // =========================================================================
  // CHECK OFF A DAY COLUMN -> MARK ENTIRE COLUMN AS BLACK
  // =========================================================================
  // Day completion is a reversible overlay. Keep editable marks and row completion independent.
  function displayedDayMark(row, list, index) {
    const mark = row.days?.[index] || '';
    if (!list.checkedDays?.[index] || row.completed) return mark;
    const due = row.deferredDate
      ? row.deferredDate === getListSevenIsoDates(list)[index]
      : ['•', '>'].includes(mark);
    return due ? 'X' : mark;
  }

  function toggleDayColumnChecked(dayIndex) {
    const list = getActiveList();
    if (!list || dayIndex < 0 || dayIndex > 6) return;
    normalizeListSchema(list);

    const nextChecked = !list.checkedDays[dayIndex];
    const dayName = (list.dayNames && list.dayNames[dayIndex]) || DEFAULT_DAY_NAMES[dayIndex];
    const dayLetter =
      (list.dayLetters && list.dayLetters[dayIndex]) || DEFAULT_DAY_LETTERS[dayIndex];

    pushUndoSnapshot(
      nextChecked
        ? `Check off ${dayName} (${dayLetter}) column`
        : `Uncheck ${dayName} (${dayLetter}) column`
    );

    list.checkedDays[dayIndex] = nextChecked;
    saveState();
    renderAll();

    showToast(
      nextChecked
        ? `Checked off ${dayName} (${dayLetter}) — day marked complete`
        : `Unchecked ${dayName} (${dayLetter}) column`,
      true
    );
  }

  // =========================================================================
  // SUBTASKS (Indented underneath main task, collapsible on screen, expanded in print)
  // =========================================================================
  function getDirectSubtasks(list, parentRowId) {
    if (!list || !parentRowId) return [];
    return list.rows.filter((r) => r.isSubtask && r.parentId === parentRowId);
  }

  function addSubtaskUnderRow(targetRowId) {
    const list = getActiveList();
    if (!list) return;
    const idx = list.rows.findIndex((r) => r.id === targetRowId);
    if (idx === -1) return;

    const currentRow = list.rows[idx];
    const parentId = currentRow.isSubtask && currentRow.parentId ? currentRow.parentId : currentRow.id;
    const parentRow = list.rows.find((r) => r.id === parentId) || currentRow;

    pushUndoSnapshot(`Add subtask under "${(parentRow.text || 'task').trim() || 'task'}"`);

    parentRow.subtasksCollapsed = false;

    // Find the insertion index right after the parent and any existing subtasks of this parent
    const parentIdx = list.rows.findIndex((r) => r.id === parentRow.id);
    let insertIdx = parentIdx + 1;
    while (
      insertIdx < list.rows.length &&
      list.rows[insertIdx].isSubtask &&
      list.rows[insertIdx].parentId === parentRow.id
    ) {
      insertIdx++;
    }

    const newSubtask = createBlankRow({
      isSubtask: true,
      parentId: parentRow.id,
      pinned: Boolean(parentRow.pinned)
    });

    list.rows.splice(insertIdx, 0, newSubtask);

    // If there is an extra trailing blank row beyond DEFAULT_ROW_COUNT, pop one so total count stays tidy
    if (
      list.rows.length > DEFAULT_ROW_COUNT &&
      !isRowOccupied(list.rows[list.rows.length - 1]) &&
      !isRowOccupied(list.rows[list.rows.length - 2]) &&
      !isRowOccupied(list.rows[list.rows.length - 3])
    ) {
      list.rows.pop();
    }

    ensureEnoughRows(list);
    saveState();
    renderAll();

    requestAnimationFrame(() => {
      const tr = document.querySelector(`tr[data-row-id="${newSubtask.id}"]`);
      if (tr) {
        const inp = tr.querySelector('.task-input');
        if (inp) inp.focus();
      }
    });
  }

  function convertSubtaskToMainTask(rowId) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row || !row.isSubtask) return;

    pushUndoSnapshot('Convert subtask to main task');
    row.isSubtask = false;
    row.parentId = '';
    saveState();
    renderAll();
  }

  function toggleSubtasksCollapsed(parentRowId) {
    const list = getActiveList();
    if (!list) return;
    const parentRow = list.rows.find((r) => r.id === parentRowId);
    if (!parentRow) return;

    parentRow.subtasksCollapsed = !parentRow.subtasksCollapsed;
    saveState();
    renderAll();
  }

  // =========================================================================
  // TASK & SUBTASK NOTES MODAL
  // =========================================================================
  function openNotesModal(rowId) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    notesModalTargetRowId = rowId;
    const backdrop = document.getElementById('notesModalBackdrop');
    const preview = document.getElementById('notesModalTaskPreview');
    const textarea = document.getElementById('taskNotesTextarea');

    const label = (row.text || row.completedText || (row.isSubtask ? '(Untitled Subtask)' : '(Untitled Task)')).trim();
    preview.textContent = row.isSubtask ? `↳ Subtask: ${label}` : label;
    textarea.value = row.notes || '';

    backdrop.hidden = false;
    setTimeout(() => textarea.focus(), 30);
  }

  function saveTaskNotesFromModal() {
    const list = getActiveList();
    if (!list || !notesModalTargetRowId) return;
    const row = list.rows.find((r) => r.id === notesModalTargetRowId);
    if (!row) return;

    const val = document.getElementById('taskNotesTextarea').value.trim();
    pushUndoSnapshot(val ? 'Save task notes' : 'Clear task notes');
    row.notes = val;
    ensureEnoughRows(list);
    saveState();
    closeModal('notesModalBackdrop');
    renderAll();
    showToast(val ? '📝 Saved task notes' : 'Cleared task notes', true);
  }

  function clearTaskNotesFromModal() {
    const list = getActiveList();
    if (!list || !notesModalTargetRowId) return;
    const row = list.rows.find((r) => r.id === notesModalTargetRowId);
    if (!row) return;

    pushUndoSnapshot('Clear task notes');
    row.notes = '';
    saveState();
    closeModal('notesModalBackdrop');
    renderAll();
    showToast('Cleared task notes', true);
  }

  // =========================================================================
  // TASK ROW ACTIONS (Complete/Blackout, Highlight, Habit, Pin, Defer '>', Delete)
  // =========================================================================
  function completeRow(row, list) {
    if (row.text && row.text.trim() !== '') {
      addHistoryEntry({ type: 'completed', row, list, customText: row.text.trim() });
      row.completedText = row.text;
    }
    row.text = '';
    row.completed = true;
  }

  function toggleRowCompleted(rowId) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    if (!row.completed) {
      const taskLabel = (row.text || row.completedText || 'Task').trim() || 'Task';
      pushUndoSnapshot(`Complete "${taskLabel}"`);

      if(row.habit)window.dispatchEvent(new CustomEvent('domino-habit',{detail:row.id}));
      if (row.text.trim()) window.dominoReward?.(list.id, row.id);
      completeRow(row, list);

      ensureEnoughRows(list);
      saveState();
      renderAll();
      showToast(`Completed & blacked out "${taskLabel}"`, true);
    } else {
      const restoredText = row.completedText || '';
      pushUndoSnapshot(`Uncomplete "${restoredText || 'task'}"`);
      row.completed = false;
      row.text = restoredText;
      row.completedText = '';

      const histMatch = state.history.find(
        (h) => h.rowId === row.id && h.type === 'completed' && !h.restored
      );
      if (histMatch) histMatch.restored = true;

      saveState();
      renderAll();
      showToast(restoredText ? `Restored "${restoredText}"` : 'Line un-blacked out', true);
    }
  }

  function setRowHighlight(rowId, color) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    const newColor = color && row.highlight === color ? '' : color;
    const label = newColor ? `Highlight task ${newColor}` : 'Clear task highlight';
    pushUndoSnapshot(label);
    row.highlight = newColor;
    saveState();
    renderAll();
  }

  function toggleRowHabit(rowId) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    const nextHabit = !row.habit;
    pushUndoSnapshot(
      nextHabit ? 'Mark task as Daily Habit (every day & pinned)' : 'Unmark Daily Habit'
    );

    row.habit = nextHabit;
    if (nextHabit) {
      row.pinned = true;
      for (let i = 0; i < 7; i++) {
        if (row.days[i] !== 'X') {
          row.days[i] = '•';
        }
      }
    } else {
      row.days = row.days.map((d) => (d === '•' ? '' : d));
    }

    ensureEnoughRows(list);
    saveState();
    renderAll();
    showToast(
      nextHabit
        ? '↻ Marked as Daily Habit (appears every day & auto-pinned)'
        : 'Removed Daily Habit status',
      true
    );
  }

  function toggleRowPin(rowId) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    const nextPinned = !row.pinned;
    pushUndoSnapshot(nextPinned ? 'Pin task week-to-week' : 'Unpin task');
    row.pinned = nextPinned;
    if (!nextPinned && row.habit) {
      row.habit = false;
    }
    ensureEnoughRows(list);
    saveState();
    renderAll();
    showToast(
      nextPinned
        ? '📌 Task pinned (will stay week-to-week on reset)'
        : 'Task unpinned',
      true
    );
  }

  function deleteOrClearRow(rowId) {
    const list = getActiveList();
    if (!list) return;
    const idx = list.rows.findIndex((r) => r.id === rowId);
    if (idx === -1) return;
    const row = list.rows[idx];

    const hadContent = isRowOccupied(row);
    const taskName = (row.text || row.completedText || 'row').trim();
    pushUndoSnapshot(`Delete "${taskName}"`);

    if (row.text.trim() || row.completedText.trim()) {
      addHistoryEntry({
        type: 'deleted',
        row,
        list,
        customText: (row.text || row.completedText).trim()
      });
    }

    // If deleting a main task that has subtasks, also promote or delete its subtasks
    list.rows.forEach((r) => {
      if (r.isSubtask && r.parentId === row.id) {
        r.isSubtask = false;
        r.parentId = '';
      }
    });

    list.rows.splice(idx, 1);
    ensureEnoughRows(list);
    saveState();
    renderAll();

    if (hadContent) {
      showToast(`Deleted "${taskName}"`, true);
    }
  }

  function handleDayCellAction(rowId, dayIndex, explicitSymbol = null) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    const currentSym = row.days[dayIndex] || '';
    let nextSym = '';

    if (explicitSymbol !== null) {
      nextSym = explicitSymbol;
    } else {
      nextSym = currentSym === activeStamp ? '' : activeStamp;
    }

    if (currentSym === nextSym) return;

    const dayLetter =
      (list.dayLetters && list.dayLetters[dayIndex]) || DEFAULT_DAY_LETTERS[dayIndex];
    pushUndoSnapshot(
      nextSym ? `Mark ${dayLetter} as "${nextSym}"` : `Clear ${dayLetter} mark`
    );

    row.days[dayIndex] = nextSym;
    if(row.habit && nextSym==='X') window.dispatchEvent(new CustomEvent('domino-habit',{detail:row.id}));

    ensureEnoughRows(list);
    saveState();
    renderAll();

    if (nextSym === '>' && !row.deferredDate) {
      showToast(
        'Marked ">" (Move to next day/week). Click "> Set Date..." on the row to pick a date or "Unknown".',
        true
      );
    }
  }

  // =========================================================================
  // DEFERRED DATE ('>' MARK FILLS ALL DAYS UNTIL TARGET DATE OR 'UNKNOWN')
  // =========================================================================
  /**
   * Fills row.days with '>' from startCol up until row.deferredDate.
   * - If row.deferredDate === 'unknown', fills ALL days from startCol..6 with '>'!
   * - If row.deferredDate is beyond the 7th day of the list's week, fills all days from startCol..6 with '>'.
   * - If row.deferredDate falls on day k (0..6) of the list's week, fills days from startCol..k with '>'.
   */
  function fillDeferredArrowsUntilDate(row, list, startCol = 0) {
    if (!row || !row.deferredDate) return;
    const fromCol = Math.max(0, Math.min(6, Number(startCol) || 0));
    row.deferredStartCol = fromCol;

    for (let i = 0; i < 7; i++) {
      if (row.days[i] === '>') {
        row.days[i] = '';
      }
    }

    if (String(row.deferredDate).toLowerCase() === 'unknown') {
      for (let i = fromCol; i < 7; i++) {
        row.days[i] = '>';
      }
      return;
    }

    const colIsoDates = getListSevenIsoDates(list);
    const targetIso = row.deferredDate;

    let filledAny = false;
    for (let i = fromCol; i < 7; i++) {
      if (colIsoDates[i] <= targetIso) {
        row.days[i] = '>';
        filledAny = true;
      }
    }

    if (!filledAny) {
      row.days[fromCol] = '>';
    }
  }

  function setRowDeferredUnknown(rowId) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    pushUndoSnapshot('Mark future date as Unknown & fill all days with ">"');
    row.deferredDate = 'unknown';
    fillDeferredArrowsUntilDate(row, list, 0);

    if (row.text.trim() || row.completedText.trim()) {
      addHistoryEntry({
        type: 'deferred',
        row,
        list,
        customText: (row.text || row.completedText).trim()
      });
    }

    ensureEnoughRows(list);
    saveState();
    renderAll();
    showToast('Marked future date as "Unknown" & filled all days with ">"', true);
  }

  function openDateModal(rowId, preselectedDayIndex = null) {
    const list = getActiveList();
    if (!list) return;
    const row = list.rows.find((r) => r.id === rowId);
    if (!row) return;

    dateModalTargetRowId = rowId;
    const backdrop = document.getElementById('dateModalBackdrop');
    const preview = document.getElementById('dateModalTaskPreview');
    const unknownCheckbox = document.getElementById('unknownDateCheckbox');
    const dateInput = document.getElementById('deferredDateInput');
    const dayColSelect = document.getElementById('deferredDayColumnSelect');
    const noteInput = document.getElementById('deferredNoteInput');

    const displayTitle = (row.text || row.completedText || '(Untitled Task Row)').trim();
    preview.textContent = displayTitle;

    const colIsoDates = getListSevenIsoDates(list);
    dayColSelect.innerHTML = '';
    for (let i = 0; i < 7; i++) {
      const letter = (list.dayLetters && list.dayLetters[i]) || DEFAULT_DAY_LETTERS[i];
      const name = (list.dayNames && list.dayNames[i]) || DEFAULT_DAY_NAMES[i];
      const subDate =
        (list.dayDates && list.dayDates[i]) || colIsoDates[i].slice(5).replace('-', '/');
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent =
        i === 0
          ? `Day 1 (${letter} — ${name} ${subDate}) — Fill all days until target date`
          : `Day ${i + 1} (${letter} — ${name} ${subDate}) — Fill from ${letter} until target date`;
      dayColSelect.appendChild(opt);
    }

    const isUnknown = String(row.deferredDate).toLowerCase() === 'unknown';
    unknownCheckbox.checked = isUnknown;
    dateInput.disabled = isUnknown;

    if (row.deferredDate && !isUnknown) {
      dateInput.value = row.deferredDate;
    } else {
      const nextWeek = addDaysToDate(new Date(), 7);
      dateInput.value = toLocalISODate(nextWeek);
    }

    if (typeof row.deferredStartCol === 'number' && row.deferredDate) {
      dayColSelect.value = String(row.deferredStartCol);
    } else {
      dayColSelect.value = '0';
    }

    noteInput.value = row.deferredNote || '';
    backdrop.hidden = false;
    setTimeout(() => {
      if (isUnknown) unknownCheckbox.focus();
      else dateInput.focus();
    }, 30);
  }

  function saveDeferredDateFromModal() {
    const list = getActiveList();
    if (!list || !dateModalTargetRowId) return;
    const row = list.rows.find((r) => r.id === dateModalTargetRowId);
    if (!row) return;

    const isUnknown = document.getElementById('unknownDateCheckbox').checked;
    const dateVal = isUnknown
      ? 'unknown'
      : document.getElementById('deferredDateInput').value.trim();
    const dayColVal = document.getElementById('deferredDayColumnSelect').value;
    const noteVal = document.getElementById('deferredNoteInput').value.trim();

    if (!dateVal) {
      showToast('Please select a target date or check "Date is Unknown".', false);
      return;
    }

    const finalDate = dateVal.toLowerCase() === 'unknown' ? 'unknown' : dateVal;
    pushUndoSnapshot(
      finalDate === 'unknown'
        ? 'Schedule task for Unknown date (>)'
        : `Schedule task for ${formatShortDate(finalDate)} (>)`
    );

    row.deferredDate = finalDate;
    row.deferredNote = noteVal;
    const startCol = parseInt(dayColVal, 10) || 0;

    fillDeferredArrowsUntilDate(row, list, startCol);

    if (row.text.trim() || row.completedText.trim()) {
      addHistoryEntry({
        type: 'deferred',
        row,
        list,
        customText: (row.text || row.completedText).trim()
      });
    }

    ensureEnoughRows(list);
    saveState();
    closeModal('dateModalBackdrop');
    renderAll();
    showToast(
      finalDate === 'unknown'
        ? 'Marked date as "Unknown" & filled all days with ">"'
        : `Scheduled for ${formatShortDate(finalDate)} & filled days with ">"`,
      true
    );
  }

  function clearDeferredDateFromModal() {
    const list = getActiveList();
    if (!list || !dateModalTargetRowId) return;
    const row = list.rows.find((r) => r.id === dateModalTargetRowId);
    if (!row) return;

    pushUndoSnapshot('Clear scheduled date & ">" marks');
    row.deferredDate = '';
    row.deferredNote = '';
    row.deferredStartCol = 0;
    row.days = row.days.map((d) => (d === '>' ? '' : d));

    saveState();
    closeModal('dateModalBackdrop');
    renderAll();
    showToast('Cleared scheduled date & ">" marks', true);
  }

  // =========================================================================
  // PICK ANY 7-DAY RANGE FOR THE WEEK & DYNAMIC DAY LETTERS (M, T, W, T, F, S, S)
  // =========================================================================
  function calendarMarks(row, oldDates) {
    const marks = { ...row.outsideWeekMarks };
    oldDates.forEach((date, i) => {
      const symbol = row.days?.[i];
      if (symbol) marks[date] = symbol;
      else delete marks[date];
    });
    return marks;
  }

  function lastDueDate(row, marks, checkedDates) {
    if (row.completed || row.habit) return '';
    if (row.deferredDate) return row.deferredDate === 'unknown' || checkedDates.has(row.deferredDate) ? '' : row.deferredDate;
    return Object.keys(marks).filter(date => !checkedDates.has(date) && ['•', '>'].includes(marks[date])).sort().pop() || '';
  }

  function applySevenDayRangeFromStartDate(startDateObj, choices = null) {
    const list = getActiveList();
    if (!list || !startDateObj || isNaN(startDateObj.getTime())) return;
    const range = computeSevenDayRange(startDateObj);
    const oldDates = getListSevenIsoDates(list);
    const checkedDates = new Set([...(list.outsideWeekChecks || []), ...oldDates.filter((_, i) => list.checkedDays[i])]);
    const rows = list.rows.map(row => {
      const marks = calendarMarks(row, oldDates);
      return {row, marks, due: lastDueDate(row, marks, checkedDates)};
    });
    const overdue = rows.filter(({due}) => due && due < range.weekStartDate);
    if (overdue.some(({row}) => !choices?.has(row.id))) {
      const container = document.getElementById('overdueChoices');
      container.replaceChildren();
      for (const {row, due} of overdue) {
        const label = document.createElement('label');
        label.textContent = (row.text || 'Unnamed task') + ' · ' + due + ' ';
        const select = document.createElement('select');
        select.className = 'toolbar-select';
        select.add(new Option('Carry without a due date', 'carry'));
        select.add(new Option('Delete task', 'delete'));
        label.append(select);
        container.append(label);
        select.dataset.rowId = row.id;
      }
      document.getElementById('overdueSummary').textContent =
        'These tasks fall before ' + range.weekStartDate + '. Choose what to do with each one.';
      document.getElementById('overdueBackdrop').hidden = false;
      document.getElementById('applyOverdue').onclick = () => {
        closeModal('overdueBackdrop');
        if (getActiveList()?.id !== list.id) return;
        const decisions = new Map(Array.from(container.querySelectorAll('select'), select =>
          [select.dataset.rowId, select.value]));
        applySevenDayRangeFromStartDate(startDateObj, decisions);
      };
      container.querySelector('select').focus();
      return;
    }

    pushUndoSnapshot('Change week to ' + range.weekLabel);
    const deleted = new Set();
    Object.assign(list, {
      weekStartDate: range.weekStartDate, weekLabel: range.weekLabel,
      dayLetters: range.dayLetters, dayNames: range.dayNames, dayDates: range.dayDates,
      checkedDays: range.dayIsoDates.map(date => checkedDates.has(date)),
      outsideWeekChecks: [...checkedDates].filter(date => !range.dayIsoDates.includes(date))
    });
    for (const {row, marks, due} of rows) {
      if (due && due < range.weekStartDate) {
        if (choices.get(row.id) === 'delete') {
          deleted.add(row.id);
          continue;
        }
        row.deferredDate = '';
        row.deferredStartCol = 0;
        for (const date of Object.keys(marks)) {
          if (['•', '>'].includes(marks[date])) delete marks[date];
        }
      }
      const start = oldDates[row.deferredStartCol || 0];
      if (row.deferredDate) {
        for (const date of Object.keys(marks)) {
          if (marks[date] === '>') delete marks[date];
        }
      }
      row.days = range.dayIsoDates.map(date =>
        marks[date] || (row.habit && !oldDates.includes(date) ? '•' : ''));
      for (const date of range.dayIsoDates) delete marks[date];
      if (Object.keys(marks).length) row.outsideWeekMarks = marks;
      else delete row.outsideWeekMarks;
      if (row.deferredDate) {
        const col = range.dayIsoDates.indexOf(start);
        fillDeferredArrowsUntilDate(row, list, col < 0 ? 0 : col);
      }
    }
    list.rows = list.rows.filter(row => !deleted.has(row.id));
    for (const row of list.rows) {
      if (deleted.has(row.parentId)) {
        row.parentId = '';
        row.isSubtask = false;
      }
    }
    ensureEnoughRows(list);
    saveState();
    renderAll();
    showToast('Set week to ' + range.weekLabel, true);
  }

  // =========================================================================
  // RESET LIST & CONFIRMATION MODAL
  // =========================================================================
  function openResetModal() {
    const list = getActiveList();
    if (!list) return;

    const pinnedCount = list.rows.filter(
      (r) => (r.pinned || r.habit) && (r.text.trim() !== '' || r.completedText.trim() !== '')
    ).length;
    const nonPinnedOccupied = list.rows.filter(
      (r) => !r.pinned && !r.habit && isRowOccupied(r)
    ).length;

    const summaryEl = document.getElementById('resetModalSummary');
    summaryEl.innerHTML = `Are you sure you want to reset <strong>${escapeHtml(
      list.name
    )}</strong>? <br/><span style="font-size:12.5px;color:#475569;">This list currently has <strong>${nonPinnedOccupied}</strong> unpinned row(s) with content and <strong>${pinnedCount}</strong> pinned/habit task(s) (📌 / ↻).</span>`;

    document.getElementById('keepPinnedOnResetCheckbox').checked = true;
    document.getElementById('clearWeekHeaderOnResetCheckbox').checked = false;
    document.getElementById('resetModalBackdrop').hidden = false;
  }

  function confirmResetList() {
    const list = getActiveList();
    if (!list) return;

    const keepPinned = document.getElementById('keepPinnedOnResetCheckbox').checked;
    const clearWeekHeader = document.getElementById('clearWeekHeaderOnResetCheckbox').checked;

    pushUndoSnapshot(`Reset list "${list.name}"`);

    const pinnedParentIds = new Set(
      list.rows.filter((r) => !r.isSubtask && (r.pinned || r.habit)).map((r) => r.id)
    );

    list.rows.forEach((row) => {
      const txt = (row.text || row.completedText || '').trim();
      const belongsToPinnedParent = row.isSubtask && pinnedParentIds.has(row.parentId);
      if (txt && (!keepPinned || (!row.pinned && !row.habit && !belongsToPinnedParent))) {
        addHistoryEntry({
          type: 'reset',
          row,
          list,
          customText: txt
        });
      }
    });

    if (keepPinned) {
      const preservedRows = list.rows
        .filter((r) => {
          const belongsToPinnedParent = r.isSubtask && pinnedParentIds.has(r.parentId);
          return (
            (r.pinned || r.habit || belongsToPinnedParent) &&
            (r.text.trim() !== '' || r.completedText.trim() !== '' || isRowOccupied(r))
          );
        })
        .map((r) => ({
          id: r.id,
          text: r.text.trim() !== '' ? r.text : r.completedText,
          completedText: '',
          completed: false,
          highlight: r.highlight || '',
          pinned: Boolean(r.pinned || r.habit),
          habit: Boolean(r.habit),
          isSubtask: Boolean(r.isSubtask),
          parentId: r.parentId || '',
          subtasksCollapsed: Boolean(r.subtasksCollapsed),
          notes: r.notes || '',
          deferredDate: r.deferredDate || '',
          deferredNote: r.deferredNote || '',
          deferredStartCol: 0,
          days: r.habit ? ['•', '•', '•', '•', '•', '•', '•'] : ['', '', '', '', '', '', '']
        }));

      list.rows = preservedRows;
    } else {
      list.rows = [];
    }

    list.checkedDays = [false, false, false, false, false, false, false];

    delete list.outsideWeekChecks;
    if (clearWeekHeader) {
      list.weekLabel = '';
      list.weekStartDate = '';
      list.dayLetters = [...DEFAULT_DAY_LETTERS];
      list.dayNames = [...DEFAULT_DAY_NAMES];
      list.dayDates = ['', '', '', '', '', '', ''];
    }

    ensureEnoughRows(list);
    saveState();
    closeModal('resetModalBackdrop');
    renderAll();
    showToast(
      keepPinned
        ? `Reset "${list.name}" (Pinned & Habit tasks kept for new week)`
        : `Reset "${list.name}" completely`,
      true
    );
  }

  // =========================================================================
  // MULTIPLE LISTS MANAGEMENT (List Name Replaces "TO DO LIST" on Sheet)
  // =========================================================================
  function openListModal(mode = 'create') {
    listModalMode = mode;
    const backdrop = document.getElementById('listModalBackdrop');
    const titleEl = document.getElementById('listModalTitle');
    const nameInp = document.getElementById('listNameInput');
    const weekInp = document.getElementById('listWeekInitInput');
    const carryGroup = document.getElementById('carryPinnedGroup');
    const activeList = getActiveList();

    if (mode === 'rename' && activeList) {
      titleEl.textContent = 'Rename / Customize List Title';
      nameInp.value = activeList.name;
      weekInp.value = activeList.weekLabel || '';
      selectedListColor = activeList.color || '#2563eb';
      carryGroup.style.display = 'none';
    } else {
      titleEl.textContent = 'Create New To-Do List';
      nameInp.value = '';
      weekInp.value = '';
      selectedListColor = '#16a34a';
      carryGroup.style.display = 'block';
    }

    updateColorPickerSelection(selectedListColor);
    backdrop.hidden = false;
    setTimeout(() => {
      nameInp.focus();
      nameInp.select();
    }, 30);
  }

  function updateColorPickerSelection(color) {
    selectedListColor = color;
    document.querySelectorAll('#listColorPicker .color-dot-option').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.color === color);
    });
  }

  function saveListFromModal() {
    const nameInp = document.getElementById('listNameInput');
    const weekInp = document.getElementById('listWeekInitInput');
    const copyPinned = document.getElementById('copyPinnedToNewListCheckbox').checked;

    const name = nameInp.value.trim() || 'TO DO LIST';
    const weekLabel = weekInp.value.trim();

    if (listModalMode === 'rename') {
      const list = getActiveList();
      if (!list) return;
      pushUndoSnapshot(`Rename list to "${name}"`);
      list.name = name;
      list.weekLabel = weekLabel;
      list.color = selectedListColor;
      saveState();
      closeModal('listModalBackdrop');
      renderAll();
      showToast(`Updated list title to "${name}"`, true);
    } else {
      pushUndoSnapshot(`Create list "${name}"`);
      const currentList = getActiveList();
      let starterRows = [];

      if (copyPinned && currentList) {
        starterRows = currentList.rows
          .filter(
            (r) =>
              !r.isSubtask &&
              (r.pinned || r.habit) &&
              (r.text.trim() !== '' || r.completedText.trim() !== '')
          )
          .map((r) => ({
            id: uid('row'),
            text: r.text.trim() !== '' ? r.text : r.completedText,
            completedText: '',
            completed: false,
            highlight: r.highlight || '',
            pinned: true,
            habit: Boolean(r.habit),
            isSubtask: false,
            parentId: '',
            subtasksCollapsed: false,
            notes: r.notes || '',
            deferredDate: r.deferredDate || '',
            deferredNote: r.deferredNote || '',
            deferredStartCol: 0,
            days: r.habit ? ['•', '•', '•', '•', '•', '•', '•'] : ['', '', '', '', '', '', '']
          }));
      }

      const newList = createNewListObject(name, weekLabel, selectedListColor, starterRows);
      state.lists.push(newList);
      state.activeListId = newList.id;
      saveState();
      closeModal('listModalBackdrop');
      renderAll();
      showToast(`Created new list "${name}"`, true);
    }
  }

  function duplicateActiveList() {
    const current = getActiveList();
    if (!current) return;
    pushUndoSnapshot(`Duplicate list "${current.name}"`);
    const idMap = new Map();
    current.rows.forEach((r) => idMap.set(r.id, uid('row')));

    const clonedRows = deepClone(current.rows).map((r) => ({
      ...r,
      id: idMap.get(r.id),
      parentId: r.parentId && idMap.has(r.parentId) ? idMap.get(r.parentId) : ''
    }));
    const dup = createNewListObject(
      `${current.name} (Copy)`,
      current.weekLabel,
      current.color,
      clonedRows
    );
    dup.weekStartDate = current.weekStartDate || '';
    dup.dayLetters = [...(current.dayLetters || DEFAULT_DAY_LETTERS)];
    dup.dayNames = [...(current.dayNames || DEFAULT_DAY_NAMES)];
    dup.dayDates = [...(current.dayDates || ['', '', '', '', '', '', ''])];
    dup.outsideWeekChecks = [...(current.outsideWeekChecks || [])];
    dup.checkedDays = [
      ...(current.checkedDays || [false, false, false, false, false, false, false])
    ];
    state.lists.push(dup);
    state.activeListId = dup.id;
    saveState();
    renderAll();
    showToast(`Duplicated "${current.name}"`, true);
  }

  function deleteActiveList() {
    if (state.lists.length <= 1) {
      showToast('You must keep at least one To-Do List. Use "Reset List" to clear it.', false);
      return;
    }
    const current = getActiveList();
    if (!current) return;

    pushUndoSnapshot(`Delete list "${current.name}"`);
    const idx = state.lists.findIndex((l) => l.id === current.id);
    state.lists.splice(idx, 1);
    state.activeListId = state.lists[Math.max(0, idx - 1)].id;
    saveState();
    renderAll();
    showToast(`Deleted list "${current.name}"`, true);
  }

  // =========================================================================
  // DRAG AND DROP & KEYBOARD REORDERING (Moves Main Task + Attached Subtasks)
  // =========================================================================
  function getRowGroupIndices(list, rowId) {
    const idx = list.rows.findIndex((r) => r.id === rowId);
    if (idx === -1) return null;
    const row = list.rows[idx];
    if (row.isSubtask) {
      return { startIdx: idx, count: 1 };
    }
    let count = 1;
    while (
      idx + count < list.rows.length &&
      list.rows[idx + count].isSubtask &&
      list.rows[idx + count].parentId === row.id
    ) {
      count++;
    }
    return { startIdx: idx, count };
  }

  function moveRowByOffset(rowId, offset) {
    const list = getActiveList();
    if (!list) return;
    const group = getRowGroupIndices(list, rowId);
    if (!group) return;

    const { startIdx, count } = group;
    const targetIdx = offset < 0 ? startIdx - 1 : startIdx + 1;
    if (targetIdx < 0 || targetIdx + count > list.rows.length) return;

    pushUndoSnapshot('Reorder task row');
    const movedGroup = list.rows.splice(startIdx, count);
    list.rows.splice(targetIdx, 0, ...movedGroup);
    ensureEnoughRows(list);
    saveState();
    renderAll();

    requestAnimationFrame(() => {
      const tr = document.querySelector(`tr[data-row-id="${rowId}"]`);
      if (tr) {
        const inp = tr.querySelector('.task-input');
        if (inp && !movedGroup[0].completed) inp.focus();
      }
    });
  }

  function slideRow(event, tr, row) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const list = getActiveList();
    const elements = Array.from(tr.parentElement.children).filter(el => el.offsetHeight);
    const models = new Map(list.rows.map(item => [item.id, item]));
    const entries = elements.map(el => {
      const rect = el.getBoundingClientRect();
      return {el, item: models.get(el.dataset.rowId), top:rect.top + scrollY, bottom:rect.bottom + scrollY};
    });
    const group = entries.filter(({item}) => item.id === row.id || item.parentId === row.id);
    const peers = entries.filter(({item}) => row.isSubtask
      ? item.isSubtask && item.parentId === row.parentId && item.id !== row.id
      : !item.isSubtask && item.id !== row.id);
    const start = group[0].top;
    const end = group[group.length - 1].bottom;
    const initialY = event.clientY + scrollY;
    let y = event.clientY, frame, target, after, activated = false;
    handle.setPointerCapture(event.pointerId);
    function paint() {
      if (!tr.isConnected) { finish(); return; }
      const delta = y + scrollY - initialY;
      if (Math.abs(delta) > 4) activated = true;
      if (activated) {
        const edge = 56;
        if (y < edge || y > innerHeight - edge) scrollBy(0, y < edge ? -10 : 10);
        target = null;
        after = delta > 0;
        for (const entry of peers) {
          const middle = (entry.top + entry.bottom) / 2;
          if (after && entry.top >= end - 1 && end + delta > middle) target = entry;
          if (!after && entry.bottom <= start + 1 && start + delta < middle) { target = entry; break; }
        }
        let boundary = after ? target?.bottom : target?.top;
        if (after && target && !row.isSubtask) {
          for (const entry of entries) if (entry.item.parentId === target.item.id) boundary = entry.bottom;
        }
        for (const entry of entries) {
          const moving = group.includes(entry);
          const displaced = target && (after ? entry.top >= end - 1 && entry.top < boundary :
            entry.bottom <= start + 1 && entry.bottom > boundary);
          const offset = moving ? delta : displaced ? (after ? start - end : end - start) : 0;
          entry.el.classList.toggle('slide-held', moving);
          entry.el.classList.add('slide-row');
          entry.el.style.transform = 'translateY(' + offset + 'px)';
        }
      }
      frame = requestAnimationFrame(paint);
    }
    function finish(ev) {
      cancelAnimationFrame(frame);
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = null;
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      for (const {el} of entries) { el.classList.remove('slide-held','slide-row'); el.style.transform = ''; }
      if (ev?.type === 'pointerup' && target && tr.isConnected) reorderRowDrop(row.id,target.item.id,after);
    }
    handle.onpointermove = e => { y = e.clientY; };
    handle.onpointerup = handle.onpointercancel = handle.onlostpointercapture = finish;
    frame = requestAnimationFrame(paint);
  }

  function reorderRowDrop(sourceRowId, targetRowId, placeAfter) {
    if (!sourceRowId || !targetRowId || sourceRowId === targetRowId) return;
    const list = getActiveList();
    if (!list) return;

    const group = getRowGroupIndices(list, sourceRowId);
    if (!group) return;

    // Prevent dropping a parent onto one of its own subtasks
    const targetRow = list.rows.find((r) => r.id === targetRowId);
    if (!targetRow || (targetRow.isSubtask && targetRow.parentId === sourceRowId)) return;

    pushUndoSnapshot('Drag and drop reorder tasks');
    const movedGroup = list.rows.splice(group.startIdx, group.count);
    let toIdx = list.rows.findIndex((r) => r.id === targetRowId);
    if (toIdx === -1) {
      list.rows.splice(group.startIdx, 0, ...movedGroup);
      return;
    }

    // If dropping after a parent task that has subtasks, place after its subtask block
    if (placeAfter && !targetRow.isSubtask) {
      while (
        toIdx + 1 < list.rows.length &&
        list.rows[toIdx + 1].isSubtask &&
        list.rows[toIdx + 1].parentId === targetRow.id
      ) {
        toIdx++;
      }
    }

    const insertIdx = placeAfter ? toIdx + 1 : toIdx;
    list.rows.splice(insertIdx, 0, ...movedGroup);

    ensureEnoughRows(list);
    saveState();
    renderAll();
  }

  // =========================================================================
  // ROW OVERLAY DROPDOWN HELPERS
  // =========================================================================
  function closeAllRowDropdowns() {
    document.querySelectorAll('.row-dropdown.open').forEach((dd) => {
      dd.classList.remove('open');
    });
    document.querySelectorAll('.task-row.has-open-dropdown').forEach((tr) => {
      tr.classList.remove('has-open-dropdown');
    });
  }

  // =========================================================================
  // RENDERING ENGINE
  // =========================================================================
  function renderAll() {
    document.getElementById('specificWeek').hidden = true;
    document.getElementById('weekMode').value = '';
    document.body.dataset.spacing = viewFor().spacing;
    reflectView();
    applyTopMenuCollapseState();
    renderListTabs();
    renderSheetHeaderAndMeta();
    renderTableRows();
    renderStatsAndRowCount();
    renderHistoryDrawer();
    updateUndoRedoButtons();
    applySinglePagePrintMetricsToActiveSheet();
    window.dispatchEvent(new Event("domino-render"));
  }

  function renderListTabs() {
    const container = document.getElementById('listsTabContainer');
    if (!container) return;
    container.innerHTML = '';

    state.lists.forEach((list) => {
      const activeCount = list.rows.filter(
        (r) => !r.completed && r.text && r.text.trim() !== ''
      ).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `list-tab ${list.id === state.activeListId ? 'active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', list.id === state.activeListId ? 'true' : 'false');
      btn.innerHTML = `
        <span class="list-tab-dot" style="background:${escapeHtml(list.color || '#2563eb')}"></span>
        <span>${escapeHtml(list.name)}</span>
        <span class="list-tab-count" title="${activeCount} active task(s)">${activeCount}</span>
      `;
      btn.addEventListener('click', () => {
        if (state.activeListId !== list.id) {
          state.activeListId = list.id;
          saveState();
          renderAll();
        }
      });
      btn.addEventListener('dblclick', () => {
        state.activeListId = list.id;
        openListModal('rename');
      });
      container.appendChild(btn);
    });
  }

  function renderSheetHeaderAndMeta() {
    const list = getActiveList();
    if (!list) return;
    normalizeListSchema(list);

    // Replace "TO DO LIST" with the list's name and dynamically scale it so it doesn't overflow!
    const sheetMainTitle = document.getElementById('sheetMainTitle');
    if (sheetMainTitle) {
      sheetMainTitle.textContent = list.name || 'TO DO LIST';
      fitSheetTitleFontSize(86, 22);
    }

    const weekInput = document.getElementById('weekInput');
    if (weekInput && document.activeElement !== weekInput) {
      weekInput.value = list.weekLabel || '';
    }

    const dayHeaderThs = document.querySelectorAll('#dayLettersHeaderRow .day-header');
    dayHeaderThs.forEach((th, idx) => {
      const letter = (list.dayLetters && list.dayLetters[idx]) || DEFAULT_DAY_LETTERS[idx];
      const dayName = (list.dayNames && list.dayNames[idx]) || DEFAULT_DAY_NAMES[idx];
      const isChecked = Boolean(list.checkedDays && list.checkedDays[idx]);
      th.textContent = letter;
      th.classList.toggle('day-col-blackout', isChecked);
      th.setAttribute('aria-pressed', isChecked ? 'true' : 'false');
      th.title = isChecked
        ? `${dayName} (${letter}) is checked off & blacked out — Click to uncheck`
        : `${dayName} (${letter}) — Click to complete tasks due this day and black out the column`;
    });

    const daySubcells = document.querySelectorAll('#dayDatesRow .day-subcell');
    daySubcells.forEach((thSub, idx) => {
      const isChecked = Boolean(list.checkedDays && list.checkedDays[idx]);
      thSub.classList.toggle('day-col-blackout', isChecked);
      const inp = thSub.querySelector('.day-date-input');
      if (inp && document.activeElement !== inp) {
        inp.value = (list.dayDates && list.dayDates[idx]) || '';
      }
    });
  }

  function doesRowMatchFilter(row) {
    if (activeFilter === 'all') return true;
    if (activeFilter === 'active') return !row.completed && row.text.trim() !== '';
    if (activeFilter === 'completed') return Boolean(row.completed);
    if (activeFilter === 'habit') return Boolean(row.habit);
    if (activeFilter === 'pinned') return Boolean(row.pinned);
    if (activeFilter === 'deferred') return Boolean(row.deferredDate) || row.days.includes('>');
    if (activeFilter === 'notes') return Boolean(row.notes && row.notes.trim() !== '');
    if (activeFilter === 'green') return row.highlight === 'green';
    if (activeFilter === 'yellow') return row.highlight === 'yellow';
    if (activeFilter === 'orange') return row.highlight === 'orange';
    return true;
  }

  function createRowElement(row, rowIndex) {
    const list = getActiveList();
    const tr = document.createElement('tr');
    tr.className = 'task-row';
    tr.dataset.rowId = row.id;
    tr.dataset.rowIndex = String(rowIndex);

    if (row.isSubtask) {
      tr.classList.add('subtask-row');
      const parentRow = list?.rows.find((r) => r.id === row.parentId);
      if (parentRow && parentRow.subtasksCollapsed) {
        tr.classList.add('subtask-collapsed-hidden');
      }
    }

    if (row.highlight) {
      tr.classList.add(`highlight-${row.highlight}`);
    }
    if (row.completed) {
      tr.classList.add('row-completed');
    }

    // 7 Day Columns
    for (let d = 0; d < 7; d++) {
      const tdDay = document.createElement('td');
      const sym = displayedDayMark(row, list, d);
      const isColBlackout = Boolean(list?.checkedDays && list.checkedDays[d]);
      const dayName = (list?.dayNames && list.dayNames[d]) || DEFAULT_DAY_NAMES[d];

      tdDay.className = `day-cell ${isColBlackout ? 'day-col-blackout' : ''}`;
      tdDay.dataset.dayIndex = String(d);
      tdDay.dataset.dayLabel = dayName.slice(0, 3);
      tdDay.dataset.symbol = sym;
      tdDay.tabIndex = 0;
      tdDay.setAttribute(
        'aria-label',
        `${dayName} mark for row ${rowIndex + 1}: ${
          isColBlackout ? 'day checked off (blacked out)' : sym || 'blank'
        }`
      );
      tdDay.textContent = sym;

      tdDay.addEventListener('click', (e) => {
        e.stopPropagation();
        hideDayPopover();
        closeAllRowDropdowns();
        if (list?.checkedDays && list.checkedDays[d]) {
          showToast(
            `${dayName} is checked off. Click the top "${list.dayLetters[d]}" header to uncheck it.`,
            false
          );
          return;
        }
        if (activeStamp === 'choose') {
          const rect = tdDay.getBoundingClientRect();
          openDayPopover(row.id, d, rect.left, rect.bottom);
        } else handleDayCellAction(row.id, d, null);
      });

      tdDay.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeAllRowDropdowns();
        if (list?.checkedDays && list.checkedDays[d]) return;
        openDayPopover(row.id, d, e.clientX, e.clientY);
      });

      tdDay.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          tdDay.click();
        } else if (e.key === '1' || e.key === '.') {
          e.preventDefault();
          handleDayCellAction(row.id, d, '•');
        } else if (e.key === '2' || e.key.toLowerCase() === 'x') {
          e.preventDefault();
          handleDayCellAction(row.id, d, 'X');
        } else if (e.key === '3' || e.key === '>') {
          e.preventDefault();
          handleDayCellAction(row.id, d, '>');
        } else if (e.key === '4' || e.key === '-') {
          e.preventDefault();
          handleDayCellAction(row.id, d, '—');
        } else if (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          handleDayCellAction(row.id, d, '');
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (d < 6) {
            const nextDay = tr.querySelector(`.day-cell[data-day-index="${d + 1}"]`);
            if (nextDay) nextDay.focus();
          } else {
            const taskInp = tr.querySelector('.task-input');
            if (taskInp && !row.completed) taskInp.focus();
          }
        } else if (e.key === 'ArrowLeft' && d > 0) {
          e.preventDefault();
          const prevDay = tr.querySelector(`.day-cell[data-day-index="${d - 1}"]`);
          if (prevDay) prevDay.focus();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const nextTr = tr.nextElementSibling;
          if (nextTr) {
            const cell = nextTr.querySelector(`.day-cell[data-day-index="${d}"]`);
            if (cell) cell.focus();
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prevTr = tr.previousElementSibling;
          if (prevTr) {
            const cell = prevTr.querySelector(`.day-cell[data-day-index="${d}"]`);
            if (cell) cell.focus();
          }
        }
      });

      tr.appendChild(tdDay);
    }

    // Main Right Column: Checkbox + Task/Subtask Line / Blackout Bar + Badges + Dropdown Overlay
    const tdTask = document.createElement('td');
    tdTask.className = 'task-cell';

    const inner = document.createElement('div');
    inner.className = 'task-cell-inner';

    // 1. Drag Handle
    const dragBtn = document.createElement('button');
    dragBtn.type = 'button';
    dragBtn.className = 'drag-handle no-print';
    dragBtn.title = 'Drag to reorder task (or Alt+↑ / Alt+↓)';
    dragBtn.setAttribute('aria-label', 'Drag handle to reorder row');
    dragBtn.textContent = '⋮⋮';

    dragBtn.addEventListener('pointerdown', event => slideRow(event, tr, row));
    inner.appendChild(dragBtn);

    // If this row is a subtask, show the indented '↳' marker
    if (row.isSubtask) {
      const subMarker = document.createElement('span');
      subMarker.className = 'subtask-indent-marker';
      subMarker.setAttribute('aria-hidden', 'true');
      subMarker.textContent = '↳';
      inner.appendChild(subMarker);
    }

    // 2. Square Checkbox (Matches To Do List.png)
    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = `task-checkbox-btn ${row.completed ? 'checked' : ''}`;
    checkBtn.setAttribute('role', 'checkbox');
    checkBtn.setAttribute('aria-checked', row.completed ? 'true' : 'false');
    checkBtn.title = row.completed
      ? 'Completed (Line blacked out). Click to restore task text.'
      : 'Tick to complete task (blacks out line & removes text)';
    checkBtn.textContent = row.completed ? '✓' : '';
    checkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleRowCompleted(row.id);
    });
    inner.appendChild(checkBtn);

    // If this is a parent main task with subtasks, show the Collapse/Expand Subtasks button
    const directSubtasks = !row.isSubtask ? getDirectSubtasks(list, row.id) : [];
    if (directSubtasks.length > 0) {
      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'subtask-collapse-btn no-print';
      collapseBtn.setAttribute('aria-expanded', row.subtasksCollapsed ? 'false' : 'true');
      collapseBtn.title = row.subtasksCollapsed
        ? `Expand ${directSubtasks.length} subtask(s) (Always prints expanded)`
        : `Collapse ${directSubtasks.length} subtask(s) (Always prints expanded)`;
      collapseBtn.textContent = row.subtasksCollapsed
        ? `▶ ${directSubtasks.length}`
        : `▼ ${directSubtasks.length}`;
      collapseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleSubtasksCollapsed(row.id);
      });
      inner.appendChild(collapseBtn);
    }

    // 3. Task Line Area
    const lineArea = document.createElement('div');
    lineArea.className = 'task-line-area';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'task-input';
    input.value = row.completed ? '' : row.text || '';
    input.placeholder = row.isSubtask
      ? 'Type a subtask...'
      : rowIndex === 0
      ? 'Type a task, appointment, habit, or routine...'
      : '';
    input.setAttribute('aria-label', `${row.isSubtask ? 'Subtask' : 'Task'} line ${rowIndex + 1}`);
    input.autocomplete = 'off';

    input.addEventListener('focus', () => {
      textEditPreSnapshot = deepClone(state);
      textEditCommitted = false;
      closeAllRowDropdowns();
      tr.classList.add('suppress-row-overlay');
    });

    input.addEventListener('mouseenter', () => {
      if (document.activeElement === input) {
        tr.classList.add('suppress-row-overlay');
      }
    });

    input.addEventListener('mousemove', () => {
      if (document.activeElement === input) {
        tr.classList.add('suppress-row-overlay');
      }
    });

    input.addEventListener('input', () => {
      const curList = getActiveList();
      if (!curList) return;
      const targetRow = curList.rows.find((r) => r.id === row.id);
      if (!targetRow) return;

      tr.classList.add('suppress-row-overlay');

      if (!textEditCommitted && textEditPreSnapshot) {
        pushUndoSnapshot(`Edit task text`, textEditPreSnapshot);
        textEditCommitted = true;
      }

      if (targetRow.completed) targetRow.completedText = input.value;
      else targetRow.text = input.value;
      fitTaskInputFontSize(input, 18, 6.5);

      const addedCount = ensureEnoughRows(curList);
      saveState();

      if (addedCount > 0) {
        appendMissingRowsToDOM(curList);
        applySinglePagePrintMetricsToActiveSheet();
      }
      renderListTabs();
      renderStatsAndRowCount();
    });

    input.addEventListener('blur', () => {
      textEditPreSnapshot = null;
      textEditCommitted = false;
      tr.classList.remove('suppress-row-overlay','editing-completed');
      if (viewFor().taskOnly && !hasTaskContent(row)) {
        draftId = '';
        updateTaskVisibility();
      }
      if (row.completed) input.value = '';
    });

    input.addEventListener('keydown', (e) => {
      if (document.getElementById('accountDialog').open) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        input.blur();
        return;
      }
      if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        moveRowByOffset(row.id, -1);
      } else if (e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        moveRowByOffset(row.id, 1);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        toggleRowCompleted(row.id);
      } else if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        toggleRowCompleted(row.id);
      } else if (e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        addSubtaskUnderRow(row.id);
      } else if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        openNotesModal(row.id);
      } else if (e.altKey && e.key === '1') {
        e.preventDefault();
        setRowHighlight(row.id, 'green');
      } else if (e.altKey && e.key === '2') {
        e.preventDefault();
        setRowHighlight(row.id, 'yellow');
      } else if (e.altKey && e.key === '3') {
        e.preventDefault();
        setRowHighlight(row.id, 'orange');
      } else if (e.altKey && e.key === '0') {
        e.preventDefault();
        setRowHighlight(row.id, '');
      } else if (e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleRowHabit(row.id);
      } else if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        toggleRowPin(row.id);
      } else if (e.altKey && (e.key.toLowerCase() === 'd' || e.key === '>')) {
        e.preventDefault();
        openDateModal(row.id);
      } else if (e.altKey && e.key === 'Backspace') {
        e.preventDefault();
        deleteOrClearRow(row.id);
      } else if (e.key === 'Enter' || (!e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        const curList = getActiveList();
        if (curList && rowIndex >= curList.rows.length - 1) {
          curList.rows.push(createBlankRow());
          saveState();
          appendMissingRowsToDOM(curList);
          renderStatsAndRowCount();
          applySinglePagePrintMetricsToActiveSheet();
        }
        let nextTr = tr.nextElementSibling;
        while (nextTr && !nextTr.offsetHeight) {
          nextTr = nextTr.nextElementSibling;
        }
        if (!nextTr && viewFor().taskOnly && hasTaskContent(row)) { openTaskDraft(); return; }
        if (nextTr) {
          const nextInp = nextTr.querySelector('.task-input');
          if (nextInp) nextInp.focus();
        }
      } else if (!e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        let prevTr = tr.previousElementSibling;
        while (prevTr && !prevTr.offsetHeight) {
          prevTr = prevTr.previousElementSibling;
        }
        if (prevTr) {
          const prevInp = prevTr.querySelector('.task-input');
          if (prevInp) prevInp.focus();
        }
      }
    });

    // Status Badges (Notes 📝, Habit ↻, Pin 📌 & Deferred Date >)
    const badgesWrap = document.createElement('div');
    badgesWrap.className = 'task-badges';

    if (row.notes && row.notes.trim() !== '') {
      const notesBadge = document.createElement('span');
      notesBadge.className = 'badge-notes';
      notesBadge.title = `Notes: ${row.notes.slice(0, 120)}${
        row.notes.length > 120 ? '...' : ''
      } (Click to view/edit)`;
      notesBadge.innerHTML = '📝 <span class="no-print">Notes</span>';
      notesBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        openNotesModal(row.id);
      });
      badgesWrap.appendChild(notesBadge);
    }

    if (row.habit) {
      const habitBadge = document.createElement('span');
      habitBadge.className = 'badge-habit';
      habitBadge.title = 'Daily Habit (appears every day & auto-pinned — click to unmark)';
      habitBadge.innerHTML = '↻ <span class="no-print">Habit</span>';
      habitBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleRowHabit(row.id);
      });
      badgesWrap.appendChild(habitBadge);
    }

    if (row.pinned) {
      const pinBadge = document.createElement('span');
      pinBadge.className = 'badge-pin';
      pinBadge.title = 'Pinned week-to-week (Click to unpin)';
      pinBadge.innerHTML = '📌 <span class="no-print">Pinned</span>';
      pinBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleRowPin(row.id);
      });
      badgesWrap.appendChild(pinBadge);
    }

    if (row.deferredDate) {
      const defBadge = document.createElement('span');
      defBadge.className = 'badge-deferred';
      const formattedDate = formatShortDate(row.deferredDate);
      defBadge.title = row.deferredNote
        ? `Deferred (>): ${formattedDate} — ${row.deferredNote} (Click to edit)`
        : `Deferred (>): ${formattedDate} (Click to edit)`;
      defBadge.textContent = `> ${formattedDate}`;
      defBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        openDateModal(row.id);
      });
      badgesWrap.appendChild(defBadge);
    } else if (row.days && row.days.includes('>')) {
      const promptBadge = document.createElement('span');
      promptBadge.className = 'badge-deferred no-print';
      promptBadge.title = 'Specify target date or "Unknown" & fill ">" across days';
      promptBadge.textContent = '> Set Date...';
      promptBadge.addEventListener('click', (e) => {
        e.stopPropagation();
        openDateModal(row.id);
      });
      badgesWrap.appendChild(promptBadge);
    }

    const blackoutBar = document.createElement('div');
    blackoutBar.className = 'task-blackout-bar';

    lineArea.appendChild(input);
    lineArea.appendChild(badgesWrap);
    lineArea.appendChild(blackoutBar);

    // 4. Streamlined Row Overlay Menu: Colors Dropdown & Actions Dropdown
    const actions = document.createElement('div');
    actions.className = 'row-actions no-print';
    const shouldFlipUp = list && rowIndex >= list.rows.length - 7;

    // Dropdown 1: Colors (Green, Yellow, Orange, Clear)
    const colorDropdown = document.createElement('div');
    colorDropdown.className = 'row-dropdown color-dropdown';

    const colorBtn = document.createElement('button');
    colorBtn.type = 'button';
    colorBtn.className = 'row-dropdown-btn color-dropdown-btn';
    colorBtn.title = 'Highlight task color (Green, Yellow, Orange)';
    colorBtn.setAttribute('aria-label', 'Color highlight menu');
    colorBtn.innerHTML = `
      <span class="color-indicator-dot ${
        row.highlight ? 'dot-' + escapeHtml(row.highlight) : ''
      }"></span>
      <span>Color ▾</span>
    `;

    const colorMenu = document.createElement('div');
    colorMenu.className = `row-dropdown-menu ${shouldFlipUp ? 'flip-up' : ''}`;
    colorMenu.setAttribute('role', 'menu');

    [
      { key: 'green', label: 'Green Highlight', hex: '#4ade80', kbd: 'Alt+1' },
      { key: 'yellow', label: 'Yellow Highlight', hex: '#facc15', kbd: 'Alt+2' },
      { key: 'orange', label: 'Orange Highlight', hex: '#fb923c', kbd: 'Alt+3' },
      { key: '', label: 'None (Clear)', hex: '#ffffff', kbd: 'Alt+0' }
    ].forEach((c) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `row-dropdown-item swatch-${c.key || 'clear'} ${
        row.highlight === c.key ? 'active' : ''
      }`;
      item.setAttribute('role', 'menuitem');
      item.innerHTML = `
        <span class="item-left">
          <span class="color-indicator-dot" style="background:${c.hex}"></span>
          <span>${escapeHtml(c.label)}</span>
        </span>
        <kbd>${c.kbd}</kbd>
      `;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllRowDropdowns();
        setRowHighlight(row.id, c.key);
      });
      item.dataset.digit = c.key ? String(colorMenu.children.length + 1) : '0';
      item.querySelector('kbd').textContent = item.dataset.digit;
      colorMenu.appendChild(item);
    });

    colorBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = colorDropdown.classList.contains('open');
      closeAllRowDropdowns();
      if (!wasOpen) {
        colorDropdown.classList.add('open');
        tr.classList.add('has-open-dropdown');
      }
    });

    colorDropdown.appendChild(colorBtn);
    colorDropdown.appendChild(colorMenu);
    actions.appendChild(colorDropdown);

    // Dropdown 2: Actions (Add Subtask, Notes, Habit, Pin, Future Date, Future Unknown, Complete, Delete)
    const actDropdown = document.createElement('div');
    actDropdown.className = 'row-dropdown actions-dropdown';

    const actBtn = document.createElement('button');
    actBtn.type = 'button';
    actBtn.className = 'row-dropdown-btn actions-dropdown-btn';
    actBtn.title = 'Task Actions (Subtask, Notes, Habit, Pin, Future Date, Delete)';
    actBtn.setAttribute('aria-label', 'Task actions menu');
    actBtn.innerHTML = `<span>Actions ▾</span>`;

    const actMenu = document.createElement('div');
    actMenu.className = `row-dropdown-menu ${shouldFlipUp ? 'flip-up' : ''}`;
    actMenu.setAttribute('role', 'menu');

    const actionDefinitions = [
      {
        cls: 'action-add-subtask',
        icon: '↳',
        label: 'Add Subtask',
        kbd: 'Alt+S',
        active: false,
        handler: () => addSubtaskUnderRow(row.id)
      },
      ...(row.isSubtask
        ? [
            {
              cls: 'action-unindent-subtask',
              icon: '↰',
              label: 'Make Main Task',
              kbd: '',
              active: false,
              handler: () => convertSubtaskToMainTask(row.id)
            }
          ]
        : []),
      {
        cls: 'action-notes',
        icon: '📝',
        label: row.notes && row.notes.trim() ? 'Edit Notes...' : 'Add Notes...',
        kbd: 'Alt+M',
        active: Boolean(row.notes && row.notes.trim()),
        handler: () => openNotesModal(row.id)
      },
      {
        cls: 'action-habit habit-btn',
        icon: '↻',
        label: row.habit ? 'Unmark Daily Habit' : 'Mark as Daily Habit',
        kbd: 'Alt+B',
        active: Boolean(row.habit),
        handler: () => toggleRowHabit(row.id)
      },
      {
        cls: 'action-pin pin-btn',
        icon: '📌',
        label: row.pinned ? 'Unpin Task' : 'Pin Week-to-Week',
        kbd: 'Alt+P',
        active: Boolean(row.pinned),
        handler: () => toggleRowPin(row.id)
      },
      {
        cls: 'action-future-date date-btn',
        icon: '>',
        label: 'Future Date / Unknown...',
        kbd: 'Alt+D',
        active: Boolean(row.deferredDate && row.deferredDate !== 'unknown'),
        handler: () => openDateModal(row.id)
      },
      {
        cls: 'action-future-unknown unknown-date-btn',
        icon: '>',
        label: 'Future: Unknown Date',
        kbd: '',
        active: String(row.deferredDate).toLowerCase() === 'unknown',
        handler: () => setRowDeferredUnknown(row.id)
      },
      {
        cls: 'action-complete',
        icon: '✓',
        label: row.completed ? 'Uncomplete (Restore)' : 'Complete (Black Out)',
        kbd: 'Alt+C',
        active: Boolean(row.completed),
        handler: () => toggleRowCompleted(row.id)
      },
      {
        cls: 'action-delete delete-btn item-danger',
        icon: '✕',
        label: 'Delete / Clear Row',
        kbd: 'Alt+⌫',
        active: false,
        handler: () => deleteOrClearRow(row.id)
      }
    ];

    const shortcuts = state.overlayActions || [];
    const dragType = 'application/x-planner-action';
    function setShortcut(key, pinned) {
      if (shortcuts.includes(key) === pinned) return;
      pushUndoSnapshot(pinned ? 'Pin overlay shortcut' : 'Remove overlay shortcut');
      state.overlayActions = pinned ? [...shortcuts, key] : shortcuts.filter(id => id !== key);
      saveState();
      renderTableRows();
      showToast(pinned ? 'Shortcut added to row overlays' : 'Shortcut removed', true);
    }
    function acceptsShortcut(event) {
      return !event.target.closest('.row-dropdown-menu') && event.dataTransfer.types.includes(dragType);
    }
    actions.addEventListener('dragover', event => {
      if (!acceptsShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'copy';
    });
    actions.addEventListener('drop', event => {
      if (!acceptsShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const key = event.dataTransfer.getData(dragType);
      if (actionDefinitions.some(act => act.cls.split(' ')[0] === key)) setShortcut(key, true);
    });
    const hint = document.createElement('small');
    hint.className = 'shortcut-hint';
    hint.textContent = 'Drag an action onto the row toolbar, or tap ☆ to pin.';
    actMenu.appendChild(hint);
    actionDefinitions.forEach((act, i) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `row-dropdown-item ${act.cls} ${act.active ? 'active' : ''}`;
      item.setAttribute('role', 'menuitem');
      item.innerHTML = `
        <span class="item-left">
          <span class="item-icon">${act.icon}</span>
          <span>${escapeHtml(act.label)}</span>
        </span>
        ${act.kbd ? `<kbd>${act.kbd}</kbd>` : ''}
      `;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllRowDropdowns();
        act.handler();
      });
      item.dataset.digit = String(i);
      let digit = item.querySelector('kbd');
      if (!digit) { digit = document.createElement('kbd'); item.appendChild(digit); }
      digit.textContent = String(i);
      const key = act.cls.split(' ')[0];
      item.draggable = true;
      item.addEventListener('dragstart', event => {
        event.stopPropagation();
        event.dataTransfer.setData(dragType, key);
        event.dataTransfer.effectAllowed = 'copy';
        actions.classList.add('shortcut-target');
      });
      item.addEventListener('dragend', event => {
        event.stopPropagation();
        actions.classList.remove('shortcut-target');
      });

      const pinned = shortcuts.includes(key);
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'shortcut-pin';
      toggle.textContent = pinned ? '★' : '☆';
      toggle.title = (pinned ? 'Remove shortcut: ' : 'Pin shortcut: ') + act.label;
      toggle.setAttribute('aria-label', toggle.title);
      toggle.setAttribute('aria-pressed', String(pinned));
      toggle.onclick = event => {
        event.stopPropagation();
        setShortcut(key, !pinned);
      };
      const entry = document.createElement('div');
      entry.className = 'shortcut-entry';
      entry.append(item, toggle);
      actMenu.appendChild(entry);
      if (pinned) {
        const shortcut = document.createElement('button');
        shortcut.type = 'button';
        shortcut.className = 'row-dropdown-btn overlay-shortcut';
        shortcut.textContent = key === 'action-future-unknown' ? '?' : act.icon;
        shortcut.title = act.label;
        shortcut.setAttribute('aria-label', act.label);
        shortcut.onclick = event => {
          event.stopPropagation();
          closeAllRowDropdowns();
          act.handler();
        };
        actions.appendChild(shortcut);
      }
    });

    actBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = actDropdown.classList.contains('open');
      closeAllRowDropdowns();
      if (!wasOpen) {
        actDropdown.classList.add('open');
        tr.classList.add('has-open-dropdown');
      }
    });

    actDropdown.appendChild(actBtn);
    actDropdown.appendChild(actMenu);
    actions.insertBefore(actDropdown, actions.querySelector(".overlay-shortcut"));
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'row-dropdown-btn edit-task';
    edit.title = 'Edit task text';
    edit.setAttribute('aria-label', edit.title);
    edit.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4"/></svg>';
    edit.onclick = () => {
      closeAllRowDropdowns();
      if (row.completed) {
        tr.classList.add('editing-completed');
        input.value = row.completedText || '';
      }
      input.focus();
      input.setSelectionRange(input.value.length,input.value.length);
    };
    actions.appendChild(edit);

    inner.appendChild(lineArea);
    inner.appendChild(actions);
    tdTask.appendChild(inner);
    tr.appendChild(tdTask);

    return tr;
  }

  function viewFor(list = getActiveList()) {
    if (list?.sharedRoom) return list.roomView || {taskOnly:false,spacing:'comfortable'};
    return {taskOnly:!!state.taskOnly,spacing:state.plannerStyle || 'comfortable'};
  }
  function canSetView(list = getActiveList()) {
    return !list?.sharedRoom || window.dominoSocial?.owns(list.sharedRoom) === true;
  }
  function setView(changes) {
    const list = getActiveList();
    if (!canSetView(list)) return;
    if (list.sharedRoom) list.roomView = {...viewFor(list), ...changes};
    else {
      if ('taskOnly' in changes) state.taskOnly=changes.taskOnly;
      if ('spacing' in changes) state.plannerStyle=changes.spacing;
    }
    draftId = '';
    saveState();
    renderAll();
  }
  function reflectView() {
    const view=viewFor(), canEdit=canSetView();
    document.getElementById('taskOnly').checked=view.taskOnly;
    document.getElementById('spacing').value=view.spacing;
    document.getElementById('taskOnly').disabled=document.getElementById('spacing').disabled=!canEdit;
    document.getElementById('viewOwnerNote').hidden=canEdit;
    for(const b of document.querySelectorAll('[data-list-view]')){
      b.disabled=!canEdit;
      b.title=canEdit?'Choose list layout':'The owner controls this shared layout';
      b.setAttribute('aria-pressed',String((b.dataset.listView==='tasks')===view.taskOnly));
    }
  }
  let draftId = '';
  const hasTaskContent = row => isRowOccupied(row) || Boolean(row.highlight || row.deferredNote || row.completedText);
  function updateTaskVisibility() {
    const list = getActiveList();
    if (!list) return;
    const empty = list.rows.every(row => !hasTaskContent(row));
    const visibleDraft = list.rows.some(row => row.id === draftId) ? draftId : empty ? list.rows[0]?.id : '';
    const models = new Map(list.rows.map(row => [row.id,row]));
    for (const tr of document.querySelectorAll('#todoTableBody .task-row')) {
      const row = models.get(tr.dataset.rowId);
      tr.classList.toggle('spare-row', viewFor(list).taskOnly && row && !hasTaskContent(row) && row.id !== visibleDraft);
    }
    document.body.classList.toggle('task-only', viewFor(list).taskOnly);
    document.getElementById('addRowBtn').textContent = viewFor(list).taskOnly ? '+ Add task' : '+ Add 1 Line';
  }
  function openTaskDraft() {
    const list = getActiveList();
    const last = list.rows.reduce((idx,row,i) => hasTaskContent(row) ? i : idx,-1);
    ensureEnoughRows(list);
    const row = list.sharedRoom ? createBlankRow() : list.rows[last + 1];
    if (list.sharedRoom) list.rows.splice(last + 1, 0, row);
    draftId = row.id;
    activeFilter = 'all';
    document.getElementById('filterSelect').value = 'all';
    renderTableRows();
    document.querySelector(`tr[data-row-id="${CSS.escape(draftId)}"] .task-input`)?.focus();
  }
  function renderTableRows() {
    const tbody = document.getElementById('todoTableBody');
    if (!tbody) return;
    const list = getActiveList();
    if (!list) return;

    ensureEnoughRows(list);
    tbody.innerHTML = '';

    list.rows.forEach((row, idx) => {
      if (!doesRowMatchFilter(row)) return;
      const tr = createRowElement(row, idx);
      tbody.appendChild(tr);
    });

    updateTaskVisibility();
    fitAllTaskInputFontSizes();
  }

  function appendMissingRowsToDOM(list) {
    if (activeFilter !== 'all') {
      renderTableRows();
      return;
    }
    const tbody = document.getElementById('todoTableBody');
    if (!tbody) return;
    const existingCount = tbody.children.length;
    for (let i = existingCount; i < list.rows.length; i++) {
      const tr = createRowElement(list.rows[i], i);
      tbody.appendChild(tr);
    }
    updateTaskVisibility();
    fitAllTaskInputFontSizes();
  }

  function renderStatsAndRowCount() {
    const list = getActiveList();
    if (!list) return;

    const activeTasks = list.rows.filter((r) => !r.completed && r.text.trim() !== '').length;
    const subtaskCount = list.rows.filter((r) => r.isSubtask && isRowOccupied(r)).length;
    const completedTasks = list.rows.filter((r) => r.completed).length;
    const habitTasks = list.rows.filter((r) => r.habit).length;
    const pinnedTasks = list.rows.filter((r) => r.pinned).length;
    const deferredTasks = list.rows.filter(
      (r) => Boolean(r.deferredDate) || r.days.includes('>')
    ).length;
    const notesCount = list.rows.filter((r) => r.notes && r.notes.trim() !== '').length;
    const checkedDaysCount = (list.checkedDays || []).filter(Boolean).length;
    const greenCount = list.rows.filter((r) => r.highlight === 'green').length;
    const yellowCount = list.rows.filter((r) => r.highlight === 'yellow').length;
    const orangeCount = list.rows.filter((r) => r.highlight === 'orange').length;

    const total=activeTasks+completedTasks;
    document.getElementById('listProgressText').textContent=completedTasks+' of '+total+' complete';
    const progress=document.getElementById('listProgress');progress.max=total||1;progress.value=completedTasks;
    const statsBar = document.getElementById('statsBar');
    if (statsBar) {
      statsBar.innerHTML = `
        <span class="stat-pill"><strong>${activeTasks}</strong> Active</span>
        <span class="stat-pill">↳ <strong>${subtaskCount}</strong> Subtasks</span>
        <span class="stat-pill"><strong>${completedTasks}</strong> Completed</span>
        <span class="stat-pill"><strong>${checkedDaysCount}/7</strong> Days Checked</span>
        <span class="stat-pill">↻ <strong>${habitTasks}</strong> Habits</span>
        <span class="stat-pill">📌 <strong>${pinnedTasks}</strong> Pinned</span>
        <span class="stat-pill">&gt; <strong>${deferredTasks}</strong> Deferred</span>
        <span class="stat-pill">📝 <strong>${notesCount}</strong> Notes</span>
        <span class="stat-pill"><span class="stat-swatch" style="background:#4ade80"></span> ${greenCount}</span>
        <span class="stat-pill"><span class="stat-swatch" style="background:#facc15"></span> ${yellowCount}</span>
        <span class="stat-pill"><span class="stat-swatch" style="background:#fb923c"></span> ${orangeCount}</span>
      `;
    }

    const rowCountInfo = document.getElementById('rowCountInfo');
    if (rowCountInfo) {
      rowCountInfo.textContent = `${list.rows.length} lines (Minimum ${DEFAULT_ROW_COUNT} — Auto-adds more as you fill rows & scales to fit 1 page on print)`;
    }

    const historyBadge = document.getElementById('historyCountBadge');
    if (historyBadge) {
      historyBadge.textContent = String(state.history.length);
    }
  }

  function renderHistoryDrawer() {
    const container = document.getElementById('historyListContainer');
    if (!container) return;

    const searchQuery = (document.getElementById('historySearchInput')?.value || '')
      .trim()
      .toLowerCase();
    const typeFilter = document.getElementById('historyTypeFilter')?.value || 'all';
    const scopeFilter = document.getElementById('historyScopeFilter')?.value || 'current';
    const activeList = getActiveList();

    const filtered = state.history.filter((item) => {
      if (scopeFilter === 'current' && activeList && item.listId !== activeList.id) {
        return false;
      }
      if (typeFilter !== 'all' && item.type !== typeFilter) {
        return false;
      }
      if (searchQuery && !(item.text || '').toLowerCase().includes(searchQuery)) {
        return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="history-empty">
          <p><strong>No history items found.</strong></p>
          <p style="margin-top:4px;">When you complete (black out), delete, defer (&gt;), or reset tasks, they appear here so you can bring them back into your list anytime.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = '';
    filtered.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'history-card';

      const typeLabelMap = {
        completed: 'Completed & Blacked Out',
        deleted: 'Deleted',
        deferred: 'Deferred (>)',
        reset: 'List Reset Archive'
      };

      const hlChip = item.highlight
        ? `<span class="stat-pill"><span class="stat-swatch" style="background:${
            item.highlight === 'green'
              ? '#4ade80'
              : item.highlight === 'yellow'
              ? '#facc15'
              : '#fb923c'
          }"></span> ${escapeHtml(item.highlight)}</span>`
        : '';

      const habitChip = item.habit ? `<span>↻ Habit</span>` : '';
      const pinChip = item.pinned ? `<span>📌 Pinned</span>` : '';
      const notesChip = item.notes ? `<span>📝 Notes</span>` : '';
      const defChip = item.deferredDate
        ? `<span>&gt; ${escapeHtml(formatShortDate(item.deferredDate))}</span>`
        : '';

      card.innerHTML = `
        <div class="history-card-top">
          <span class="history-type-badge history-type-${escapeHtml(item.type)}">${
        typeLabelMap[item.type] || escapeHtml(item.type)
      }</span>
          <span class="history-time">${escapeHtml(formatRelativeOrTime(item.timestamp))}</span>
        </div>
        <div class="history-task-text">${item.isSubtask ? '↳ ' : ''}${escapeHtml(
        item.text
      )}</div>
        <div class="history-meta">
          <span>📋 ${escapeHtml(item.listName || 'List')}</span>
          ${hlChip}
          ${habitChip}
          ${pinChip}
          ${notesChip}
          ${defChip}
        </div>
        <div class="history-actions">
          <button type="button" class="btn btn-sm btn-primary restore-history-btn">
            ↩ Bring Back to List
          </button>
          <button type="button" class="btn btn-sm btn-ghost-danger remove-history-btn" title="Remove from history log">
            ✕
          </button>
        </div>
      `;

      card.querySelector('.restore-history-btn').addEventListener('click', () => {
        restoreTaskFromHistory(item.id);
      });

      card.querySelector('.remove-history-btn').addEventListener('click', () => {
        pushUndoSnapshot('Remove history entry');
        state.history = state.history.filter((h) => h.id !== item.id);
        saveState();
        renderHistoryDrawer();
        renderStatsAndRowCount();
      });

      container.appendChild(card);
    });
  }

  // =========================================================================
  // DAY CELL RIGHT-CLICK POPOVER
  // =========================================================================
  function openDayPopover(rowId, dayIndex, clientX, clientY) {
    popoverTarget = { rowId, dayIndex };
    const pop = document.getElementById('daySymbolPopover');
    if (!pop) return;
    pop.hidden = false;

    const maxX = window.innerWidth - pop.offsetWidth - 6;
    const maxY = window.innerHeight - pop.offsetHeight - 6;
    pop.style.left = `${Math.max(4, Math.min(clientX, maxX))}px`;
    pop.style.top = `${Math.max(4, Math.min(clientY, maxY))}px`;
    pop.querySelector("button").focus({preventScroll:true});
  }

  function hideDayPopover() {
    const pop = document.getElementById('daySymbolPopover');
    if (pop) pop.hidden = true;
    popoverTarget = null;
  }

  // =========================================================================
  // SINGLE-PAGE PRINTING (No Top Header / Bottom Footer, Subtasks Always Expanded, Always 1 Page)
  // =========================================================================
  function computePrintVariablesForRowCount(rowCount, titleText = 'TO DO LIST') {
    const n = Math.max(DEFAULT_ROW_COUNT, Number(rowCount) || DEFAULT_ROW_COUNT);
    const totalTableRows = n + 2;
    const rawRowH = Math.floor(775 / totalTableRows);
    const rowH = Math.max(9, Math.min(28, rawRowH));
    const headerRowH = Math.max(13, Math.min(26, rowH));
    const cellFont = Math.max(8, Math.min(14.5, +(rowH * 0.54).toFixed(1)));

    let baseTitleSize = n > 40 ? 42 : n > 30 ? 48 : 54;
    const titleLen = (titleText || 'TO DO LIST').length;
    if (titleLen > 14) {
      baseTitleSize = Math.max(20, Math.min(baseTitleSize, Math.floor(baseTitleSize * (14 / titleLen))));
    }

    return {
      '--print-row-height': `${rowH}px`,
      '--print-header-row-height': `${headerRowH}px`,
      '--print-cell-font-size': `${cellFont}px`,
      '--print-title-size': `${baseTitleSize}px`
    };
  }

  function applySinglePagePrintMetricsToActiveSheet() {
    const list = getActiveList();
    const sheet = document.getElementById('activePlannerSheet');
    if (!list || !sheet) return;
    const vars = computePrintVariablesForRowCount(list.rows.length, list.name);
    Object.entries(vars).forEach(([k, v]) => {
      sheet.style.setProperty(k, v);
    });
  }

  function openPrintModal() {
    document.getElementById('printModalBackdrop').hidden = false;
  }

  function buildPrintableSheetHTML(list) {
    const populated = viewFor(list).taskOnly ? list.rows.filter(hasTaskContent) : list.rows;
    const rows = populated.length ? populated : list.rows.slice(0, 1);
    const vars = computePrintVariablesForRowCount(rows.length, list.name);
    const basePrintFontPx = parseFloat(vars['--print-cell-font-size']) || 14.5;
    const inlineVars = Object.entries(vars)
      .map(([k, v]) => `${k}:${v}`)
      .join(';');

    const dayHeadersHtml = [0, 1, 2, 3, 4, 5, 6]
      .map((i) => {
        const letter = (list.dayLetters && list.dayLetters[i]) || DEFAULT_DAY_LETTERS[i];
        const isBlack = Boolean(list.checkedDays && list.checkedDays[i]);
        return `<th class="day-header ${isBlack ? 'day-col-blackout' : ''}">${escapeHtml(
          letter
        )}</th>`;
      })
      .join('');

    const dayDatesHtml = [0, 1, 2, 3, 4, 5, 6]
      .map((i) => {
        const val = (list.dayDates && list.dayDates[i]) || '';
        const isBlack = Boolean(list.checkedDays && list.checkedDays[i]);
        return `<th class="day-subcell ${
          isBlack ? 'day-col-blackout' : ''
        }"><span class="day-date-input">${escapeHtml(val)}</span></th>`;
      })
      .join('');

    // Note: In print view, ALL subtasks are rendered expanded (never .subtask-collapsed-hidden)!
    const rowsHtml = rows
      .map((row) => {
        const hlClass = row.highlight ? `highlight-${escapeHtml(row.highlight)}` : '';
        const compClass = row.completed ? 'row-completed' : '';
        const subClass = row.isSubtask ? 'subtask-row' : '';
        const dayCellsHtml = [0, 1, 2, 3, 4, 5, 6]
          .map((d) => {
            const sym = displayedDayMark(row, list, d);
            const isBlack = Boolean(list.checkedDays && list.checkedDays[d]);
            return `<td class="day-cell ${
              isBlack ? 'day-col-blackout' : ''
            }" data-symbol="${escapeHtml(sym)}">${escapeHtml(sym)}</td>`;
          })
          .join('');

        const notesBadgeHtml =
          row.notes && row.notes.trim() ? `<span class="badge-notes">📝</span>` : '';
        const habitBadgeHtml = row.habit ? `<span class="badge-habit">↻</span>` : '';
        const pinBadgeHtml = row.pinned ? `<span class="badge-pin">📌</span>` : '';
        const defBadgeHtml = row.deferredDate
          ? `<span class="badge-deferred">&gt; ${escapeHtml(
              formatShortDate(row.deferredDate)
            )}</span>`
          : '';
        const subMarkerHtml = row.isSubtask
          ? `<span class="subtask-indent-marker">↳</span>`
          : '';

        const txt = row.completed ? '' : row.text || '';
        let inlineInputFontStyle = '';
        if (txt.length > 52) {
          const scaledPrintPx = Math.max(
            6.5,
            Math.min(basePrintFontPx, +(basePrintFontPx * (50 / txt.length)).toFixed(1))
          );
          inlineInputFontStyle = `style="font-size:${scaledPrintPx}px"`;
        }

        return `
          <tr class="task-row ${subClass} ${hlClass} ${compClass}">
            ${dayCellsHtml}
            <td class="task-cell">
              <div class="task-cell-inner">
                ${subMarkerHtml}
                <span class="task-checkbox-btn ${
                  row.completed ? 'checked' : ''
                }">${row.completed ? '✓' : ''}</span>
                <div class="task-line-area">
                  <span class="task-input" ${inlineInputFontStyle}>${escapeHtml(txt)}</span>
                  <div class="task-badges">${notesBadgeHtml}${habitBadgeHtml}${pinBadgeHtml}${defBadgeHtml}</div>
                  <div class="task-blackout-bar"></div>
                </div>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    return `
      <article class="planner-sheet" style="${inlineVars}">
        <div class="sheet-header">
          <div class="sheet-title-box">
            <h2 class="sheet-main-title" style="font-size:${vars['--print-title-size']}">${escapeHtml(
      list.name || 'TO DO LIST'
    )}</h2>
          </div>
          <div class="sheet-week-field">
            <span class="week-label">WEEK:</span>
            <span class="week-input">${escapeHtml(list.weekLabel || '')}</span>
          </div>
        </div>
        <div class="table-container">
          <table class="todo-grid">
            <colgroup>
              <col class="col-day" /><col class="col-day" /><col class="col-day" />
              <col class="col-day" /><col class="col-day" /><col class="col-day" /><col class="col-day" />
              <col class="col-task" />
            </colgroup>
            <thead>
              <tr class="grid-header-row-1">
                ${dayHeadersHtml}
                <th rowspan="2" class="task-column-header">TO-DOs / APPOINTMENTS / EVENTS / HABITS / ROUTINES</th>
              </tr>
              <tr class="grid-header-row-2">${dayDatesHtml}</tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <footer class="sheet-footer">
          <div class="keys-label">KEYS:</div>
          <div class="keys-grid">
            <div class="key-item"><span class="key-symbol">•</span><span class="key-text">TO ACTION</span></div>
            <div class="key-item"><span class="key-symbol">&gt;</span><span class="key-text">MOVE TO NEXT DAY / WEEK</span></div>
            <div class="key-item"><span class="key-symbol">X</span><span class="key-text">COMPLETED</span></div>
            <div class="key-item"><span class="key-symbol">—</span><span class="key-text">NO NEED TO ACTION ANYMORE</span></div>
          </div>
        </footer>
      </article>
    `;
  }

  let printScope = 'current';

  function preparePrint() {
    const lists = printScope === 'all' ? state.lists : [getActiveList()];
    document.getElementById('printAllListsContainer').innerHTML = lists.map(buildPrintableSheetHTML).join('');
  }

  function clearPrint() {
    printScope = 'current';
    document.getElementById('printAllListsContainer').replaceChildren();
  }

  function executePrint() {
    printScope = document.querySelector('input[name="printScope"]:checked')?.value || 'current';
    closeModal('printModalBackdrop');
    preparePrint();
    window.print();
  }

  // =========================================================================
  // JSON EXPORT / IMPORT BACKUP
  // =========================================================================
  function exportBackupJSON() {
    const dataStr = JSON.stringify(state, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `todo-planner-backup-${toLocalISODate(new Date())}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Exported all lists & history as JSON', false);
  }

  function importBackupJSON(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target.result));
        if (!Array.isArray(parsed?.lists) || !parsed.lists.length ||
            !parsed.lists.every(list => list && Array.isArray(list.rows) &&
              list.rows.every(row => row && typeof row === 'object' && !Array.isArray(row) &&
                (row.text == null || typeof row.text === 'string')))) {
          showToast('Choose a planner JSON backup created with Export. Current lists were kept.', false);
          return;
        }
        parsed.lists.forEach(normalizeListSchema);
        const savedList = parsed.lists.find(list => list.id === parsed.activeListId);
        const populated = parsed.lists.find(list => list.rows.some(isRowOccupied));
        const selected = savedList?.rows.some(isRowOccupied) ? savedList : populated || savedList || parsed.lists[0];
        const count = parsed.lists.reduce((sum, list) => sum + list.rows.filter(isRowOccupied).length, 0);
        pushUndoSnapshot('Import JSON backup');
        state = {
          activeListId: selected.id,
          topMenuCollapsed: Boolean(parsed.topMenuCollapsed),
          onboarding: ['completed', 'skipped'].includes(parsed.onboarding) ? parsed.onboarding : 'new',
          domino: parsed.domino || {},
          taskOnly: parsed.taskOnly === true,
          plannerStyle: ['compact', 'comfortable'].includes(parsed.plannerStyle) ? parsed.plannerStyle : 'comfortable',
          overlayActions: Array.isArray(parsed.overlayActions) ? parsed.overlayActions : [],
          lists: parsed.lists,
          history: Array.isArray(parsed.history) ? parsed.history : []
        };
        activeFilter = 'all';
        document.getElementById('filterSelect').value = 'all';
        saveState();
        renderAll();
        restoreGuide();
        showToast(`Imported ${count} task(s) across ${state.lists.length} list(s)`, true);
      } catch (err) {
        showToast('Failed to parse JSON backup file.', false);
      }
    };
    reader.onerror = () => showToast('Could not read this file. Try a copy saved on your device.', false);
    reader.readAsText(file);
  }

  // =========================================================================
  // MODALS, TOASTS & UTILITIES
  // =========================================================================
  function closeModal(backdropId) {
    const el = document.getElementById(backdropId);
    if (el) el.hidden = true;
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => {
      m.hidden = true;
    });
    hideDayPopover();
    closeAllRowDropdowns();
  }

  function showToast(message, allowUndo = true) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    while (container.children.length >= 2) {
      container.firstElementChild.remove();
    }

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>${escapeHtml(message)}</span>`;

    if (allowUndo && undoStack.length > 0) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'toast-undo-btn';
      undoBtn.textContent = 'Undo';
      undoBtn.addEventListener('click', () => {
        toast.remove();
        performUndo();
      });
      toast.appendChild(undoBtn);
    }

    let startX;
    toast.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest('button')) return;
      startX = event.clientX;
      toast.setPointerCapture(event.pointerId);
    };
    toast.onpointermove = event => {
      if (startX != null) toast.style.translate = (event.clientX - startX) + 'px 0';
    };
    toast.onpointerup = event => {
      if (startX != null && Math.abs(event.clientX - startX) >= 48) toast.remove();
      startX = null;
      toast.style.translate = '';
    };
    toast.onpointercancel = () => { startX = null; toast.style.translate = ''; };
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentElement) toast.remove();
    }, 4200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // =========================================================================
  // EVENT LISTENERS & INITIALIZATION
  // =========================================================================
  function bindEvents() {
    document.getElementById('undoBtn')?.addEventListener('click', performUndo);
    document.getElementById('redoBtn')?.addEventListener('click', performRedo);

    // Collapse / Expand Top Menu buttons
    document.getElementById('collapseTopMenuBtn')?.addEventListener('click', toggleTopMenuCollapsed);
    document.getElementById('expandTopMenuBtn')?.addEventListener('click', toggleTopMenuCollapsed);

    // Clicking the main sheet title ("TO DO LIST" / custom list name) opens Rename List modal
    const sheetMainTitle = document.getElementById('sheetMainTitle');
    sheetMainTitle?.addEventListener('click', () => openListModal('rename'));
    sheetMainTitle?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openListModal('rename');
      }
    });

    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('afterprint', clearPrint);

    window.addEventListener('resize', () => {
      fitSheetTitleFontSize();
      fitAllTaskInputFontSizes();
    });

    if (document.fonts) {
      if (document.fonts.ready) {
        document.fonts.ready.then(() => {
          fitSheetTitleFontSize();
          fitAllTaskInputFontSizes();
        });
      }
      if (document.fonts.addEventListener) {
        document.fonts.addEventListener('loadingdone', () => {
          fitSheetTitleFontSize();
          fitAllTaskInputFontSizes();
        });
      }
    }

    // Clickable Day Headers (Row 1 of thead: M T W T F S S) -> Check off day & black out column
    document.querySelectorAll('#dayLettersHeaderRow .day-header').forEach((th) => {
      const colIdx = parseInt(th.dataset.dayCol, 10);
      th.addEventListener('click', () => {
        toggleDayColumnChecked(colIdx);
      });
      th.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          toggleDayColumnChecked(colIdx);
        }
      });
    });

    // Stamp selector buttons
    document.querySelectorAll('.btn-stamp').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeStamp = btn.dataset.stamp ?? 'choose';
        document.querySelectorAll('.btn-stamp').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        document.querySelectorAll('.key-item').forEach((k) => {
          k.classList.toggle('active-key', k.dataset.keySymbol === activeStamp);
        });
      });
    });

    document.querySelectorAll('.key-item').forEach((item) => {
      item.addEventListener('click', () => {
        const sym = item.dataset.keySymbol;
        activeStamp = activeStamp === sym ? 'choose' : sym;
        document.querySelectorAll('.btn-stamp').forEach((b) => {
          b.classList.toggle('active', b.dataset.stamp === activeStamp);
        });
        document.querySelectorAll('.key-item').forEach((k) => {
          k.classList.toggle('active-key', k.dataset.keySymbol === activeStamp);
        });
      });
    });

    document.getElementById('filterSelect')?.addEventListener('change', (e) => {
      activeFilter = e.target.value;
      renderTableRows();
    });

    // History drawer toggle
    const historyDrawer = document.getElementById('historyDrawer');
    document.getElementById('historyToggleBtn')?.addEventListener('click', () => {
      const isOpen = historyDrawer.classList.toggle('open');
      historyDrawer.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    });
    document.getElementById('closeHistoryBtn')?.addEventListener('click', () => {
      historyDrawer.classList.remove('open');
      historyDrawer.setAttribute('aria-hidden', 'true');
    });

    document.getElementById('historySearchInput')?.addEventListener('input', renderHistoryDrawer);
    document.getElementById('historyTypeFilter')?.addEventListener('change', renderHistoryDrawer);
    document.getElementById('historyScopeFilter')?.addEventListener('change', renderHistoryDrawer);
    document.getElementById('clearHistoryBtn')?.addEventListener('click', () => {
      if (state.history.length === 0) return;
      pushUndoSnapshot('Clear History Log');
      state.history = [];
      saveState();
      renderHistoryDrawer();
      renderStatsAndRowCount();
      showToast('History log cleared', true);
    });

    // Print & Reset & Shortcuts buttons
    document.getElementById('printListBtn')?.addEventListener('click', openPrintModal);
    document.getElementById('confirmPrintBtn')?.addEventListener('click', executePrint);

    document.getElementById('resetListBtn')?.addEventListener('click', openResetModal);
    document.getElementById('confirmResetBtn')?.addEventListener('click', confirmResetList);

    document.getElementById('shortcutsBtn')?.addEventListener('click', () => {
      document.getElementById('shortcutsModalBackdrop').hidden = false;
    });

    // Multiple lists buttons
    document.getElementById('newListBtn')?.addEventListener('click', () => openListModal('create'));
    document.getElementById('renameListBtn')?.addEventListener('click', () => openListModal('rename'));
    document.getElementById('duplicateListBtn')?.addEventListener('click', duplicateActiveList);
    document.getElementById('deleteListBtn')?.addEventListener('click', deleteActiveList);
    document.getElementById('saveListModalBtn')?.addEventListener('click', saveListFromModal);

    document.querySelectorAll('#listColorPicker .color-dot-option').forEach((btn) => {
      btn.addEventListener('click', () => updateColorPickerSelection(btn.dataset.color));
    });

    // Export / Import JSON
    document.getElementById('exportDataBtn')?.addEventListener('click', exportBackupJSON);
    const importInput = document.getElementById('importFileInput');
    document.getElementById('importDataBtn')?.addEventListener('click', () => importInput?.click());
    importInput?.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importBackupJSON(file);
      importInput.value = '';
    });

    // Week input field & Arbitrary 7-Day Range controls
    const weekInput = document.getElementById('weekInput');
    weekInput?.addEventListener('focus', () => {
      textEditPreSnapshot = deepClone(state);
      textEditCommitted = false;
    });
    weekInput?.addEventListener('input', () => {
      const list = getActiveList();
      if (!list) return;
      if (!textEditCommitted && textEditPreSnapshot) {
        pushUndoSnapshot('Edit WEEK header', textEditPreSnapshot);
        textEditCommitted = true;
      }
      list.weekLabel = weekInput.value;
      saveState();
    });

    const weekMode = document.getElementById('weekMode');
    const specificWeek = document.getElementById('specificWeek');
    const calendar = document.getElementById('calendarStart');
    weekMode.onchange = () => {
      const mode = weekMode.value;
      if (!guide.hidden && guideIndex === 2) {
        practicedWeek = mode === 'specific';
        readyForNext();
        return;
      }
      specificWeek.hidden = mode !== 'specific';
      if (mode === 'specific') {
        calendar.value = getActiveList().weekStartDate || toLocalISODate(new Date());
        calendar.focus();
        try { calendar.showPicker?.(); } catch { /* Native date input is also keyboard editable. */ }
      } else if (mode) {
        weekMode.value = '';
        applySevenDayRangeFromStartDate(mode === 'today' ? new Date() : getMondayOfCurrentWeek());
      }
    };
    specificWeek.onsubmit = event => {
      event.preventDefault();
      const date = parseLocalISODate(calendar.value);
      if (date) {
        specificWeek.hidden = true;
        weekMode.value = '';
        applySevenDayRangeFromStartDate(date);
      }
    };

    const shelf = document.getElementById('toolShelf');
    const groups = [
      ['Lists', ['newListBtn','renameListBtn','duplicateListBtn','deleteListBtn']],
      ['Marks & filters', ['.stamp-selector-group','.filter-group']],
      ['History & backup', ['undoBtn','redoBtn','historyToggleBtn','exportDataBtn','importDataBtn','importFileInput']],
      ['Sheet', ['printListBtn','shortcutsBtn','collapseTopMenuBtn','resetListBtn']]
    ];
    for (const [name, controls] of groups) {
      const section = document.createElement('details');
      section.name = 'planner-tool-group';
      const heading = document.createElement('summary');
      heading.textContent = name;
      const items = document.createElement('div');
      for (const key of controls) items.append(key.startsWith('.') ? document.querySelector(key) : document.getElementById(key));
      section.append(heading, items);
      document.getElementById('shelfGroups').append(section);
    }
    const mobileTools = document.getElementById('mobileTools');
    mobileTools.addEventListener('click', () => {
      const open = document.getElementById('appToolbar').classList.toggle('tools-open');
      mobileTools.setAttribute('aria-expanded', String(open));
      shelf.hidden = !open;
      document.body.classList.toggle('shelf-open',open);
    });

    document.getElementById('shelfTabs').append(document.getElementById('listsTabContainer'));
    for (const [source,target] of Object.entries({shelfNew:'newListBtn',navMessages:'communityBtn',navProfile:'accountBtn',shelfSettings:'preferencesBtn'})) {
      document.getElementById(source).onclick = () => document.getElementById(target).click();
    }
    document.getElementById('navPlanner').onclick = () => {
      document.getElementById('socialDialog').close();
      if(matchMedia('(max-width:900px)').matches) mobileTools.click();
      document.getElementById('sheetMainTitle').focus();
    };
    if(matchMedia('(min-width:901px)').matches)mobileTools.click();
    // Manual Row Management Buttons
    document.getElementById('addRowBtn')?.addEventListener('click', () => {
      const list = getActiveList();
      if (!list) return;
      if (viewFor().taskOnly) { openTaskDraft(); return; }
      pushUndoSnapshot('Add blank row');
      list.rows.push(createBlankRow());
      saveState();
      renderAll();
    });

    document.getElementById('addFiveRowsBtn')?.addEventListener('click', () => {
      const list = getActiveList();
      if (!list) return;
      pushUndoSnapshot('Add 5 blank rows');
      for (let i = 0; i < 5; i++) list.rows.push(createBlankRow());
      saveState();
      renderAll();
    });

    document.getElementById('trimRowsBtn')?.addEventListener('click', () => {
      const list = getActiveList();
      if (!list) return;
      pushUndoSnapshot('Trim extra blank rows');
      while (
        list.rows.length > DEFAULT_ROW_COUNT &&
        !isRowOccupied(list.rows[list.rows.length - 1]) &&
        !isRowOccupied(list.rows[list.rows.length - 2]) &&
        !isRowOccupied(list.rows[list.rows.length - 3])
      ) {
        list.rows.pop();
      }
      saveState();
      renderAll();
    });

    // Date Modal: "Date is Unknown" checkbox, quick chip, and date chips
    const unknownCheckbox = document.getElementById('unknownDateCheckbox');
    const deferredDateInput = document.getElementById('deferredDateInput');

    unknownCheckbox?.addEventListener('change', () => {
      if (deferredDateInput) {
        deferredDateInput.disabled = unknownCheckbox.checked;
      }
    });

    document.getElementById('chipUnknownDateBtn')?.addEventListener('click', () => {
      if (unknownCheckbox) unknownCheckbox.checked = true;
      if (deferredDateInput) deferredDateInput.disabled = true;
    });

    document.querySelectorAll('#dateModalBackdrop .chip-btn[data-quick-days]').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (unknownCheckbox) unknownCheckbox.checked = false;
        if (deferredDateInput) {
          deferredDateInput.disabled = false;
          const days = parseInt(chip.dataset.quickDays, 10);
          const dt = addDaysToDate(new Date(), days);
          deferredDateInput.value = toLocalISODate(dt);
        }
      });
    });

    document.getElementById('saveDeferredDateBtn')?.addEventListener('click', saveDeferredDateFromModal);
    document.getElementById('clearDeferredDateBtn')?.addEventListener('click', clearDeferredDateFromModal);

    // Task Notes Modal buttons
    document.getElementById('saveTaskNotesBtn')?.addEventListener('click', saveTaskNotesFromModal);
    document.getElementById('clearTaskNotesBtn')?.addEventListener('click', clearTaskNotesFromModal);

    document.getElementById('daySymbolPopover').addEventListener('keydown', event => {
      const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
      const index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length].focus();
      }
      if (event.key === 'Escape' && popoverTarget) {
        event.stopPropagation();
        const {rowId,dayIndex} = popoverTarget;
        hideDayPopover();
        document.querySelector(`tr[data-row-id="${CSS.escape(rowId)}"] .day-cell[data-day-index="${dayIndex}"]`)?.focus();
      }
    });
    // Select a day mark
    document.querySelectorAll('#daySymbolPopover .popover-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!popoverTarget) return;
        const sym = btn.dataset.symbol ?? '';
        const { rowId, dayIndex } = popoverTarget;
        hideDayPopover();
        handleDayCellAction(rowId, dayIndex, sym);
        document.querySelector(`tr[data-row-id="${CSS.escape(rowId)}"] .day-cell[data-day-index="${dayIndex}"]`)?.focus({preventScroll:true});
        if (sym === '>') {
          openDateModal(rowId, dayIndex);
        }
      });
    });

    // Close modals via close buttons or backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.hidden = true;
      });
    });

    // Close popover & row dropdowns on outside click
    document.addEventListener('click', (e) => {
      const pop = document.getElementById('daySymbolPopover');
      if (pop && !pop.hidden && !pop.contains(e.target)) {
        hideDayPopover();
      }
      if (!e.target.closest('.row-dropdown')) {
        closeAllRowDropdowns();
      }
    });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', (e) => {
      if (document.getElementById('accountDialog').open) return;
      if (e.key === 'Escape') {
        closeAllModals();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        performUndo();
        return;
      }

      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        e.preventDefault();
        performRedo();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        openPrintModal();
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        toggleTopMenuCollapsed();
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        document.getElementById('historyToggleBtn')?.click();
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openListModal('create');
        return;
      }

      const tag = document.activeElement?.tagName;
      if (e.key === '?' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        document.getElementById('shortcutsModalBackdrop').hidden = false;
      }
    });
  }

  loadState();
  bindEvents();
  const guide = document.getElementById('guide');
  const prefs = document.getElementById('preferencesDialog');
  const practice = document.getElementById('practiceArea');
  document.getElementById('sheetHeader').after(practice);
  const spot = document.getElementById('spotlight');
  const hand = document.getElementById('ghostHand');
  const toolsButton = document.getElementById('mobileTools');
  let practicedWeek = false;
  const steps = [
    ['#preferencesBtn','Choose your layout','Simple task list shows only your tasks. Daily routines and project planning use the weekly sheet. Change your layout anytime in Settings → Planner.'],
    ['#mobileTools','Open Planner Tools','Follow the ghost pointer and open Planner Tools. This is where you manage lists, marks, backups and printing.'],
    ['#weekMode','Choose a week on the sheet','Open Choose week and select Specific week. This practice selection leaves your dates in place. Outside the tour, pick a start date on the calendar and press Apply.'],
    ['#practiceName','Write a practice task','Type a task in the highlighted practice row. This example disappears when the tour ends.'],
    ['#practiceMark','Mark the practice task','Follow the pointer to the day menu and choose X Completed. Your own tasks use the same day marks.']
  ];
  let toolsWereOpen;
  function readyForNext() {
    const done = [true, toolsButton.getAttribute('aria-expanded') === 'true', practicedWeek,
      !!document.getElementById('practiceName').value.trim(), document.getElementById('practiceMark').value === 'X'];
    document.getElementById('guideNext').disabled = !done[guideIndex];
    hand.classList.toggle('demonstrating', guideIndex > 0 && !done[guideIndex]);
  }
  toolsButton.addEventListener('click', () => { if (!guide.hidden) readyForNext(); });
  practice.addEventListener('input',readyForNext);
  let guideIndex = 0;
  let guideTarget;
  function positionGuide() {
    if (guide.hidden || !guideTarget) return;
    const box = guideTarget.getBoundingClientRect();
    const pad = 5;
    Object.assign(spot.style,{left:(box.left-pad)+'px',top:(box.top-pad)+'px',width:(box.width+2*pad)+'px',height:(box.height+2*pad)+'px'});
    hand.style.left = Math.min(innerWidth-36, box.left + box.width * .68)+'px';
    hand.style.top = (box.bottom-6)+'px';
    const below = box.bottom + 16;
    const y = below + guide.offsetHeight < innerHeight ? below : Math.max(8, box.top - guide.offsetHeight - 10);
    guide.style.top = Math.min(y, Math.max(8, innerHeight - guide.offsetHeight - 8)) + 'px';
    guide.style.left = Math.max(8, Math.min(box.left, innerWidth - guide.offsetWidth - 8)) + 'px';
  }
  function clearGuideTarget() {
    guideTarget?.classList.remove('guide-target');
    guideTarget?.closest('tr')?.classList.remove('guide-row');
    guideTarget = null;
  }
  function guideStep(index) {
    clearGuideTarget();
    if (guide.hidden) {
      toolsWereOpen = !document.getElementById('toolShelf').hidden;
      document.getElementById('practiceName').value = '';
      document.getElementById('practiceMark').value = '';
      document.body.classList.add('tour-running');
    }
    document.getElementById('weekMode').value = '';
    document.getElementById('specificWeek').hidden = true;
    guideIndex = index;
    practice.hidden = index < 3;
    if (index === 1 && !document.getElementById('toolShelf').hidden) toolsButton.click();
    if (index === 2) {
      if (!document.getElementById('toolShelf').hidden) toolsButton.click();
      practicedWeek = false;
    }
    spot.hidden = false;
    hand.hidden = index === 0;
    const [selector, title, description] = steps[index];
    guideTarget = document.querySelector(selector);
    if (!guideTarget?.getClientRects().length) guideTarget = document.querySelector('#activePlannerSheet');
    guide.hidden = false;
    guideTarget.classList.add('guide-target');
    guideTarget.closest('tr')?.classList.add('guide-row');
    document.getElementById('guideTitle').textContent = title;
    document.getElementById('guideText').textContent = description;
    document.getElementById('guideStep').textContent = 'Planner tour · ' + (index + 1) + ' of ' + steps.length;
    document.getElementById('guideChoice').hidden = index !== 0;
    document.getElementById('guideBack').disabled = !index;
    document.getElementById('guideNext').textContent = index === steps.length - 1 ? 'Finish' : 'Next';
    guideTarget.scrollIntoView({block:'center', behavior:'instant'});
    readyForNext();
    positionGuide();
  }
  function closeGuide() {
    clearGuideTarget();
    const running = !guide.hidden;
    guide.hidden = practice.hidden = spot.hidden = hand.hidden = true;
    document.body.classList.remove('tour-running');
    if (running) {
      if (toolsWereOpen === document.getElementById('toolShelf').hidden) toolsButton.click();
      document.getElementById('weekMode').value = '';
    }
  }
  function endGuide(result) {
    closeGuide();
    state.onboarding = result;
    saveState();
  }
  document.getElementById('guideNext').onclick = () => {
    if (!guideIndex) {
      const profile = document.getElementById('guideProfile').value;
      if (profile) {
        state.taskOnly = profile === 'simple';
        state.plannerStyle = profile === 'projects' ? 'compact' : 'comfortable';
        const presets = {simple:[], habits:['action-habit','action-pin'], projects:['action-add-subtask','action-notes','action-future-date']};
        state.overlayActions = presets[profile];
        saveState();
        renderAll();
      }
    }
    if (guideIndex === steps.length - 1) endGuide('completed');
    else guideStep(guideIndex + 1);
  };
  document.getElementById('guideSkip').onclick = () => endGuide('skipped');
  document.getElementById('guideBack').onclick = () => guideStep(guideIndex - 1);
  window.addEventListener('resize',positionGuide);
  window.addEventListener('scroll',positionGuide,{passive:true});
  document.getElementById('preferencesBtn').onclick = () => {
    closeGuide();
    reflectView();
    prefs.showModal();
  };
  document.getElementById('taskOnly').onchange = event => setView({taskOnly:event.target.checked});
  document.getElementById('spacing').onchange = event => setView({spacing:event.target.value});
  document.getElementById('closePrefs').onclick = () => prefs.close();
  document.getElementById('replayTour').onclick = () => {
    prefs.close();
    document.getElementById('guideProfile').value = '';
    guideStep(0);
  };
  function restoreGuide() {
    closeGuide();
    if (!state.onboarding || state.onboarding === 'new') guideStep(0);
  }

  window.addEventListener('planner-account-update', () => {
    undoStack = [];
    redoStack = [];
    textEditPreSnapshot = null;
    closeAllModals();
    loadState();
    renderAll();
    restoreGuide();
  });
  window.dominoPlanner = {
    view:viewFor, setView, reflectView, settings() { return state.domino ||= {}; }, save:saveState, list:getActiveList, lists:()=>state.lists,
    applyList(room, incoming, activate=false) {
      let list = state.lists.find(l=>l.sharedRoom===room);
      const focused=document.activeElement?.closest('.task-input');
      const keepDraft=draftId;
      const rowId=focused?.closest('tr')?.dataset.rowId, pos=focused?.selectionStart;
      if (!list) { list=createNewListObject(incoming.name); state.lists.push(list); }
      const localId=list.id;
      undoStack=[];redoStack=[];
      Object.assign(list,structuredClone(incoming),{id:localId,sharedRoom:room});
      normalizeListSchema(list);
      if(activate)state.activeListId=localId;
      if (focused) focused.blur();
      draftId=keepDraft;
      saveState(); renderAll();
      if(rowId && !activate) {
        const field=document.querySelector(`tr[data-row-id="${CSS.escape(rowId)}"] .task-input`);
        if(field){field.focus({preventScroll:true});field.setSelectionRange(pos,pos);}
      }
    }
  };
  document.addEventListener('keydown',event=>{
    if(event.ctrlKey||event.altKey||event.metaKey||!/^\d$/.test(event.key))return;
    const menu=document.querySelector('.row-dropdown.open');
    const item=menu?.querySelector(`[data-digit="${event.key}"]`);
    if(item){event.preventDefault();event.stopImmediatePropagation();item.click();}
    const pop=document.getElementById('daySymbolPopover');
    if(!pop.hidden && +event.key<5){event.preventDefault();event.stopImmediatePropagation();pop.querySelectorAll('button')[(+event.key+4)%5].click();}
  },true);
  // Initialize application
  renderAll();
  restoreGuide();
})();

if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Offline mode unavailable', error));
}
