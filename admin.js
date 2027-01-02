/**
 * Royal Sleep - Admin Dashboard
 * Requires: supabase-js v2, supabase-config.js
 */
(() => {
  'use strict';

  const cfg = window.SUPABASE_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from((root || document).querySelectorAll(sel));

  const state = {
    supabase: null,
    user: null,
    products: [],
    orders: [],
    editingProductId: null,
    settings: null,
    reviews: [],
    notifications: [],
    audit: [],
    isAdmin: true,
  };

  // -----------------------------
  // Helpers
  // -----------------------------
  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  async function copyToClipboard(text) {
    try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }

  function showAlert(msg, type = 'info') {
    const el = $('adminAlert');
    if (!el) return;
    el.textContent = msg;
    el.className = 'alert ' + type;
    el.style.display = 'block';
  }
  function hideAlert() {
    const el = $('adminAlert');
    if (el) { el.style.display = 'none'; el.textContent = ''; }
  }

  function setNote(id, msg, type = '') {
    const el = $(id);
    if (!el) return;
    el.textContent = msg;
    el.className = 'form-note' + (type ? ' ' + type : '');
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtMoney(n) {
    const num = Number(n) || 0;
    return num.toLocaleString('ar-EG') + ' ج.م';
  }

  function fmtDate(iso) {
    if (!iso) return '-';
    try {
      const d = new Date(iso);
      return d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
    } catch { return iso; }
  }

  function isConfigured() {
    return cfg.url && cfg.anonKey &&
      !cfg.url.includes('PUT-YOUR') &&
      !cfg.anonKey.includes('PUT-YOUR');
  }

  function getCategoryLabel(value) {
    const map = {
      connected: 'سوست متصلة',
      pocket: 'سوست منفصلة',
      medical: 'مراتب طبية',
      pillows: 'مخدات',
      bedding: 'مفروشات',
    };
    return map[value] || value || '-';
  }

  function parseSizes(input) {
    // Supports:
    // 1) JSON array: [{"label":"100×195","price":4475}, ...]
    // 2) Lines or comma-separated: "100×195=4475, 120×195=5200"
    // 3) Simple labels: "100×195, 120×195" (keeps compatibility)
    const raw = String(input || '').trim();
    if (!raw) return [];
    if (raw.startsWith('[')) {
      try {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          return arr.map(item => {
            if (item && typeof item === 'object') {
              const label = String(item.label || item.size || item.name || '').trim();
              const price = item.price === '' || item.price === undefined || item.price === null ? undefined : Number(item.price);
              const oldPrice = item.oldPrice === '' || item.oldPrice === undefined || item.oldPrice === null ? undefined : Number(item.oldPrice);
              const out = { label };
              if (Number.isFinite(price)) out.price = price;
              if (Number.isFinite(oldPrice)) out.oldPrice = oldPrice;
              return label ? out : null;
            }
            const label = String(item || '').trim();
            return label ? label : null;
          }).filter(Boolean);
        }
      } catch (_) { /* fall back */ }
    }
    return raw
      .split(/\n|,/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(token => {
        const m = token.match(/^(.+?)(?:\s*(?:=|:|\||-)\s*)(\d+(?:\.\d+)?)(?:\s*(?:\||,)\s*(\d+(?:\.\d+)?))?\s*$/);
        if (m) {
          const label = m[1].trim();
          const price = Number(m[2]);
          const oldPrice = m[3] ? Number(m[3]) : undefined;
          const out = { label };
          if (Number.isFinite(price)) out.price = price;
          if (Number.isFinite(oldPrice)) out.oldPrice = oldPrice;
          return out;
        }
        return token;
      });
  }

  function normalizeProduct(row) {
    return {
      ...row,
      price: row.price === null || row.price === undefined ? 0 : Number(row.price),
      old_price: row.old_price === null || row.old_price === undefined || row.old_price === '' ? null : Number(row.old_price),
      sizes: Array.isArray(row.sizes) ? row.sizes : [],
      sort_order: Number(row.sort_order || 100),
      is_active: row.is_active !== false,
    };
  }

  // -----------------------------
  // Auth
  // -----------------------------
  async function initAuth() {
    const { data: { session } } = await state.supabase.auth.getSession();
    handleSession(session);
    state.supabase.auth.onAuthStateChange((_event, session2) => {
      handleSession(session2);
    });
  }

  function handleSession(session) {
    const prevId = state.user ? state.user.id : null;
    state.user = session?.user || null;
    const overlay = $('loginOverlay');
    if (state.user) {
      overlay.classList.remove('open');
      hideAlert();
      if (state.user.id !== prevId) {
        checkAdminAccess().then(ok => { if (ok) loadAll(); });
      }
    } else {
      stopOrderWatch();
      overlay.classList.add('open');
    }
  }

  async function login(email, password) {
    const { error } = await state.supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  // Allow-list: لو الجدول فيه إيميلات، أي مستخدم غير موجود يُمنع من الدخول.
  // لو التحديث لسه مش شغّال، الدالة مش موجودة ونسمح بالدخول (السلوك القديم).
  async function checkAdminAccess() {
    state.isAdmin = true;
    try {
      const { data, error } = await state.supabase.rpc('is_admin');
      if (error) {
        if (/could not find|does not exist|PGRST202|404/i.test(String(error.message || ''))) return true;
        console.warn('is_admin check failed', error);
        return true;
      }
      state.isAdmin = data === true;
    } catch (e) { console.warn('is_admin check failed', e); }
    if (!state.isAdmin) {
      showAlert('حسابك غير مصرّح له بالدخول للوحة التحكم. تواصل مع مدير الموقع.', 'error');
      await state.supabase.auth.signOut();
    }
    return state.isAdmin;
  }

  async function logout() {
    await state.supabase.auth.signOut();
  }

  // -----------------------------
  // Tabs
  // -----------------------------
  function switchTab(tab) {
    $$('.nav-item[data-tab]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
    $$('.tab-panel').forEach(panel => {
      panel.classList.toggle('active', panel.id === 'tab-' + tab);
    });
    const titles = { products: 'المنتجات', orders: 'الطلبات', reviews: 'التقييمات', notifications: 'التنبيهات', audit: 'سجل التغييرات', settings: 'إعدادات الموقع' };
    $('pageTitle').textContent = titles[tab] || 'لوحة التحكم';
    $('addProductBtn').style.display = tab === 'products' ? '' : 'none';
  }

  // -----------------------------
  // Products
  // -----------------------------
  async function loadProducts() {
    const tbody = $('productsTableBody');
    tbody.innerHTML = '<tr><td colspan="6" class="table-empty">جاري التحميل...</td></tr>';
    const { data, error } = await state.supabase
      .from('products')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false });
    if (error) {
      tbody.innerHTML = `<tr><td colspan="6" class="table-empty">تعذر تحميل المنتجات: ${esc(error.message)}</td></tr>`;
      return;
    }
    state.products = (data || []).map(normalizeProduct);
    renderProducts();
    updateStats();
  }

  function renderProducts() {
    const tbody = $('productsTableBody');
    const q = ($('productSearch').value || '').trim().toLowerCase();
    const list = state.products.filter(p => {
      if (!q) return true;
      return (p.name || '').toLowerCase().includes(q) ||
             (p.category_label || '').toLowerCase().includes(q) ||
             (p.tagline || '').toLowerCase().includes(q);
    });

    $('productsCount').textContent = state.products.length + ' منتج';

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">لا توجد منتجات. اضغط "إضافة منتج" لبدء إضافة أول منتج.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(p => {
      const img = p.image_url
        ? `<img class="product-thumb" src="${esc(p.image_url)}" alt="${esc(p.name)}" loading="lazy">`
        : `<div class="product-thumb placeholder" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg></div>`;
      const status = p.is_active
        ? '<span class="badge badge-green">ظاهر</span>'
        : '<span class="badge badge-gray">مخفي</span>';
      const oldPrice = p.old_price ? `<span class="price-old">${fmtMoney(p.old_price)}</span>` : '';
      const hasOffer = p.old_price && Number(p.old_price) > Number(p.price);
      const offerBadge = hasOffer ? '<span class="badge badge-gold">عرض</span>' : '<span style="color:#999">—</span>';

      return `
        <tr>
          <td>
            <div class="product-cell">
              ${img}
              <div>
                <p class="product-cell-name">${esc(p.name)}</p>
                <p class="product-cell-sub">${esc(p.tagline || 'بدون وصف')}</p>
              </div>
            </div>
          </td>
          <td>${esc(p.category_label || getCategoryLabel(p.category))}</td>
          <td><span class="price-main">${fmtMoney(p.price)}</span>${oldPrice}</td>
          <td>${offerBadge}</td>
          <td>${status}</td>
          <td>
            <div class="actions">
              <button class="action-btn" data-edit-product="${esc(p.id)}">تعديل</button>
              <button class="action-btn" data-toggle-product="${esc(p.id)}">${p.is_active ? 'إخفاء' : 'إظهار'}</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    $$('.action-btn[data-edit-product]').forEach(btn => {
      btn.addEventListener('click', () => openProductModal(btn.getAttribute('data-edit-product')));
    });
    $$('.action-btn[data-toggle-product]').forEach(btn => {
      btn.addEventListener('click', () => toggleProductActive(btn.getAttribute('data-toggle-product')));
    });
  }

    function normalizeSizeItems(rawSizes) {
    const arr = Array.isArray(rawSizes) ? rawSizes : parseSizes(rawSizes);
    return arr.map(rawItem => {
      let item = rawItem;
      if (typeof item === 'string') {
        const t = item.trim();
        if (t.startsWith('{')) { try { item = JSON.parse(t); } catch {} }
      }
      if (item && typeof item === 'object') {
        return {
          label: String(item.label || item.size || item.name || '').trim(),
          price: (item.price === undefined || item.price === null || item.price === '') ? '' : Number(item.price),
          oldPrice: (item.oldPrice === undefined || item.oldPrice === null || item.oldPrice === '') ? '' : Number(item.oldPrice),
          qty: (item.qty === undefined || item.qty === null || item.qty === '') ? '' : Math.max(0, Math.floor(Number(item.qty))),
        };
      }
      const str = String(item || '').trim();
      if (!str) return null;
      const m = str.match(/^(.+?)(?:\s*(?:=|:|\||-)\s*)(\d+(?:\.\d+)?)(?:\s*(?:\||,)\s*(\d+(?:\.\d+)?))?\s*$/);
      if (m) return { label: m[1].trim(), price: Number(m[2]), oldPrice: m[3] ? Number(m[3]) : '', qty: '' };
      return { label: str, price: '', oldPrice: '', qty: '' };
    }).filter(x => x && (x.label !== '' || x.price !== '' || x.oldPrice !== '' || x.qty !== ''));
  }

  function readSizeRows() {
    const wrap = $('sizesEditor');
    if (!wrap) return [];
    return $$('.size-row', wrap).map(row => ({
      label: row.querySelector('[data-size-label]')?.value.trim() || '',
      price: row.querySelector('[data-size-price]')?.value ?? '',
      oldPrice: row.querySelector('[data-size-old-price]')?.value ?? '',
      qty: row.querySelector('[data-size-qty]')?.value ?? ''
    }));
  }

  function renderSizeRows(items) {
    const wrap = $('sizesEditor');
    if (!wrap) return;
    const normalized = (items && items.length)
      ? items.map(it => {
          if (it && typeof it === 'object') {
            return {
              label: String(it.label || '').trim(),
              price: (it.price === undefined || it.price === null) ? '' : it.price,
              oldPrice: (it.oldPrice === undefined || it.oldPrice === null) ? '' : it.oldPrice,
              qty: (it.qty === undefined || it.qty === null) ? '' : it.qty,
            };
          }
          const n = normalizeSizeItems([it]);
          return n[0] || { label: String(it || ''), price: '', oldPrice: '', qty: '' };
        })
      : [{ label: '', price: '', oldPrice: '', qty: '' }];
    const list = normalized.length ? normalized : [{ label: '', price: '', oldPrice: '', qty: '' }];

    wrap.innerHTML = list.map((item) =>
      '<div class="size-row" data-size-row>' +
        '<div><span class="field-label">المقاس</span><input class="field-input" data-size-label placeholder="مثال: 100 x 195" value="' + esc(item.label || '') + '"></div>' +
        '<div><span class="field-label">السعر (ج.م)</span><input class="field-input" data-size-price type="number" min="0" step="0.01" placeholder="0" value="' + (item.price === '' || item.price === undefined ? '' : esc(item.price)) + '"></div>' +
        '<div><span class="field-label">السعر قبل الخصم</span><input class="field-input" data-size-old-price type="number" min="0" step="0.01" placeholder="-" value="' + (item.oldPrice === '' || item.oldPrice === undefined ? '' : esc(item.oldPrice)) + '"></div>' +
        '<div><span class="field-label">الكمية (فارغ=مفتوح)</span><input class="field-input" data-size-qty type="number" min="0" step="1" placeholder="∞" value="' + (item.qty === '' || item.qty === undefined ? '' : esc(item.qty)) + '"></div>' +
        '<button type="button" class="size-row-remove" data-remove-size-row>حذف</button>' +
      '</div>'
    ).join('');

    $$('.size-row-remove', wrap).forEach(btn => {
      btn.addEventListener('click', () => {
        const rows = $$('.size-row', wrap);
        if (rows.length <= 1) {
          rows[0].querySelectorAll('input').forEach(i => i.value = '');
          syncSizesHidden();
          return;
        }
        btn.closest('.size-row')?.remove();
        syncSizesHidden();
      });
    });
    $$('[data-size-label],[data-size-price],[data-size-old-price],[data-size-qty]', wrap).forEach(inp => {
      inp.addEventListener('input', syncSizesHidden);
    });
    syncSizesHidden();
  }

  function collectSizeItems() {
    const rows = readSizeRows();
    const items = [];
    rows.forEach(row => {
      const label = String(row.label || '').trim();
      if (!label) return;
      const priceRaw = row.price;
      const oldRaw = row.oldPrice;
      const qtyRaw = row.qty;
      const hasPrice = priceRaw !== '' && priceRaw !== null && priceRaw !== undefined && Number.isFinite(Number(priceRaw));
      const hasOld = oldRaw !== '' && oldRaw !== null && oldRaw !== undefined && Number.isFinite(Number(oldRaw));
      const hasQty = qtyRaw !== '' && qtyRaw !== null && qtyRaw !== undefined && Number.isFinite(Number(qtyRaw));
      const obj = { label };
      if (hasPrice) obj.price = Number(priceRaw);
      if (hasOld) obj.oldPrice = Number(oldRaw);
      if (hasQty) obj.qty = Math.max(0, Math.floor(Number(qtyRaw)));
      if (!hasPrice && !hasOld && !hasQty) { items.push(label); return; }
      items.push(obj);
    });
    return items;
  }

  function syncSizesHidden() {
    const hidden = $('p_sizes');
    if (!hidden) return;
    hidden.value = JSON.stringify(collectSizeItems());
  }

  function addSizeRow() {
    const wrap = $('sizesEditor');
    if (!wrap) return;
    const current = readSizeRows();
    current.push({ label: '', price: '', oldPrice: '', qty: '' });
    renderSizeRows(current);
    const last = wrap.querySelector('.size-row:last-child input[data-size-label]');
    if (last) last.focus();
  }

function openProductModal(productId = null) {
    state.editingProductId = productId;
    const modal = $('productModal');
    const form = $('productForm');
    const deleteBtn = $('deleteProductBtn');
    setNote('productFormNote', '');

    if (productId) {
      const p = state.products.find(x => x.id === productId);
      if (!p) return;
      $('productModalTitle').textContent = 'تعديل المنتج';
      $('productId').value = p.id;
      $('p_name').value = p.name || '';
      $('p_category').value = p.category || 'connected';
      $('p_category_label').value = p.category_label || '';
      $('p_tagline').value = p.tagline || '';
      $('p_price').value = p.price ?? '';
      $('p_old_price').value = p.old_price ?? '';
      renderSizeRows(normalizeSizeItems(p.sizes || []));
      $('p_badge').value = p.badge || '';
      $('p_sort_order').value = p.sort_order ?? 100;
      $('p_is_active').value = String(p.is_active !== false);
      if ($('p_stock_status')) $('p_stock_status').value = p.stock_status || 'in_stock';
      if ($('p_related_ids')) $('p_related_ids').value = Array.isArray(p.related_ids) ? p.related_ids.join(',') : (p.related_ids || '');
      $('p_image_url').value = p.image_url || '';
      setGalleryItems(Array.isArray(p.gallery) && p.gallery.length ? p.gallery : (p.image_url ? [{type:'image', url:p.image_url}] : []));
      if ($('p_video_url')) $('p_video_url').value = p.video_url || '';
      deleteBtn.style.display = '';
      if ($('duplicateProductBtn')) $('duplicateProductBtn').style.display = '';
    } else {
      $('productModalTitle').textContent = 'إضافة منتج';
      form.reset();
      $('productId').value = '';
      $('p_category').value = 'connected';
      $('p_category_label').value = 'سوست متصل';
      $('p_sort_order').value = 100;
      $('p_is_active').value = 'true';
      if ($('p_stock_status')) $('p_stock_status').value = 'in_stock';
      if ($('p_related_ids')) $('p_related_ids').value = '';
      $('p_image_url').value = '';
      if ($('p_video_url')) $('p_video_url').value = '';
      if ($('p_gallery_json')) $('p_gallery_json').value = '[]';
      renderSizeRows([]);
      deleteBtn.style.display = 'none';
      if ($('duplicateProductBtn')) $('duplicateProductBtn').style.display = 'none';
      renderMediaGallery();
    }

    modal.classList.add('open');
  }

  function closeProductModal() {
    $('productModal').classList.remove('open');
    state.editingProductId = null;
    $('productForm').reset();
    setNote('productFormNote', '');
    setGalleryItems([]);
  }

  function adminVideoEmbedInfo(url) {
    const s = String(url || '').trim();
    const yt = s.match(/^(?:https?:)?\/\/(?:www\.|m\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/))([\w-]{6,})/i);
    if (yt) return { thumb: 'https://i.ytimg.com/vi/' + yt[1] + '/hqdefault.jpg' };
    return null;
  }
  function isSupportedVideoUrl(url) {
    return /\.(mp4|webm|ogg|mov|m4v)(\?|#|$)/i.test(String(url || '').trim()) || !!adminVideoEmbedInfo(url);
  }

  function normalizeGalleryInput(items) {
    const out = [];
    (Array.isArray(items) ? items : []).forEach((item) => {
      if (!item) return;
      const url = String(item.url || '').trim();
      if (!url) return;
      const isVideo = isSupportedVideoUrl(url);
      out.push({ type: isVideo ? 'video' : 'image', url });
    });
    return out;
  }

  function getGalleryItems() {
    try { return normalizeGalleryInput(JSON.parse($('p_gallery_json')?.value || '[]')); }
    catch { return []; }
  }

  function setGalleryItems(items) {
    const normalized = normalizeGalleryInput(items);
    const firstImage = (normalized.find(x => x.type === 'image') || {}).url || '';
    const firstVideo = (normalized.find(x => x.type === 'video') || {}).url || '';
    const g = $('p_gallery_json'); if (g) g.value = JSON.stringify(normalized);
    const img = $('p_image_url'); if (img) img.value = firstImage || (normalized[0]?.url || '');
    const vid = $('p_video_url'); if (vid) vid.value = firstVideo;
    renderMediaGallery();
  }

  function renderMediaGallery() {
    const wrap = $('mediaGallery');
    if (!wrap) return;
    const items = getGalleryItems();
    if (!items.length) {
      wrap.innerHTML = '<div class="media-empty">لا توجد صور/فيديو بعد. ارفع ملفات أو أضف رابط.</div>';
      return;
    }
    wrap.innerHTML = items.map((m, i) => {
      const embed = m.type === 'video' ? adminVideoEmbedInfo(m.url) : null;
      const thumb = m.type === 'video'
        ? (embed
          ? `<div class="media-thumb media-thumb-video"><img class="video-thumb-img" src="${esc(embed.thumb)}" alt="فيديو" loading="lazy"><span class="media-badge">فيديو</span></div>`
          : `<div class="media-thumb media-thumb-video"><video src="${esc(m.url)}" muted playsinline preload="metadata"></video><span class="media-badge">فيديو</span></div>`)
        : `<div class="media-thumb"><img src="${esc(m.url)}" alt="media ${i+1}" loading="lazy"></div>`;
      return `<div class="media-card" data-media-index="${i}">
        ${thumb}
        <div class="media-card-body">
          <div class="media-card-url" title="${esc(m.url)}">${i === 0 ? '<strong>غلاف</strong> · ' : ''}${m.type === 'video' ? 'فيديو' : 'صورة'}</div>
          <div class="media-card-actions">
            <button type="button" class="btn-mini" data-media-up="${i}">↑</button>
            <button type="button" class="btn-mini" data-media-down="${i}">↓</button>
            <button type="button" class="btn-mini danger" data-media-remove="${i}">حذف</button>
          </div>
        </div>
      </div>`;
    }).join('');

    $$('[data-media-remove]', wrap).forEach(btn => btn.addEventListener('click', () => {
      const i = Number(btn.getAttribute('data-media-remove'));
      const arr = getGalleryItems(); arr.splice(i,1); setGalleryItems(arr);
    }));
    $$('[data-media-up]', wrap).forEach(btn => btn.addEventListener('click', () => {
      const i = Number(btn.getAttribute('data-media-up')); if (i <= 0) return;
      const arr = getGalleryItems(); [arr[i-1], arr[i]] = [arr[i], arr[i-1]]; setGalleryItems(arr);
    }));
    $$('[data-media-down]', wrap).forEach(btn => btn.addEventListener('click', () => {
      const i = Number(btn.getAttribute('data-media-down'));
      const arr = getGalleryItems(); if (i >= arr.length-1) return;
      [arr[i+1], arr[i]] = [arr[i], arr[i+1]]; setGalleryItems(arr);
    }));
  }

  function renderImagePreview(url) {
    if (url && !getGalleryItems().length) setGalleryItems([{type:'image', url}]);
    else renderMediaGallery();
  }

  function collectProductForm() {
    const category = $('p_category').value;
    const categoryLabelInput = $('p_category_label').value.trim();
    const oldPriceRaw = $('p_old_price').value;
    return {
      name: $('p_name').value.trim(),
      category,
      category_label: categoryLabelInput || getCategoryLabel(category),
      tagline: $('p_tagline').value.trim(),
      price: Number($('p_price').value || 0),
      old_price: oldPriceRaw === '' ? null : Number(oldPriceRaw),
      sizes: collectSizeItems(),
      badge: $('p_badge').value.trim(),
      sort_order: parseInt($('p_sort_order').value || '100', 10),
      is_active: $('p_is_active').value === 'true',
      stock_status: $('p_stock_status') ? $('p_stock_status').value : 'in_stock',
      related_ids: ($('p_related_ids')?.value || '').split(',').map(x => x.trim()).filter(Boolean),
      image_url: $('p_image_url').value.trim(),
      gallery: getGalleryItems(),
      video_url: $('p_video_url')?.value.trim() || '',
    };
  }

  async function saveProduct(e) {
    e.preventDefault();
    const payload = collectProductForm();
    if (!payload.name) { setNote('productFormNote', 'اسم المنتج مطلوب.', 'error'); return; }
    if (!Number.isFinite(payload.price) || payload.price < 0) { setNote('productFormNote', 'السعر غير صحيح.', 'error'); return; }

    const btn = $('saveProductBtn');
    btn.disabled = true;
    setNote('productFormNote', 'جارٍ الحفظ...');

    try {
      const savePayload = async (tablePayload) => {
        if (state.editingProductId) {
          return await state.supabase.from('products').update(tablePayload).eq('id', state.editingProductId);
        }
        return await state.supabase.from('products').insert(tablePayload);
      };

      let { error } = await savePayload(payload);
      // Backward compatibility if DB migration (gallery/video_url) not run yet
      if (error && /gallery|video_url|stock_status|column|schema cache/i.test(error.message || '')) {
        const { gallery, video_url, stock_status, related_ids, ...legacy } = payload;
        ({ error } = await savePayload(legacy));
        if (!error) showToast('تم الحفظ، لكن شغّل ملف supabase-setup.sql لتفعيل الصور المتعددة وحالة المخزون');
      }
      if (error) throw error;
      showToast(state.editingProductId ? 'تم تحديث المنتج' : 'تمت إضافة المنتج');
      closeProductModal();
      await loadProducts();
    } catch (err) {
      console.error(err);
      setNote('productFormNote', 'فشل الحفظ: ' + (err.message || err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function deleteProduct() {
    if (!state.editingProductId) return;
    const p = state.products.find(x => x.id === state.editingProductId);
    const name = p ? p.name : 'هذا المنتج';
    if (!window.confirm(`هل أنت متأكد من حذف "${name}"؟`)) return;
    const btn = $('deleteProductBtn');
    btn.disabled = true;
    try {
      const { error } = await state.supabase.from('products').delete().eq('id', state.editingProductId);
      if (error) throw error;
      showToast('تم حذف المنتج');
      closeProductModal();
      await loadProducts();
    } catch (err) {
      console.error(err);
      setNote('productFormNote', 'فشل الحذف: ' + (err.message || err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function toggleProductActive(productId) {
    const p = state.products.find(x => x.id === productId);
    if (!p) return;
    const { error } = await state.supabase
      .from('products')
      .update({ is_active: !p.is_active })
      .eq('id', productId);
    if (error) {
      showToast('تعذر تحديث الحالة');
      console.error(error);
      return;
    }
    p.is_active = !p.is_active;
    renderProducts();
    showToast(p.is_active ? 'تم إظهار المنتج' : 'تم إخفاء المنتج');
  }

  // -----------------------------
  // Image / video upload (multi)
  // -----------------------------
  async function uploadProductMedia(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    const status = $('uploadStatus');
    const bucket = cfg.storageBucket || 'product-images';
    let ok = 0; let fail = 0;
    const items = getGalleryItems();

    for (let idx = 0; idx < list.length; idx++) {
      const file = list[idx];
      status.textContent = 'جاري رفع ' + (idx + 1) + '/' + list.length + '...';
      status.className = 'upload-status';
      try {
        const ext = (file.name.split('.').pop() || (file.type.startsWith('video/') ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '');
        const safeName = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
        const path = 'products/' + safeName;
        const { error: uploadError } = await state.supabase.storage.from(bucket).upload(path, file, { cacheControl: '3600', upsert: false });
        if (uploadError) throw uploadError;
        const { data } = state.supabase.storage.from(bucket).getPublicUrl(path);
        const isVideo = (file.type || '').startsWith('video/') || /\.(mp4|webm|ogg)$/i.test(file.name || '');
        items.push({ type: isVideo ? 'video' : 'image', url: data.publicUrl });
        ok++;
      } catch (err) {
        console.error(err);
        fail++;
      }
    }
    setGalleryItems(items);
    status.textContent = fail ? ('تم رفع ' + ok + ' وفشل ' + fail) : ('تم رفع ' + ok + ' ملف بنجاح');
    status.className = fail ? 'upload-status error' : 'upload-status success';
  }
  // -----------------------------
  // Instant new-order notifications
  // -----------------------------
  const KNOWN_ORDERS_KEY = 'rs_admin_known_orders_v1';
  const ORDER_SOUND_KEY = 'rs_admin_order_sound';
  let lastAlertOrder = null;

  function getKnownOrders() {
    try { const a = JSON.parse(localStorage.getItem(KNOWN_ORDERS_KEY) || '[]'); return Array.isArray(a) ? a.map(String) : []; } catch { return []; }
  }
  function setKnownOrders(ids) {
    try { localStorage.setItem(KNOWN_ORDERS_KEY, JSON.stringify((ids || []).filter(Boolean).slice(0, 200).map(String))); } catch {}
  }
  function syncKnownOrders(rows) {
    if (!getKnownOrders().length) setKnownOrders((rows || []).map(o => o.id));
  }
  function orderSoundOn() { try { return localStorage.getItem(ORDER_SOUND_KEY) === '1'; } catch { return false; } }
  function setOrderSound(on) { try { localStorage.setItem(ORDER_SOUND_KEY, on ? '1' : '0'); } catch {} }
  function playOrderChime() {
    if (!orderSoundOn()) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      [880, 1174.66].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const t = ctx.currentTime + i * 0.16;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(t); osc.stop(t + 0.3);
      });
      setTimeout(() => { try { ctx.close(); } catch {} }, 900);
    } catch (e) { console.warn('Order chime failed', e); }
  }
  function updateOrderAlertToggle() {
    const btn = $('orderAlertToggle');
    if (btn) btn.textContent = orderSoundOn() ? '🔔 تنبيه الطلبات: مفعّل' : '🔕 تفعيل تنبيه الطلبات';
  }
  function hideNewOrderAlert() {
    const el = $('newOrderAlert');
    if (el) el.hidden = true;
  }
  function showNewOrderAlert(o) {
    const el = $('newOrderAlert');
    if (!el || !o) return;
    lastAlertOrder = o;
    const summary = $('newOrderSummary');
    if (summary) summary.textContent = (o.customer_name || 'عميل جديد') + ' · ' + (o.city || '-') + ' · ' + fmtMoney(o.total);
    const wa = $('newOrderWaBtn');
    const num = String((state.settings && state.settings.whatsapp_inquiry) || '').replace(/[^0-9]/g, '');
    if (wa) {
      if (num.length >= 8) {
        const text = 'طلب جديد على موقع رويال سليب\nرقم الطلب: ' + orderCode(o.id)
          + '\nالعميل: ' + (o.customer_name || '-') + '\nالهاتف: ' + (o.phone || '-')
          + '\nالمحافظة: ' + (o.city || '-') + '\nالإجمالي: ' + fmtMoney(o.total);
        wa.href = 'https://wa.me/' + num + '?text=' + encodeURIComponent(text);
        wa.style.display = '';
      } else wa.style.display = 'none';
    }
    el.hidden = false;
  }
  async function pollNewOrders() {
    if (!state.supabase || !state.user || !state.isAdmin) return;
    const { data, error } = await state.supabase.from('orders')
      .select('id,created_at,status,customer_name,phone,city,total,order_code')
      .order('created_at', { ascending: false }).limit(50);
    if (error || !Array.isArray(data)) {
      if (error) console.warn('Order watch poll failed', error.message);
      return;
    }
    const known = getKnownOrders();
    const prev = new Set(known);
    const fresh = known.length ? data.filter(o => !prev.has(String(o.id))) : [];
    setKnownOrders(data.map(o => o.id));
    if (fresh.length) {
      showNewOrderAlert(fresh[0]);
      playOrderChime();
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification('طلب جديد | رويال سليب', { body: (fresh[0].customer_name || 'عميل جديد') + ' — ' + fmtMoney(fresh[0].total) });
        }
      } catch {}
    }
  }
  function startOrderWatch() {
    if (state.watchingOrders || !state.user || !state.isAdmin) return;
    state.watchingOrders = true;
    updateOrderAlertToggle();
    pollNewOrders();
    state.orderWatchTimer = setInterval(pollNewOrders, 20000);
  }
  function stopOrderWatch() {
    if (state.orderWatchTimer) clearInterval(state.orderWatchTimer);
    state.orderWatchTimer = null;
    state.watchingOrders = false;
    hideNewOrderAlert();
  }

  // -----------------------------
  // Orders
  // -----------------------------
  async function loadOrders() {
    const tbody = $('ordersTableBody');
    tbody.innerHTML = '<tr><td colspan="7" class="table-empty">جاري التحميل...</td></tr>';
    const { data, error } = await state.supabase
      .from('orders')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      tbody.innerHTML = `<tr><td colspan="7" class="table-empty">تعذر تحميل الطلبات: ${esc(error.message)}</td></tr>`;
      return;
    }
    state.orders = data || [];
    syncKnownOrders(state.orders);
    renderOrders();
    updateOrdersBadge();
  }

  const STATUS_MESSAGES = {
    new:       'مرحباً {name}، استلمنا طلبك رقم {code} بنجاح. سنتواصل معك لتأكيد التفاصيل وموعد التوصيل.',
    confirmed: 'مرحباً {name}، تم تأكيد طلبك رقم {code} وجاري تجهيزه. سنبلّغك فور خروجه للتوصيل.',
    shipped:   'مرحباً {name}، تم شحن طلبك رقم {code} وهو في طريقه إليك{company}. يمكنك متابعة حالة الطلب من موقع رويال سليب.',
    delivered: 'مرحباً {name}، تم تسليم طلبك رقم {code}. شكراً لتعاملك مع رويال سليب، نتمنى لك نوماً هنيئاً!',
    cancelled: 'مرحباً {name}، تم إلغاء طلبك رقم {code}. تواصل معنا إذا كنت بحاجة إلى أي مساعدة.'
  };
  const TIMELINE_STEPS = [
    { key: 'new', label: 'استلام الطلب' },
    { key: 'confirmed', label: 'تأكيد وتجهيز' },
    { key: 'shipped', label: 'الشحن والتوصيل' },
    { key: 'delivered', label: 'تم التسليم' }
  ];

  function orderStatusMessage(o, status) {
    const st = status || (o && o.status) || 'new';
    let msg = STATUS_MESSAGES[st] || ('مرحباً ' + (o?.customer_name || '') + '، حالة طلبك رقم ' + orderCode(o?.id) + ' الآن: ' + statusLabel(st)[0] + '.');
    const company = (o && o.shipping_company) ? ' عبر ' + o.shipping_company : '';
    msg = msg.replace('{name}', (o && o.customer_name) || 'عميلنا العزيز')
      .replace('{code}', orderCode(o && o.id))
      .replace('{company}', company);
    if (o && o.status_note && (o.status_note || '').trim()) msg += '\nملاحظة: ' + String(o.status_note).trim();
    return msg;
  }

  function orderTimelineHtml(o) {
    const hist = Array.isArray(o.status_history) ? o.status_history.filter(x => x && x.status) : [];
    const map = {};
    hist.forEach(h => { if (!map[h.status]) map[h.status] = h.at || null; });
    if (!map[o.status]) map[o.status] = o.status_updated_at || o.created_at || null;
    if (o.status === 'cancelled') {
      const when = map.cancelled ? ' — ' + fmtDate(map.cancelled) : '';
      return '<div class="order-timeline is-cancelled"><strong>تم إلغاء الطلب' + esc(when) + '</strong></div>';
    }
    const order = TIMELINE_STEPS.map(x => x.key);
    const idx = Math.max(0, order.indexOf(o.status));
    return '<div class="order-timeline">' + TIMELINE_STEPS.map((step, i) => {
      const state = i < idx ? 'done' : (i === idx ? 'current' : 'pending');
      const when = map[step.key] ? '<small>' + esc(fmtDate(map[step.key])) + '</small>' : '';
      return '<div class="order-timeline-step ' + state + '"><span class="order-timeline-dot">' + (i < idx ? '✓' : String(i + 1)) + '</span><span><strong>' + esc(step.label) + '</strong>' + when + '</span></div>';
    }).join('') + '</div>';
  }

  function statusLabel(status) {
    const map = {
      new: ['جديد', 'badge-gold'],
      confirmed: ['مؤكد', 'badge-blue'],
      shipped: ['تم الشحن', 'badge-blue'],
      delivered: ['تم التسليم', 'badge-green'],
      cancelled: ['ملغي', 'badge-red'],
    };
    return map[status] || [status || '-', 'badge-gray'];
  }

  function updateOrdersBadge() {
    const count = state.orders.filter(o => o.status === 'new').length;
    const badge = $('ordersBadge');
    badge.textContent = String(count);
    badge.style.display = count > 0 ? '' : 'none';
  }

  function orderCode(id) { return String(id || '').replace(/-/g, '').slice(0, 8).toUpperCase(); }

  function filteredOrders() {
    const f = $('ordersFilterStatus') ? $('ordersFilterStatus').value : 'all';
    const term = ($('orderSearch') ? $('orderSearch').value : '').trim().toLowerCase();
    return state.orders.filter(o => {
      if (f !== 'all' && o.status !== f) return false;
      if (!term) return true;
      return [o.customer_name, o.phone, o.city, orderCode(o.id), String(o.id)]
        .some(v => String(v || '').toLowerCase().includes(term));
    });
  }

    function updateStats() {
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const valid = state.orders.filter(o => o.status !== 'cancelled');
    const now = Date.now();
    const sumSince = (days) => valid.filter(o => (now - new Date(o.created_at).getTime()) <= days*86400000).reduce((s2,o)=>s2+(Number(o.total)||0),0);
    set('statOrders', state.orders.length.toLocaleString('ar-EG'));
    set('statNewOrders', state.orders.filter(o => o.status === 'new').length.toLocaleString('ar-EG'));
    set('statShipped', state.orders.filter(o => o.status === 'shipped').length.toLocaleString('ar-EG'));
    set('statDelivered', state.orders.filter(o => o.status === 'delivered').length.toLocaleString('ar-EG'));
    const totalSales = valid.reduce((s2, o) => s2 + (Number(o.total) || 0), 0);
    set('statSales', fmtMoney(totalSales));
    set('statProducts', state.products.filter(p => p.is_active).length.toLocaleString('ar-EG'));
    set('statSales7', fmtMoney(sumSince(7)));
    set('statSales30', fmtMoney(sumSince(30)));
    set('statAvgOrder', fmtMoney(valid.length ? Math.round(totalSales / valid.length) : 0));
    renderTopProducts(valid);
  }

  function renderTopProducts(validOrders){
    const body = $('topProductsBody');
    if (!body) return;
    const map = new Map();
    (validOrders || []).forEach(o => (o.items || []).forEach(it => {
      const key = String(it.name || it.id || 'منتج');
      const prev = map.get(key) || { name: key, qty: 0, revenue: 0 };
      prev.qty += Number(it.qty) || 0;
      prev.revenue += (Number(it.price) || 0) * (Number(it.qty) || 0);
      map.set(key, prev);
    }));
    const rows = Array.from(map.values()).sort((x,y)=>y.qty-x.qty || y.revenue-x.revenue).slice(0,5);
    if (!rows.length) { body.innerHTML = '<tr><td colspan="3" class="table-empty">لا توجد مبيعات بعد.</td></tr>'; return; }
    body.innerHTML = rows.map(r => '<tr><td>' + esc(r.name) + '</td><td>' + r.qty.toLocaleString('ar-EG') + '</td><td>' + fmtMoney(r.revenue) + '</td></tr>').join('');
  }

function csvCell(v) {
    let s = String(v ?? '');
    // منع تنفيذ الصيغ عند فتح الملف في Excel
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function exportOrdersCsv() {
    const list = filteredOrders();
    if (!list.length) { showToast('لا توجد طلبات للتصدير'); return; }
    const head = ['رقم الطلب', 'التاريخ', 'الاسم', 'الهاتف', 'المدينة', 'العنوان', 'المنتجات', 'الإجمالي', 'الحالة', 'شركة الشحن', 'رقم التتبع', 'موعد التوصيل', 'ملاحظة الحالة', 'ملاحظات'];
    const rows = list.map(o => [
      orderCode(o.id),
      fmtDate(o.created_at),
      o.customer_name, o.phone, o.city, o.address,
      (Array.isArray(o.items) ? o.items : []).map(i => `${i.name || ''}${i.size ? ' (' + i.size + ')' : ''} x${i.qty || 1}`).join(' | '),
      o.total,
      statusLabel(o.status)[0],
      o.shipping_company || '', o.tracking_number || '', o.estimated_delivery || '', o.status_note || '',
      o.notes || ''
    ]);
    const csv = '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'orders-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadFile(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportBackupJson() {
    setNote('backupNote', 'جاري تجهيز النسخة الاحتياطية...');
    try {
      const [productsRes, settingsRes] = await Promise.all([
        state.supabase.from('products').select('*').order('sort_order', { ascending: true }),
        state.supabase.from('site_settings').select('*').eq('id', 1).maybeSingle()
      ]);
      if (productsRes.error) throw productsRes.error;
      if (settingsRes.error) throw settingsRes.error;
      const backup = {
        app: 'royal-sleep-mattress',
        exported_at: new Date().toISOString(),
        settings: settingsRes.data || null,
        products: Array.isArray(productsRes.data) ? productsRes.data : []
      };
      downloadFile(JSON.stringify(backup, null, 2), 'royal-sleep-backup-' + new Date().toISOString().slice(0, 10) + '.json', 'application/json;charset=utf-8');
      setNote('backupNote', 'تم تحميل النسخة الاحتياطية (' + backup.products.length + ' منتج).', 'success');
      showToast('تم تحميل النسخة الاحتياطية');
    } catch (err) {
      console.error(err);
      setNote('backupNote', 'فشل التصدير: ' + (err.message || err), 'error');
    }
  }

  async function exportProductsCsv() {
    setNote('backupNote', 'جاري تصدير المنتجات...');
    try {
      const { data, error } = await state.supabase.from('products').select('*').order('sort_order', { ascending: true });
      if (error) throw error;
      const list = Array.isArray(data) ? data : [];
      if (!list.length) { setNote('backupNote', 'لا توجد منتجات للتصدير.'); return; }
      const head = ['المعرّف', 'الاسم', 'التصنيف', 'اسم التصنيف', 'السعر', 'الوصف', 'المقاسات', 'حالة المخزون', 'ظاهر', 'رابط الصورة', 'ترتيب الظهور'];
      const rows = list.map(p => [
        p.id, p.name, p.category, p.category_label, p.price, p.tagline,
        typeof p.sizes === 'string' ? p.sizes : JSON.stringify(p.sizes || []),
        p.stock_status, p.is_active, p.image_url, p.sort_order
      ]);
      const csv = '\uFEFF' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
      downloadFile(csv, 'royal-sleep-products-' + new Date().toISOString().slice(0, 10) + '.csv', 'text/csv;charset=utf-8');
      setNote('backupNote', 'تم تصدير ' + list.length + ' منتج.', 'success');
      showToast('تم تصدير المنتجات');
    } catch (err) {
      console.error(err);
      setNote('backupNote', 'فشل التصدير: ' + (err.message || err), 'error');
    }
  }

  function renderOrders() {
    const tbody = $('ordersTableBody');
    updateStats();
    const orders = filteredOrders();
    if (!orders.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">لا توجد طلبات حتى الآن.</td></tr>';
      return;
    }
    tbody.innerHTML = orders.map(o => {
      const [label, cls] = statusLabel(o.status);
      const shortId = String(o.id || '').slice(0, 8);
      return `
        <tr>
          <td>${esc(fmtDate(o.created_at))}</td>
          <td>
            <div style="font-weight:700;color:var(--ink)">${esc(o.customer_name || '-')}</div>
            <div style="font-size:12px;color:var(--ink-muted)">#${esc(shortId)}</div>
          </td>
          <td dir="ltr" style="text-align:right">${esc(o.phone || '-')}</td>
          <td>${esc(o.city || '-')}</td>
          <td><span class="price-main">${fmtMoney(o.total)}</span></td>
          <td>
            <span class="badge ${cls}">${label}</span>
            <select class="quick-status" data-quick-status="${esc(o.id)}" aria-label="تغيير حالة الطلب">
              ${['new','confirmed','shipped','delivered','cancelled'].map(s => `<option value="${s}" ${o.status===s?'selected':''}>${statusLabel(s)[0]}</option>`).join('')}
            </select>
          </td>
          <td><button class="action-btn" data-view-order="${esc(o.id)}">عرض</button></td>
        </tr>`;
    }).join('');

    $$('.action-btn[data-view-order]').forEach(btn => {
      btn.addEventListener('click', () => openOrderModal(btn.getAttribute('data-view-order')));
    });
    $$('[data-quick-status]').forEach(sel => {
      sel.addEventListener('change', (e) => {
        updateOrderStatus(sel.getAttribute('data-quick-status'), e.target.value);
      });
    });
  }

  function openOrderModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    $('orderIdLabel').textContent = String(o.id).slice(0, 8);
    const items = Array.isArray(o.items) ? o.items : [];
    const itemsHtml = items.length ? `
      <div class="order-items">
        <div class="order-items-head">المنتجات</div>
        ${items.map(item => `
          <div class="order-item-row">
            <span>${esc(item.name || 'منتج')}${item.size ? ` <span style="color:#777">(مقاس: ${esc(item.size)})</span>` : ''} × ${Number(item.qty || 1)}</span>
            <span style="font-weight:700;white-space:nowrap">${fmtMoney((Number(item.price)||0) * (Number(item.qty)||1))}</span>
          </div>`).join('')}
      </div>` : '<p style="color:#777">لا توجد عناصر.</p>';

    $('orderDetailsBody').innerHTML = `
      <div class="order-detail-grid">
        <div>
          <p class="order-detail-label">الاسم</p>
          <p class="order-detail-value">${esc(o.customer_name || '-')}</p>
        </div>
        <div>
          <p class="order-detail-label">الهاتف</p>
          <p class="order-detail-value" dir="ltr" style="text-align:right">${esc(o.phone || '-')}</p>
        </div>
        <div>
          <p class="order-detail-label">المدينة</p>
          <p class="order-detail-value">${esc(o.city || '-')}</p>
        </div>
        <div>
          <p class="order-detail-label">تاريخ الطلب</p>
          <p class="order-detail-value">${esc(fmtDate(o.created_at))}</p>
        </div>
        <div style="grid-column: span 2;">
          <p class="order-detail-label">العنوان</p>
          <p class="order-detail-value">${esc(o.address || '-')}</p>
        </div>
        <div style="grid-column: span 2;">
          <p class="order-detail-label">ملاحظات</p>
          <p class="order-detail-value">${esc(o.notes || '—')}</p>
        </div>
        <div>
          <p class="order-detail-label">حالة الطلب</p>
          <select class="order-status-select" id="orderStatusSelect" data-order-id="${esc(o.id)}">
            <option value="new" ${o.status==='new'?'selected':''}>جديد</option>
            <option value="confirmed" ${o.status==='confirmed'?'selected':''}>مؤكد</option>
            <option value="shipped" ${o.status==='shipped'?'selected':''}>تم الشحن</option>
            <option value="delivered" ${o.status==='delivered'?'selected':''}>تم التسليم</option>
            <option value="cancelled" ${o.status==='cancelled'?'selected':''}>ملغي</option>
          </select>
          <div class="order-status-presets">
            ${['confirmed','shipped','delivered'].map(s => '<button type="button" class="status-preset' + (o.status === s ? ' active' : '') + '" data-preset-status="' + s + '">' + esc(statusLabel(s)[0]) + '</button>').join('')}
          </div>
        </div>
        <div style="grid-column: span 2;">
          <p class="order-detail-label">الشحن المحسوب</p>
          <p class="order-detail-value">${o.shipping_fee != null && Number(o.shipping_fee) > 0 ? esc(fmtMoney(o.shipping_fee)) + (o.shipping_label ? ' (' + esc(o.shipping_label) + ')' : '') : (o.shipping_label ? esc(o.shipping_label) : 'غير محدد / يُأكد هاتفياً')}</p>
        </div>
        <div>
          <p class="order-detail-label">شركة الشحن</p>
          <input class="field-input" id="orderShippingCompany" value="${esc(o.shipping_company || '')}" placeholder="مثال: شركة النيل للشحن" />
        </div>
        <div>
          <p class="order-detail-label">رقم التتبع لدى الشركة</p>
          <input class="field-input" id="orderTrackingNumber" dir="ltr" value="${esc(o.tracking_number || '')}" placeholder="Tracking number" />
        </div>
        <div>
          <p class="order-detail-label">موعد التوصيل المتوقع</p>
          <input class="field-input" id="orderEstimatedDelivery" type="date" value="${esc(String(o.estimated_delivery || '').slice(0, 10))}" />
        </div>
        <div style="grid-column: span 2;">
          <p class="order-detail-label">ملاحظة تظهر للعميل</p>
          <textarea class="field-input" id="orderStatusNote" rows="2" placeholder="مثال: سيتم التوصيل غداً من 10 صباحاً">${esc(o.status_note || '')}</textarea>
        </div>
      </div>
      ${itemsHtml}
      <div class="order-timeline-block">
        <p class="order-detail-label">الخط الزمني للطلب</p>
        ${orderTimelineHtml(o)}
      </div>
      <div class="order-whatsapp-box">
        <div class="order-whatsapp-head">
          <p class="order-detail-label">رسالة واتساب جاهزة حسب الحالة الحالية</p>
          <button class="action-btn" id="copyStatusMsgBtn" type="button">نسخ الرسالة</button>
        </div>
        <textarea class="field-input" id="orderStatusWhatsappText" rows="3" readonly>${esc(orderStatusMessage(o, o.status))}</textarea>
      </div>
      <div class="order-admin-actions">
        <button class="btn btn-primary" id="saveOrderDetailsBtn" type="button">حفظ التحديثات (تظهر للعميل)</button>
        <button class="btn btn-light" id="copyTrackLinkBtn" type="button">نسخ رابط تتبع الطلب</button>
        <a class="btn btn-light" id="whatsappCustomerBtn" target="_blank" rel="noopener"
           href="${esc('https://wa.me/' + String(o.phone || '').replace(/[^0-9]/g, '') + '?text=' + encodeURIComponent(orderStatusMessage(o, o.status)))}">واتساب العميل</a>
        <button class="btn btn-danger-soft" id="deleteOrderBtn" type="button">حذف الطلب</button>
      </div>
      <div class="order-total-row">
        <span>الإجمالي</span>
        <span>${fmtMoney(o.total)}</span>
      </div>
    `;

    function syncStatusWhatsapp(st) {
      const text = orderStatusMessage(o, st);
      const ta = $('orderStatusWhatsappText'); if (ta) ta.value = text;
      const wa = $('whatsappCustomerBtn');
      if (wa) wa.href = 'https://wa.me/' + String(o.phone || '').replace(/[^0-9]/g, '') + '?text=' + encodeURIComponent(text);
    }
    const statusSel = $('orderStatusSelect');
    if (statusSel) {
      statusSel.addEventListener('change', async (e) => {
        const newStatus = e.target.value;
        syncStatusWhatsapp(newStatus);
        await updateOrderStatus(o.id, newStatus);
        $$('[data-preset-status]').forEach(p => p.classList.toggle('active', p.getAttribute('data-preset-status') === newStatus));
      });
    }
    const copyMsgBtn = $('copyStatusMsgBtn');
    if (copyMsgBtn) copyMsgBtn.addEventListener('click', async () => {
      const ta = $('orderStatusWhatsappText');
      const ok = await copyToClipboard(ta ? ta.value : '');
      showToast(ok ? 'تم نسخ الرسالة' : 'تعذر النسخ');
    });
    $$('[data-preset-status]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const s = btn.getAttribute('data-preset-status');
        if (statusSel) statusSel.value = s;
        $$('[data-preset-status]').forEach(p => p.classList.toggle('active', p === btn));
        syncStatusWhatsapp(s);
        await updateOrderStatus(o.id, s);
      });
    });
    const saveBtn = $('saveOrderDetailsBtn');
    if (saveBtn) saveBtn.addEventListener('click', () => saveOrderDetails(o.id));
    const copyLinkBtn = $('copyTrackLinkBtn');
    if (copyLinkBtn) copyLinkBtn.addEventListener('click', async () => {
      const url = location.origin + location.pathname + '?track=' + (o.tracking_token || orderCode(o.id));
      const ok = await copyToClipboard(url);
      showToast(ok ? 'تم نسخ رابط التتبع' : 'تعذر النسخ');
    });
    const delBtn = $('deleteOrderBtn');
    if (delBtn) delBtn.addEventListener('click', () => deleteOrder(o.id));

    $('orderModal').classList.add('open');
  }

  async function deleteOrder(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    const label = o ? ('#' + orderCode(o.id) + ' (' + (o.customer_name || '') + ')') : '';
    if (!window.confirm('هل أنت متأكد من حذف الطلب ' + label + '؟ لا يمكن التراجع عن هذه الخطوة.')) return;
    const { error } = await state.supabase.from('orders').delete().eq('id', orderId);
    if (error) {
      showToast('تعذر الحذف: ' + error.message + ( /row-level security/i.test(error.message) ? ' (شغّل policy الحذف في supabase-upgrade-2.sql)' : '' ));
      return;
    }
    state.orders = state.orders.filter(x => x.id !== orderId);
    closeOrderModal();
    renderOrders();
    updateOrdersBadge();
    showToast('تم حذف الطلب');
  }

  function closeOrderModal() {
    $('orderModal').classList.remove('open');
  }

  async function updateOrderStatus(orderId, status) {
    return updateOrderDetails(orderId, { status });
  }

  async function updateOrderDetails(orderId, patch, opts) {
    if (!state.supabase) { showToast('النظام غير متصل حالياً'); return false; }
    let result = await state.supabase.from('orders').update(patch).eq('id', orderId);
    let fallbackUsed = false;
    if (result.error && /column|schema|does not exist|PGRST204|42703/i.test(String(result.error.message || ''))) {
      // Older database schema: fall back to status-only and tell the admin to run the migration.
      fallbackUsed = true;
      result = await state.supabase.from('orders').update({ status: patch.status }).eq('id', orderId);
    }
    if (result.error) {
      console.error(result.error);
      showToast('تعذر حفظ التحديث: ' + (result.error.message || 'خطأ غير معروف'));
      return false;
    }
    const o = state.orders.find(x => x.id === orderId);
    if (o) {
      const prevStatus = o.status;
      Object.assign(o, patch);
      if (patch.status && patch.status !== prevStatus) {
        const hist = Array.isArray(o.status_history) ? o.status_history.slice() : [];
        const last = hist[hist.length - 1];
        if (!last || last.status !== patch.status) hist.push({ status: patch.status, at: new Date().toISOString() });
        o.status_history = hist;
        o.status_updated_at = new Date().toISOString();
      }
    }
    renderOrders();
    updateOrdersBadge();
    const orderModalEl = $('orderModal');
    if (orderModalEl && orderModalEl.classList.contains('open') && o) openOrderModal(orderId);
    if (fallbackUsed) showToast('تم تحديث الحالة. شغّل تحديث قاعدة البيانات لتفعيل حقول التتبع.');
    else if (!(opts && opts.silent)) showToast('تم تحديث حالة الطلب');
    return true;
  }

  async function saveOrderDetails(orderId) {
    const patch = {
      status: ($('orderStatusSelect') || {}).value || 'new',
      shipping_company: ($('orderShippingCompany') || {}).value || '',
      tracking_number: ($('orderTrackingNumber') || {}).value || '',
      estimated_delivery: ($('orderEstimatedDelivery') || {}).value || null,
      status_note: ($('orderStatusNote') || {}).value || ''
    };
    const ok = await updateOrderDetails(orderId, patch, { silent: true });
    if (ok) showToast('تم حفظ التحديثات؛ ستظهر للعميل عند تتبع الطلب');
  }

  // -----------------------------
  // Reviews moderation
  // -----------------------------
  async function loadReviews() {
    const tbody = $('reviewsTableBody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="6" class="table-empty">جاري التحميل...</td></tr>';
    const { data, error } = await state.supabase
      .from('product_reviews')
      .select('id, product_id, customer_name, rating, title, body, status, created_at')
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) {
      if (/does not exist|PGRST205|404/i.test(String(error.message || ''))) {
        tbody.innerHTML = '<tr><td colspan="6" class="table-empty">شغّل ملف supabase-upgrade-2.sql لتفعيل التقييمات.</td></tr>';
      } else {
        tbody.innerHTML = `<tr><td colspan="6" class="table-empty">تعذر تحميل التقييمات: ${esc(error.message)}</td></tr>`;
      }
      return;
    }
    state.reviews = data || [];
    renderReviews();
  }

  function productName(productId) {
    const p = state.products.find(x => x.id === productId);
    return p ? p.name : 'منتج محذوف';
  }

  function renderReviews() {
    const tbody = $('reviewsTableBody');
    if (!tbody) return;
    const f = ($('reviewsFilter') || {}).value || 'pending';
    const list = state.reviews.filter(r => f === 'all' || r.status === f);
    const pending = state.reviews.filter(r => r.status === 'pending').length;
    const badge = $('reviewsBadge');
    if (badge) { badge.textContent = String(pending); badge.style.display = pending ? '' : 'none'; }
    const count = $('reviewsCount');
    if (count) count.textContent = state.reviews.length.toLocaleString('ar-EG') + ' تقييم';
    if (!list.length) { tbody.innerHTML = '<tr><td colspan="6" class="table-empty">لا توجد تقييمات في هذه القائمة.</td></tr>'; return; }
    tbody.innerHTML = list.map(r => {
      const label = r.status === 'approved' ? 'معتمدة' : (r.status === 'rejected' ? 'مرفوضة' : 'معلّقة');
      const cls = r.status === 'approved' ? 'badge-green' : (r.status === 'rejected' ? 'badge-red' : 'badge-gold');
      return `<tr>
        <td>${esc(productName(r.product_id))}</td>
        <td>${esc(r.customer_name || '-')}<div style="font-size:12px;color:var(--ink-muted)">${esc(fmtDate(r.created_at))}</div></td>
        <td style="color:#d9a441;direction:ltr;unicode-bidi:isolate">${'★'.repeat(Number(r.rating)||0)}${'☆'.repeat(5-(Number(r.rating)||0))}</td>
        <td><strong style="font-size:13px">${esc(r.title || '')}</strong><div style="font-size:13px;color:var(--ink-muted)">${esc(r.body || '')}</div></td>
        <td><span class="badge ${cls}">${label}</span></td>
        <td>
          <button class="action-btn" data-review="approve" data-review-id="${esc(r.id)}">اعتماد</button>
          <button class="action-btn" data-review="reject" data-review-id="${esc(r.id)}">رفض</button>
        </td>
      </tr>`;
    }).join('');
    $$('[data-review]', tbody).forEach(btn => {
      btn.addEventListener('click', async () => {
        const status = btn.getAttribute('data-review') === 'approve' ? 'approved' : 'rejected';
        const id = btn.getAttribute('data-review-id');
        const { error } = await state.supabase.from('product_reviews').update({ status, admin_note: '' }).eq('id', id);
        if (error) { showToast('تعذر تحديث التقييم: ' + error.message); return; }
        const r = state.reviews.find(x => x.id === id);
        if (r) r.status = status;
        renderReviews();
        showToast(status === 'approved' ? 'تم اعتماد التقييم' : 'تم رفض التقييم');
      });
    });
  }

  // -----------------------------
  // Notifications
  // -----------------------------
  async function loadNotifications() {
    const tbody = $('notificationsTableBody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="6" class="table-empty">جاري التحميل...</td></tr>';
    const { data, error } = await state.supabase
      .from('order_notifications')
      .select('id, order_id, channel, recipient, message, status, error, created_at, sent_at')
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      if (/does not exist|PGRST205|404/i.test(String(error.message || ''))) {
        tbody.innerHTML = '<tr><td colspan="6" class="table-empty">شغّل ملف supabase-upgrade-2.sql لتفعيل التنبيهات.</td></tr>';
      } else {
        tbody.innerHTML = `<tr><td colspan="6" class="table-empty">تعذر تحميل التنبيهات: ${esc(error.message)}</td></tr>`;
      }
      return;
    }
    state.notifications = data || [];
    renderNotifications();
    loadStockNotifications();
  }

  function renderNotifications() {
    const tbody = $('notificationsTableBody');
    if (!tbody) return;
    const pending = state.notifications.filter(n => n.status === 'pending').length;
    const badge = $('notificationsBadge');
    if (badge) { badge.textContent = String(pending); badge.style.display = pending ? '' : 'none'; }
    if (!state.notifications.length) { tbody.innerHTML = '<tr><td colspan="6" class="table-empty">لا توجد تنبيهات حتى الآن. غيّر حالة أي طلب لتوليد تنبيه.</td></tr>'; return; }
    tbody.innerHTML = state.notifications.map(n => {
      const cls = n.status === 'sent' ? 'badge-green' : (n.status === 'failed' ? 'badge-red' : 'badge-gold');
      const label = n.status === 'sent' ? 'تم الإرسال' : (n.status === 'failed' ? 'فشل' : 'معلّق');
      const num = cleanDigits(n.recipient);
      return `<tr>
        <td>${esc(fmtDate(n.created_at))}</td>
        <td>${n.channel === 'whatsapp' ? 'واتساب' : 'إيميل'}</td>
        <td dir="ltr" style="text-align:right">${esc(n.recipient || '-')}</td>
        <td style="font-size:12px;max-width:320px">${esc(n.message || '')}${n.error ? `<div style="color:#d97a7a">${esc(n.error)}</div>` : ''}</td>
        <td><span class="badge ${cls}">${label}</span></td>
        <td>${n.channel === 'whatsapp' && num ? `<a class="action-btn" href="https://wa.me/${esc(num)}?text=${encodeURIComponent(n.message || '')}" target="_blank" rel="noopener">إرسال واتساب</a>` : ''}
          <button class="action-btn" data-notif-sent="${esc(n.id)}" ${n.status === 'sent' ? 'disabled' : ''}>تحديد كمرسل</button></td>
      </tr>`;
    }).join('');
    $$('[data-notif-sent]', tbody).forEach(btn => {
      btn.addEventListener('click', async () => {
        const { error } = await state.supabase.rpc('mark_notification_sent', { p_id: btn.getAttribute('data-notif-sent') });
        if (error) { showToast('تعذر التحديث: ' + error.message); return; }
        const n = state.notifications.find(x => x.id === btn.getAttribute('data-notif-sent'));
        if (n) { n.status = 'sent'; n.sent_at = new Date().toISOString(); }
        renderNotifications();
        showToast('تم تحديد التنبيه كمرسل');
      });
    });
  }

  function cleanDigits(v) { return String(v || '').replace(/\D/g, ''); }

  async function loadStockNotifications() {
    const tbody = $('stockNotificationsBody');
    if (!tbody) return;
    try {
      const { data, error } = await state.supabase
        .from('stock_notifications')
        .select('id, product_id, size_label, contact, status, created_at')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) {
        tbody.innerHTML = '<tr><td colspan="6" class="table-empty">' + (error.code === '42P01' || /does not exist|PGRST205/i.test(error.message || '') ? 'شغّل ملف supabase-upgrade-5.sql لتفعيل تنبيهات التوفر.' : esc(error.message)) + '</td></tr>';
        return;
      }
      const rows = Array.isArray(data) ? data : [];
      const productName = (id) => {
        const p = (state.products || []).find(x => x.id === id);
        return p ? p.name : String(id || '').slice(0, 8);
      };
      const pending = rows.filter(r => r.status === 'pending').length;
      tbody.innerHTML = rows.length ? rows.map(r => `<tr>
        <td>${esc(fmtDate(r.created_at))}</td>
        <td>${esc(productName(r.product_id))}</td>
        <td>${esc(r.size_label || '—')}</td>
        <td dir="ltr" style="text-align:right">${esc(r.contact || '-')}</td>
        <td><span class="badge ${r.status === 'done' ? 'badge-green' : 'badge-gold'}">${r.status === 'done' ? 'تم' : 'معلّق'}</span></td>
        <td>${r.status !== 'done' ? '<button class="action-btn" data-stock-done="' + esc(r.id) + '">تحديد كمُبلَّغ</button>' : ''}
          <button class="action-btn" data-stock-del="' + esc(r.id) + '">حذف</button></td>
      </tr>`).join('') : '<tr><td colspan="6" class="table-empty">لا توجد طلبات حتى الآن.</td></tr>';
      $$('[data-stock-done]', tbody).forEach(btn => btn.addEventListener('click', async () => {
        const { error: e2 } = await state.supabase.from('stock_notifications').update({ status: 'done', done_at: new Date().toISOString() }).eq('id', btn.getAttribute('data-stock-done'));
        if (e2) { showToast('تعذر التحديث: ' + e2.message); return; }
        showToast('تم تحديد الطلب كمُبلَّغ'); loadStockNotifications();
      }));
      $$('[data-stock-del]', tbody).forEach(btn => btn.addEventListener('click', async () => {
        const { error: e2 } = await state.supabase.from('stock_notifications').delete().eq('id', btn.getAttribute('data-stock-del'));
        if (e2) { showToast('تعذر الحذف: ' + e2.message); return; }
        showToast('تم الحذف'); loadStockNotifications();
      }));
    } catch (e) { console.warn('Stock notifications load failed', e); }
  }

  async function sendPendingNotifications() {
    const btn = $('sendNotificationsBtn');
    if (btn) btn.disabled = true;
    try {
      const fnUrl = new URL('functions/v1/send-order-notifications', cfg.url);
      const { data: { session } } = await state.supabase.auth.getSession();
      const res = await fetch(fnUrl.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.anonKey,
          Authorization: 'Bearer ' + (session?.access_token || cfg.anonKey),
        },
        body: '{}',
      });
      const text = await res.text();
      if (!res.ok) { showToast('تعذر الإرسال: ' + text.slice(0, 200)); return; }
      let result = {}; try { result = JSON.parse(text); } catch {}
      showToast(`تمت المعالجة: ${result.sent || 0} أُرسلت، ${result.failed || 0} فشلت`);
      loadNotifications();
    } catch (e) {
      console.error(e);
      showToast('تعذر الاتصال بخدمة الإرسال. تأكد من نشر Edge Function.');
    } finally { if (btn) btn.disabled = false; }
  }

  // -----------------------------
  // Audit log
  // -----------------------------
  async function loadAudit() {
    const tbody = $('auditTableBody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="5" class="table-empty">جاري التحميل...</td></tr>';
    const { data, error } = await state.supabase
      .from('admin_audit_log')
      .select('id, actor, action, table_name, record_id, details, created_at')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      if (/does not exist|PGRST205|404/i.test(String(error.message || ''))) {
        tbody.innerHTML = '<tr><td colspan="5" class="table-empty">شغّل ملف supabase-upgrade-2.sql لتفعيل سجل التغييرات.</td></tr>';
      } else {
        tbody.innerHTML = `<tr><td colspan="5" class="table-empty">تعذر تحميل السجل: ${esc(error.message)}</td></tr>`;
      }
      return;
    }
    state.audit = data || [];
    if (!state.audit.length) { tbody.innerHTML = '<tr><td colspan="5" class="table-empty">لا توجد تغييرات مسجّلة بعد.</td></tr>'; return; }
    tbody.innerHTML = state.audit.map(a => {
      const d = a.details || {};
      const diff = a.action === 'UPDATE' && d.old && d.new
        ? Object.keys(d.new).filter(k => JSON.stringify(d.old[k]) !== JSON.stringify(d.new[k])).slice(0, 6).join('، ')
        : (a.action === 'DELETE' ? 'حذف سجل' : (a.action === 'INSERT' ? 'إنشاء سجل' : 'تعديل'));
      return `<tr>
        <td>${esc(fmtDate(a.created_at))}</td>
        <td>${esc(a.actor || 'system')}</td>
        <td>${esc(a.action)}</td>
        <td>${esc(a.table_name)}</td>
        <td style="font-size:12px">${esc(diff || '-')}<div style="color:var(--ink-muted)">#${esc(String(a.record_id||'').slice(0,8))}</div></td>
      </tr>`;
    }).join('');
  }

  // -----------------------------
  // Admin allow-list (manage from UI)
  // -----------------------------
  async function loadAdminEmails() {
    const box = $('adminEmailsList');
    if (!box) return;
    const { data, error } = await state.supabase.from('admin_allowlist').select('email, note, created_at').order('created_at');
    if (error) {
      if (/does not exist|PGRST205|404/i.test(String(error.message || ''))) {
        box.textContent = 'شغّل ملف supabase-upgrade-2.sql أولاً لتفعيل إدارة إيميلات الأدمن.';
      } else {
        box.textContent = 'تعذر تحميل القائمة: ' + error.message;
      }
      return;
    }
    const list = data || [];
    if (!list.length) {
      const myEmail = String((state.user && state.user.email) || '');
      box.innerHTML = '<span class="admin-email-chip empty">القائمة فارغة حالياً — أي حساب مسجّل يستطيع الدخول. أضف إيميلك الآن لتقفيل الباقي.</span>'
        + (myEmail ? '<div style="margin-top:10px"><button type="button" class="btn btn-primary" id="lockAdminBtn">تأمين الأدمن بإيميلي (' + esc(myEmail) + ')</button></div>' : '');
      const lock = $('lockAdminBtn');
      if (lock) lock.addEventListener('click', async () => {
        lock.disabled = true;
        const { error } = await state.supabase.rpc('add_admin_email', { p_email: myEmail });
        lock.disabled = false;
        const note = $('adminEmailsNote');
        if (error) {
          if (note) { note.textContent = 'تعذر التأمين: ' + error.message; note.className = 'form-note error'; }
          return;
        }
        if (note) { note.textContent = 'تم تأمين الأدمن. بقى ' + myEmail + ' فقط هو اللي يقدر يدخل.'; note.className = 'form-note success'; }
        showToast('تم تأمين الأدمن');
        loadAdminEmails();
      });
      return;
    }
    box.innerHTML = list.map(a =>
      `<span class="admin-email-chip" dir="ltr"><span>${esc(a.email)}</span><button type="button" data-remove-admin="${esc(a.email)}" aria-label="حذف">×</button></span>`
    ).join('');
    $$('[data-remove-admin]', box).forEach(btn => {
      btn.addEventListener('click', async () => {
        const note = $('adminEmailsNote');
        const email = btn.getAttribute('data-remove-admin');
        const { error: err } = await state.supabase.rpc('remove_admin_email', { p_email: email });
        if (err) { if (note) { note.textContent = 'تعذر الحذف: ' + err.message; note.className = 'form-note error'; } return; }
        if (note) { note.textContent = 'تم حذف الإيميل من القائمة'; note.className = 'form-note success'; }
        loadAdminEmails();
      });
    });
  }

  async function addAdminEmail() {
    const input = $('newAdminEmail');
    const note = $('adminEmailsNote');
    const email = (input?.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if (note) { note.textContent = 'اكتب إيميل صحيح أولاً.'; note.className = 'form-note error'; }
      return;
    }
    const btn = $('addAdminEmailBtn');
    if (btn) btn.disabled = true;
    const { error } = await state.supabase.rpc('add_admin_email', { p_email: email });
    if (btn) btn.disabled = false;
    if (error) {
      if (note) { note.textContent = 'تعذر الإضافة: ' + error.message + ' (تأكد إنك شغّلت supabase-upgrade-2.sql)'; note.className = 'form-note error'; }
      return;
    }
    if (input) input.value = '';
    if (note) { note.textContent = 'تمت الإضافة. بقى الإيميلات الموجودة في القائمة فقط هتقدر تدخل الأدمن.'; note.className = 'form-note success'; }
    showToast('تمت إضافة إيميل الأدمن');
    loadAdminEmails();
  }

  // -----------------------------
  // Settings
  // -----------------------------
  async function loadSettings() {
    const { data, error } = await state.supabase
      .from('site_settings')
      .select('*')
      .eq('id', 1)
      .single();

    if (error) {
      console.error(error);
      showAlert('تعذر تحميل إعدادات الموقع: ' + error.message + '. تأكد أنك شغّلت ملف supabase-setup.sql.', 'error');
      return;
    }
    state.settings = data;
    fillSettingsForm(data);
  }

  function fillSettingsForm(s) {
    const form = $('settingsForm');
    if (!form || !s) return;
    const map = {
      brand_name: s.brand_name,
      phone_display: s.phone_display,
      phone_tel: s.phone_tel,
      whatsapp_inquiry: s.whatsapp_inquiry,
      whatsapp_display: s.whatsapp_display,
      email: s.email,
      address: s.address,
      site_url: s.site_url,
      announcement_text: s.announcement_text,
      warranty_text: s.warranty_text,
      hero_title: s.hero_title,
      hero_subtitle: s.hero_subtitle,
      facebook_url: s.facebook_url,
      instagram_url: s.instagram_url,
      tiktok_url: s.tiktok_url,
      currency: s.currency,
      shipping_cairo_giza: s.shipping_cairo_giza,
      shipping_near: s.shipping_near,
      shipping_far: s.shipping_far,
      shipping_free_over: s.shipping_free_over,
      track_ga_id: (s.site_images && s.site_images.track_ga_id) || '',
      track_meta_pixel_id: (s.site_images && s.site_images.track_meta_pixel_id) || '',
    };
    Object.keys(map).forEach((key) => {
      const el = form.elements.namedItem(key);
      if (el && map[key] !== undefined && map[key] !== null) el.value = map[key];
    });
    fillSiteImages(s.site_images);
  }

  function numOrNull(v) {
    const str = String(v == null ? '' : v).trim();
    if (!str) return null;
    const n = Number(str);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }


  const SITE_IMAGE_KEYS = ['hero_bg','cat_mattresses','cat_pillows','cat_bedding','comfort','promo_banner','feature_pillows','feature_bedding','feature_topper','feature_lifestyle','about_main','about_inset','visit_showroom','og_image','favicon'];
  const SITE_IMAGE_DEFAULTS = {
    hero_bg: 'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?q=80&w=2000&auto=format&fit=crop',
    cat_mattresses: 'https://images.unsplash.com/photo-1631049307264-da0ec9d70304?q=80&w=1400&auto=format&fit=crop',
    cat_pillows: 'https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?q=80&w=1200&auto=format&fit=crop',
    cat_bedding: 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?q=80&w=1200&auto=format&fit=crop',
    comfort: 'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?q=80&w=1400&auto=format&fit=crop',
    promo_banner: 'https://images.unsplash.com/photo-1618221118493-9cfa1a1c00da?q=80&w=1800&auto=format&fit=crop',
    feature_pillows: 'https://images.unsplash.com/photo-1584100936595-c0654b55a2e2?q=80&w=600&auto=format&fit=crop',
    feature_bedding: 'https://images.unsplash.com/photo-1522771739844-6a9f6d5f14af?q=80&w=600&auto=format&fit=crop',
    feature_topper: 'https://images.unsplash.com/photo-1631049035182-249067d7618e?q=80&w=600&auto=format&fit=crop',
    feature_lifestyle: 'https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?q=80&w=1200&auto=format&fit=crop',
    about_main: 'https://images.unsplash.com/photo-1618219908412-a29a1bb7b86e?q=80&w=1200&auto=format&fit=crop',
    about_inset: 'https://images.unsplash.com/photo-1615874959474-d609969a20ed?q=80&w=800&auto=format&fit=crop',
    visit_showroom: 'https://images.unsplash.com/photo-1618219740975-d40978bb7378?q=80&w=1400&auto=format&fit=crop',
    og_image: 'https://images.unsplash.com/photo-1616594039964-ae9021a400a0?q=80&w=2000&auto=format&fit=crop',
    favicon: 'favicon.svg?v=20261229-4'
  };
  function collectSiteImages() {
    const out = {};
    SITE_IMAGE_KEYS.forEach((key) => {
      const el = document.querySelector('[data-site-image-key="' + key + '"]');
      const val = el ? String(el.value || '').trim() : '';
      if (val) out[key] = val;
    });
    const form = $('settingsForm');
    ['track_ga_id', 'track_meta_pixel_id'].forEach((key) => {
      const el = form ? form.elements.namedItem(key) : null;
      const val = el ? String(el.value || '').trim() : '';
      if (val) out[key] = val;
    });
    return out;
  }
  function fillSiteImages(map) {
    const m = (map && typeof map === 'object') ? map : {};
    SITE_IMAGE_KEYS.forEach((key) => {
      const el = document.querySelector('[data-site-image-key="' + key + '"]');
      const val = typeof m[key] === 'string' ? m[key] : '';
      if (el) el.value = val;
      const prev = $('siteImagePreview_' + key);
      if (prev) prev.src = val || SITE_IMAGE_DEFAULTS[key] || '';
    });
  }
  async function uploadSiteImageFile(key, file) {
    const status = $('siteImageStatus_' + key);
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
      if (status) { status.textContent = 'اختار ملف صورة صالح.'; status.className = 'form-note error'; }
      return;
    }
    if (status) { status.textContent = 'جاري رفع الصورة...'; status.className = 'form-note'; }
    try {
      const bucket = cfg.storageBucket || 'product-images';
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
      const path = 'site/' + key + '-' + Date.now() + '.' + ext;
      const { error: uploadError } = await state.supabase.storage.from(bucket).upload(path, file, { cacheControl: '3600', upsert: false });
      if (uploadError) throw uploadError;
      const { data } = state.supabase.storage.from(bucket).getPublicUrl(path);
      const url = data && data.publicUrl ? data.publicUrl : '';
      const input = document.querySelector('[data-site-image-key="' + key + '"]');
      if (input) input.value = url;
      const prev = $('siteImagePreview_' + key);
      if (prev && url) prev.src = url;
      if (status) { status.textContent = 'تم رفع الصورة. اضغط "حفظ إعدادات الموقع" لتطبيقها.'; status.className = 'form-note success'; }
    } catch (err) {
      console.error(err);
      if (status) { status.textContent = 'فشل رفع الصورة: ' + (err.message || err); status.className = 'form-note error'; }
    }
  }
  function bindSiteImageInputs() {
    document.querySelectorAll('[data-site-image-file]').forEach((input) => {
      input.addEventListener('change', async (e) => {
        const key = input.getAttribute('data-site-image-file');
        const file = e.target.files && e.target.files[0];
        if (key && file) await uploadSiteImageFile(key, file);
        input.value = '';
      });
    });
    document.querySelectorAll('[data-site-image-clear]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-site-image-clear');
        const input = document.querySelector('[data-site-image-key="' + key + '"]');
        if (input) input.value = '';
        const prev = $('siteImagePreview_' + key);
        if (prev) prev.src = SITE_IMAGE_DEFAULTS[key] || '';
        const status = $('siteImageStatus_' + key);
        if (status) { status.textContent = 'هترجع للصورة الافتراضية بعد الحفظ.'; status.className = 'form-note'; }
      });
    });
    document.querySelectorAll('[data-site-image-key]').forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.getAttribute('data-site-image-key');
        const prev = $('siteImagePreview_' + key);
        const val = String(input.value || '').trim();
        if (prev) prev.src = val || SITE_IMAGE_DEFAULTS[key] || '';
      });
    });
  }
  function collectSettingsForm() {
    const form = $('settingsForm');
    return {
      id: 1,
      brand_name: form.elements.namedItem('brand_name').value.trim(),
      phone_display: form.elements.namedItem('phone_display').value.trim(),
      phone_tel: form.elements.namedItem('phone_tel').value.trim(),
      whatsapp_inquiry: form.elements.namedItem('whatsapp_inquiry').value.trim(),
      whatsapp_display: form.elements.namedItem('whatsapp_display').value.trim(),
      email: form.elements.namedItem('email').value.trim(),
      address: form.elements.namedItem('address').value.trim(),
      site_url: (form.elements.namedItem('site_url') || {}).value?.trim() || '',
      announcement_text: form.elements.namedItem('announcement_text').value.trim(),
      warranty_text: form.elements.namedItem('warranty_text').value.trim(),
      hero_title: form.elements.namedItem('hero_title').value.trim(),
      hero_subtitle: form.elements.namedItem('hero_subtitle').value.trim(),
      facebook_url: form.elements.namedItem('facebook_url').value.trim(),
      instagram_url: form.elements.namedItem('instagram_url').value.trim(),
      tiktok_url: form.elements.namedItem('tiktok_url').value.trim(),
      currency: form.elements.namedItem('currency').value.trim() || 'ج.م',
      shipping_cairo_giza: numOrNull((form.elements.namedItem('shipping_cairo_giza') || {}).value),
      shipping_near: numOrNull((form.elements.namedItem('shipping_near') || {}).value),
      shipping_far: numOrNull((form.elements.namedItem('shipping_far') || {}).value),
      shipping_free_over: numOrNull((form.elements.namedItem('shipping_free_over') || {}).value),
      site_discount_percent: numOrNull((form.elements.namedItem('site_discount_percent') || {}).value),
    };
  }

  async function saveSettings(e) {
    e.preventDefault();
    const btn = $('saveSettingsBtn');
    if (btn) btn.disabled = true;
    setNote('settingsNote', 'جارٍ حفظ الإعدادات...');
    try {
      const payload = collectSettingsForm();
      payload.site_images = collectSiteImages();
      let result = await state.supabase.from('site_settings').upsert(payload, { onConflict: 'id' });
      if (result.error && /column|schema|does not exist|PGRST204|42703/i.test(String(result.error.message || ''))) {
        const oldPayload = Object.assign({}, payload);
        delete oldPayload.site_url;
        delete oldPayload.shipping_cairo_giza;
        delete oldPayload.shipping_near;
        delete oldPayload.shipping_far;
        delete oldPayload.shipping_free_over;
        delete oldPayload.site_discount_percent;
        delete oldPayload.site_images;
        result = await state.supabase.from('site_settings').upsert(oldPayload, { onConflict: 'id' });
        if (!result.error) showToast('تم الحفظ. شغّل supabase-upgrade-2.sql لتفعيل رابط التتبع في التنبيهات.');
      }
      if (result.error) throw result.error;
      setNote('settingsNote', 'تم حفظ إعدادات الموقع بنجاح. التغييرات ستظهر على الموقع.', 'success');
      showToast('تم حفظ الإعدادات');
    } catch (err) {
      console.error(err);
      setNote('settingsNote', 'فشل الحفظ: ' + (err.message || err), 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // -----------------------------
  // Load all
  // -----------------------------
  async function loadAll() {
    hideAlert();
    await Promise.all([loadSettings(), loadProducts(), loadOrders(), loadReviews(), loadNotifications(), loadAudit(), loadAdminEmails()]);
    startOrderWatch();
  }

  // -----------------------------
  // Events
  // -----------------------------
  function bindEvents() {
    // Tabs
    $$('.nav-item[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    // Login
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const email = form.elements.namedItem('email').value.trim();
      const password = form.elements.namedItem('password').value;
      const btn = $('loginBtn');
      btn.disabled = true;
      setNote('loginNote', 'جارٍ تسجيل الدخول...');
      try {
        await login(email, password);
        setNote('loginNote', '');
        form.reset();
      } catch (err) {
        console.error(err);
        setNote('loginNote', 'فشل تسجيل الدخول: تأكد من البريد وكلمة المرور.', 'error');
      } finally {
        btn.disabled = false;
      }
    });

    $('logoutBtn').addEventListener('click', async () => {
      await logout();
      showToast('تم تسجيل الخروج');
    });

    // Products
    $('addProductBtn').addEventListener('click', () => openProductModal(null));
    $('closeProductModal').addEventListener('click', closeProductModal);
    $('cancelProductBtn').addEventListener('click', closeProductModal);
    const addSizeRowBtn = $('addSizeRowBtn');
    if (addSizeRowBtn) addSizeRowBtn.addEventListener('click', addSizeRow);
    const clearSizeRowsBtn = $('clearSizeRowsBtn');
    if (clearSizeRowsBtn) clearSizeRowsBtn.addEventListener('click', () => { renderSizeRows([]); });
    $('productForm').addEventListener('submit', saveProduct);
    $('deleteProductBtn').addEventListener('click', deleteProduct);
    $('productSearch').addEventListener('input', renderProducts);

    $('p_category').addEventListener('change', (e) => {
      const label = getCategoryLabel(e.target.value);
      const labelInput = $('p_category_label');
      if (!labelInput.value.trim() || Object.values({connected:'سوست متصلة',pocket:'سوست منفصلة',medical:'مراتب طبية',pillows:'مخدات',bedding:'مفروشات'}).includes(labelInput.value.trim())) {
        labelInput.value = label;
      }
    });

    const addMediaUrlBtn = $('addMediaUrlBtn');
    if (addMediaUrlBtn) addMediaUrlBtn.addEventListener('click', () => {
      const row = $('mediaUrlRow'); if (!row) return; row.style.display = row.style.display === 'none' ? 'flex' : 'none';
    });
    const confirmMediaUrlBtn = $('confirmMediaUrlBtn');
    if (confirmMediaUrlBtn) confirmMediaUrlBtn.addEventListener('click', () => {
      const url = ($('mediaUrlInput')?.value || '').trim();
      const status = $('uploadStatus');
      const setStatus = (msg, isErr) => { if (status) { status.textContent = msg; status.className = isErr ? 'upload-status error' : 'upload-status'; } };
      if (!/^https?:\/\//i.test(url)) { setStatus('اكتب رابط يبدأ بـ https://', true); return; }
      let type = $('mediaUrlType')?.value || 'auto';
      const supportedVideo = isSupportedVideoUrl(url);
      if (type === 'auto') type = supportedVideo ? 'video' : 'image';
      if (type === 'video' && !supportedVideo) { setStatus('هذا الرابط مش فيديو مدعوم. استخدم رابط يوتيوب أو ملف mp4/webm مباشر.', true); return; }
      if (type === 'image' && supportedVideo) type = 'video';
      const arr = getGalleryItems(); arr.push({ type, url }); setGalleryItems(arr);
      $('mediaUrlInput').value = '';
      const row = $('mediaUrlRow'); if (row) row.style.display = 'none';
      setStatus(type === 'video' ? 'تمت إضافة الفيديو.' : 'تمت إضافة الصورة.', false);
    });
    const fileInput = $('imageFileInput');
    if (fileInput) fileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (files.length) await uploadProductMedia(files);
    });

    // Orders
    $('refreshOrdersBtn').addEventListener('click', loadOrders);
    $('orderAlertToggle')?.addEventListener('click', async () => {
      const next = !orderSoundOn();
      setOrderSound(next);
      updateOrderAlertToggle();
      if (next) {
        playOrderChime();
        try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission(); } catch {}
        showToast('تم تفعيل تنبيهات الطلبات الجديدة');
      } else showToast('تم إيقاف صوت تنبيهات الطلبات');
    });
    $('newOrderDismissBtn')?.addEventListener('click', hideNewOrderAlert);
    $('newOrderOpenBtn')?.addEventListener('click', async () => {
      const id = lastAlertOrder && lastAlertOrder.id;
      hideNewOrderAlert();
      if (!id) return;
      await loadOrders();
      switchTab('orders');
      openOrderModal(id);
    });
    const orderSearch = $('orderSearch');
    if (orderSearch) orderSearch.addEventListener('input', renderOrders);
    const ordersFilter = $('ordersFilterStatus');
    if (ordersFilter) ordersFilter.addEventListener('change', renderOrders);
    const exportBtn = $('exportOrdersBtn');
    if (exportBtn) exportBtn.addEventListener('click', exportOrdersCsv);
    const dupBtn = $('duplicateProductBtn');
    if (dupBtn) dupBtn.addEventListener('click', () => {
      if (!state.editingProductId) return;
      state.editingProductId = null;
      $('productId').value = '';
      $('p_name').value = ($('p_name').value.trim() + ' (نسخة)').trim();
      $('p_is_active').value = 'false';
      $('productModalTitle').textContent = 'نسخ منتج (سيُحفظ كمنتج جديد مخفي)';
      $('deleteProductBtn').style.display = 'none';
      dupBtn.style.display = 'none';
      setNote('productFormNote', 'عدّل البيانات ثم اضغط حفظ لإنشاء نسخة جديدة.');
    });
    $('closeOrderModal').addEventListener('click', closeOrderModal);

    // Reviews / notifications / audit
    const reviewsFilter = $('reviewsFilter');
    if (reviewsFilter) reviewsFilter.addEventListener('change', renderReviews);
    const sendNotifBtn = $('sendNotificationsBtn');
    if (sendNotifBtn) sendNotifBtn.addEventListener('click', sendPendingNotifications);

    // Settings
    $('settingsForm').addEventListener('submit', saveSettings);
    bindSiteImageInputs();
    $('backupJsonBtn')?.addEventListener('click', exportBackupJson);
    $('exportProductsCsvBtn')?.addEventListener('click', exportProductsCsv);
    const addAdminBtn = $('addAdminEmailBtn');
    if (addAdminBtn) addAdminBtn.addEventListener('click', addAdminEmail);

    // Close modals on backdrop/escape
    $('productModal').addEventListener('click', (e) => { if (e.target === $('productModal')) closeProductModal(); });
    $('orderModal').addEventListener('click', (e) => { if (e.target === $('orderModal')) closeOrderModal(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeProductModal();
        closeOrderModal();
      }
    });
  }

  // -----------------------------
  // Init
  // -----------------------------
  async function init() {
    bindEvents();
    switchTab('products');

    if (!window.supabase || !window.supabase.createClient) {
      showAlert('لم يتم تحميل مكتبة Supabase. تأكد من اتصال الإنترنت.', 'error');
      $('loginOverlay').classList.add('open');
      return;
    }

    if (!isConfigured()) {
      showAlert('يجب ضبط ملف supabase-config.js أولاً (ضع رابط المشروع و anon key). افتح ملف SUPABASE-SETUP.md للتعليمات.', 'error');
      $('loginOverlay').classList.add('open');
      // Still create client? no.
      // But allow UI to show.
      $('loginForm').addEventListener('submit', (e) => {
        e.preventDefault();
        setNote('loginNote', 'اضبط supabase-config.js أولاً.', 'error');
      }, { once: true });
      return;
    }

    state.supabase = window.supabase.createClient(cfg.url, cfg.anonKey);
    await initAuth();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
