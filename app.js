// ===================================================================
// LaserCraft — Frontend logic
// Replace API_URL with your deployed Google Apps Script Web App URL.
// ===================================================================
const API_URL = 'https://script.google.com/macros/s/YOUR_DEPLOYMENT_ID/exec';

const ADMIN_CREDS = { user: 'admindim', pass: 'lasercraft2026' };
const ADMIN_TOKEN = 'lasercraft2026-admindim'; // must match ADMIN_TOKEN in code.gs

const SERVICES = {
  caliper: { label: 'Гальмівні суппорти', price: 400, duration: 1 },
  rim:     { label: 'Диски (Wheel Rims)', price: 600, duration: 2 },
  body:    { label: 'Кузов / складне чищення', price: 1200, duration: 4 },
  mobile:  { label: 'Мобільний виїзд (за адресою)', price: 600, duration: 2 },
};

const DAY_START = 9;   // 09:00
const DAY_END = 19;    // last bookable slot ends by 19:00

let state = {
  orders: [],
  reviews: [],
  promos: [],
  appliedPromo: null,   // { code, discountPercent }
  selectedDate: null,
  selectedTime: null,
  isAdmin: false,
};

// ---------------------------------------------------------------
// THEME
// ---------------------------------------------------------------
function initTheme() {
  const saved = localStorage.getItem('lc-theme');
  const isLight = saved === 'light';
  document.documentElement.classList.toggle('light', isLight);
  updateThemeIcon(isLight);

  document.getElementById('themeToggle').addEventListener('click', () => {
    const nowLight = !document.documentElement.classList.contains('light');
    document.documentElement.classList.toggle('light', nowLight);
    localStorage.setItem('lc-theme', nowLight ? 'light' : 'dark');
    updateThemeIcon(nowLight);
  });
}
function updateThemeIcon(isLight) {
  document.getElementById('iconMoon').classList.toggle('hidden', isLight);
  document.getElementById('iconSun').classList.toggle('hidden', !isLight);
}

// ---------------------------------------------------------------
// BEFORE / AFTER SLIDERS
// ---------------------------------------------------------------
function initBeforeAfterSliders() {
  const sliders = [document.getElementById('heroSlider'), ...document.querySelectorAll('[data-ba]')]
    .filter(Boolean);

  sliders.forEach(slider => {
    const afterWrap = slider.querySelector('.ba-after-wrap');
    const handle = slider.querySelector('.ba-handle');
    const range = slider.querySelector('.ba-range');

    function setPosition(pct) {
      pct = Math.max(0, Math.min(100, pct));
      afterWrap.style.width = pct + '%';
      handle.style.left = pct + '%';
      range.value = pct;
    }

    range.addEventListener('input', () => setPosition(Number(range.value)));

    // Allow dragging anywhere on the slider, not just the native range track
    let dragging = false;
    const getPct = (clientX) => {
      const rect = slider.getBoundingClientRect();
      return ((clientX - rect.left) / rect.width) * 100;
    };
    slider.addEventListener('pointerdown', (e) => { dragging = true; setPosition(getPct(e.clientX)); });
    window.addEventListener('pointermove', (e) => { if (dragging) setPosition(getPct(e.clientX)); });
    window.addEventListener('pointerup', () => dragging = false);

    setPosition(50);
  });
}

// ---------------------------------------------------------------
// PHONE MASK (+380 (XX) XXX-XX-XX)
// ---------------------------------------------------------------
function initPhoneMask() {
  const input = document.getElementById('bPhone');
  input.addEventListener('input', () => {
    let digits = input.value.replace(/\D/g, '');
    if (digits.startsWith('380')) digits = digits.slice(3);
    else if (digits.startsWith('0')) digits = digits.slice(1);
    digits = digits.slice(0, 9);

    let out = '+380';
    if (digits.length > 0) out += ' (' + digits.slice(0, 2);
    if (digits.length >= 2) out += ')';
    if (digits.length > 2) out += ' ' + digits.slice(2, 5);
    if (digits.length > 5) out += '-' + digits.slice(5, 7);
    if (digits.length > 7) out += '-' + digits.slice(7, 9);
    input.value = out;
  });
  input.addEventListener('focus', () => { if (!input.value) input.value = '+380 '; });
}

// ---------------------------------------------------------------
// SERVICE SELECT -> address field + price
// ---------------------------------------------------------------
function initServiceSelect() {
  const select = document.getElementById('bService');
  const addressWrap = document.getElementById('addressWrap');
  const addressInput = document.getElementById('bAddress');

  select.addEventListener('change', () => {
    const isMobile = select.value === 'mobile';
    addressInput.required = isMobile;

    if (isMobile) {
      addressWrap.classList.remove('hidden');
      // restart the animation every time it opens
      addressWrap.classList.remove('animate-slide-down');
      void addressWrap.offsetWidth; // force reflow so the class re-applies cleanly
      addressWrap.classList.add('animate-slide-down');
    } else {
      addressWrap.classList.add('hidden');
      addressWrap.classList.remove('animate-slide-down');
      addressInput.value = '';
    }
    renderTimeSlots();
    updatePriceDisplay();
  });
}

// ---------------------------------------------------------------
// FLATPICKR DATE
// ---------------------------------------------------------------
function initDatePicker() {
  flatpickr('#bDate', {
    minDate: 'today',
    dateFormat: 'Y-m-d',
    altInput: true,
    altFormat: 'd.m.Y',
    locale: { firstDayOfWeek: 1 },
    onChange: (selectedDates, dateStr) => {
      state.selectedDate = dateStr;
      state.selectedTime = null;
      document.getElementById('bTime').value = '';
      renderTimeSlots();
    },
  });
}

// ---------------------------------------------------------------
// TIME SLOT GENERATION & LOCKING
// ---------------------------------------------------------------
function generateSlots(durationHours) {
  const slots = [];
  for (let h = DAY_START; h + durationHours <= DAY_END; h++) {
    slots.push(`${String(h).padStart(2, '0')}:00`);
  }
  return slots;
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

function slotsOverlap(timeA, durA, timeB, durB) {
  const startA = toMinutes(timeA), endA = startA + durA * 60;
  const startB = toMinutes(timeB), endB = startB + durB * 60;
  return startA < endB && startB < endA;
}

function renderTimeSlots() {
  const container = document.getElementById('timeSlots');
  const serviceKey = document.getElementById('bService').value;

  if (!state.selectedDate || !serviceKey) {
    container.innerHTML = '<span class="text-muted text-xs col-span-3">Спочатку оберіть дату та послугу</span>';
    return;
  }

  const duration = SERVICES[serviceKey].duration;
  const slots = generateSlots(duration);
  const dayOrders = state.orders.filter(o => o.date === state.selectedDate);

  container.innerHTML = '';
  slots.forEach(slot => {
    const isBooked = dayOrders.some(o =>
      slotsOverlap(slot, duration, o.time, Number(o.durationHours) || 1)
    );
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = slot;
    btn.disabled = isBooked;
    btn.className = isBooked
      ? 'py-2 rounded-lg border border-app text-muted cursor-not-allowed opacity-40'
      : 'py-2 rounded-lg border border-app hover:border-accent hover:text-accent transition-colors';
    if (slot === state.selectedTime) {
      btn.classList.add('!border-accent', '!text-accent', 'bg-accent/10');
    }
    btn.addEventListener('click', () => {
      state.selectedTime = slot;
      document.getElementById('bTime').value = slot;
      renderTimeSlots();
    });
    container.appendChild(btn);
  });
}

// ---------------------------------------------------------------
// PRICING + PROMO
// ---------------------------------------------------------------
function getBasePrice() {
  const serviceKey = document.getElementById('bService').value;
  if (!serviceKey) return 0;
  return SERVICES[serviceKey].price;
}

function updatePriceDisplay() {
  const base = getBasePrice();
  const originalEl = document.getElementById('priceOriginal');
  const finalEl = document.getElementById('priceFinal');

  if (!base) {
    finalEl.textContent = '— грн';
    originalEl.classList.add('hidden');
    return;
  }

  if (state.appliedPromo) {
    const discounted = Math.round(base * (1 - state.appliedPromo.discountPercent / 100));
    originalEl.textContent = base + ' грн';
    originalEl.classList.remove('hidden');
    finalEl.textContent = discounted + ' грн';
  } else {
    originalEl.classList.add('hidden');
    finalEl.textContent = base + ' грн';
  }
}

async function applyPromo() {
  const code = document.getElementById('bPromo').value.trim();
  const msgEl = document.getElementById('promoMsg');
  if (!code) return;

  msgEl.classList.remove('hidden');
  msgEl.textContent = 'Перевірка...';
  msgEl.style.color = 'var(--text-muted)';

  try {
    const res = await apiPost({ action: 'validatePromo', code });
    if (res.valid) {
      state.appliedPromo = { code: code.toUpperCase(), discountPercent: res.discountPercent };
      msgEl.textContent = `Промокод застосовано: -${res.discountPercent}%`;
      msgEl.style.color = 'var(--accent)';
    } else {
      state.appliedPromo = null;
      msgEl.textContent = res.reason || 'Недійсний промокод';
      msgEl.style.color = 'var(--danger)';
    }
  } catch (err) {
    msgEl.textContent = 'Помилка перевірки промокоду. Спробуйте пізніше.';
    msgEl.style.color = 'var(--danger)';
  }
  updatePriceDisplay();
}

// ---------------------------------------------------------------
// BOOKING SUBMIT
// ---------------------------------------------------------------
function initBookingForm() {
  document.getElementById('applyPromoBtn').addEventListener('click', applyPromo);

  document.getElementById('bookingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('bookingMsg');
    const btn = document.getElementById('submitBookingBtn');

    const name = document.getElementById('bName').value.trim();
    const phone = document.getElementById('bPhone').value.trim();
    const serviceKey = document.getElementById('bService').value;
    const address = document.getElementById('bAddress').value.trim();
    const date = state.selectedDate;
    const time = state.selectedTime;

    if (!name || !phone || !serviceKey || !date || !time) {
      showFormMsg(msgEl, 'Будь ласка, заповніть усі обов\u2019язкові поля та оберіть час.', true);
      return;
    }
    if (serviceKey === 'mobile' && !address) {
      showFormMsg(msgEl, 'Вкажіть адресу для виїзду майстра.', true);
      return;
    }
    if (!/^\+380 \(\d{2}\) \d{3}-\d{2}-\d{2}$/.test(phone)) {
      showFormMsg(msgEl, 'Перевірте формат номера телефону.', true);
      return;
    }

    const base = getBasePrice();
    const final = state.appliedPromo
      ? Math.round(base * (1 - state.appliedPromo.discountPercent / 100))
      : base;

    const payload = {
      name, phone, service: SERVICES[serviceKey].label,
      date, time, durationHours: SERVICES[serviceKey].duration,
      address, promoCode: state.appliedPromo ? state.appliedPromo.code : '',
      priceOriginal: base, priceFinal: final,
    };

    btn.disabled = true;
    btn.textContent = 'Надсилання...';

    try {
      const res = await apiPost({ action: 'createOrder', data: payload });
      if (res.success) {
        showFormMsg(msgEl, 'Заявку прийнято! Ми зв\u2019яжемося з вами для підтвердження.', false);
        showToast('Запис створено успішно ✓');
        document.getElementById('bookingForm').reset();
        state.selectedDate = null;
        state.selectedTime = null;
        state.appliedPromo = null;
        document.getElementById('addressWrap').classList.add('hidden');
        document.getElementById('promoMsg').classList.add('hidden');
        await loadData();
        updatePriceDisplay();
      } else {
        showFormMsg(msgEl, res.error || 'Цей час уже зайнято. Оберіть інший.', true);
        await loadData();
        renderTimeSlots();
      }
    } catch (err) {
      showFormMsg(msgEl, 'Не вдалося надіслати заявку. Перевірте з\u2019єднання та спробуйте ще раз.', true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Підтвердити запис';
    }
  });
}

function showFormMsg(el, text, isError) {
  el.textContent = text;
  el.classList.remove('hidden');
  el.style.color = isError ? 'var(--danger)' : 'var(--accent)';
}

// ---------------------------------------------------------------
// REVIEWS
// ---------------------------------------------------------------
function initReviewForm() {
  const starContainer = document.getElementById('starInput');
  starContainer.querySelectorAll('.star-input').forEach(star => {
    star.addEventListener('click', () => {
      const rating = Number(star.dataset.star);
      starContainer.dataset.rating = rating;
      starContainer.querySelectorAll('.star-input').forEach(s => {
        s.classList.toggle('text-accent', Number(s.dataset.star) <= rating);
        s.classList.toggle('text-muted', Number(s.dataset.star) > rating);
      });
    });
  });

  document.getElementById('reviewForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById('reviewMsg');
    const name = document.getElementById('rName').value.trim();
    const text = document.getElementById('rText').value.trim();
    const rating = Number(starContainer.dataset.rating);

    if (!name || !text || !rating) {
      showFormMsg(msgEl, 'Заповніть ім\u2019я, текст відгуку та оцінку.', true);
      return;
    }

    try {
      const res = await apiPost({ action: 'createReview', data: { name, text, rating } });
      if (res.success) {
        showFormMsg(msgEl, 'Дякуємо за відгук!', false);
        showToast('Відгук опубліковано ✓');
        document.getElementById('reviewForm').reset();
        starContainer.dataset.rating = 0;
        starContainer.querySelectorAll('.star-input').forEach(s => { s.classList.remove('text-accent'); s.classList.add('text-muted'); });
        await loadData();
        renderReviews();
      } else {
        showFormMsg(msgEl, res.error || 'Не вдалося опублікувати відгук.', true);
      }
    } catch (err) {
      showFormMsg(msgEl, 'Помилка з\u2019єднання. Спробуйте пізніше.', true);
    }
  });
}

function renderReviews() {
  const grid = document.getElementById('reviewsGrid');
  if (!state.reviews.length) {
    grid.innerHTML = '<div class="text-center col-span-full text-muted text-sm py-8">Поки немає відгуків. Будьте першими!</div>';
    return;
  }
  grid.innerHTML = state.reviews.slice().reverse().map(r => `
    <div class="bg-surface border border-app rounded-2xl p-6">
      <div class="flex text-accent mb-3">${'★'.repeat(Number(r.rating))}${'☆'.repeat(5 - Number(r.rating))}</div>
      <p class="text-sm mb-4">${escapeHtml(r.text)}</p>
      <p class="font-mono text-xs text-muted">${escapeHtml(r.name)}</p>
    </div>
  `).join('');
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = String(str);
  return div.innerHTML;
}

// ---------------------------------------------------------------
// TOAST
// ---------------------------------------------------------------
function showToast(text) {
  const toast = document.getElementById('toast');
  toast.textContent = text;
  toast.className = 'fixed bottom-6 right-6 z-[100] max-w-sm px-5 py-3 rounded-xl bg-accent text-slate-950 font-semibold shadow-lg toast-enter';
  setTimeout(() => { toast.classList.add('hidden'); }, 3500);
}

// ---------------------------------------------------------------
// API HELPERS
// ---------------------------------------------------------------
async function apiPost(body) {
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // avoids CORS preflight on Apps Script
    body: JSON.stringify(body),
  });
  return res.json();
}

async function apiGet() {
  const res = await fetch(API_URL);
  return res.json();
}

async function loadData() {
  try {
    const data = await apiGet();
    state.orders = data.orders || [];
    state.reviews = data.reviews || [];
    state.promos = data.promos || [];
  } catch (err) {
    console.error('Failed to load data from backend:', err);
  }
}

// ---------------------------------------------------------------
// ADMIN DASHBOARD
// ---------------------------------------------------------------
function initAdmin() {
  const overlay = document.getElementById('adminOverlay');
  const openBtn = document.getElementById('openAdminBtn');
  const closeBtn = document.getElementById('closeAdminBtn');

  const openAdmin = () => {
    overlay.classList.remove('hidden');
    if (state.isAdmin) showAdminDashboard();
  };

  openBtn.addEventListener('click', openAdmin);
  closeBtn.addEventListener('click', () => overlay.classList.add('hidden'));

  if (location.hash === '#admin') openAdmin();
  window.addEventListener('hashchange', () => { if (location.hash === '#admin') openAdmin(); });

  document.getElementById('adminLoginForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const user = document.getElementById('adminUser').value.trim();
    const pass = document.getElementById('adminPass').value;
    const errorEl = document.getElementById('adminLoginError');

    if (user === ADMIN_CREDS.user && pass === ADMIN_CREDS.pass) {
      state.isAdmin = true;
      sessionStorage.setItem('lc-admin', '1');
      errorEl.classList.add('hidden');
      showAdminDashboard();
    } else {
      errorEl.classList.remove('hidden');
    }
  });

  document.getElementById('adminLogoutBtn').addEventListener('click', () => {
    state.isAdmin = false;
    sessionStorage.removeItem('lc-admin');
    document.getElementById('adminDashboard').classList.add('hidden');
    document.getElementById('adminLogin').classList.remove('hidden');
    document.getElementById('adminUser').value = '';
    document.getElementById('adminPass').value = '';
  });

  // restore session within the same tab
  if (sessionStorage.getItem('lc-admin') === '1') {
    state.isAdmin = true;
  }

  document.querySelectorAll('.admin-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach(t => {
        t.classList.remove('border-accent', 'text-accent');
        t.classList.add('border-transparent', 'text-muted');
      });
      tab.classList.add('border-accent', 'text-accent');
      tab.classList.remove('border-transparent', 'text-muted');

      document.querySelectorAll('.admin-panel').forEach(p => p.classList.add('hidden'));
      document.getElementById('tab' + capitalize(tab.dataset.tab)).classList.remove('hidden');
    });
  });

  document.getElementById('orderSearch').addEventListener('input', renderOrdersTable);
  document.getElementById('orderDateFilter').addEventListener('input', renderOrdersTable);

  document.getElementById('promoCreateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('promoCode').value.trim();
    const discountPercent = Number(document.getElementById('promoDiscount').value);
    const maxUses = Number(document.getElementById('promoMax').value);
    if (!code || !discountPercent || !maxUses) return;

    try {
      await apiPost({ action: 'managePromos', token: ADMIN_TOKEN, data: { op: 'create', code, discountPercent, maxUses } });
      showToast('Промокод створено ✓');
      document.getElementById('promoCreateForm').reset();
      await loadData();
      renderPromosTable();
    } catch (err) {
      showToast('Помилка створення промокоду');
    }
  });
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function showAdminDashboard() {
  document.getElementById('adminLogin').classList.add('hidden');
  document.getElementById('adminDashboard').classList.remove('hidden');
  renderOrdersTable();
  renderAdminReviews();
  renderPromosTable();
}

function renderOrdersTable() {
  const search = document.getElementById('orderSearch').value.toLowerCase();
  const dateFilter = document.getElementById('orderDateFilter').value;
  const tbody = document.getElementById('ordersTableBody');
  const emptyEl = document.getElementById('ordersEmpty');

  let rows = state.orders.slice().reverse();
  if (search) {
    rows = rows.filter(o =>
      String(o.name).toLowerCase().includes(search) ||
      String(o.phone).toLowerCase().includes(search) ||
      String(o.address).toLowerCase().includes(search)
    );
  }
  if (dateFilter) rows = rows.filter(o => o.date === dateFilter);

  emptyEl.classList.toggle('hidden', rows.length > 0);
  tbody.innerHTML = rows.map(o => `
    <tr class="border-b border-app">
      <td class="py-3 pr-4 font-mono whitespace-nowrap">${escapeHtml(o.date)} ${escapeHtml(o.time)}</td>
      <td class="py-3 pr-4">${escapeHtml(o.name)}</td>
      <td class="py-3 pr-4 font-mono">${escapeHtml(o.phone)}</td>
      <td class="py-3 pr-4">${escapeHtml(o.service)}</td>
      <td class="py-3 pr-4">${escapeHtml(o.address) || '—'}</td>
      <td class="py-3 pr-4 font-mono">${escapeHtml(o.priceFinal)} грн</td>
      <td class="py-3 pr-4">
        <button data-id="${escapeHtml(o.id)}" class="del-order-btn text-xs px-3 py-1.5 rounded-lg border" style="border-color:var(--danger); color:var(--danger)">Видалити заявку</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.del-order-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Видалити цю заявку?')) return;
      await apiPost({ action: 'deleteOrder', token: ADMIN_TOKEN, id: btn.dataset.id });
      await loadData();
      renderOrdersTable();
      renderTimeSlots();
      showToast('Заявку видалено');
    });
  });
}

function renderAdminReviews() {
  const list = document.getElementById('adminReviewsList');
  const emptyEl = document.getElementById('reviewsEmpty');
  const rows = state.reviews.slice().reverse();
  emptyEl.classList.toggle('hidden', rows.length > 0);

  list.innerHTML = rows.map(r => `
    <div class="bg-surface-raised border border-app rounded-xl p-4 flex items-start justify-between gap-4">
      <div>
        <div class="flex text-accent text-sm mb-1">${'★'.repeat(Number(r.rating))}${'☆'.repeat(5 - Number(r.rating))}</div>
        <p class="text-sm mb-1">${escapeHtml(r.text)}</p>
        <p class="font-mono text-xs text-muted">${escapeHtml(r.name)}</p>
      </div>
      <button data-id="${escapeHtml(r.id)}" class="del-review-btn shrink-0 text-xs px-3 py-1.5 rounded-lg font-semibold text-white" style="background:var(--danger)">Видалити відгук</button>
    </div>
  `).join('');

  list.querySelectorAll('.del-review-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Видалити цей відгук?')) return;
      await apiPost({ action: 'deleteReview', token: ADMIN_TOKEN, id: btn.dataset.id });
      await loadData();
      renderAdminReviews();
      renderReviews();
      showToast('Відгук видалено');
    });
  });
}

function renderPromosTable() {
  const tbody = document.getElementById('promosTableBody');
  const emptyEl = document.getElementById('promosEmpty');
  emptyEl.classList.toggle('hidden', state.promos.length > 0);

  tbody.innerHTML = state.promos.slice().reverse().map(p => `
    <tr class="border-b border-app">
      <td class="py-3 pr-4 font-mono">${escapeHtml(p.code)}</td>
      <td class="py-3 pr-4">${escapeHtml(p.discountPercent)}%</td>
      <td class="py-3 pr-4 font-mono">${escapeHtml(p.usedCount)} / ${escapeHtml(p.maxUses)}</td>
      <td class="py-3 pr-4">${String(p.active).toLowerCase() === 'true' ? '<span class="text-accent">Активний</span>' : '<span class="text-muted">Вимкнено</span>'}</td>
      <td class="py-3 pr-4">
        <button data-id="${escapeHtml(p.id)}" class="del-promo-btn text-xs px-3 py-1.5 rounded-lg border" style="border-color:var(--danger); color:var(--danger)">Видалити</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.del-promo-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (!confirm('Видалити цей промокод?')) return;
      await apiPost({ action: 'managePromos', token: ADMIN_TOKEN, data: { op: 'delete', id: btn.dataset.id } });
      await loadData();
      renderPromosTable();
      showToast('Промокод видалено');
    });
  });
}

// ---------------------------------------------------------------
// INIT
// ---------------------------------------------------------------
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  initBeforeAfterSliders();
  initPhoneMask();
  initServiceSelect();
  initDatePicker();
  initBookingForm();
  initReviewForm();
  initAdmin();

  document.getElementById('bService').addEventListener('change', updatePriceDisplay);

  await loadData();
  renderReviews();
  renderTimeSlots();
});
