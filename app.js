// Application logic, state management, localStorage persistence, and SVG chart rendering

(function () {
  'use strict';

  const GEMINI_KEY_STORAGE = 'jan2027_gemini_api_key_v1';
  const GEMINI_MODEL_STORAGE = 'jan2027_gemini_model_v1';
  const GEMINI_SEARCH_STORAGE = 'jan2027_gemini_search_v1';
  const DEFAULT_GEMINI_MODELS = [
    { id: 'gemini-3.5-flash', label: 'gemini-3.5-flash (Recommended)' },
    { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Faster)' },
    { id: 'gemini-flash-latest', label: 'gemini-flash-latest (Auto-Latest)' },
  ];
  const DEPRECATED_MODEL_MAP = {
    'gemini-2.5-flash': 'gemini-3.5-flash',
    'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
  };

  // --- State ---
  let state = loadState();
  let activeTab = 'today';
  let activeTodayPanel = 'checkin'; // 'checkin' | 'breakfast' | 'lunch' | 'dinner' | 'snacks'
  let toastTimeout = null;
  let isLookingUpGemini = false;
  let availableGeminiModels = [...DEFAULT_GEMINI_MODELS];
  let chartRange = 'all'; // '30' | '60' | 'all'
  const initInfo = formatDateInfo(state.selectedDate);
  let calendarViewYear = initInfo.year;
  let calendarViewMonth = initInfo.monthIndex;

  function getGeminiApiKey() {
    try {
      return (localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
    } catch {
      return '';
    }
  }

  function setGeminiApiKey(key) {
    try {
      const cleaned = key.trim();
      if (cleaned) {
        localStorage.setItem(GEMINI_KEY_STORAGE, cleaned);
      } else {
        localStorage.removeItem(GEMINI_KEY_STORAGE);
      }
    } catch {
      showToast('Could not save API key to localStorage');
    }
  }

  function getGeminiModel() {
    try {
      const saved = (localStorage.getItem(GEMINI_MODEL_STORAGE) || '').trim();
      if (!saved) return DEFAULT_GEMINI_MODELS[0].id;
      if (DEPRECATED_MODEL_MAP[saved]) {
        const migrated = DEPRECATED_MODEL_MAP[saved];
        localStorage.setItem(GEMINI_MODEL_STORAGE, migrated);
        return migrated;
      }
      return saved;
    } catch {
      return DEFAULT_GEMINI_MODELS[0].id;
    }
  }

  function setGeminiModel(model) {
    try {
      const cleaned = String(model || '').trim();
      if (cleaned) {
        localStorage.setItem(GEMINI_MODEL_STORAGE, cleaned);
      }
    } catch {
      // ignore
    }
  }

  function isGeminiSearchEnabled() {
    try {
      return localStorage.getItem(GEMINI_SEARCH_STORAGE) === 'true';
    } catch {
      return false;
    }
  }

  function setGeminiSearchEnabled(enabled) {
    try {
      localStorage.setItem(GEMINI_SEARCH_STORAGE, enabled ? 'true' : 'false');
    } catch {
      // ignore
    }
  }

  function renderGeminiModelSelect() {
    const select = $('geminiModelSelect');
    const current = getGeminiModel();
    const list = [...availableGeminiModels];
    if (current && !list.some((m) => m.id === current)) {
      list.unshift({ id: current, label: current });
    }
    select.innerHTML = list
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
      .join('');
    select.value = current;
  }

  async function fetchAvailableGeminiModels(apiKey) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data && data.error && data.error.message ? data.error.message : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    const rawModels = Array.isArray(data.models) ? data.models : [];
    const usable = rawModels
      .filter((m) => {
        const id = (m.name || '').replace(/^models\//, '');
        const methods = m.supportedGenerationMethods || [];
        return id.startsWith('gemini-') && id.includes('flash') && methods.includes('generateContent');
      })
      .map((m) => {
        const id = (m.name || '').replace(/^models\//, '');
        return { id, label: m.displayName ? `${id} (${m.displayName})` : id };
      });

    if (usable.length > 0) {
      // Put newer version numbers first, preferring non-lite flash models
      usable.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
      availableGeminiModels = usable;
      return usable;
    }
    return availableGeminiModels;
  }

  function getDefaultSelectedDate() {
    const today = getTodayDateKey();
    return today < USER_GOALS.planStartDate ? USER_GOALS.planStartDate : today;
  }

  function createDefaultState() {
    return {
      version: 4,
      selectedDate: getDefaultSelectedDate(),
      goalWeight: USER_GOALS.targetWeight, // default 190.0 lbs
      days: {}, // keyed by 'YYYY-MM-DD'
      savedExtras: [], // [{ id, name, kcal, protein }]
      customBreakfasts: [], // [{ id, name, kcal, protein, details }]
      customLunches: [], // [{ id, name, kcal, protein, details }]
      customDinners: [], // [{ id, name, kcal, protein, plating }]
    };
  }

  function getGoalWeight() {
    const val = Number(state && state.goalWeight);
    return !Number.isNaN(val) && val >= 100 && val < USER_GOALS.startWeight ? Math.round(val * 10) / 10 : USER_GOALS.targetWeight;
  }

  function getMilestonesForGoal(goalWeight) {
    if (goalWeight === 190) return [210, 205, 200, 195, 190];
    if (goalWeight === 200) return [210, 207, 204, 202, 200];
    const start = USER_GOALS.startWeight;
    const span = start - goalWeight;
    const steps = [0.15, 0.35, 0.55, 0.78, 1.0].map((frac) => Math.round(start - span * frac));
    steps[steps.length - 1] = Math.round(goalWeight * 10) / 10;
    return [...new Set(steps)];
  }

  function getSortedDayKeys() {
    return Object.keys(state.days || {})
      .filter((k) => isValidDateKey(k))
      .sort();
  }

  function syncCalendarMonthToSelected() {
    const info = formatDateInfo(state.selectedDate);
    calendarViewYear = info.year;
    calendarViewMonth = info.monthIndex;
  }

  function normalizeCustomMeals(rawList, prefix) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    return rawList
      .filter((item) => item && typeof item.name === 'string' && item.name.trim())
      .map((item) => ({
        id: String(item.id || `${prefix}_${Math.random().toString(36).slice(2, 8)}`),
        name: item.name.trim().slice(0, 80),
        kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
        protein: Math.max(0, Math.round((Number(item.protein) || 0) * 10) / 10),
        details: typeof item.details === 'string' ? item.details.trim().slice(0, 160) : '',
      }))
      .filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
  }

  function getAllBreakfasts(customBreakfastsList) {
    const customs = Array.isArray(customBreakfastsList) ? customBreakfastsList : state.customBreakfasts || [];
    return [...BREAKFAST_OPTIONS, ...customs];
  }

  function normalizeSavedExtras(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    return rawList
      .filter((item) => item && typeof item.name === 'string' && item.name.trim())
      .map((item) => ({
        id: String(item.id || `extra_${Math.random().toString(36).slice(2, 8)}`),
        name: item.name.trim().slice(0, 80),
        kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
        protein: Math.max(0, Math.round((Number(item.protein) || 0) * 10) / 10),
      }))
      .filter((item) => {
        const key = item.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  function normalizeCustomDinners(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    return rawList
      .filter((item) => item && typeof item.name === 'string' && item.name.trim())
      .map((item) => ({
        id: String(item.id || `custom_dinner_${Math.random().toString(36).slice(2, 8)}`),
        name: item.name.trim().slice(0, 80),
        kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
        protein: Math.max(0, Math.round((Number(item.protein) || 0) * 10) / 10),
        plating: typeof item.plating === 'string' ? item.plating.trim().slice(0, 160) : '',
      }))
      .filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
  }

  function getAllDinners(customDinnersList) {
    const customs = Array.isArray(customDinnersList) ? customDinnersList : state.customDinners || [];
    return [...DINNER_ROTATION, ...customs];
  }

  function normalizeDayLog(raw, customDinnersList, customBreakfastsList, customLunchesList) {
    const base = createEmptyDayLog();
    if (!raw || typeof raw !== 'object') return base;

    const validBreakfasts = getAllBreakfasts(customBreakfastsList || []);
    const validLunches = Array.isArray(customLunchesList) ? customLunchesList : [];
    const validDinners = getAllDinners(customDinnersList || []);
    const rawCustomLunchId = raw.lunch && raw.lunch.customLunchId;
    const validCustomLunchId = validLunches.some((l) => l.id === rawCustomLunchId) ? rawCustomLunchId : null;
    const isTurkey = Boolean(raw.lunch && raw.lunch.turkeySandwich) && !validCustomLunchId;

    const merged = {
      breakfast: validBreakfasts.some((b) => b.id === raw.breakfast) ? raw.breakfast : null,
      postWorkout: {
        fairlife: Boolean(raw.postWorkout && raw.postWorkout.fairlife),
        yogurt: Boolean(raw.postWorkout && raw.postWorkout.yogurt),
      },
      lunch: {
        turkeySandwich: isTurkey,
        mayo: isTurkey && ['none', 'light', 'regular'].includes(raw.lunch && raw.lunch.mayo) ? raw.lunch.mayo : 'none',
        cheese: isTurkey && ['none', 'light', 'regular'].includes(raw.lunch && raw.lunch.cheese) ? raw.lunch.cheese : 'none',
        customLunchId: validCustomLunchId,
      },
      drinks: {
        coffeeCups: Math.max(0, Math.min(DRINKS_CONFIG.coffee.maxCups, parseInt(raw.drinks && raw.drinks.coffeeCups, 10) || 0)),
        biosteel: Boolean(raw.drinks && raw.drinks.biosteel),
        waterLiters: Math.max(0, Math.min(10, Math.round((Number(raw.drinks && raw.drinks.waterLiters) || 0) * 10) / 10)),
      },
      snacks: {
        almonds: Boolean(raw.snacks && raw.snacks.almonds),
        popcorn: Boolean(raw.snacks && raw.snacks.popcorn),
      },
      dinnerId: validDinners.some((d) => d.id === raw.dinnerId) ? raw.dinnerId : null,
      backups: {
        extra_fairlife: Boolean(raw.backups && raw.backups.extra_fairlife),
        whey_isolate: Boolean(raw.backups && raw.backups.whey_isolate),
      },
      customItems: Array.isArray(raw.customItems)
        ? raw.customItems
            .filter((item) => item && typeof item.name === 'string')
            .map((item) => ({
              id: String(item.id || Math.random().toString(36).slice(2)),
              savedId: item.savedId ? String(item.savedId) : null,
              name: item.name.slice(0, 80),
              kcal: Math.max(0, Number(item.kcal) || 0),
              protein: Math.max(0, Number(item.protein) || 0),
            }))
        : [],
      activity: {
        morningWalk: Boolean(raw.activity && raw.activity.morningWalk),
        walk3km: Boolean(raw.activity && raw.activity.walk3km),
        walkKm: Math.max(0, Math.round((Number(raw.activity && raw.activity.walkKm) || 0) * 10) / 10),
        workout30m: Boolean(raw.activity && raw.activity.workout30m),
      },
      weight: typeof raw.weight === 'number' && !Number.isNaN(raw.weight) ? Math.round(raw.weight * 10) / 10 : null,
      tags: Array.isArray(raw.tags)
        ? raw.tags.filter((t) => CONTEXT_TAGS.some((ct) => ct.id === t))
        : [],
      notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 140) : '',
    };

    return merged;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(APP_STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return createDefaultState();

      const next = createDefaultState();
      if (isValidDateKey(parsed.selectedDate)) {
        next.selectedDate = parsed.selectedDate;
      } else if (Number.isInteger(parsed.selectedDay) && parsed.selectedDay >= 1 && parsed.selectedDay <= 31) {
        // Migrate legacy Jan-only selection to today if no data was logged on Jan 1, else keep date
        const legacyKey = getJanDateKey(parsed.selectedDay);
        next.selectedDate = parsed.days && parsed.days[legacyKey] ? legacyKey : getDefaultSelectedDate();
      }
      if (typeof parsed.goalWeight === 'number' && parsed.goalWeight >= 100 && parsed.goalWeight < USER_GOALS.startWeight) {
        next.goalWeight = Math.round(parsed.goalWeight * 10) / 10;
      }
      next.savedExtras = normalizeSavedExtras(parsed.savedExtras);
      next.customBreakfasts = normalizeCustomMeals(parsed.customBreakfasts, 'custom_bf');
      next.customLunches = normalizeCustomMeals(parsed.customLunches, 'custom_lunch');
      next.customDinners = normalizeCustomDinners(parsed.customDinners);
      if (parsed.days && typeof parsed.days === 'object') {
        Object.keys(parsed.days).forEach((key) => {
          if (isValidDateKey(key) && parsed.days[key]) {
            next.days[key] = normalizeDayLog(parsed.days[key], next.customDinners, next.customBreakfasts, next.customLunches);
          }
        });
      }
      return next;
    } catch {
      return createDefaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(APP_STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast('Could not save to localStorage (storage full?)');
    }
  }

  function getDayLog(dateKey) {
    if (!state.days[dateKey]) {
      state.days[dateKey] = createEmptyDayLog();
    }
    return state.days[dateKey];
  }

  function hasAnyData(dayLog) {
    if (!dayLog) return false;
    return Boolean(
      dayLog.breakfast ||
        dayLog.postWorkout.fairlife ||
        dayLog.postWorkout.yogurt ||
        dayLog.lunch.turkeySandwich ||
        dayLog.lunch.customLunchId ||
        dayLog.drinks.coffeeCups > 0 ||
        dayLog.drinks.biosteel ||
        dayLog.drinks.waterLiters > 0 ||
        dayLog.snacks.almonds ||
        dayLog.snacks.popcorn ||
        dayLog.dinnerId ||
        dayLog.backups.extra_fairlife ||
        dayLog.backups.whey_isolate ||
        dayLog.customItems.length > 0 ||
        dayLog.activity.morningWalk ||
        dayLog.activity.walk3km ||
        dayLog.activity.walkKm > 0 ||
        dayLog.activity.workout30m ||
        dayLog.weight !== null ||
        (dayLog.tags && dayLog.tags.length > 0) ||
        Boolean(dayLog.notes && dayLog.notes.trim())
    );
  }

  function hasMealsLogged(dayLog) {
    if (!dayLog) return false;
    return calculateDayTotals(dayLog).kcal > 0;
  }

  // --- Calculations ---
  function calculateDayTotals(dayLog) {
    let breakfastKcal = 0,
      breakfastPro = 0,
      carbs = 0,
      fat = 0;

    if (dayLog.breakfast) {
      const bf = getAllBreakfasts().find((b) => b.id === dayLog.breakfast);
      if (bf) {
        breakfastKcal = bf.kcal;
        breakfastPro = bf.protein;
        carbs += bf.carbs || 0;
        fat += bf.fat || 0;
      }
    }

    let postKcal = 0,
      postPro = 0;
    POST_WORKOUT_ITEMS.forEach((item) => {
      if (dayLog.postWorkout[item.id]) {
        postKcal += item.kcal;
        postPro += item.protein;
        carbs += item.carbs || 0;
        fat += item.fat || 0;
      }
    });

    let lunchKcal = 0,
      lunchPro = 0;
    if (dayLog.lunch.turkeySandwich) {
      lunchKcal += LUNCH_BASE.kcal;
      lunchPro += LUNCH_BASE.protein;
      const mayo = LUNCH_ADDONS.mayo.find((m) => m.id === dayLog.lunch.mayo);
      const cheese = LUNCH_ADDONS.cheese.find((c) => c.id === dayLog.lunch.cheese);
      if (mayo) {
        lunchKcal += mayo.kcal;
        lunchPro += mayo.protein;
      }
      if (cheese) {
        lunchKcal += cheese.kcal;
        lunchPro += cheese.protein;
      }
    } else if (dayLog.lunch.customLunchId) {
      const customLunch = (state.customLunches || []).find((l) => l.id === dayLog.lunch.customLunchId);
      if (customLunch) {
        lunchKcal += customLunch.kcal;
        lunchPro += customLunch.protein;
      }
    }

    let drinksSnacksKcal = dayLog.drinks.coffeeCups * DRINKS_CONFIG.coffee.kcalPerCup;
    let drinksSnacksPro = 0;
    if (dayLog.drinks.biosteel) {
      drinksSnacksKcal += DRINKS_CONFIG.biosteel.kcal;
    }
    SNACK_ITEMS.forEach((snack) => {
      if (dayLog.snacks[snack.id]) {
        drinksSnacksKcal += snack.kcal;
        drinksSnacksPro += snack.protein;
      }
    });

    let dinnerKcal = 0,
      dinnerPro = 0;
    if (dayLog.dinnerId) {
      const dinner = getAllDinners().find((d) => d.id === dayLog.dinnerId);
      if (dinner) {
        dinnerKcal = dinner.kcal;
        dinnerPro = dinner.protein;
      }
    }

    let backupsKcal = 0,
      backupsPro = 0;
    TACTICAL_BACKUPS.forEach((b) => {
      if (dayLog.backups[b.id]) {
        backupsKcal += b.kcal;
        backupsPro += b.protein;
      }
    });
    dayLog.customItems.forEach((item) => {
      backupsKcal += item.kcal;
      backupsPro += item.protein;
    });

    const kcal = Math.round(breakfastKcal + postKcal + lunchKcal + drinksSnacksKcal + dinnerKcal + backupsKcal);
    const protein = Math.round((breakfastPro + postPro + lunchPro + drinksSnacksPro + dinnerPro + backupsPro) * 10) / 10;

    return {
      kcal,
      protein,
      carbs: Math.round(carbs),
      fat: Math.round(fat * 10) / 10,
      sections: {
        breakfast: { kcal: breakfastKcal, protein: breakfastPro },
        postWorkout: { kcal: postKcal, protein: postPro },
        lunch: { kcal: lunchKcal, protein: lunchPro },
        drinksSnacks: { kcal: drinksSnacksKcal, protein: drinksSnacksPro },
        dinner: { kcal: dinnerKcal, protein: dinnerPro },
        backups: { kcal: backupsKcal, protein: backupsPro },
      },
    };
  }

  function getWeeklyWorkoutCount(dateKey) {
    // Calendar week (Sun–Sat containing dateKey)
    const info = formatDateInfo(dateKey);
    const weekStartKey = addDaysToKey(dateKey, -info.dayOfWeek);
    let count = 0;
    for (let offset = 0; offset < 7; offset++) {
      const log = state.days[addDaysToKey(weekStartKey, offset)];
      if (log && log.activity.workout30m) count++;
    }
    return count;
  }

  function getTargetWeightForDate(dateKey) {
    // Steady pace from planStartDate (212.0 lbs) at 2.0 lbs/week down to goalWeight
    const daysElapsed = Math.max(0, diffDaysBetweenKeys(USER_GOALS.planStartDate, dateKey));
    const goal = getGoalWeight();
    const raw = USER_GOALS.startWeight - (USER_GOALS.targetWeeklyLoss / 7) * daysElapsed;
    return Math.round(Math.max(goal, raw) * 10) / 10;
  }

  function getLatestWeightEntry() {
    const keys = getSortedDayKeys();
    for (let i = keys.length - 1; i >= 0; i--) {
      const log = state.days[keys[i]];
      if (log && log.weight !== null) {
        return { dateKey: keys[i], weight: log.weight };
      }
    }
    return null;
  }

  function getDayPillars(dayLog, precomputedTotals) {
    if (!dayLog) {
      return { cal: false, protein: false, walk: false, weight: false, count: 0, isWin: false };
    }
    const totals = precomputedTotals || calculateDayTotals(dayLog);
    const cal = totals.kcal > 0 && totals.kcal <= USER_GOALS.wiggleRoomMax;
    const protein = totals.protein >= USER_GOALS.proteinMin;
    const walk = Boolean(dayLog.activity.walk3km || dayLog.activity.walkKm >= USER_GOALS.walkMinKm);
    const weight = dayLog.weight !== null;
    const count = [cal, protein, walk, weight].filter(Boolean).length;
    return { cal, protein, walk, weight, count, isWin: count === 4 };
  }

  function getCurrentStreak() {
    const isWinDate = (key) => getDayPillars(state.days[key]).isWin;
    let cursor = state.selectedDate;
    if (!isWinDate(cursor)) {
      cursor = addDaysToKey(state.selectedDate, -1);
    }
    let streak = 0;
    while (streak < 1000 && isWinDate(cursor)) {
      streak++;
      cursor = addDaysToKey(cursor, -1);
    }
    return streak;
  }

  function computeSmoothedWeightEntries(entries) {
    // 5-day rolling calendar window average for each logged weigh-in
    return entries.map((entry) => {
      const windowVals = entries
        .filter((e) => {
          const diff = diffDaysBetweenKeys(e.dateKey, entry.dateKey);
          return diff >= 0 && diff <= 4;
        })
        .map((e) => e.weight);
      const avg = windowVals.reduce((s, v) => s + v, 0) / windowVals.length;
      return {
        ...entry,
        trend: Math.round(avg * 10) / 10,
      };
    });
  }

  // --- DOM Helpers ---
  const $ = (id) => document.getElementById(id);

  function showToast(message) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
      el.hidden = true;
    }, 2400);
  }

  function formatNumber(num) {
    return Number(num).toLocaleString('en-US');
  }

  function formatProtein(g) {
    return Number.isInteger(g) ? `${g}g` : `${g.toFixed(1)}g`;
  }

  // --- Render Functions ---
  function renderAll() {
    renderHeader();
    renderTodayDashboard();
    renderProgressView();
    renderPlanBackupView();
  }

  function renderHeader() {
    const info = formatDateInfo(state.selectedDate);
    const todayKey = getTodayDateKey();
    const goalWeight = getGoalWeight();
    const dayIndex = diffDaysBetweenKeys(USER_GOALS.planStartDate, state.selectedDate) + 1;

    $('brandGoalSubtitle').textContent = `${USER_GOALS.startWeight} → ${goalWeight} lbs · Daily Tracker`;
    $('dayBadge').textContent = state.selectedDate === todayKey ? 'Today' : 'Go Today';
    $('currentDateLabel').textContent = info.shortLabel;
    $('currentDateMeta').textContent =
      dayIndex >= 1 ? `${info.year} · Day ${dayIndex} · Tap for calendar` : `${info.year} · Tap for calendar`;
    $('prevDayBtn').disabled = false;
    $('nextDayBtn').disabled = false;

    const streak = getCurrentStreak();
    $('streakCountText').textContent = `${streak}d`;
    $('streakPill').classList.toggle('active', streak > 0);

    renderCalendarGrid($('headerCalendarGrid'), $('headerCalMonthLabel'), true);
  }

  function renderCalendarGrid(container, monthLabelEl, closeDrawerOnSelect) {
    const firstOfMonth = new Date(calendarViewYear, calendarViewMonth, 1, 12, 0, 0);
    const daysInMonth = new Date(calendarViewYear, calendarViewMonth + 1, 0, 12, 0, 0).getDate();
    const firstDayOfWeek = firstOfMonth.getDay();
    const todayKey = getTodayDateKey();

    if (monthLabelEl) {
      monthLabelEl.textContent = firstOfMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    }

    let html = '';
    for (let i = 0; i < firstDayOfWeek; i++) {
      html += '<div class="cal-day-cell empty" aria-hidden="true"></div>';
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${calendarViewYear}-${String(calendarViewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const log = state.days[dateKey];
      const isSelected = dateKey === state.selectedDate;
      const isToday = dateKey === todayKey;
      const meals = hasMealsLogged(log);
      const workout = Boolean(log && log.activity.workout30m);
      const weight = Boolean(log && log.weight !== null);

      html += `
        <button type="button" class="cal-day-cell ${isSelected ? 'selected' : ''} ${isToday ? 'today-cell' : ''}" data-cal-date="${dateKey}" aria-label="${formatDateInfo(dateKey).fullLabel}">
          <span>${d}</span>
          <span class="cal-dots">
            ${meals ? '<i class="dot dot-meals"></i>' : ''}
            ${workout ? '<i class="dot dot-workout"></i>' : ''}
            ${weight ? '<i class="dot dot-weight"></i>' : ''}
          </span>
        </button>
      `;
    }

    container.innerHTML = html;
    container.querySelectorAll('[data-cal-date]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedDate = btn.dataset.calDate;
        syncCalendarMonthToSelected();
        saveState();
        if (closeDrawerOnSelect) {
          $('calendarDrawer').hidden = true;
          $('datePickerTrigger').setAttribute('aria-expanded', 'false');
        } else {
          switchTab('today');
        }
        renderAll();
      });
    });
  }

  function renderTodayDashboard() {
    const dayLog = getDayLog(state.selectedDate);
    const totals = calculateDayTotals(dayLog);

    // Calories
    $('calCurrent').textContent = formatNumber(totals.kcal);
    const calPct = Math.min(100, Math.round((totals.kcal / USER_GOALS.calorieTarget) * 100));
    const calBar = $('calProgressBar');
    calBar.style.width = `${calPct}%`;
    calBar.classList.remove('warn', 'over');
    $('calProgressTrack').setAttribute('aria-valuenow', String(totals.kcal));

    const calStatus = $('calorieStatusBadge');
    calStatus.className = 'status-pill';
    if (totals.kcal === 0) {
      calStatus.textContent = 'Ready to log';
      calStatus.classList.add('status-neutral');
    } else if (totals.kcal <= USER_GOALS.calorieTarget) {
      calStatus.textContent = totals.kcal >= USER_GOALS.calorieMin ? 'In Target Zone' : 'On Track';
      calStatus.classList.add('status-good');
    } else if (totals.kcal <= USER_GOALS.wiggleRoomMax) {
      calStatus.textContent = 'In Wiggle Room';
      calStatus.classList.add('status-warn');
      calBar.classList.add('warn');
    } else {
      calStatus.textContent = `+${formatNumber(totals.kcal - USER_GOALS.calorieTarget)} over target`;
      calStatus.classList.add('status-over');
      calBar.classList.add('over');
    }

    const calDiff = USER_GOALS.calorieTarget - totals.kcal;
    $('calRemainingText').textContent =
      calDiff >= 0
        ? `${formatNumber(calDiff)} left`
        : `+${formatNumber(Math.abs(calDiff))} over`;

    const macroBits = [];
    if (totals.carbs > 0) macroBits.push(`${totals.carbs}g C`);
    if (totals.fat > 0) macroBits.push(`${totals.fat}g F`);
    $('macroExtrasText').textContent = macroBits.length ? macroBits.join(' · ') : '';

    // Protein
    $('proCurrent').textContent = formatProtein(totals.protein);
    const proPct = Math.min(100, Math.round((totals.protein / USER_GOALS.proteinTarget) * 100));
    const proBar = $('proProgressBar');
    proBar.style.width = `${proPct}%`;
    proBar.classList.toggle('hit', totals.protein >= USER_GOALS.proteinMin);
    $('proProgressTrack').setAttribute('aria-valuenow', String(totals.protein));

    const proDiff = Math.round((USER_GOALS.proteinTarget - totals.protein) * 10) / 10;
    $('proRemainingText').textContent =
      proDiff > 0 ? `${formatProtein(proDiff)} left` : `Target hit!`;
    $('proteinPercentText').textContent = `${Math.round((totals.protein / USER_GOALS.proteinTarget) * 100)}%`;

    // Quick weight pill & inline weigh-in
    const latestWeight = getLatestWeightEntry();
    $('quickWeightValue').textContent =
      dayLog.weight !== null
        ? `${dayLog.weight.toFixed(1)} lbs`
        : latestWeight
          ? `${latestWeight.weight.toFixed(1)}*`
          : '— lbs';

    const targetPace = getTargetWeightForDate(state.selectedDate);
    const dateCompact = formatDateInfo(state.selectedDate).compactLabel;
    $('todayWeightTargetHint').textContent = `2 lb/wk pace for ${dateCompact}: ${targetPace.toFixed(1)} lbs`;

    const weightInput = $('todayWeightInput');
    if (document.activeElement !== weightInput) {
      weightInput.value = dayLog.weight !== null ? dayLog.weight.toFixed(1) : '';
      weightInput.placeholder = latestWeight ? latestWeight.weight.toFixed(1) : '212.0';
    }

    const deltaBadge = $('todayWeightDeltaBadge');
    deltaBadge.className = 'delta-badge';
    if (dayLog.weight !== null) {
      const diffFromStart = Math.round((dayLog.weight - USER_GOALS.startWeight) * 10) / 10;
      const sign = diffFromStart > 0 ? '+' : '';
      deltaBadge.textContent = `${sign}${diffFromStart.toFixed(1)} lbs vs 212`;
      deltaBadge.classList.add(diffFromStart <= 0 ? 'good' : 'warn');
    } else {
      deltaBadge.textContent = 'Not logged';
      deltaBadge.classList.add('neutral');
    }

    // Activity toggles
    const morningBtn = $('toggleMorningWalkBtn');
    const walk3Btn = $('toggleWalk3kmBtn');
    const workoutBtn = $('toggleWorkoutBtn');

    morningBtn.classList.toggle('checked', dayLog.activity.morningWalk);
    walk3Btn.classList.toggle('checked', dayLog.activity.walk3km || dayLog.activity.walkKm >= USER_GOALS.walkMinKm);
    workoutBtn.classList.toggle('checked', dayLog.activity.workout30m);
    workoutBtn.classList.add('workout');

    $('walkKmLabel').textContent = `${dayLog.activity.walkKm.toFixed(1)} km logged`;
    $('walkKmDisplay').textContent = `${dayLog.activity.walkKm.toFixed(1)} km`;
    const weeklyWorkouts = getWeeklyWorkoutCount(state.selectedDate);
    $('weeklyWorkoutLabel').textContent = `${weeklyWorkouts}/${USER_GOALS.weeklyWorkoutTarget} this week`;

    // 4-Pillar Daily Win bar
    const pillars = getDayPillars(dayLog, totals);
    const scoreEl = $('pillarsScoreLabel');
    scoreEl.textContent = pillars.isWin ? '4/4 ★' : `${pillars.count}/4`;
    scoreEl.classList.toggle('perfect', pillars.isWin);

    $('dailyPillarsBar').innerHTML = [
      { label: 'Cal', hit: pillars.cal },
      { label: '160g P', hit: pillars.protein },
      { label: '3 km', hit: pillars.walk },
      { label: 'Weight', hit: pillars.weight },
    ]
      .map((p) => `<div class="pillar-chip ${p.hit ? 'hit' : ''}">${p.hit ? '✓ ' : ''}${p.label}</div>`)
      .join('');

    // Live sub-tab badges
    const checkinDone = [
      dayLog.weight !== null,
      dayLog.activity.walk3km || dayLog.activity.walkKm >= USER_GOALS.walkMinKm,
      dayLog.activity.workout30m,
    ].filter(Boolean).length;
    const setSubBadge = (id, text, isLogged) => {
      const el = $(id);
      if (!el) return;
      el.textContent = text;
      el.classList.toggle('logged', isLogged);
    };
    const bfTotal = totals.sections.breakfast.kcal + totals.sections.postWorkout.kcal;
    const snacksTotal = totals.sections.drinksSnacks.kcal + totals.sections.backups.kcal;
    setSubBadge('subBadgeCheckin', `${checkinDone}/3`, checkinDone >= 2);
    setSubBadge('subBadgeBreakfast', bfTotal > 0 ? `${bfTotal}` : '—', bfTotal > 0);
    setSubBadge('subBadgeLunch', totals.sections.lunch.kcal > 0 ? `${totals.sections.lunch.kcal}` : '—', totals.sections.lunch.kcal > 0);
    setSubBadge('subBadgeDinner', totals.sections.dinner.kcal > 0 ? `${totals.sections.dinner.kcal}` : '—', totals.sections.dinner.kcal > 0);
    setSubBadge('subBadgeSnacks', snacksTotal > 0 ? `${snacksTotal}` : '—', snacksTotal > 0);

    // Sections
    renderBreakfast(dayLog, totals.sections.breakfast);
    renderPostWorkout(dayLog, totals.sections.postWorkout);
    renderLunch(dayLog, totals.sections.lunch);
    renderDrinksAndSnacks(dayLog, totals.sections.drinksSnacks);
    renderDinner(dayLog, totals.sections.dinner, totals);
    renderBackupsAndCustom(dayLog, totals.sections.backups, totals);
    renderContextTags(dayLog);
  }

  function updateSectionBadge(elId, sectionTotals) {
    const el = $(elId);
    if (sectionTotals.kcal > 0 || sectionTotals.protein > 0) {
      el.textContent = sectionTotals.protein > 0
        ? `${sectionTotals.kcal} kcal · ${formatProtein(sectionTotals.protein)} P`
        : `${sectionTotals.kcal} kcal`;
      el.classList.add('active');
    } else {
      el.textContent = '0 kcal';
      el.classList.remove('active');
    }
  }

  function renderBreakfast(dayLog, sectionTotals) {
    updateSectionBadge('breakfastTotalBadge', sectionTotals);
    const customBreakfasts = state.customBreakfasts || [];
    const container = $('breakfastList');

    const builtInHtml = BREAKFAST_OPTIONS.map((opt) => {
      const checked = dayLog.breakfast === opt.id;
      return `
        <button type="button" class="toggle-row ${checked ? 'checked' : ''}" data-breakfast="${opt.id}" aria-pressed="${checked}">
          <span class="row-indicator radio" aria-hidden="true"></span>
          <div class="row-body">
            <div class="row-top-line">
              <div>
                <div class="item-title">${opt.name}</div>
                <span class="item-tag">${opt.tag}</span>
              </div>
              <div class="item-macros">${opt.kcal} kcal · <span class="pro-tag">${opt.protein}g P</span></div>
            </div>
            <div class="item-desc">${opt.details} (${opt.carbs}g C · ${opt.fat}g F)</div>
          </div>
        </button>
      `;
    });

    const customHtml = customBreakfasts.map((opt) => {
      const checked = dayLog.breakfast === opt.id;
      return `
        <div class="saved-extra-wrap">
          <button type="button" class="toggle-row ${checked ? 'checked' : ''}" data-breakfast="${escapeHtml(opt.id)}" aria-pressed="${checked}">
            <span class="row-indicator radio" aria-hidden="true"></span>
            <div class="row-body">
              <div class="row-top-line">
                <div class="item-title">★ ${escapeHtml(opt.name)}</div>
                <div class="item-macros">${opt.kcal} kcal · <span class="pro-tag">${formatProtein(opt.protein)} P</span></div>
              </div>
              ${opt.details ? `<div class="item-desc">${escapeHtml(opt.details)}</div>` : ''}
            </div>
          </button>
          <button type="button" class="saved-extra-delete" data-delete-breakfast="${escapeHtml(opt.id)}" aria-label="Remove ${escapeHtml(opt.name)}" title="Remove saved breakfast">×</button>
        </div>
      `;
    });

    container.innerHTML = [...builtInHtml, ...customHtml].join('');

    container.querySelectorAll('[data-breakfast]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.breakfast;
        dayLog.breakfast = dayLog.breakfast === id ? null : id;
        saveState();
        renderAll();
      });
    });

    container.querySelectorAll('[data-delete-breakfast]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.deleteBreakfast;
        const target = customBreakfasts.find((b) => b.id === id);
        if (!target) return;
        state.customBreakfasts = customBreakfasts.filter((b) => b.id !== id);
        Object.keys(state.days).forEach((k) => {
          const log = state.days[k];
          if (log && log.breakfast === id) log.breakfast = null;
        });
        saveState();
        renderAll();
        showToast(`Removed "${target.name}" from saved breakfasts`);
      });
    });
  }

  function renderPostWorkout(dayLog, sectionTotals) {
    updateSectionBadge('postWorkoutTotalBadge', sectionTotals);
    const container = $('postWorkoutList');
    container.innerHTML = POST_WORKOUT_ITEMS.map((item) => {
      const checked = Boolean(dayLog.postWorkout[item.id]);
      return `
        <button type="button" class="toggle-row ${checked ? 'checked' : ''}" data-post="${item.id}" aria-pressed="${checked}">
          <span class="row-indicator" aria-hidden="true"></span>
          <div class="row-body">
            <div class="row-top-line">
              <div class="item-title">${item.name}</div>
              <div class="item-macros">${item.kcal} kcal · <span class="pro-tag">${formatProtein(item.protein)} P</span></div>
            </div>
            <div class="item-desc">${item.details}</div>
          </div>
        </button>
      `;
    }).join('');

    container.querySelectorAll('[data-post]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.post;
        dayLog.postWorkout[id] = !dayLog.postWorkout[id];
        saveState();
        renderAll();
      });
    });
  }

  function renderLunch(dayLog, sectionTotals) {
    updateSectionBadge('lunchTotalBadge', sectionTotals);
    const checked = dayLog.lunch.turkeySandwich;
    const baseContainer = $('lunchBaseContainer');

    baseContainer.innerHTML = `
      <button type="button" class="toggle-row ${checked ? 'checked' : ''}" id="turkeySandwichBtn" aria-pressed="${checked}">
        <span class="row-indicator" aria-hidden="true"></span>
        <div class="row-body">
          <div class="row-top-line">
            <div class="item-title">${LUNCH_BASE.name}</div>
            <div class="item-macros">${LUNCH_BASE.kcal} kcal · <span class="pro-tag">${LUNCH_BASE.protein}g P</span></div>
          </div>
          <div class="item-desc">${LUNCH_BASE.details}</div>
        </div>
      </button>
    `;

    $('turkeySandwichBtn').addEventListener('click', () => {
      dayLog.lunch.turkeySandwich = !dayLog.lunch.turkeySandwich;
      if (dayLog.lunch.turkeySandwich) {
        dayLog.lunch.customLunchId = null;
      } else {
        dayLog.lunch.mayo = 'none';
        dayLog.lunch.cheese = 'none';
      }
      saveState();
      renderAll();
    });

    const mayoContainer = $('mayoOptions');
    mayoContainer.innerHTML = LUNCH_ADDONS.mayo
      .map((opt) => {
        const active = dayLog.lunch.turkeySandwich && dayLog.lunch.mayo === opt.id;
        const isNoneSelected = !dayLog.lunch.turkeySandwich && opt.id === 'none';
        return `
          <button type="button" class="choice-pill ${active || isNoneSelected ? 'active' : ''}" data-mayo="${opt.id}">
            <span>${opt.label}</span>
            <small>${opt.kcal > 0 ? `+${opt.kcal} kcal` : '0 kcal'}</small>
          </button>
        `;
      })
      .join('');

    mayoContainer.querySelectorAll('[data-mayo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.mayo;
        dayLog.lunch.mayo = val;
        if (val !== 'none') {
          dayLog.lunch.turkeySandwich = true;
          dayLog.lunch.customLunchId = null;
        }
        saveState();
        renderAll();
      });
    });

    const cheeseContainer = $('cheeseOptions');
    cheeseContainer.innerHTML = LUNCH_ADDONS.cheese
      .map((opt) => {
        const active = dayLog.lunch.turkeySandwich && dayLog.lunch.cheese === opt.id;
        const isNoneSelected = !dayLog.lunch.turkeySandwich && opt.id === 'none';
        const sub = opt.kcal > 0 ? `+${opt.kcal} kcal${opt.protein ? ` · +${opt.protein}g P` : ''}` : '0 kcal';
        return `
          <button type="button" class="choice-pill ${active || isNoneSelected ? 'active' : ''}" data-cheese="${opt.id}">
            <span>${opt.label}</span>
            <small>${sub}</small>
          </button>
        `;
      })
      .join('');

    cheeseContainer.querySelectorAll('[data-cheese]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.cheese;
        dayLog.lunch.cheese = val;
        if (val !== 'none') {
          dayLog.lunch.turkeySandwich = true;
          dayLog.lunch.customLunchId = null;
        }
        saveState();
        renderAll();
      });
    });

    // Saved Custom Lunches
    const customLunches = state.customLunches || [];
    const customLunchSection = $('customLunchesSection');
    const customLunchList = $('customLunchesList');

    if (customLunches.length > 0) {
      customLunchSection.hidden = false;
      customLunchList.innerHTML = customLunches
        .map((item) => {
          const active = dayLog.lunch.customLunchId === item.id;
          return `
            <div class="saved-extra-wrap">
              <button type="button" class="toggle-row ${active ? 'checked' : ''}" data-custom-lunch="${escapeHtml(item.id)}" aria-pressed="${active}">
                <span class="row-indicator radio" aria-hidden="true"></span>
                <div class="row-body">
                  <div class="row-top-line">
                    <div class="item-title">★ ${escapeHtml(item.name)}</div>
                    <div class="item-macros">${item.kcal} kcal · <span class="pro-tag">${formatProtein(item.protein)} P</span></div>
                  </div>
                  ${item.details ? `<div class="item-desc">${escapeHtml(item.details)}</div>` : ''}
                </div>
              </button>
              <button type="button" class="saved-extra-delete" data-delete-lunch="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)}" title="Remove saved lunch">×</button>
            </div>
          `;
        })
        .join('');

      customLunchList.querySelectorAll('[data-custom-lunch]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.customLunch;
          if (dayLog.lunch.customLunchId === id) {
            dayLog.lunch.customLunchId = null;
          } else {
            dayLog.lunch.customLunchId = id;
            dayLog.lunch.turkeySandwich = false;
            dayLog.lunch.mayo = 'none';
            dayLog.lunch.cheese = 'none';
          }
          saveState();
          renderAll();
        });
      });

      customLunchList.querySelectorAll('[data-delete-lunch]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.deleteLunch;
          const target = customLunches.find((l) => l.id === id);
          if (!target) return;
          state.customLunches = customLunches.filter((l) => l.id !== id);
          Object.keys(state.days).forEach((k) => {
            const log = state.days[k];
            if (log && log.lunch.customLunchId === id) log.lunch.customLunchId = null;
          });
          saveState();
          renderAll();
          showToast(`Removed "${target.name}" from custom lunches`);
        });
      });
    } else {
      customLunchSection.hidden = true;
      customLunchList.innerHTML = '';
    }
  }

  function renderDrinksAndSnacks(dayLog, sectionTotals) {
    updateSectionBadge('drinksSnacksTotalBadge', sectionTotals);

    // Coffee quick-tap cups 0..5
    const coffeePills = $('coffeePills');
    let pillsHtml = '';
    for (let i = 0; i <= DRINKS_CONFIG.coffee.maxCups; i++) {
      const active = dayLog.drinks.coffeeCups === i;
      pillsHtml += `<button type="button" class="cup-pill ${active ? 'active' : ''}" data-cups="${i}" aria-pressed="${active}">${i}</button>`;
    }
    coffeePills.innerHTML = pillsHtml;
    coffeePills.querySelectorAll('[data-cups]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dayLog.drinks.coffeeCups = parseInt(btn.dataset.cups, 10);
        saveState();
        renderAll();
      });
    });

    const isVectorDay = dayLog.breakfast === 'vector';
    const bio = DRINKS_CONFIG.biosteel;

    const listContainer = $('drinksSnacksList');
    const itemsHtml = [
      `
        <button type="button" class="toggle-row ${dayLog.drinks.biosteel ? 'checked' : ''}" data-biosteel="true" aria-pressed="${dayLog.drinks.biosteel}">
          <span class="row-indicator" aria-hidden="true"></span>
          <div class="row-body">
            <div class="row-top-line">
              <div class="item-title">${bio.name}</div>
              <div class="item-macros">${bio.kcal} kcal</div>
            </div>
            <div class="item-desc">${bio.details}</div>
          </div>
        </button>
      `,
      ...SNACK_ITEMS.map((snack) => {
        const checked = Boolean(dayLog.snacks[snack.id]);
        const showVectorWarn = snack.warnOnVector && isVectorDay;
        return `
          <button type="button" class="toggle-row ${checked ? 'checked' : ''} ${showVectorWarn ? 'warning-row' : ''}" data-snack="${snack.id}" aria-pressed="${checked}">
            <span class="row-indicator" aria-hidden="true"></span>
            <div class="row-body">
              <div class="row-top-line">
                <div class="item-title">${snack.name}</div>
                <div class="item-macros">${snack.kcal} kcal · <span class="pro-tag">${snack.protein}g P</span></div>
              </div>
              <div class="item-desc">${snack.details}</div>
              ${showVectorWarn ? '<div class="vector-warn-note">Note: Vector cereal is logged today — usually skip almonds.</div>' : ''}
            </div>
          </button>
        `;
      }),
    ];

    listContainer.innerHTML = itemsHtml.join('');

    listContainer.querySelector('[data-biosteel]').addEventListener('click', () => {
      dayLog.drinks.biosteel = !dayLog.drinks.biosteel;
      if (dayLog.drinks.biosteel && (dayLog.drinks.waterLiters || 0) < 2.0) {
        dayLog.drinks.waterLiters = 2.0;
      }
      saveState();
      renderAll();
    });

    listContainer.querySelectorAll('[data-snack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.snack;
        dayLog.snacks[id] = !dayLog.snacks[id];
        saveState();
        renderAll();
      });
    });

    // Water Tracker UI
    const waterL = dayLog.drinks.waterLiters || 0;
    $('waterLitersDisplay').textContent = `${waterL.toFixed(1)} / ${USER_GOALS.waterTargetLiters.toFixed(1)} L`;
    const waterPct = Math.min(100, Math.round((waterL / USER_GOALS.waterTargetLiters) * 100));
    $('waterProgressBar').style.width = `${waterPct}%`;
  }

  function renderDinner(dayLog, sectionTotals, dayTotals) {
    updateSectionBadge('dinnerTotalBadge', sectionTotals);

    const customDinners = state.customDinners || [];
    const allDinners = getAllDinners();

    // Best Fit Tonight hint (when daytime meals are logged and dinner isn't picked yet)
    const bestFitIds = new Set();
    const banner = $('bestFitDinnerBanner');
    if (!dayLog.dinnerId && dayTotals && dayTotals.kcal > 0) {
      const remCal = USER_GOALS.calorieTarget - dayTotals.kcal;
      const maxCal = USER_GOALS.wiggleRoomMax - dayTotals.kcal;
      const remPro = Math.max(0, Math.round((USER_GOALS.proteinMin - dayTotals.protein) * 10) / 10);
      const fitting = allDinners
        .filter((d) => d.kcal <= maxCal)
        .sort((a, b) => {
          const aHitsPro = a.protein >= remPro ? 1 : 0;
          const bHitsPro = b.protein >= remPro ? 1 : 0;
          if (aHitsPro !== bHitsPro) return bHitsPro - aHitsPro;
          const aInTarget = a.kcal <= remCal ? 1 : 0;
          const bInTarget = b.kcal <= remCal ? 1 : 0;
          if (aInTarget !== bInTarget) return bInTarget - aInTarget;
          return b.protein - a.protein;
        });

      const topPicks = fitting.slice(0, 2);
      topPicks.forEach((d) => bestFitIds.add(d.id));

      banner.hidden = false;
      if (topPicks.length > 0) {
        const names = topPicks.map((d) => `<strong>${escapeHtml(d.name)}</strong>`).join(' or ');
        banner.innerHTML = `<strong>Best fit tonight:</strong> ${Math.max(0, remCal)} kcal &amp; ${formatProtein(remPro)} P left → ${names} keep you right on target.`;
      } else {
        banner.innerHTML = `<strong>Tight budget tonight:</strong> ${Math.max(0, remCal)} kcal left to 1,850 — try a lighter custom dinner (e.g., lean protein + salad).`;
      }
    } else {
      banner.hidden = true;
      banner.innerHTML = '';
    }

    const select = $('dinnerSelect');
    let selectHtml = '<option value="">— Select tonight\'s dinner —</option>';
    selectHtml += '<optgroup label="7-Day Family Rotation">';
    DINNER_ROTATION.forEach((d) => {
      selectHtml += `<option value="${escapeHtml(d.id)}">${d.dayNum}. ${escapeHtml(d.name)} (${d.kcal} kcal · ${formatProtein(d.protein)} P)</option>`;
    });
    selectHtml += '</optgroup>';
    if (customDinners.length > 0) {
      selectHtml += '<optgroup label="Your Custom Dinners">';
      customDinners.forEach((d) => {
        selectHtml += `<option value="${escapeHtml(d.id)}">★ ${escapeHtml(d.name)} (${d.kcal} kcal · ${formatProtein(d.protein)} P)</option>`;
      });
      selectHtml += '</optgroup>';
    }
    select.innerHTML = selectHtml;
    select.value = dayLog.dinnerId || '';

    const grid = $('dinnerButtonsGrid');
    const builtInBtns = DINNER_ROTATION.map((d) => {
      const active = dayLog.dinnerId === d.id;
      const isFit = bestFitIds.has(d.id);
      return `
        <button type="button" class="dinner-btn ${active ? 'active' : ''} ${isFit ? 'best-fit' : ''}" data-dinner="${d.id}" aria-pressed="${active}">
          <span class="dinner-btn-name">${d.dayNum}. ${escapeHtml(d.name)}${isFit ? '<span class="best-fit-pill">Fit</span>' : ''}</span>
          <span class="dinner-btn-meta">${d.kcal} kcal · ${formatProtein(d.protein)} P</span>
        </button>
      `;
    });

    const customBtns = customDinners.map((d) => {
      const active = dayLog.dinnerId === d.id;
      const isFit = bestFitIds.has(d.id);
      return `
        <div class="dinner-btn custom-dinner-btn ${active ? 'active' : ''} ${isFit ? 'best-fit' : ''}" data-dinner="${escapeHtml(d.id)}" role="button" tabindex="0" aria-pressed="${active}">
          <span class="dinner-btn-name">★ ${escapeHtml(d.name)}${isFit ? '<span class="best-fit-pill">Fit</span>' : ''}</span>
          <span class="dinner-btn-meta">${d.kcal} kcal · ${formatProtein(d.protein)} P</span>
          <button type="button" class="dinner-btn-delete" data-delete-dinner="${escapeHtml(d.id)}" aria-label="Delete ${escapeHtml(d.name)}" title="Remove saved custom dinner">×</button>
        </div>
      `;
    });

    grid.innerHTML = [...builtInBtns, ...customBtns].join('');

    grid.querySelectorAll('[data-dinner]').forEach((btn) => {
      const selectHandler = (e) => {
        if (e.target.closest('[data-delete-dinner]')) return;
        const id = btn.dataset.dinner;
        dayLog.dinnerId = dayLog.dinnerId === id ? null : id;
        saveState();
        renderAll();
      };
      btn.addEventListener('click', selectHandler);
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectHandler(e);
        }
      });
    });

    grid.querySelectorAll('[data-delete-dinner]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.deleteDinner;
        const target = customDinners.find((d) => d.id === id);
        if (!target) return;
        state.customDinners = customDinners.filter((d) => d.id !== id);
        Object.keys(state.days).forEach((k) => {
          const log = state.days[k];
          if (log && log.dinnerId === id) {
            log.dinnerId = null;
          }
        });
        saveState();
        renderAll();
        showToast(`Removed "${target.name}" from custom dinners`);
      });
    });

    const platingCard = $('dinnerPlatingCard');
    const selectedDinner = allDinners.find((d) => d.id === dayLog.dinnerId);
    if (selectedDinner) {
      const isCustom = customDinners.some((d) => d.id === selectedDinner.id);
      platingCard.hidden = false;
      $('platingKicker').textContent = isCustom ? 'Custom Dinner' : 'Plating Reminder';
      $('platingMacros').textContent = `${selectedDinner.kcal} kcal · ${formatProtein(selectedDinner.protein)} P`;
      $('platingText').textContent = selectedDinner.plating || `${selectedDinner.name} logged for tonight.`;
    } else {
      platingCard.hidden = true;
    }
  }

  function findLoggedSavedExtraIndex(dayLog, savedExtra) {
    return dayLog.customItems.findIndex(
      (item) =>
        (item.savedId && item.savedId === savedExtra.id) ||
        item.name.trim().toLowerCase() === savedExtra.name.trim().toLowerCase()
    );
  }

  function renderBackupsAndCustom(dayLog, sectionTotals, dayTotals) {
    updateSectionBadge('backupsTotalBadge', sectionTotals);

    // Smart Protein Gap Nudge (when dinner is logged and protein is still below 160g floor)
    const gapEl = $('proteinGapHint');
    if (dayLog.dinnerId && dayTotals && dayTotals.protein < USER_GOALS.proteinMin) {
      const gap = Math.round((USER_GOALS.proteinMin - dayTotals.protein) * 10) / 10;
      const suggestion = gap > 26 ? 'Extra Fairlife Shake (+30g P)' : 'Whey Isolate Scoop (+26g P)';
      gapEl.hidden = false;
      gapEl.innerHTML = `<strong>Short ${formatProtein(gap)} of 160g protein:</strong> Tap <strong>${suggestion}</strong> below to hit your daily protein goal.`;
    } else {
      gapEl.hidden = true;
      gapEl.innerHTML = '';
    }

    const container = $('backupsList');

    container.innerHTML = TACTICAL_BACKUPS.map((item) => {
      const checked = Boolean(dayLog.backups[item.id]);
      return `
        <button type="button" class="toggle-row ${checked ? 'checked' : ''}" data-backup="${item.id}" aria-pressed="${checked}">
          <span class="row-indicator" aria-hidden="true"></span>
          <div class="row-body">
            <div class="row-top-line">
              <div class="item-title">${item.name}</div>
              <div class="item-macros">+${item.kcal} kcal · <span class="pro-tag">+${item.protein}g P</span></div>
            </div>
            <div class="item-desc">${item.details}</div>
          </div>
        </button>
      `;
    }).join('');

    container.querySelectorAll('[data-backup]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.backup;
        dayLog.backups[id] = !dayLog.backups[id];
        saveState();
        renderAll();
      });
    });

    // Saved Reusable Extras (one-tap toggle rows)
    const savedExtras = state.savedExtras || [];
    const savedSection = $('savedExtrasSection');
    const savedList = $('savedExtrasList');

    if (savedExtras.length > 0) {
      savedSection.hidden = false;
      savedList.innerHTML = savedExtras
        .map((extra) => {
          const isLoggedToday = findLoggedSavedExtraIndex(dayLog, extra) !== -1;
          return `
            <div class="saved-extra-wrap">
              <button type="button" class="toggle-row ${isLoggedToday ? 'checked' : ''}" data-saved-extra="${escapeHtml(extra.id)}" aria-pressed="${isLoggedToday}">
                <span class="row-indicator" aria-hidden="true"></span>
                <div class="row-body">
                  <div class="row-top-line">
                    <div class="item-title">${escapeHtml(extra.name)}</div>
                    <div class="item-macros">+${extra.kcal} kcal${extra.protein ? ` · <span class="pro-tag">+${formatProtein(extra.protein)} P</span>` : ''}</div>
                  </div>
                </div>
              </button>
              <button type="button" class="saved-extra-delete" data-delete-saved-extra="${escapeHtml(extra.id)}" aria-label="Remove ${escapeHtml(extra.name)} from saved extras" title="Remove from saved list">×</button>
            </div>
          `;
        })
        .join('');

      savedList.querySelectorAll('[data-saved-extra]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.savedExtra;
          const extra = savedExtras.find((e) => e.id === id);
          if (!extra) return;
          const existingIdx = findLoggedSavedExtraIndex(dayLog, extra);
          if (existingIdx !== -1) {
            dayLog.customItems.splice(existingIdx, 1);
          } else {
            dayLog.customItems.push({
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              savedId: extra.id,
              name: extra.name,
              kcal: extra.kcal,
              protein: extra.protein,
            });
          }
          saveState();
          renderAll();
        });
      });

      savedList.querySelectorAll('[data-delete-saved-extra]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.deleteSavedExtra;
          const target = savedExtras.find((e) => e.id === id);
          if (!target) return;
          state.savedExtras = savedExtras.filter((e) => e.id !== id);
          saveState();
          renderAll();
          showToast(`Removed "${target.name}" from saved extras`);
        });
      });
    } else {
      savedSection.hidden = true;
      savedList.innerHTML = '';
    }

    // Any today-only custom items that aren't currently represented in savedExtras
    const unmatchedItems = dayLog.customItems.filter(
      (item) =>
        !savedExtras.some(
          (se) =>
            (item.savedId && item.savedId === se.id) ||
            item.name.trim().toLowerCase() === se.name.trim().toLowerCase()
        )
    );

    const customList = $('customItemsList');
    if (unmatchedItems.length === 0) {
      customList.innerHTML = '';
    } else {
      customList.innerHTML = unmatchedItems
        .map(
          (item) => `
          <div class="custom-item-row">
            <div>
              <strong>${escapeHtml(item.name)}</strong>
              <span class="item-macros"> · +${item.kcal} kcal${item.protein ? ` · +${formatProtein(item.protein)} P` : ''}</span>
            </div>
            <button type="button" class="custom-item-remove" data-remove-custom="${escapeHtml(item.id)}" aria-label="Remove ${escapeHtml(item.name)}">×</button>
          </div>
        `
        )
        .join('');

      customList.querySelectorAll('[data-remove-custom]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.removeCustom;
          dayLog.customItems = dayLog.customItems.filter((i) => i.id !== id);
          saveState();
          renderAll();
        });
      });
    }
  }

  function renderContextTags(dayLog) {
    const tags = dayLog.tags || [];
    const container = $('contextTagsList');
    container.innerHTML = CONTEXT_TAGS.map((t) => {
      const active = tags.includes(t.id);
      return `<button type="button" class="context-tag-chip ${active ? 'active' : ''}" data-context-tag="${t.id}" aria-pressed="${active}">${escapeHtml(t.label)}</button>`;
    }).join('');

    container.querySelectorAll('[data-context-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.contextTag;
        if (!Array.isArray(dayLog.tags)) dayLog.tags = [];
        if (dayLog.tags.includes(id)) {
          dayLog.tags = dayLog.tags.filter((t) => t !== id);
        } else {
          dayLog.tags.push(id);
        }
        saveState();
        renderAll();
      });
    });

    const notesInput = $('dayNotesInput');
    if (document.activeElement !== notesInput) {
      notesInput.value = dayLog.notes || '';
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- Progress View & Dynamic Multi-Month SVG Weight Chart ---
  function renderProgressView() {
    const keys = getSortedDayKeys();
    const weightEntries = [];
    let mealDays = 0,
      calSum = 0,
      proSum = 0,
      walkDays = 0,
      totalKm = 0,
      workoutDays = 0,
      perfectDays = 0;

    keys.forEach((dateKey) => {
      const log = state.days[dateKey];
      if (!log) return;

      if (log.weight !== null) {
        weightEntries.push({
          dateKey,
          weight: log.weight,
          tags: log.tags || [],
          notes: log.notes || '',
        });
      }
      const totals = calculateDayTotals(log);
      if (totals.kcal > 0) {
        mealDays++;
        calSum += totals.kcal;
        proSum += totals.protein;
      }
      if (log.activity.walk3km || log.activity.walkKm >= USER_GOALS.walkMinKm) {
        walkDays++;
      }
      totalKm += log.activity.walkKm || 0;
      if (log.activity.workout30m) {
        workoutDays++;
      }
      if (getDayPillars(log, totals).isWin) {
        perfectDays++;
      }
    });

    const goalWeight = getGoalWeight();
    const smoothedEntries = computeSmoothedWeightEntries(weightEntries);
    const latest = smoothedEntries.length ? smoothedEntries[smoothedEntries.length - 1] : null;
    const currentWeight = latest ? latest.weight : USER_GOALS.startWeight;
    const lost = Math.round((USER_GOALS.startWeight - currentWeight) * 10) / 10;
    const remaining = Math.max(0, Math.round((currentWeight - goalWeight) * 10) / 10);
    const goalTotal = Math.max(1, Math.round((USER_GOALS.startWeight - goalWeight) * 10) / 10);
    const goalPct = Math.max(0, Math.min(100, Math.round((lost / goalTotal) * 100)));

    $('weightHeroTitle').textContent = `${USER_GOALS.startWeight} → ${goalWeight} lbs`;
    $('statLatestWeight').textContent = `${currentWeight.toFixed(1)} lbs`;
    $('statRemainingLabel').textContent = `To ${goalWeight} lbs`;
    $('statRemainingWeight').textContent = `${remaining.toFixed(1)} lbs`;
    $('statWeighInCount').textContent = `${weightEntries.length} logged`;
    $('totalLostBadge').textContent = lost >= 0 ? `${lost.toFixed(1)} lbs lost` : `+${Math.abs(lost).toFixed(1)} lbs`;
    $('weightGoalBar').style.width = `${goalPct}%`;
    $('weightStartLabel').textContent = `${USER_GOALS.startWeight} lbs start`;
    $('weightGoalPercent').textContent = `${goalPct}% of ${goalTotal} lb goal`;
    $('weightEndLabel').textContent = `${goalWeight} lbs goal`;

    // Mini-Milestones (stay unlocked once lowest logged weigh-in crosses them)
    const milestones = getMilestonesForGoal(goalWeight);
    const lowestWeight = weightEntries.length ? Math.min(...weightEntries.map((e) => e.weight)) : null;
    $('milestoneChips').innerHTML = milestones
      .map((m) => {
        const reached = lowestWeight !== null && lowestWeight <= m;
        return `<div class="milestone-chip ${reached ? 'reached' : ''}">${reached ? '✓ ' : ''}${m}</div>`;
      })
      .join('');

    // Pace Projection (based on smoothed trend when >= 2 weigh-ins span >= 1 day)
    const paceRow = $('paceProjectionRow');
    if (smoothedEntries.length >= 2) {
      const first = smoothedEntries[0];
      const daySpan = diffDaysBetweenKeys(first.dateKey, latest.dateKey);
      if (daySpan >= 1) {
        const delta = latest.trend - first.trend;
        const perDay = delta / daySpan;
        const perWeek = Math.round(perDay * 7 * 10) / 10;
        const rateSign = perWeek > 0 ? '+' : '';
        let estRight = '';
        if (perDay < -0.02 && latest.trend > goalWeight) {
          const daysToGoal = Math.min(730, Math.ceil((latest.trend - goalWeight) / Math.abs(perDay)));
          const etaKey = addDaysToKey(latest.dateKey, daysToGoal);
          estRight = `Est. ${goalWeight} lbs: <strong>${formatDateInfo(etaKey).compactLabel}</strong>`;
        } else if (latest.trend <= goalWeight) {
          estRight = `<strong>Goal reached!</strong>`;
        } else {
          estRight = `30d est: <strong>${(latest.trend + perDay * 30).toFixed(1)} lbs</strong>`;
        }
        paceRow.hidden = false;
        paceRow.innerHTML = `<span>Pace: <strong>${rateSign}${perWeek.toFixed(1)} lbs/wk</strong></span><span>${estRight}</span>`;
      } else {
        paceRow.hidden = true;
      }
    } else {
      paceRow.hidden = true;
    }

    // Overall averages
    $('monthlyWinsBadge').textContent = `${perfectDays} perfect ${perfectDays === 1 ? 'day' : 'days'}`;
    $('monthlyWinsBadge').classList.toggle('active', perfectDays > 0);
    $('avgCaloriesStat').textContent = mealDays ? `${formatNumber(Math.round(calSum / mealDays))} kcal` : '—';
    $('avgProteinStat').textContent = mealDays ? `${Math.round(proSum / mealDays)}g` : '—';
    $('walkDaysStat').textContent = `${walkDays} ${walkDays === 1 ? 'day' : 'days'}`;
    $('totalKmStat').textContent = `${totalKm.toFixed(1)} km total`;
    $('workoutDaysStat').textContent = `${workoutDays} logged`;

    document.querySelectorAll('[data-chart-range]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chartRange === chartRange);
    });

    renderWeightChart(smoothedEntries);
    renderWeeklyBreakdown();
    renderCalendarGrid($('progressCalendarGrid'), $('progressCalMonthLabel'), false);
  }

  function renderWeeklyBreakdown() {
    const container = $('weeklyBreakdownList');
    const loggedKeys = getSortedDayKeys().filter((k) => hasAnyData(state.days[k]));
    const todayKey = getTodayDateKey();

    let minKey = USER_GOALS.planStartDate;
    if (loggedKeys.length && loggedKeys[0] < minKey) minKey = loggedKeys[0];
    let maxKey = todayKey > state.selectedDate ? todayKey : state.selectedDate;
    if (loggedKeys.length && loggedKeys[loggedKeys.length - 1] > maxKey) {
      maxKey = loggedKeys[loggedKeys.length - 1];
    }

    // Build Sun–Sat calendar weeks from minKey through maxKey
    const minInfo = formatDateInfo(minKey);
    let cursor = addDaysToKey(minKey, -minInfo.dayOfWeek);
    const weeks = [];
    let safety = 0;
    while (cursor <= maxKey && safety < 200) {
      const endKey = addDaysToKey(cursor, 6);
      weeks.push({ startKey: cursor, endKey });
      cursor = addDaysToKey(cursor, 7);
      safety++;
    }

    let prevEndWeight = USER_GOALS.startWeight;
    const computedWeeks = weeks.map((wk, idx) => {
      let mealDays = 0,
        calSum = 0,
        proSum = 0,
        workouts = 0,
        walkKm = 0,
        weekLastWeight = null;

      for (let offset = 0; offset < 7; offset++) {
        const key = addDaysToKey(wk.startKey, offset);
        const log = state.days[key];
        if (!log) continue;
        const totals = calculateDayTotals(log);
        if (totals.kcal > 0) {
          mealDays++;
          calSum += totals.kcal;
          proSum += totals.protein;
        }
        if (log.activity.workout30m) workouts++;
        walkKm += log.activity.walkKm || 0;
        if (log.weight !== null) weekLastWeight = log.weight;
      }

      let deltaText = '—';
      let deltaCls = '';
      if (weekLastWeight !== null) {
        const diff = Math.round((weekLastWeight - prevEndWeight) * 10) / 10;
        const sign = diff > 0 ? '+' : '';
        deltaText = `${sign}${diff.toFixed(1)} lbs`;
        deltaCls = diff <= 0 ? 'good' : 'warn';
        prevEndWeight = weekLastWeight;
      }

      const startLbl = formatDateInfo(wk.startKey).compactLabel;
      const endLbl = formatDateInfo(wk.endKey).compactLabel;
      return {
        label: `Week ${idx + 1}`,
        rangeText: `${startLbl}–${endLbl}`,
        avgCal: mealDays ? formatNumber(Math.round(calSum / mealDays)) : '—',
        avgPro: mealDays ? `${Math.round(proSum / mealDays)}g` : '—',
        workouts,
        walkKm,
        deltaText,
        deltaCls,
      };
    });

    // Show newest weeks first (up to 12 most recent weeks)
    const displayWeeks = computedWeeks.reverse().slice(0, 12);
    container.innerHTML = displayWeeks
      .map(
        (wk) => `
        <div class="week-row">
          <div class="week-row-top">
            <div><strong>${wk.label}</strong><span class="week-row-range">${wk.rangeText}</span></div>
            <span class="week-delta ${wk.deltaCls}">${wk.deltaText}</span>
          </div>
          <div class="week-stats-strip">
            <div class="week-stat-cell"><span>Avg kcal</span><strong>${wk.avgCal}</strong></div>
            <div class="week-stat-cell"><span>Avg Pro</span><strong>${wk.avgPro}</strong></div>
            <div class="week-stat-cell"><span>Workouts</span><strong>${wk.workouts}/${USER_GOALS.weeklyWorkoutTarget}</strong></div>
            <div class="week-stat-cell"><span>Walk</span><strong>${wk.walkKm.toFixed(1)} km</strong></div>
          </div>
        </div>
      `
      )
      .join('');
  }

  function renderChartPointDetail(entry) {
    const box = $('chartPointDetail');
    if (!entry) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    const tagLabels = (entry.tags || [])
      .map((id) => {
        const found = CONTEXT_TAGS.find((t) => t.id === id);
        return found ? `<span class="mini-tag-badge">${escapeHtml(found.label)}</span>` : '';
      })
      .filter(Boolean)
      .join('');

    const noteHtml = entry.notes ? `<div style="margin-top:4px;font-style:italic;">“${escapeHtml(entry.notes)}”</div>` : '';
    const dateLabel = formatDateInfo(entry.dateKey).compactLabel;
    box.hidden = false;
    box.innerHTML = `
      <div><strong>${dateLabel}:</strong> ${entry.weight.toFixed(1)} lbs · <strong>5-day trend:</strong> ${entry.trend.toFixed(1)} lbs</div>
      ${tagLabels ? `<div class="chart-point-tags">${tagLabels}</div>` : ''}
      ${noteHtml}
    `;
  }

  function renderWeightChart(allEntries) {
    const container = $('weightChartContainer');
    const selectedBadge = $('chartSelectedPoint');
    const goalWeight = getGoalWeight();
    const todayKey = getTodayDateKey();

    // Determine visible date window based on chartRange ('30' | '60' | 'all')
    let endKey = todayKey > state.selectedDate ? todayKey : state.selectedDate;
    if (allEntries.length && allEntries[allEntries.length - 1].dateKey > endKey) {
      endKey = allEntries[allEntries.length - 1].dateKey;
    }

    let startKey = USER_GOALS.planStartDate;
    if (allEntries.length && allEntries[0].dateKey < startKey) {
      startKey = allEntries[0].dateKey;
    }

    if (chartRange === '30' || chartRange === '60') {
      const span = parseInt(chartRange, 10) - 1;
      const windowStart = addDaysToKey(endKey, -span);
      if (windowStart > startKey) startKey = windowStart;
    }

    // Ensure at least a 30-day horizontal window so the chart looks well-proportioned on Day 1
    if (diffDaysBetweenKeys(startKey, endKey) < 30) {
      endKey = addDaysToKey(startKey, 30);
    }

    const totalDays = Math.max(1, diffDaysBetweenKeys(startKey, endKey));
    const entries = allEntries.filter((e) => e.dateKey >= startKey && e.dateKey <= endKey);

    const W = 460;
    const H = 225;
    const pad = { top: 18, right: 24, bottom: 30, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const weights = entries.map((e) => e.weight);
    const minVal = Math.floor(Math.min(goalWeight - 1, ...weights) - 1);
    const maxVal = Math.ceil(Math.max(USER_GOALS.startWeight + 1, ...weights) + 1);
    const ySpan = Math.max(6, maxVal - minVal);

    const xForKey = (dateKey) => {
      const offset = diffDaysBetweenKeys(startKey, dateKey);
      return pad.left + (offset / totalDays) * plotW;
    };
    const yForWeight = (w) => pad.top + ((maxVal - w) / ySpan) * plotH;

    // Horizontal grid lines (4 steps)
    const gridSteps = 4;
    let gridLines = '';
    for (let i = 0; i <= gridSteps; i++) {
      const val = minVal + (ySpan * i) / gridSteps;
      const y = yForWeight(val);
      gridLines += `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1" />
        <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="11" font-weight="600">${Math.round(val)}</text>
      `;
    }

    // 200 lb checkpoint line (if distinct from goalWeight and inside range)
    let checkpointLine = '';
    if (goalWeight < USER_GOALS.checkpointWeight && USER_GOALS.checkpointWeight > minVal && USER_GOALS.checkpointWeight < maxVal) {
      const yChk = yForWeight(USER_GOALS.checkpointWeight);
      checkpointLine = `
        <line x1="${pad.left}" y1="${yChk.toFixed(1)}" x2="${W - pad.right}" y2="${yChk.toFixed(1)}" stroke="#3b82f6" stroke-width="1.1" stroke-dasharray="3 4" opacity="0.55" />
        <text x="${W - pad.right + 2}" y="${(yChk + 3).toFixed(1)}" fill="#3b82f6" font-size="9.5" font-weight="700">200</text>
      `;
    }

    // Goal highlight line
    const yGoal = yForWeight(goalWeight);
    const goalLine = `
      <line x1="${pad.left}" y1="${yGoal.toFixed(1)}" x2="${W - pad.right}" y2="${yGoal.toFixed(1)}" stroke="#10b981" stroke-width="1.3" stroke-dasharray="3 4" opacity="0.8" />
      <text x="${W - pad.right + 2}" y="${(yGoal + 3).toFixed(1)}" fill="#059669" font-size="9.5" font-weight="700">${Math.round(goalWeight)}</text>
    `;

    // Steady 2 lb/wk pace line across the visible window
    const paceStartW = getTargetWeightForDate(startKey);
    const paceEndW = getTargetWeightForDate(endKey);
    const paceLine = `
      <line x1="${xForKey(startKey).toFixed(1)}" y1="${yForWeight(paceStartW).toFixed(1)}" x2="${xForKey(endKey).toFixed(1)}" y2="${yForWeight(paceEndW).toFixed(1)}" stroke="#94a3b8" stroke-width="1.8" stroke-dasharray="6 5" />
    `;

    // 5 evenly spaced X-axis ticks
    const tickFractions = [0, 0.25, 0.5, 0.75, 1];
    const xTicks = tickFractions
      .map((f) => {
        const tickKey = addDaysToKey(startKey, Math.round(totalDays * f));
        const lbl = formatDateInfo(tickKey).compactLabel;
        return `<text x="${xForKey(tickKey).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="10.5" font-weight="600">${lbl}</text>`;
      })
      .join('');

    let dailyPath = '';
    let trendPath = '';
    let areaPath = '';
    let pointsSvg = '';

    if (entries.length > 0) {
      const coords = entries.map((e) => ({
        ...e,
        x: xForKey(e.dateKey),
        y: yForWeight(e.weight),
        ty: yForWeight(e.trend),
      }));

      if (coords.length > 1) {
        const dailyD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
        dailyPath = `<path d="${dailyD}" fill="none" stroke="#94a3b8" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.65" />`;

        const trendD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.ty.toFixed(1)}`).join(' ');
        trendPath = `<path d="${trendD}" fill="none" stroke="#0d9488" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />`;

        const bottomY = pad.top + plotH;
        const areaD = `${trendD} L ${coords[coords.length - 1].x.toFixed(1)} ${bottomY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${bottomY.toFixed(1)} Z`;
        areaPath = `<path d="${areaD}" fill="url(#weightAreaGrad)" />`;
      }

      pointsSvg = coords
        .map(
          (c) => `
          <g class="chart-dot-group" data-chart-date="${c.dateKey}" style="cursor:pointer;">
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="12" fill="transparent" />
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${c.dateKey === state.selectedDate ? 5.5 : 4.2}" fill="${c.tags && c.tags.length ? '#f59e0b' : '#ffffff'}" stroke="#0d9488" stroke-width="2.2" />
          </g>
        `
        )
        .join('');

      const last = coords[coords.length - 1];
      selectedBadge.textContent = `${formatDateInfo(last.dateKey).compactLabel}: ${last.weight.toFixed(1)} lbs`;
      renderChartPointDetail(last);
    } else {
      selectedBadge.textContent = 'No weigh-ins yet';
      renderChartPointDetail(null);
    }

    container.innerHTML = `
      <svg class="weight-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight progress chart with 5-day smoothed trend line">
        <defs>
          <linearGradient id="weightAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#0d9488" stop-opacity="0.2" />
            <stop offset="100%" stop-color="#0d9488" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        ${gridLines}
        ${checkpointLine}
        ${goalLine}
        ${paceLine}
        ${areaPath}
        ${dailyPath}
        ${trendPath}
        ${pointsSvg}
        ${xTicks}
        ${
          entries.length === 0
            ? `<text x="${(pad.left + plotW / 2).toFixed(1)}" y="${(pad.top + plotH / 2 - 4).toFixed(1)}" text-anchor="middle" fill="#64748b" font-size="12" font-weight="600">Log your first weigh-in on the Today tab</text>`
            : ''
        }
      </svg>
    `;

    container.querySelectorAll('[data-chart-date]').forEach((node) => {
      node.addEventListener('click', () => {
        const dateKey = node.dataset.chartDate;
        const match = entries.find((e) => e.dateKey === dateKey);
        if (!match) return;
        selectedBadge.textContent = `${formatDateInfo(match.dateKey).compactLabel}: ${match.weight.toFixed(1)} lbs`;
        selectedBadge.classList.add('active');
        renderChartPointDetail(match);
      });
    });
  }

  // --- Gemini Nutrition Lookup & Parser ---
  function buildGeminiWebPrompt(foodQuery) {
    return `Estimate total calories (kcal) and protein (g) for: "${foodQuery}". Use standard nutrition data (e.g. USDA or restaurant nutrition facts). Reply concisely on one line in this exact format: 250 kcal, 18g protein`;
  }

  function parseRangeOrNumber(raw) {
    const cleaned = String(raw).replace(/,/g, '').trim();
    const rangeMatch = cleaned.match(/^(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)$/i);
    if (rangeMatch) {
      return (parseFloat(rangeMatch[1]) + parseFloat(rangeMatch[2])) / 2;
    }
    const num = parseFloat(cleaned);
    return Number.isNaN(num) ? null : num;
  }

  function parseNutritionText(text) {
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();

    // 1. Try JSON extraction (including fenced ```json blocks)
    const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const obj = JSON.parse(jsonMatch[0]);
        const rawKcal = obj.kcal ?? obj.calories ?? obj.cal;
        const rawPro = obj.protein ?? obj.protein_g ?? obj.proteinGrams ?? obj.p;
        const kcal = rawKcal !== undefined ? parseRangeOrNumber(rawKcal) : null;
        const protein = rawPro !== undefined ? parseRangeOrNumber(rawPro) : 0;
        if (kcal !== null && kcal >= 0) {
          return {
            kcal: Math.round(kcal),
            protein: Math.max(0, Math.round((protein || 0) * 10) / 10),
            note: typeof obj.note === 'string' ? obj.note.trim() : '',
          };
        }
      } catch {
        // Fall through to natural-language parsing
      }
    }

    // 2. Natural-language / Gemini Web reply regex parsing
    const numPat = '(\\d{1,4}(?:,\\d{3})?(?:\\.\\d+)?(?:\\s*(?:-|–|—|to)\\s*\\d{1,4}(?:,\\d{3})?(?:\\.\\d+)?)?)';
    let kcal = null;
    let protein = null;

    const calPatterns = [
      new RegExp(`(?:calories|kcal|cals|energy)\\s*[:\\-–—]?\\s*~?\\s*${numPat}`, 'i'),
      new RegExp(`~?${numPat}\\s*(?:kcal|calories|cals)\\b`, 'i'),
    ];
    for (const pat of calPatterns) {
      const m = trimmed.match(pat);
      if (m) {
        kcal = parseRangeOrNumber(m[1]);
        if (kcal !== null) break;
      }
    }

    const proPatterns = [
      new RegExp(`protein\\s*[:\\-–—]?\\s*~?\\s*${numPat}\\s*(?:g|grams?)?`, 'i'),
      new RegExp(`~?${numPat}\\s*(?:g|grams?)\\s*(?:of\\s*)?(?:protein|p\\b)`, 'i'),
    ];
    for (const pat of proPatterns) {
      const m = trimmed.match(pat);
      if (m) {
        protein = parseRangeOrNumber(m[1]);
        if (protein !== null) break;
      }
    }

    if (kcal === null && protein === null) return null;
    return {
      kcal: kcal !== null ? Math.max(0, Math.round(kcal)) : null,
      protein: protein !== null ? Math.max(0, Math.round(protein * 10) / 10) : 0,
      note: '',
    };
  }

  function showGeminiResultIn(boxId, html, tone = 'info') {
    const box = $(boxId);
    box.className = 'gemini-result-box';
    if (tone === 'warn') box.classList.add('warn');
    if (tone === 'error') box.classList.add('error');
    box.innerHTML = html;
    box.hidden = false;
  }

  function hideGeminiResultIn(boxId) {
    const box = $(boxId);
    box.hidden = true;
    box.innerHTML = '';
  }

  const GEMINI_TARGETS = {
    breakfast: {
      nameInputId: 'customBreakfastNameInput',
      kcalInputId: 'customBreakfastKcalInput',
      proteinInputId: 'customBreakfastProteinInput',
      notesInputId: 'customBreakfastNotesInput',
      apiBtnId: 'breakfastGeminiApiBtn',
      apiBtnLabelId: 'breakfastGeminiBtnLabel',
      resultBoxId: 'breakfastGeminiResultBox',
      pasteBoxId: 'breakfastGeminiPasteBox',
      pasteInputId: 'breakfastGeminiPasteInput',
      submitVerb: 'Save & Pick',
      placeholderHint: 'Enter a breakfast first (e.g., Oatmeal & berries)',
    },
    lunch: {
      nameInputId: 'customLunchNameInput',
      kcalInputId: 'customLunchKcalInput',
      proteinInputId: 'customLunchProteinInput',
      notesInputId: 'customLunchNotesInput',
      apiBtnId: 'lunchGeminiApiBtn',
      apiBtnLabelId: 'lunchGeminiBtnLabel',
      resultBoxId: 'lunchGeminiResultBox',
      pasteBoxId: 'lunchGeminiPasteBox',
      pasteInputId: 'lunchGeminiPasteInput',
      submitVerb: 'Save & Pick',
      placeholderHint: 'Enter a lunch first (e.g., Chicken Caesar wrap)',
    },
    extra: {
      nameInputId: 'customNameInput',
      kcalInputId: 'customKcalInput',
      proteinInputId: 'customProteinInput',
      notesInputId: null,
      apiBtnId: 'geminiApiLookupBtn',
      apiBtnLabelId: 'geminiLookupBtnLabel',
      resultBoxId: 'geminiResultBox',
      pasteBoxId: 'geminiPasteBox',
      pasteInputId: 'geminiPasteInput',
      submitVerb: 'Add',
      placeholderHint: 'Enter a food item first (e.g., 2 tbsp peanut butter)',
    },
    dinner: {
      nameInputId: 'customDinnerNameInput',
      kcalInputId: 'customDinnerKcalInput',
      proteinInputId: 'customDinnerProteinInput',
      notesInputId: 'customDinnerNotesInput',
      apiBtnId: 'dinnerGeminiApiBtn',
      apiBtnLabelId: 'dinnerGeminiBtnLabel',
      resultBoxId: 'dinnerGeminiResultBox',
      pasteBoxId: 'dinnerGeminiPasteBox',
      pasteInputId: 'dinnerGeminiPasteInput',
      submitVerb: 'Save & Pick',
      placeholderHint: 'Enter a dinner first (e.g., Chicken & garden salad)',
    },
  };

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function handleGeminiApiLookup(targetKey = 'extra') {
    const cfg = GEMINI_TARGETS[targetKey];
    const foodQuery = $(cfg.nameInputId).value.trim();
    if (!foodQuery) {
      showToast(cfg.placeholderHint);
      $(cfg.nameInputId).focus();
      return;
    }

    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      const setupId = `inlineSetupKeyBtn_${targetKey}`;
      const webId = `inlineUseWebBtn_${targetKey}`;
      showGeminiResultIn(
        cfg.resultBoxId,
        `<div><strong>No Gemini API key saved yet.</strong> Add a free Google AI Studio key for 1-tap auto-fill, or use Gemini Web right now.</div>
         <div class="gemini-result-actions">
           <button type="button" class="mini-action-btn" id="${setupId}">Add Free API Key</button>
           <button type="button" class="text-link-btn" id="${webId}">Open Gemini Web instead</button>
         </div>`,
        'warn'
      );
      const setupBtn = $(setupId);
      const webBtn = $(webId);
      if (setupBtn) {
        setupBtn.addEventListener('click', () => {
          switchTab('plan');
          setTimeout(() => $('geminiApiKeyInput').focus(), 50);
        });
      }
      if (webBtn) {
        webBtn.addEventListener('click', () => handleGeminiWebLookup(targetKey));
      }
      return;
    }

    if (isLookingUpGemini) return;
    isLookingUpGemini = true;
    const btn = $(cfg.apiBtnId);
    const label = $(cfg.apiBtnLabelId);
    btn.disabled = true;
    label.textContent = 'Looking up…';
    hideGeminiResultIn(cfg.resultBoxId);

    let model = getGeminiModel();
    let usedSearch = isGeminiSearchEnabled();
    const promptText = [
      `Find accurate standard nutrition facts (USDA or restaurant nutrition info) for: "${foodQuery}".`,
      `Return ONLY a raw JSON object (no extra commentary) with keys:`,
      `{"kcal": <integer total calories>, "protein": <number grams of protein to 1 decimal>, "note": "<brief 3-8 word serving note>"}`,
    ].join('\n');

    const callGenerate = async (targetModel, withSearch) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const body = {
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
      };
      if (withSearch) {
        body.tools = [{ google_search: {} }];
      } else {
        body.generationConfig = { responseMimeType: 'application/json' };
      }
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      return { ok: response.ok, status: response.status, data };
    };

    try {
      let result = await callGenerate(model, usedSearch);

      // 1. If Search grounding hit quota/free-tier limit, retry immediately without Search tool
      if (!result.ok && usedSearch) {
        usedSearch = false;
        result = await callGenerate(model, false);
      }

      // 2. If this model is unavailable or has 0 free-tier quota, try other available Flash models
      if (!result.ok) {
        const errMsg = (result.data && result.data.error && result.data.error.message) || '';
        const shouldTryOtherModel =
          result.status === 404 ||
          result.status === 429 ||
          /not found|no longer available|deprecated|not supported|quota/i.test(errMsg);

        if (shouldTryOtherModel) {
          const tried = new Set([model]);
          const candidates = ['gemini-3.5-flash-lite', 'gemini-flash-latest'];
          try {
            const liveModels = await fetchAvailableGeminiModels(apiKey);
            liveModels.forEach((m) => {
              if (!candidates.includes(m.id)) candidates.push(m.id);
            });
          } catch {
            // proceed with static fallback candidates
          }

          for (const candidateModel of candidates) {
            if (tried.has(candidateModel)) continue;
            tried.add(candidateModel);
            const attempt = await callGenerate(candidateModel, false);
            if (attempt.ok) {
              model = candidateModel;
              usedSearch = false;
              setGeminiModel(model);
              renderGeminiModelSelect();
              result = attempt;
              break;
            }
          }
        }
      }

      if (!result.ok) {
        const apiMsg =
          result.data && result.data.error && result.data.error.message
            ? result.data.error.message
            : `HTTP ${result.status}`;
        const quotaHint =
          result.status === 429 || /quota/i.test(apiMsg)
            ? ' Your AI Studio project has 0 remaining API quota (common when billing is off on new keys). Use Ask Gemini Web below for free!'
            : '';
        throw new Error(`${apiMsg}${quotaHint}`);
      }

      const data = result.data;

      const candidate = data.candidates && data.candidates[0];
      const parts = (candidate && candidate.content && candidate.content.parts) || [];
      const fullText = parts.map((p) => p.text || '').join('\n').trim();
      const parsed = parseNutritionText(fullText);

      if (!parsed || parsed.kcal === null) {
        throw new Error('Could not parse calories from Gemini response.');
      }

      $(cfg.kcalInputId).value = String(parsed.kcal);
      $(cfg.proteinInputId).value = String(parsed.protein);
      if (cfg.notesInputId && parsed.note && !$(cfg.notesInputId).value.trim()) {
        $(cfg.notesInputId).value = parsed.note;
      }

      // Extract grounded web sources if present
      const chunks = (candidate && candidate.groundingMetadata && candidate.groundingMetadata.groundingChunks) || [];
      const seenUrls = new Set();
      const sourcesHtml = chunks
        .filter((c) => c && c.web && c.web.uri && !seenUrls.has(c.web.uri) && seenUrls.add(c.web.uri))
        .slice(0, 3)
        .map((c) => {
          const safeUrl = escapeHtml(c.web.uri);
          const safeTitle = escapeHtml(c.web.title || 'Source');
          return `<a class="gemini-source-chip" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeTitle}</a>`;
        })
        .join('');

      const noteLine = parsed.note ? ` · ${escapeHtml(parsed.note)}` : '';
      const modeTag = usedSearch ? `${escapeHtml(model)} + Search` : escapeHtml(model);
      showGeminiResultIn(
        cfg.resultBoxId,
        `<div><strong>Filled (${modeTag}):</strong> ${parsed.kcal} kcal · ${formatProtein(parsed.protein)} protein${noteLine}</div>
         ${sourcesHtml ? `<div class="gemini-sources">${sourcesHtml}</div>` : ''}`,
        'info'
      );
      showToast(`Filled ${parsed.kcal} kcal · ${formatProtein(parsed.protein)} P`);
    } catch (err) {
      const msg = err && err.message ? err.message : 'Request failed';
      const fbId = `fallbackWebAfterErrBtn_${targetKey}`;
      showGeminiResultIn(
        cfg.resultBoxId,
        `<div><strong>Gemini lookup failed:</strong> ${escapeHtml(msg)}</div>
         <div class="gemini-result-actions">
           <button type="button" class="text-link-btn" id="${fbId}">Try Ask Gemini Web instead</button>
         </div>`,
        'error'
      );
      const fb = $(fbId);
      if (fb) fb.addEventListener('click', () => handleGeminiWebLookup(targetKey));
    } finally {
      isLookingUpGemini = false;
      btn.disabled = false;
      label.textContent = 'Auto-Fill w/ Gemini';
    }
  }

  async function handleGeminiWebLookup(targetKey = 'extra') {
    const cfg = GEMINI_TARGETS[targetKey];
    const foodQuery = $(cfg.nameInputId).value.trim();
    if (!foodQuery) {
      showToast(cfg.placeholderHint);
      $(cfg.nameInputId).focus();
      return;
    }

    const prompt = buildGeminiWebPrompt(foodQuery);
    const copied = await copyTextToClipboard(prompt);

    $(cfg.pasteBoxId).hidden = false;
    $(cfg.pasteInputId).value = '';

    showGeminiResultIn(
      cfg.resultBoxId,
      copied
        ? `<div><strong>Prompt copied!</strong> Paste it into Gemini Web, then paste the reply below to auto-fill kcal &amp; protein.</div>`
        : `<div><strong>Gemini Web opened.</strong> Ask for kcal &amp; protein for "${escapeHtml(foodQuery)}", then paste the reply below.</div>`,
      'info'
    );

    window.open('https://gemini.google.com/app', '_blank', 'noopener,noreferrer');
    showToast(copied ? 'Prompt copied & opened Gemini Web' : 'Opened Gemini Web');
  }

  function applyParsedGeminiPaste(targetKey = 'extra') {
    const cfg = GEMINI_TARGETS[targetKey];
    const raw = $(cfg.pasteInputId).value.trim();
    if (!raw) {
      showToast('Paste a Gemini reply first');
      return;
    }
    const parsed = parseNutritionText(raw);
    if (!parsed || parsed.kcal === null) {
      showGeminiResultIn(
        cfg.resultBoxId,
        `<div>Could not find calories/protein in pasted text. Try pasting a line like <em>"260 kcal, 14g protein"</em>.</div>`,
        'warn'
      );
      return;
    }

    $(cfg.kcalInputId).value = String(parsed.kcal);
    $(cfg.proteinInputId).value = String(parsed.protein);
    $(cfg.pasteBoxId).hidden = true;
    showGeminiResultIn(
      cfg.resultBoxId,
      `<div><strong>Parsed from Gemini Web:</strong> ${parsed.kcal} kcal · ${formatProtein(parsed.protein)} protein. Tap <strong>${cfg.submitVerb}</strong> to log.</div>`,
      'info'
    );
    showToast(`Extracted ${parsed.kcal} kcal · ${formatProtein(parsed.protein)} P`);
  }

  // --- Plan & Backup View ---
  function renderPlanBackupView() {
    const loggedDays = getSortedDayKeys().filter((k) => hasAnyData(state.days[k])).length;
    $('storageStatsText').textContent = `${loggedDays} ${loggedDays === 1 ? 'day' : 'days'} with logged entries`;

    // Sync Goal Weight controls
    const goalWeight = getGoalWeight();
    $('currentGoalBadge').textContent = `${goalWeight} lbs`;
    document.querySelectorAll('[data-goal-preset]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.goalPreset) === goalWeight);
    });
    const customGoalInput = $('customGoalWeightInput');
    if (document.activeElement !== customGoalInput) {
      customGoalInput.value = String(goalWeight);
    }

    // Sync Gemini settings UI
    const hasKey = Boolean(getGeminiApiKey());
    const badge = $('geminiKeyStatusBadge');
    badge.className = `status-pill ${hasKey ? 'status-good' : 'status-neutral'}`;
    badge.textContent = hasKey ? 'API Ready' : 'Web Mode';

    const keyInput = $('geminiApiKeyInput');
    if (document.activeElement !== keyInput) {
      keyInput.value = getGeminiApiKey();
    }
    renderGeminiModelSelect();
    $('geminiSearchGroundingToggle').checked = isGeminiSearchEnabled();

    const refList = $('dinnerReferenceList');
    if (!refList.dataset.rendered) {
      refList.innerHTML = DINNER_ROTATION.map(
        (d) => `
        <div class="dinner-ref-item">
          <div class="dinner-ref-top">
            <strong>${d.dayNum}. ${d.name}</strong>
            <span>${d.kcal} kcal · ${d.protein}g P</span>
          </div>
          <p>${d.plating}</p>
        </div>
      `
      ).join('');
      refList.dataset.rendered = 'true';
    }
  }

  // --- Tabs ---
  function switchTodayPanel(panelName) {
    activeTodayPanel = panelName;
    document.querySelectorAll('.today-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `panel-${panelName}`);
    });
    document.querySelectorAll('[data-today-panel]').forEach((btn) => {
      const isActive = btn.dataset.todayPanel === panelName;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
  }

  function switchTab(tabName) {
    activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${tabName}`);
    });
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (tabName === 'progress') renderProgressView();
    if (tabName === 'plan') renderPlanBackupView();
  }

  // --- Event Binding ---
  function bindEvents() {
    // Date navigation (unlimited across months & years)
    $('prevDayBtn').addEventListener('click', () => {
      state.selectedDate = addDaysToKey(state.selectedDate, -1);
      syncCalendarMonthToSelected();
      saveState();
      renderAll();
    });

    $('nextDayBtn').addEventListener('click', () => {
      state.selectedDate = addDaysToKey(state.selectedDate, 1);
      syncCalendarMonthToSelected();
      saveState();
      renderAll();
    });

    const toggleDrawer = () => {
      const drawer = $('calendarDrawer');
      const willOpen = drawer.hidden;
      if (willOpen) syncCalendarMonthToSelected();
      drawer.hidden = !willOpen;
      $('datePickerTrigger').setAttribute('aria-expanded', String(willOpen));
      if (willOpen) renderCalendarGrid($('headerCalendarGrid'), $('headerCalMonthLabel'), true);
    };

    $('datePickerTrigger').addEventListener('click', toggleDrawer);
    $('jumpTodayBtn').addEventListener('click', () => {
      const todayKey = getTodayDateKey();
      state.selectedDate = todayKey;
      syncCalendarMonthToSelected();
      saveState();
      renderAll();
      showToast(`Jumped to Today (${formatDateInfo(todayKey).compactLabel})`);
    });

    const shiftCalendarMonth = (deltaMonths) => {
      const dt = new Date(calendarViewYear, calendarViewMonth + deltaMonths, 1, 12, 0, 0);
      calendarViewYear = dt.getFullYear();
      calendarViewMonth = dt.getMonth();
      renderCalendarGrid($('headerCalendarGrid'), $('headerCalMonthLabel'), true);
      renderCalendarGrid($('progressCalendarGrid'), $('progressCalMonthLabel'), false);
    };

    $('headerCalPrevMonth').addEventListener('click', () => shiftCalendarMonth(-1));
    $('headerCalNextMonth').addEventListener('click', () => shiftCalendarMonth(1));
    $('progressCalPrevMonth').addEventListener('click', () => shiftCalendarMonth(-1));
    $('progressCalNextMonth').addEventListener('click', () => shiftCalendarMonth(1));

    // Chart date range switcher
    document.querySelectorAll('[data-chart-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        chartRange = btn.dataset.chartRange;
        renderProgressView();
      });
    });

    // Weight goal target buttons & custom input
    const applyGoalWeight = (val) => {
      const num = Math.round(Number(val) * 10) / 10;
      if (Number.isNaN(num) || num < 100 || num >= USER_GOALS.startWeight) {
        showToast(`Enter a goal between 100 and ${USER_GOALS.startWeight - 1} lbs`);
        return;
      }
      state.goalWeight = num;
      saveState();
      renderAll();
      showToast(`Goal weight set to ${num} lbs`);
    };

    document.querySelectorAll('[data-goal-preset]').forEach((btn) => {
      btn.addEventListener('click', () => applyGoalWeight(btn.dataset.goalPreset));
    });

    $('saveGoalWeightBtn').addEventListener('click', () => {
      applyGoalWeight($('customGoalWeightInput').value);
    });

    // Today sub-tabs (Check-In / Breakfast / Lunch / Dinner / Snacks)
    document.querySelectorAll('[data-today-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTodayPanel(btn.dataset.todayPanel);
      });
    });

    // Quick weight pill switches to Check-In panel and focuses weigh-in input
    $('quickWeightPill').addEventListener('click', () => {
      switchTodayPanel('checkin');
      const input = $('todayWeightInput');
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus();
    });

    // Activity toggles
    $('toggleMorningWalkBtn').addEventListener('click', () => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.activity.morningWalk = !dayLog.activity.morningWalk;
      if (dayLog.activity.morningWalk && dayLog.activity.walkKm < USER_GOALS.morningWalkKm) {
        dayLog.activity.walkKm = USER_GOALS.morningWalkKm;
      } else if (!dayLog.activity.morningWalk && dayLog.activity.walkKm === USER_GOALS.morningWalkKm && !dayLog.activity.walk3km) {
        dayLog.activity.walkKm = 0;
      }
      saveState();
      renderAll();
    });

    $('toggleWalk3kmBtn').addEventListener('click', () => {
      const dayLog = getDayLog(state.selectedDate);
      const currentlyDone = dayLog.activity.walk3km || dayLog.activity.walkKm >= USER_GOALS.walkMinKm;
      if (!currentlyDone) {
        dayLog.activity.walk3km = true;
        if (dayLog.activity.walkKm < USER_GOALS.walkMinKm) {
          dayLog.activity.walkKm = USER_GOALS.walkMinKm;
        }
      } else {
        dayLog.activity.walk3km = false;
        dayLog.activity.walkKm = dayLog.activity.morningWalk ? USER_GOALS.morningWalkKm : 0;
      }
      saveState();
      renderAll();
    });

    $('toggleWorkoutBtn').addEventListener('click', () => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.activity.workout30m = !dayLog.activity.workout30m;
      saveState();
      renderAll();
    });

    $('walkMinusBtn').addEventListener('click', () => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.activity.walkKm = Math.max(0, Math.round((dayLog.activity.walkKm - 0.5) * 10) / 10);
      dayLog.activity.walk3km = dayLog.activity.walkKm >= USER_GOALS.walkMinKm;
      if (dayLog.activity.walkKm < USER_GOALS.morningWalkKm) {
        dayLog.activity.morningWalk = false;
      }
      saveState();
      renderAll();
    });

    $('walkPlusBtn').addEventListener('click', () => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.activity.walkKm = Math.min(30, Math.round((dayLog.activity.walkKm + 0.5) * 10) / 10);
      dayLog.activity.walk3km = dayLog.activity.walkKm >= USER_GOALS.walkMinKm;
      saveState();
      renderAll();
    });

    // Weight input & nudges
    const saveCurrentWeight = () => {
      const rawVal = $('todayWeightInput').value.trim();
      const dayLog = getDayLog(state.selectedDate);
      if (rawVal === '') {
        dayLog.weight = null;
        saveState();
        renderAll();
        showToast('Weight cleared for this day');
        return;
      }
      const parsed = parseFloat(rawVal);
      if (Number.isNaN(parsed) || parsed < 100 || parsed > 400) {
        showToast('Enter a valid weight (100–400 lbs)');
        return;
      }
      dayLog.weight = Math.round(parsed * 10) / 10;
      saveState();
      renderAll();
      showToast(`Saved ${dayLog.weight.toFixed(1)} lbs for ${formatDateInfo(state.selectedDate).compactLabel}`);
    };

    $('saveWeightBtn').addEventListener('click', saveCurrentWeight);
    $('todayWeightInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveCurrentWeight();
        $('todayWeightInput').blur();
      }
    });

    const nudgeWeight = (delta) => {
      const input = $('todayWeightInput');
      const dayLog = getDayLog(state.selectedDate);
      const latest = getLatestWeightEntry();
      const base =
        input.value.trim() !== ''
          ? parseFloat(input.value)
          : dayLog.weight !== null
            ? dayLog.weight
            : latest
              ? latest.weight
              : USER_GOALS.startWeight;
      const next = Math.round((base + delta) * 10) / 10;
      input.value = next.toFixed(1);
      dayLog.weight = next;
      saveState();
      renderAll();
    };

    $('weightNudgeDown').addEventListener('click', () => nudgeWeight(-0.2));
    $('weightNudgeUp').addEventListener('click', () => nudgeWeight(0.2));

    // One-tap Workout Day / Rest Day baseline presets
    const applyDayPreset = (kind) => {
      const dayLog = getDayLog(state.selectedDate);
      const hasExistingAnchor = Boolean(
        dayLog.breakfast || dayLog.postWorkout.fairlife || dayLog.postWorkout.yogurt || dayLog.lunch.turkeySandwich || dayLog.lunch.customLunchId
      );
      if (hasExistingAnchor && !window.confirm(`Apply ${kind === 'workout' ? 'Workout Day' : 'Rest Day'} baseline anchors to ${formatDateInfo(state.selectedDate).compactLabel}?`)) {
        return;
      }

      dayLog.breakfast = kind === 'workout' ? 'vector' : 'eggs_toast';
      dayLog.postWorkout.fairlife = true;
      dayLog.postWorkout.yogurt = true;
      dayLog.lunch.turkeySandwich = true;
      dayLog.lunch.customLunchId = null;
      dayLog.drinks.coffeeCups = 2;
      dayLog.drinks.biosteel = true;
      dayLog.drinks.waterLiters = Math.max(dayLog.drinks.waterLiters || 0, 2.0);
      if (kind === 'workout') {
        dayLog.snacks.almonds = false;
      }
      saveState();
      renderAll();
      showToast(kind === 'workout' ? 'Pre-filled Workout Day baseline — pick dinner!' : 'Pre-filled Rest Day baseline — pick dinner!');
    };

    $('presetWorkoutDayBtn').addEventListener('click', () => applyDayPreset('workout'));
    $('presetRestDayBtn').addEventListener('click', () => applyDayPreset('rest'));

    // Water tracker buttons
    const adjustWater = (delta) => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.drinks.waterLiters = Math.max(0, Math.min(10, Math.round(((dayLog.drinks.waterLiters || 0) + delta) * 10) / 10));
      saveState();
      renderAll();
    };
    $('waterMinusBtn').addEventListener('click', () => adjustWater(-0.5));
    $('waterPlusHalfBtn').addEventListener('click', () => adjustWater(0.5));
    $('waterPlusOneBtn').addEventListener('click', () => adjustWater(1.0));

    // Daily note input
    $('dayNotesInput').addEventListener('input', (e) => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.notes = e.target.value.slice(0, 140);
      saveState();
    });

    // Shared Gemini lookup binder for Breakfast, Lunch, Dinner, and Extras
    const bindGeminiLookupTarget = (targetKey, { apiBtn, webBtn, parseBtn, closeBtn, copyBtn, pasteInput, nameInput }) => {
      $(apiBtn).addEventListener('click', () => handleGeminiApiLookup(targetKey));
      $(webBtn).addEventListener('click', () => handleGeminiWebLookup(targetKey));
      $(parseBtn).addEventListener('click', () => applyParsedGeminiPaste(targetKey));
      $(closeBtn).addEventListener('click', () => {
        $(GEMINI_TARGETS[targetKey].pasteBoxId).hidden = true;
      });
      $(copyBtn).addEventListener('click', async () => {
        const food = $(nameInput).value.trim();
        if (!food) return;
        const ok = await copyTextToClipboard(buildGeminiWebPrompt(food));
        showToast(ok ? 'Prompt copied to clipboard' : 'Copy failed — please copy manually');
      });
      $(pasteInput).addEventListener('paste', () => {
        setTimeout(() => {
          const parsed = parseNutritionText($(pasteInput).value);
          if (parsed && parsed.kcal !== null) {
            applyParsedGeminiPaste(targetKey);
          }
        }, 30);
      });
    };

    // Custom Breakfast form
    bindGeminiLookupTarget('breakfast', {
      apiBtn: 'breakfastGeminiApiBtn',
      webBtn: 'breakfastGeminiWebBtn',
      parseBtn: 'parseBreakfastPasteBtn',
      closeBtn: 'closeBreakfastPasteBtn',
      copyBtn: 'copyBreakfastPromptBtn',
      pasteInput: 'breakfastGeminiPasteInput',
      nameInput: 'customBreakfastNameInput',
    });

    $('customBreakfastForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('customBreakfastNameInput').value.trim().slice(0, 80);
      const kcal = parseInt($('customBreakfastKcalInput').value, 10);
      const protein = parseFloat($('customBreakfastProteinInput').value) || 0;
      const details = $('customBreakfastNotesInput').value.trim().slice(0, 160);
      if (!name || Number.isNaN(kcal) || kcal < 0) return;

      const roundedPro = Math.max(0, Math.round(protein * 10) / 10);
      const list = state.customBreakfasts || [];
      let item = list.find((b) => b.name.toLowerCase() === name.toLowerCase());
      if (item) {
        item.name = name;
        item.kcal = kcal;
        item.protein = roundedPro;
        item.details = details;
      } else {
        item = {
          id: `custom_bf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          kcal,
          protein: roundedPro,
          details,
        };
        list.push(item);
        state.customBreakfasts = list;
      }

      getDayLog(state.selectedDate).breakfast = item.id;

      $('customBreakfastNameInput').value = '';
      $('customBreakfastKcalInput').value = '';
      $('customBreakfastProteinInput').value = '';
      $('customBreakfastNotesInput').value = '';
      $('breakfastGeminiPasteInput').value = '';
      $('breakfastGeminiPasteBox').hidden = true;
      hideGeminiResultIn('breakfastGeminiResultBox');
      $('customBreakfastDetails').open = false;

      saveState();
      renderAll();
      showToast(`Saved & selected "${name}" (${kcal} kcal · ${formatProtein(roundedPro)} P)`);
    });

    // Custom Lunch form
    bindGeminiLookupTarget('lunch', {
      apiBtn: 'lunchGeminiApiBtn',
      webBtn: 'lunchGeminiWebBtn',
      parseBtn: 'parseLunchPasteBtn',
      closeBtn: 'closeLunchPasteBtn',
      copyBtn: 'copyLunchPromptBtn',
      pasteInput: 'lunchGeminiPasteInput',
      nameInput: 'customLunchNameInput',
    });

    $('customLunchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('customLunchNameInput').value.trim().slice(0, 80);
      const kcal = parseInt($('customLunchKcalInput').value, 10);
      const protein = parseFloat($('customLunchProteinInput').value) || 0;
      const details = $('customLunchNotesInput').value.trim().slice(0, 160);
      if (!name || Number.isNaN(kcal) || kcal < 0) return;

      const roundedPro = Math.max(0, Math.round(protein * 10) / 10);
      const list = state.customLunches || [];
      let item = list.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (item) {
        item.name = name;
        item.kcal = kcal;
        item.protein = roundedPro;
        item.details = details;
      } else {
        item = {
          id: `custom_lunch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          kcal,
          protein: roundedPro,
          details,
        };
        list.push(item);
        state.customLunches = list;
      }

      const dayLog = getDayLog(state.selectedDate);
      dayLog.lunch.customLunchId = item.id;
      dayLog.lunch.turkeySandwich = false;
      dayLog.lunch.mayo = 'none';
      dayLog.lunch.cheese = 'none';

      $('customLunchNameInput').value = '';
      $('customLunchKcalInput').value = '';
      $('customLunchProteinInput').value = '';
      $('customLunchNotesInput').value = '';
      $('lunchGeminiPasteInput').value = '';
      $('lunchGeminiPasteBox').hidden = true;
      hideGeminiResultIn('lunchGeminiResultBox');
      $('customLunchDetails').open = false;

      saveState();
      renderAll();
      showToast(`Saved & selected "${name}" (${kcal} kcal · ${formatProtein(roundedPro)} P)`);
    });

    // Dinner dropdown & custom dinner form
    $('dinnerSelect').addEventListener('change', (e) => {
      const dayLog = getDayLog(state.selectedDate);
      dayLog.dinnerId = e.target.value || null;
      saveState();
      renderAll();
    });

    $('tweakDinnerBtn').addEventListener('click', () => {
      const dayLog = getDayLog(state.selectedDate);
      const selected = getAllDinners().find((d) => d.id === dayLog.dinnerId);
      if (!selected) return;
      $('customDinnerDetails').open = true;
      $('customDinnerNameInput').value = selected.name;
      $('customDinnerKcalInput').value = String(selected.kcal);
      $('customDinnerProteinInput').value = String(selected.protein);
      $('customDinnerNotesInput').value = selected.plating || '';
      hideGeminiResultIn('dinnerGeminiResultBox');
      $('customDinnerNameInput').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('customDinnerNameInput').focus();
    });

    bindGeminiLookupTarget('dinner', {
      apiBtn: 'dinnerGeminiApiBtn',
      webBtn: 'dinnerGeminiWebBtn',
      parseBtn: 'parseDinnerPasteBtn',
      closeBtn: 'closeDinnerPasteBtn',
      copyBtn: 'copyDinnerPromptBtn',
      pasteInput: 'dinnerGeminiPasteInput',
      nameInput: 'customDinnerNameInput',
    });

    $('customDinnerForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('customDinnerNameInput').value.trim().slice(0, 80);
      const kcal = parseInt($('customDinnerKcalInput').value, 10);
      const protein = parseFloat($('customDinnerProteinInput').value) || 0;
      const plating = $('customDinnerNotesInput').value.trim().slice(0, 160);
      if (!name || Number.isNaN(kcal) || kcal < 0) return;

      const roundedPro = Math.max(0, Math.round(protein * 10) / 10);
      const customs = state.customDinners || [];
      const existing = customs.find((d) => d.name.toLowerCase() === name.toLowerCase());
      let dinnerObj;
      if (existing) {
        existing.name = name;
        existing.kcal = kcal;
        existing.protein = roundedPro;
        existing.plating = plating;
        dinnerObj = existing;
      } else {
        dinnerObj = {
          id: `custom_dinner_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          kcal,
          protein: roundedPro,
          plating,
        };
        customs.push(dinnerObj);
        state.customDinners = customs;
      }

      const dayLog = getDayLog(state.selectedDate);
      dayLog.dinnerId = dinnerObj.id;

      $('customDinnerNameInput').value = '';
      $('customDinnerKcalInput').value = '';
      $('customDinnerProteinInput').value = '';
      $('customDinnerNotesInput').value = '';
      $('dinnerGeminiPasteInput').value = '';
      $('dinnerGeminiPasteBox').hidden = true;
      hideGeminiResultIn('dinnerGeminiResultBox');
      $('customDinnerDetails').open = false;

      saveState();
      renderAll();
      showToast(`Saved & selected "${name}" (${kcal} kcal · ${formatProtein(roundedPro)} P)`);
    });

    // Custom extra item form & Gemini lookup
    bindGeminiLookupTarget('extra', {
      apiBtn: 'geminiApiLookupBtn',
      webBtn: 'geminiWebLookupBtn',
      parseBtn: 'parseGeminiPasteBtn',
      closeBtn: 'closeGeminiPasteBtn',
      copyBtn: 'copyGeminiPromptBtn',
      pasteInput: 'geminiPasteInput',
      nameInput: 'customNameInput',
    });

    // Gemini settings controls
    $('toggleKeyVisibilityBtn').addEventListener('click', () => {
      const input = $('geminiApiKeyInput');
      const isPassword = input.type === 'password';
      input.type = isPassword ? 'text' : 'password';
      $('toggleKeyVisibilityBtn').textContent = isPassword ? 'Hide' : 'Show';
    });

    $('saveGeminiKeyBtn').addEventListener('click', () => {
      const val = $('geminiApiKeyInput').value.trim();
      setGeminiApiKey(val);
      setGeminiModel($('geminiModelSelect').value);
      renderPlanBackupView();
      showToast(val ? 'Gemini API key saved locally' : 'Gemini API key cleared');
    });

    $('clearGeminiKeyBtn').addEventListener('click', () => {
      setGeminiApiKey('');
      $('geminiApiKeyInput').value = '';
      renderPlanBackupView();
      showToast('Gemini API key removed');
    });

    $('geminiModelSelect').addEventListener('change', (e) => {
      setGeminiModel(e.target.value);
      showToast(`Model set to ${e.target.value}`);
    });

    $('geminiSearchGroundingToggle').addEventListener('change', (e) => {
      setGeminiSearchEnabled(e.target.checked);
      showToast(e.target.checked ? 'Google Search grounding enabled' : 'Standard Gemini mode (Free-tier friendly)');
    });

    $('refreshModelsBtn').addEventListener('click', async () => {
      const apiKey = $('geminiApiKeyInput').value.trim() || getGeminiApiKey();
      if (!apiKey) {
        showToast('Enter your API key first to load live models');
        $('geminiApiKeyInput').focus();
        return;
      }
      const btn = $('refreshModelsBtn');
      btn.disabled = true;
      btn.textContent = '…';
      try {
        const models = await fetchAvailableGeminiModels(apiKey);
        if (models.length && !models.some((m) => m.id === getGeminiModel())) {
          setGeminiModel(models[0].id);
        }
        renderGeminiModelSelect();
        showToast(`Loaded ${models.length} Flash models`);
      } catch (err) {
        showToast(`Could not load models: ${err.message || 'error'}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Refresh';
      }
    });

    $('customItemForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const name = $('customNameInput').value.trim().slice(0, 80);
      const kcal = parseInt($('customKcalInput').value, 10);
      const protein = parseFloat($('customProteinInput').value) || 0;
      if (!name || Number.isNaN(kcal) || kcal < 0) return;

      const roundedPro = Math.max(0, Math.round(protein * 10) / 10);

      // Save into reusable extras library (update if same name already exists)
      const savedExtras = state.savedExtras || [];
      let saved = savedExtras.find((se) => se.name.toLowerCase() === name.toLowerCase());
      if (saved) {
        saved.name = name;
        saved.kcal = kcal;
        saved.protein = roundedPro;
      } else {
        saved = {
          id: `extra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          kcal,
          protein: roundedPro,
        };
        savedExtras.push(saved);
        state.savedExtras = savedExtras;
      }

      const dayLog = getDayLog(state.selectedDate);
      const existingIdx = findLoggedSavedExtraIndex(dayLog, saved);
      if (existingIdx !== -1) {
        dayLog.customItems[existingIdx] = {
          ...dayLog.customItems[existingIdx],
          savedId: saved.id,
          name: saved.name,
          kcal: saved.kcal,
          protein: saved.protein,
        };
      } else {
        dayLog.customItems.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          savedId: saved.id,
          name: saved.name,
          kcal: saved.kcal,
          protein: saved.protein,
        });
      }

      $('customNameInput').value = '';
      $('customKcalInput').value = '';
      $('customProteinInput').value = '';
      $('geminiPasteInput').value = '';
      $('geminiPasteBox').hidden = true;
      hideGeminiResultIn('geminiResultBox');
      $('customExtraDetails').open = false;
      saveState();
      renderAll();
      showToast(`Saved & logged "${name}" (+${kcal} kcal)`);
    });

    // Copy previous day & clear day
    $('copyPrevDayBtn').addEventListener('click', () => {
      const prevKey = addDaysToKey(state.selectedDate, -1);
      const prevLog = state.days[prevKey];
      if (!prevLog || !hasAnyData(prevLog)) {
        showToast(`${formatDateInfo(prevKey).compactLabel} has no logged data`);
        return;
      }
      const copy = JSON.parse(JSON.stringify(prevLog));
      // Keep today's weight untouched so user logs fresh weigh-in
      copy.weight = getDayLog(state.selectedDate).weight;
      state.days[state.selectedDate] = normalizeDayLog(copy, state.customDinners, state.customBreakfasts, state.customLunches);
      saveState();
      renderAll();
      showToast(`Copied meals & activity from ${formatDateInfo(prevKey).compactLabel}`);
    });

    $('clearDayBtn').addEventListener('click', () => {
      const lbl = formatDateInfo(state.selectedDate).compactLabel;
      if (!window.confirm(`Clear all meals, activity, and weight for ${lbl}?`)) return;
      state.days[state.selectedDate] = createEmptyDayLog();
      saveState();
      renderAll();
      showToast(`Cleared ${lbl}`);
    });

    // Export JSON backup
    $('exportJsonBtn').addEventListener('click', () => {
      const payload = {
        app: 'weight-macro-tracker',
        exportedAt: new Date().toISOString(),
        version: 4,
        selectedDate: state.selectedDate,
        goalWeight: getGoalWeight(),
        savedExtras: state.savedExtras || [],
        customBreakfasts: state.customBreakfasts || [],
        customLunches: state.customLunches || [],
        customDinners: state.customDinners || [],
        days: state.days,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `macro-tracker-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('Backup JSON exported');
    });

    // Import JSON backup
    $('importJsonInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || typeof parsed !== 'object' || !parsed.days || typeof parsed.days !== 'object') {
            throw new Error('Invalid backup format');
          }
          const importedSavedExtras = normalizeSavedExtras(parsed.savedExtras);
          const importedCustomBreakfasts = normalizeCustomMeals(parsed.customBreakfasts, 'custom_bf');
          const importedCustomLunches = normalizeCustomMeals(parsed.customLunches, 'custom_lunch');
          const importedCustomDinners = normalizeCustomDinners(parsed.customDinners);
          const importedDays = {};
          let count = 0;
          Object.keys(parsed.days).forEach((key) => {
            if (isValidDateKey(key) && parsed.days[key]) {
              importedDays[key] = normalizeDayLog(parsed.days[key], importedCustomDinners, importedCustomBreakfasts, importedCustomLunches);
              if (hasAnyData(importedDays[key])) count++;
            }
          });
          state.savedExtras = importedSavedExtras;
          state.customBreakfasts = importedCustomBreakfasts;
          state.customLunches = importedCustomLunches;
          state.customDinners = importedCustomDinners;
          state.days = importedDays;
          if (typeof parsed.goalWeight === 'number' && parsed.goalWeight >= 100 && parsed.goalWeight < USER_GOALS.startWeight) {
            state.goalWeight = Math.round(parsed.goalWeight * 10) / 10;
          }
          if (isValidDateKey(parsed.selectedDate)) {
            state.selectedDate = parsed.selectedDate;
          } else if (Number.isInteger(parsed.selectedDay) && parsed.selectedDay >= 1 && parsed.selectedDay <= 31) {
            state.selectedDate = getJanDateKey(parsed.selectedDay);
          }
          syncCalendarMonthToSelected();
          saveState();
          renderAll();
          showToast(`Imported backup (${count} logged days)`);
        } catch {
          showToast('Import failed: invalid JSON backup file');
        } finally {
          e.target.value = '';
        }
      };
      reader.readAsText(file);
    });

    // Reset all data
    $('resetAllDataBtn').addEventListener('click', () => {
      if (!window.confirm('Reset ALL logged data? Consider exporting a JSON backup first.')) return;
      state = createDefaultState();
      syncCalendarMonthToSelected();
      saveState();
      renderAll();
      showToast('All data reset');
    });

    // Bottom navigation tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchTab(btn.dataset.tab);
      });
    });
  }

  // --- Offline Service Worker Registration ---
  function registerServiceWorker() {
    const statusEl = $('pwaOfflineStatus');
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      if (statusEl) statusEl.textContent = 'Offline caching activates automatically when hosted over HTTPS';
      return;
    }
    navigator.serviceWorker
      .register('./sw.js')
      .then(() => {
        if (statusEl) statusEl.textContent = 'Offline PWA active — works offline & installable on Android';
      })
      .catch(() => {
        // silent fallback
      });
  }

  // --- Init ---
  bindEvents();
  renderAll();
  registerServiceWorker();
})();
