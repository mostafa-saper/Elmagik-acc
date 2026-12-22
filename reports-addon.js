/* ============================================================
   reports-addon.js
   تقارير إضافية لشركة الماجيك:
   1) كارت صنف / تقرير حركة لكل صنف في المخزن (المنتجات)
   2) كارت صنف / تقرير حركة لكل صنف في الخامات
   3) تقرير يومية الخزينة (كاش + فودافون + اتصالات) يوم بيوم
   يتحمل بعد السكريبت الرئيسي: <script src="reports-addon.js"></script>
   ============================================================ */
(function () {
  const N = (v) => Number(v) || 0;
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  const RP = {
    item: { from: '', to: '', itemId: { inventory: 'all', materials: 'all' } },
    daily: { from: '', to: todayISO(), wallet: 'all', details: true }
  };
  (function () {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    RP.daily.from = d.toISOString().split('T')[0];
  })();

  // ---------- حركات الصنف ----------
  function getItemMovements(stockType, itemId) {
    const mv = [];
    if (stockType === 'inventory') {
      (db.invoices || []).forEach((inv) => (inv.items || []).forEach((it) => {
        if (it.prodId === itemId) mv.push({ date: inv.date, kind: 'بيع', ref: `فاتورة #${inv.number} - ${inv.customerName}`, inQ: 0, outQ: N(it.qty), doc: 'invoice', docId: inv.id, docNo: inv.number });
      }));
      (db.production || []).forEach((po) => (po.products || []).forEach((p) => {
        if (p.prodId === itemId) mv.push({ date: po.date, kind: 'إنتاج', ref: `أمر تشغيل #${po.number}`, inQ: N(p.qty), outQ: 0, doc: 'production', docId: po.id, docNo: po.number });
      }));
      (db.returns || []).forEach((r) => {
        if (r.prodId === itemId && r.addToStock !== false) mv.push({ date: r.date, kind: 'مرتجع مبيعات', ref: `مرتجع #${r.number} - ${r.customerName}`, inQ: N(r.qty), outQ: 0, doc: 'return', docId: r.id, docNo: r.number });
      });
    } else {
      (db.purchases || []).forEach((pur) => (pur.items || []).forEach((it) => {
        if (it.matId === itemId) mv.push({ date: pur.date, kind: 'شراء', ref: `فاتورة مشتريات #${pur.number} - ${pur.supplierName}`, inQ: N(it.qty), outQ: 0, doc: 'purchase', docId: pur.id, docNo: pur.number });
      }));
      (db.production || []).forEach((po) => {
        (po.materials || []).forEach((m) => {
          if (m.matId === itemId) mv.push({ date: po.date, kind: 'سحب للتشغيل', ref: `أمر تشغيل #${po.number}`, inQ: 0, outQ: N(m.qty), doc: 'production', docId: po.id, docNo: po.number });
        });
        if (po.scrapMatId === itemId && N(po.scrapQty) > 0) mv.push({ date: po.date, kind: 'كسر / راجع', ref: `أمر تشغيل #${po.number}`, inQ: N(po.scrapQty), outQ: 0, doc: 'production', docId: po.id, docNo: po.number });
      });
      (db.purchaseReturns || []).forEach((r) => {
        if (r.matId === itemId) mv.push({ date: r.date, kind: 'مرتجع مشتريات', ref: `مرتجع #${r.number} - ${r.supplierName}`, inQ: 0, outQ: N(r.qty), doc: 'preturn', docId: r.id, docNo: r.number });
      });
    }
    (db.stockAdjustments || []).forEach((a) => {
      if (a.stockType === stockType && a.itemId === itemId && N(a.diff) !== 0) {
        mv.push({ date: a.date, kind: 'تسوية جرد', ref: a.note || 'تسوية جرد فعلي', inQ: a.diff > 0 ? N(a.diff) : 0, outQ: a.diff < 0 ? Math.abs(N(a.diff)) : 0, doc: 'adj', docId: a.id, docNo: '' });
      }
    });
    return mv
      .map((m, i) => ({ ...m, _i: i }))
      .sort((a, b) => (a.date || '').localeCompare(b.date || '') || a._i - b._i);
  }

  function itemStats(stockType, item, from, to) {
    const mv = getItemMovements(stockType, item.id);
    const net = mv.reduce((s, m) => s + m.inQ - m.outQ, 0);
    const open0 = N(item.qty) - net; // رصيد أول الحركات (محسوب من الرصيد الحالي)
    let before = 0, inP = 0, outP = 0;
    const periodRows = [];
    mv.forEach((m) => {
      if (from && m.date < from) before += m.inQ - m.outQ;
      else if (!to || m.date <= to) { inP += m.inQ; outP += m.outQ; periodRows.push(m); }
    });
    const openP = open0 + before;
    return { mv, periodRows, open0: r2(open0), openP: r2(openP), inP: r2(inP), outP: r2(outP), closeP: r2(openP + inP - outP) };
  }

  // ---------- تقرير الصنف ----------
  function renderItemReport(stockType) {
    const el = document.getElementById('report-content');
    const items = db[stockType] || [];
    const f = RP.item;
    let selId = f.itemId[stockType];
    if (selId !== 'all' && !items.find((x) => x.id === selId)) selId = f.itemId[stockType] = 'all';
    const title = stockType === 'inventory' ? 'تقرير أصناف المخزن (المنتجات)' : 'تقرير أصناف الخامات';
    const period = (f.from || f.to) ? `من ${f.from || 'البداية'} إلى ${f.to || 'اليوم'}` : 'كل المدة';

    const filters = `
      <div class="no-print flex flex-wrap items-end gap-2 mb-4 bg-zinc-50 p-3 rounded-xl border">
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">الصنف</label>
          <select id="rp-item" onchange="rpApplyItem('${stockType}')" class="px-3 py-2 border rounded-xl text-sm font-bold">
            <option value="all">كل الأصناف (ملخص)</option>
            ${items.map((i) => `<option value="${i.id}" ${i.id === selId ? 'selected' : ''}>${i.name}</option>`).join('')}
          </select></div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">من</label><input type="date" id="rp-from" value="${f.from}" onchange="rpApplyItem('${stockType}')" class="px-3 py-2 border rounded-xl text-sm" /></div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">إلى</label><input type="date" id="rp-to" value="${f.to}" onchange="rpApplyItem('${stockType}')" class="px-3 py-2 border rounded-xl text-sm" /></div>
        <button type="button" onclick="rpResetItem('${stockType}')" class="px-3 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-xs font-bold">كل المدة</button>
      </div>`;

    if (!items.length) {
      el.innerHTML = `<h3 class="font-extrabold text-lg mb-4">${title}</h3>${filters}<p class="text-center text-zinc-400 py-8">لا توجد أصناف</p>`;
      return;
    }

    if (selId === 'all') {
      let tIn = 0, tOut = 0, tVal = 0;
      const rows = items.map((it, idx) => {
        const s = itemStats(stockType, it, f.from, f.to);
        const val = s.closeP * N(it.price);
        tIn += s.inP; tOut += s.outP; tVal += val;
        return `<tr>
          <td class="p-2 border">${idx + 1}</td>
          <td class="p-2 border font-bold">${it.name}</td>
          <td class="p-2 border">${it.unit || ''}</td>
          <td class="p-2 border">${fmtQty(s.openP)}</td>
          <td class="p-2 border text-emerald-700 font-bold">${fmtQty(s.inP)}</td>
          <td class="p-2 border text-rose-700 font-bold">${fmtQty(s.outP)}</td>
          <td class="p-2 border font-extrabold">${fmtQty(s.closeP)}</td>
          <td class="p-2 border">${fmt(it.price)}</td>
          <td class="p-2 border font-bold">${fmt(val)} ج.م</td>
        </tr>`;
      }).join('');
      el.innerHTML = `
        <h3 class="font-extrabold text-lg mb-1">${title}</h3>
        <p class="text-xs text-zinc-500 mb-3">الفترة: ${period} | تاريخ التقرير: ${todayISO()}</p>
        ${filters}
        <div class="overflow-x-auto"><table class="w-full text-sm border-collapse">
          <thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border">#</th><th class="p-2 border text-right">الصنف</th><th class="p-2 border text-right">الوحدة</th><th class="p-2 border text-right">رصيد أول الفترة</th><th class="p-2 border text-right">وارد</th><th class="p-2 border text-right">صادر</th><th class="p-2 border text-right">رصيد آخر الفترة</th><th class="p-2 border text-right">سعر الوحدة</th><th class="p-2 border text-right">القيمة</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr class="bg-amber-50 font-extrabold"><td colspan="4" class="p-2 border">الإجمالي</td><td class="p-2 border text-emerald-700">${fmtQty(r2(tIn))}</td><td class="p-2 border text-rose-700">${fmtQty(r2(tOut))}</td><td class="p-2 border">-</td><td class="p-2 border">-</td><td class="p-2 border">${fmt(tVal)} ج.م</td></tr></tfoot>
        </table></div>
        <p class="text-[11px] text-zinc-500 mt-3">اختر صنفاً من القائمة لعرض كارت الصنف التفصيلي (كل حركة بتاريخها ورصيدها).</p>`;
      return;
    }

    const it = items.find((x) => x.id === selId);
    const s = itemStats(stockType, it, f.from, f.to);
    let run = s.openP;
    const rows = s.periodRows.map((m) => {
      run = r2(run + m.inQ - m.outQ);
      return `<tr>
        <td class="p-2 border whitespace-nowrap">${m.date}</td>
        <td class="p-2 border font-bold">${m.kind}</td>
        <td class="p-2 border">${m.ref}</td>
        <td class="p-2 border text-emerald-700 font-bold">${m.inQ ? fmtQty(m.inQ) : '-'}</td>
        <td class="p-2 border text-rose-700 font-bold">${m.outQ ? fmtQty(m.outQ) : '-'}</td>
        <td class="p-2 border font-extrabold bg-amber-50/60">${fmtQty(run)}</td>
      </tr>`;
    }).join('');

    el.innerHTML = `
      <h3 class="font-extrabold text-lg mb-1">كارت صنف: ${it.name}</h3>
      <p class="text-xs text-zinc-500 mb-3">${stockType === 'inventory' ? 'مخزن المنتجات' : 'الخامات'} | الفترة: ${period} | تاريخ التقرير: ${todayISO()}</p>
      ${filters}
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4 text-center text-xs">
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">رصيد أول الفترة</div><div class="text-base font-extrabold text-sky-400">${fmtQty(s.openP)} ${it.unit || ''}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي الوارد</div><div class="text-base font-extrabold text-emerald-400">${fmtQty(s.inP)}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي الصادر</div><div class="text-base font-extrabold text-rose-400">${fmtQty(s.outP)}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">رصيد آخر الفترة</div><div class="text-base font-extrabold text-amber-400">${fmtQty(s.closeP)}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">الرصيد الحالي بالمخزن</div><div class="text-base font-extrabold">${fmtQty(it.qty)}</div></div>
      </div>
      <div class="overflow-x-auto"><table class="w-full text-sm border-collapse">
        <thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border text-right">التاريخ</th><th class="p-2 border text-right">النوع</th><th class="p-2 border text-right">البيان</th><th class="p-2 border text-right">وارد</th><th class="p-2 border text-right">صادر</th><th class="p-2 border text-right">الرصيد</th></tr></thead>
        <tbody>
          <tr class="bg-sky-50"><td class="p-2 border" colspan="5">رصيد أول الفترة</td><td class="p-2 border font-extrabold">${fmtQty(s.openP)}</td></tr>
          ${rows || '<tr><td colspan="6" class="p-4 text-center text-zinc-400">لا توجد حركات في هذه الفترة</td></tr>'}
        </tbody>
      </table></div>
      <p class="text-[11px] text-zinc-500 mt-3">ملاحظة: رصيد أول الفترة محسوب من الرصيد الحالي ناقص الحركات المسجلة. أي تعديل يدوي على الكمية من شاشة تعديل الصنف يدخل ضمن رصيد أول الحركات، فاستخدم «الجرد الفعلي والتسوية» عشان يظهر في الكارت.</p>`;
  }

  window.rpApplyItem = function (stockType) {
    RP.item.itemId[stockType] = document.getElementById('rp-item').value;
    RP.item.from = document.getElementById('rp-from').value;
    RP.item.to = document.getElementById('rp-to').value;
    renderReport('itemcard_' + stockType);
  };
  window.rpResetItem = function (stockType) {
    RP.item.from = ''; RP.item.to = '';
    renderReport('itemcard_' + stockType);
  };

  // ---------- يومية الخزينة والمحافظ ----------
  // الفترة (من / إلى) مشتركة مع صفحة «الجرد وصافي الربح»
  function auditPeriod() {
    return {
      from: document.getElementById('audit-from')?.value || db.auditFrom || '',
      to: document.getElementById('audit-to')?.value || ''
    };
  }
  function renderDailyReport() {
    const el = document.getElementById('report-content');
    const f = RP.daily;
    const per = auditPeriod();
    f.from = per.from; f.to = per.to;
    const wallets = ['cash', 'vodafone', 'etisalat'];
    const all = (db.treasury || []).map((t, i) => ({ ...t, _i: i }));
    const sel = f.wallet === 'all' ? all : all.filter((t) => t.wallet === f.wallet);
    const signed = (t) => (t.type === 'in' ? N(t.amount) : -N(t.amount));
    const netBefore = (list, date) => list.filter((t) => t.date < date).reduce((s, t) => s + signed(t), 0);
    const netUpTo = (list, date) => list.filter((t) => t.date <= date).reduce((s, t) => s + signed(t), 0);

    const days = [...new Set(sel.filter((t) => (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to)).map((t) => t.date))].sort();
    const wLabel = f.wallet === 'all' ? 'كل الخزائن والمحافظ' : walletLabel(f.wallet);
    const period = `من ${f.from || 'البداية'} إلى ${f.to || 'اليوم'}`;
    const periodOpen = f.from ? netBefore(sel, f.from) : 0;

    let totIn = 0, totOut = 0;
    const dayData = days.map((day) => {
      const tx = sel.filter((t) => t.date === day).sort((a, b) => a._i - b._i);
      const open = netBefore(sel, day);
      const dIn = tx.filter((t) => t.type === 'in').reduce((s, t) => s + N(t.amount), 0);
      const dOut = tx.filter((t) => t.type === 'out').reduce((s, t) => s + N(t.amount), 0);
      totIn += dIn; totOut += dOut;
      const perWallet = f.wallet === 'all' ? wallets.map((w) => netUpTo(all.filter((t) => t.wallet === w), day)) : null;
      return { day, tx, open, dIn, dOut, close: open + dIn - dOut, perWallet };
    });
    const periodClose = periodOpen + totIn - totOut;

    const filters = `
      <div class="no-print flex flex-wrap items-end gap-2 mb-4 bg-zinc-50 p-3 rounded-xl border">
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">الخزينة / المحفظة</label>
          <select id="rpd-wallet" onchange="rpApplyDaily()" class="px-3 py-2 border rounded-xl text-sm font-bold">
            <option value="all" ${f.wallet === 'all' ? 'selected' : ''}>الكل (كاش + المحافظ)</option>
            <option value="cash" ${f.wallet === 'cash' ? 'selected' : ''}>نقدياً (كاش)</option>
            <option value="vodafone" ${f.wallet === 'vodafone' ? 'selected' : ''}>فودافون كاش</option>
            <option value="etisalat" ${f.wallet === 'etisalat' ? 'selected' : ''}>اتصالات كاش</option>
          </select></div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">من</label><input type="date" id="rpd-from" value="${f.from}" onchange="rpApplyDaily()" class="px-3 py-2 border rounded-xl text-sm" /></div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">إلى</label><input type="date" id="rpd-to" value="${f.to}" onchange="rpApplyDaily()" class="px-3 py-2 border rounded-xl text-sm" /></div>
        <label class="flex items-center gap-2 text-xs font-bold text-zinc-700 pb-2 cursor-pointer"><input type="checkbox" id="rpd-details" ${f.details ? 'checked' : ''} onchange="rpApplyDaily()" class="w-4 h-4 accent-amber-600" /> إظهار تفاصيل الحركات</label>
        <span class="text-[11px] text-zinc-500 pb-2">الفترة مرتبطة بصفحة «الجرد وصافي الربح»</span>
      </div>`;

    const summaryRows = dayData.map((d) => `<tr>
      <td class="p-2 border whitespace-nowrap font-bold">${d.day}</td>
      <td class="p-2 border">${fmt(d.open)}</td>
      <td class="p-2 border text-emerald-700 font-bold">${fmt(d.dIn)}</td>
      <td class="p-2 border text-rose-700 font-bold">${fmt(d.dOut)}</td>
      <td class="p-2 border font-extrabold bg-amber-50/60">${fmt(d.close)}</td>
      ${d.perWallet ? d.perWallet.map((v) => `<td class="p-2 border text-xs">${fmt(v)}</td>`).join('') : ''}
    </tr>`).join('');

    const detailsHtml = f.details ? dayData.map((d) => {
      const dateObj = new Date(d.day + 'T00:00:00');
      const dayName = isNaN(dateObj) ? '' : dateObj.toLocaleDateString('ar-EG', { weekday: 'long' });
      return `<div class="border gold-border rounded-xl overflow-hidden mb-3 text-xs" style="break-inside:avoid;">
        <div class="bg-zinc-950 text-amber-400 px-3 py-2 font-extrabold flex flex-wrap justify-between gap-2">
          <span>${dayName} ${d.day}</span>
          <span>أول اليوم: ${fmt(d.open)} | وارد: ${fmt(d.dIn)} | منصرف: ${fmt(d.dOut)} | آخر اليوم: ${fmt(d.close)} ج.م</span>
        </div>
        <table class="w-full text-right border-collapse"><thead><tr class="bg-zinc-100"><th class="p-2 border">الخزينة</th><th class="p-2 border">النوع</th><th class="p-2 border">المبلغ</th><th class="p-2 border">البيان</th></tr></thead><tbody>
          ${d.tx.map((t) => `<tr><td class="p-2 border"><span class="px-2 py-0.5 rounded text-[11px] font-bold ${walletBadgeClass(t.wallet)}">${walletShort(t.wallet)}</span></td><td class="p-2 border font-bold ${t.type === 'in' ? 'text-emerald-700' : 'text-rose-700'}">${t.type === 'in' ? 'وارد (+)' : 'منصرف (-)'}</td><td class="p-2 border font-bold">${fmt(t.amount)}</td><td class="p-2 border">${t.note || '-'}</td></tr>`).join('')}
        </tbody></table>
      </div>`;
    }).join('') : '';

    el.innerHTML = `
      <h3 class="font-extrabold text-lg mb-1">تقرير يومية الخزينة والمحافظ</h3>
      <p class="text-xs text-zinc-500 mb-3">${wLabel} | الفترة: ${period} | تاريخ التقرير: ${todayISO()}</p>
      ${filters}
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 text-center text-xs">
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">رصيد أول الفترة</div><div class="text-base font-extrabold text-sky-400">${fmt(periodOpen)} ج.م</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي الوارد</div><div class="text-base font-extrabold text-emerald-400">${fmt(totIn)} ج.م</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي المنصرف</div><div class="text-base font-extrabold text-rose-400">${fmt(totOut)} ج.م</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">رصيد آخر الفترة</div><div class="text-base font-extrabold text-amber-400">${fmt(periodClose)} ج.م</div></div>
      </div>
      <div class="overflow-x-auto mb-4"><table class="w-full text-sm border-collapse">
        <thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border text-right">اليوم</th><th class="p-2 border text-right">رصيد أول اليوم</th><th class="p-2 border text-right">وارد</th><th class="p-2 border text-right">منصرف</th><th class="p-2 border text-right">رصيد آخر اليوم</th>${f.wallet === 'all' ? '<th class="p-2 border text-right text-xs">كاش</th><th class="p-2 border text-right text-xs">فودافون</th><th class="p-2 border text-right text-xs">اتصالات</th>' : ''}</tr></thead>
        <tbody>${summaryRows || `<tr><td colspan="${f.wallet === 'all' ? 8 : 5}" class="p-6 text-center text-zinc-400">لا توجد حركات في هذه الفترة</td></tr>`}</tbody>
      </table></div>
      ${detailsHtml}`;
  }

  window.rpApplyDaily = function () {
    RP.daily.wallet = document.getElementById('rpd-wallet').value;
    RP.daily.details = document.getElementById('rpd-details').checked;
    const from = document.getElementById('rpd-from').value;
    const to = document.getElementById('rpd-to').value;
    const aTo = document.getElementById('audit-to');
    const aFrom = document.getElementById('audit-from');
    if (aTo) aTo.value = to;
    if (aFrom) aFrom.value = from;
    if (typeof onAuditFromChange === 'function') onAuditFromChange(); // يحفظ «من» في الجرد
    renderReport('daily');
  };
  // ---------- تقرير ربحية الأصناف (سعر البيع مقابل تكلفة الخامات في التشغيل) ----------
  function productionUnitCosts(toDate) {
    const matPrice = new Map((db.materials || []).map((m) => [m.id, N(m.price)]));
    const map = {};
    (db.production || []).forEach((po) => {
      if (toDate && (po.date || '') > toDate) return;
      let matCost = (po.materials || []).reduce((sum, m) => sum + N(m.qty) * (matPrice.get(m.matId) || 0), 0);
      if (po.scrapMatId && N(po.scrapQty) > 0) matCost -= N(po.scrapQty) * (matPrice.get(po.scrapMatId) || 0); // الكسر/الراجع بيرجع للخامات
      const totalOut = (po.products || []).reduce((sum, x) => sum + N(x.qty), 0);
      if (totalOut <= 0) return;
      (po.products || []).forEach((x) => {
        const e = map[x.prodId] || (map[x.prodId] = { cost: 0, qty: 0 });
        e.cost += matCost * (N(x.qty) / totalOut);
        e.qty += N(x.qty);
      });
    });
    return map;
  }

  function renderProfitReport() {
    const el = document.getElementById('report-content');
    const { from, to } = auditPeriod();
    const inR = (d) => (!from || d >= from) && (!to || d <= to);
    const costs = productionUnitCosts(to);
    const invMap = new Map((db.inventory || []).map((p) => [p.id, p]));
    const agg = {};
    const row = (id, name) => agg[id] || (agg[id] = { name, qty: 0, revenue: 0, stockCost: 0 });
    (db.invoices || []).filter((inv) => inR(inv.date || '')).forEach((inv) => (inv.items || []).forEach((it) => {
      const r = row(it.prodId, it.name);
      const sp = typeof it.stockPrice === 'number' ? it.stockPrice : N(invMap.get(it.prodId)?.price);
      r.qty += N(it.qty); r.revenue += N(it.qty) * N(it.price); r.stockCost += N(it.qty) * sp;
    }));
    (db.returns || []).filter((r0) => inR(r0.date || '')).forEach((r0) => {
      const r = row(r0.prodId, r0.prodName);
      const sp = N(invMap.get(r0.prodId)?.price);
      r.qty -= N(r0.qty); r.revenue -= N(r0.total); r.stockCost -= N(r0.qty) * sp;
    });

    let tRev = 0, tCost = 0;
    const list = Object.entries(agg).map(([id, r]) => {
      const c = costs[id];
      const unit = c && c.qty > 0 ? c.cost / c.qty : null;
      const cost = unit !== null ? unit * r.qty : r.stockCost;
      const profit = r.revenue - cost;
      tRev += r.revenue; tCost += cost;
      return { ...r, unit: unit !== null ? unit : (r.qty ? r.stockCost / r.qty : 0), src: unit !== null ? 'تشغيل' : 'سعر المخزن', cost, profit, margin: r.revenue ? (profit / r.revenue) * 100 : 0 };
    }).sort((a, b) => b.profit - a.profit);
    const tProfit = tRev - tCost;
    const period = (from || to) ? `من ${from || 'البداية'} إلى ${to || 'اليوم'}` : 'كل المدة';

    const rows = list.map((r, i) => `<tr>
      <td class="p-2 border">${i + 1}</td>
      <td class="p-2 border font-bold">${r.name}</td>
      <td class="p-2 border">${fmtQty(r2(r.qty))}</td>
      <td class="p-2 border">${fmt(r.revenue)}</td>
      <td class="p-2 border">${fmt(r.unit)}</td>
      <td class="p-2 border text-xs ${r.src === 'تشغيل' ? 'text-emerald-700' : 'text-amber-700'} font-bold">${r.src}</td>
      <td class="p-2 border">${fmt(r.cost)}</td>
      <td class="p-2 border font-extrabold ${r.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'}">${r.profit >= 0 ? '+' : ''}${fmt(r.profit)}</td>
      <td class="p-2 border font-bold">${r.margin.toFixed(1)}%</td>
    </tr>`).join('') || '<tr><td colspan="9" class="p-6 text-center text-zinc-400">لا توجد مبيعات في هذه الفترة</td></tr>';

    el.innerHTML = `
      <h3 class="font-extrabold text-lg mb-1">تقرير ربحية الأصناف</h3>
      <p class="text-xs text-zinc-500 mb-3">الفترة: ${period} | تاريخ التقرير: ${todayISO()}</p>
      <div class="no-print flex flex-wrap items-end gap-2 mb-4 bg-zinc-50 p-3 rounded-xl border">
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">من</label><input type="date" id="rpf-from" value="${from}" onchange="rpApplyProfit()" class="px-3 py-2 border rounded-xl text-sm" /></div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">إلى</label><input type="date" id="rpf-to" value="${to}" onchange="rpApplyProfit()" class="px-3 py-2 border rounded-xl text-sm" /></div>
        <span class="text-[11px] text-zinc-500 pb-2">الفترة مرتبطة بصفحة «الجرد وصافي الربح»</span>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 text-center text-xs">
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي المبيعات (صافي المرتجع)</div><div class="text-base font-extrabold text-amber-400">${fmt(tRev)} ج.م</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي التكلفة</div><div class="text-base font-extrabold text-sky-400">${fmt(tCost)} ج.م</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">إجمالي الربح</div><div class="text-base font-extrabold ${tProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${fmt(tProfit)} ج.م</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">هامش الربح</div><div class="text-base font-extrabold">${tRev ? ((tProfit / tRev) * 100).toFixed(1) : '0.0'}%</div></div>
      </div>
      <div class="overflow-x-auto"><table class="w-full text-sm border-collapse">
        <thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border">#</th><th class="p-2 border text-right">الصنف</th><th class="p-2 border text-right">الكمية المباعة</th><th class="p-2 border text-right">إجمالي البيع</th><th class="p-2 border text-right">تكلفة الوحدة</th><th class="p-2 border text-right">مصدر التكلفة</th><th class="p-2 border text-right">إجمالي التكلفة</th><th class="p-2 border text-right">الربح</th><th class="p-2 border text-right">الهامش</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="text-[11px] text-zinc-500 mt-3">طريقة الحساب: تكلفة الوحدة = (قيمة الخامات المسحوبة في أوامر التشغيل − قيمة الكسر/الراجع) ÷ الكمية المنتجة، وبتتوزع على المنتجات حسب كمية كل واحد في الأمر. الخامات بأسعارها الحالية في صفحة الخامات. الصنف اللي ماله أوامر تشغيل بتتحسب تكلفته بسعر المخزن وقت البيع (مكتوب «سعر المخزن»). ما فيهاش مصاريف العمالة والكهرباء.</p>`;
  }
  window.rpApplyProfit = function () {
    const from = document.getElementById('rpf-from').value;
    const to = document.getElementById('rpf-to').value;
    const aTo = document.getElementById('audit-to');
    const aFrom = document.getElementById('audit-from');
    if (aTo) aTo.value = to;
    if (aFrom) aFrom.value = from;
    if (typeof onAuditFromChange === 'function') onAuditFromChange();
    renderReport('profit');
  };

  // ---------- فحص أرقام الخزينة وصافي الربح ----------
  function renderCheckReport() {
    const el = document.getElementById('report-content');
    const d = computeAuditData();
    const wallets = ['cash', 'vodafone', 'etisalat'];
    const bad = [];
    (db.treasury || []).forEach((t) => {
      const why = [];
      if (!(Number(t.amount) > 0)) why.push(Number(t.amount) < 0 ? 'مبلغ بالسالب' : 'مبلغ صفر أو غير رقمي');
      if (t.type !== 'in' && t.type !== 'out') why.push('نوع الحركة غير معروف');
      if (!wallets.includes(t.wallet)) why.push('محفظة غير معروفة');
      if (!t.date) why.push('بدون تاريخ');
      if (why.length) bad.push({ t, why: why.join(' + ') });
    });
    const line = (label, val, cls) => `<tr><td class="p-2 border font-bold">${label}</td><td class="p-2 border font-extrabold ${cls || ''}" dir="ltr" style="text-align:right">${fmt(val)} ج.م</td></tr>`;
    const badRows = bad.map(({ t, why }) => `<tr>
      <td class="p-2 border whitespace-nowrap">${t.date || '-'}</td>
      <td class="p-2 border">${typeof walletShort === 'function' ? walletShort(t.wallet) : t.wallet}</td>
      <td class="p-2 border font-bold ${t.type === 'in' ? 'text-emerald-700' : 'text-rose-700'}">${t.type === 'in' ? 'وارد' : (t.type === 'out' ? 'منصرف' : t.type)}</td>
      <td class="p-2 border font-extrabold text-rose-700" dir="ltr" style="text-align:right">${t.amount}</td>
      <td class="p-2 border">${t.note || '-'}</td>
      <td class="p-2 border text-xs text-rose-700 font-bold">${why}</td>
      <td class="p-2 border text-center"><button type="button" onclick="deleteTreasury('${t.id}'); setTimeout(() => renderReport('check'), 300)" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs"><i class="fa-solid fa-trash"></i></button></td>
    </tr>`).join('');
    el.innerHTML = `
      <h3 class="font-extrabold text-lg mb-1">فحص أرقام الخزينة وصافي الربح</h3>
      <p class="text-xs text-zinc-500 mb-3">بيعرض مكونات صافي المركز المالي، وأي حركة خزينة شكلها غلط (مبلغ بالسالب أو صفر أو محفظة/نوع غير معروف).</p>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
        <div class="overflow-x-auto"><table class="w-full text-sm border-collapse"><thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border text-right" colspan="2">مكونات الأصول والالتزامات</th></tr></thead><tbody>
          ${line('نقدياً (كاش)', d.tAll.cashNet, d.tAll.cashNet < 0 ? 'text-rose-700' : '')}
          ${line('فودافون كاش', d.tAll.vfNet, d.tAll.vfNet < 0 ? 'text-rose-700' : '')}
          ${line('اتصالات كاش', d.tAll.etNet, d.tAll.etNet < 0 ? 'text-rose-700' : '')}
          ${line('أرصدة العملاء', d.custBal)}
          ${line('أرصدة المصنعية', d.mfgBal)}
          ${line('أرصدة الشركاء', d.partBal)}
          ${line('قيمة المخزن (منتجات)', d.invVal)}
          ${line('قيمة الخامات', d.matVal)}
          <tr class="bg-amber-50">${'<td class="p-2 border font-extrabold">إجمالي الأصول</td><td class="p-2 border font-extrabold" dir="ltr" style="text-align:right">' + fmt(d.assets) + ' ج.م</td>'}</tr>
          ${line('(−) أرصدة الموردين', d.suppBal, 'text-rose-700')}
          <tr class="bg-amber-50"><td class="p-2 border font-extrabold">صافي المركز المالي الحالي</td><td class="p-2 border font-extrabold" dir="ltr" style="text-align:right">${fmt(d.netPosition)} ج.م</td></tr>
          ${line('(−) صافي المركز الافتتاحي (ثابت)', AUDIT_OPENING_NET_POSITION)}
          <tr class="bg-emerald-50"><td class="p-2 border font-extrabold">= صافي الربح التقديري</td><td class="p-2 border font-extrabold" dir="ltr" style="text-align:right">${fmt(d.netPosition - AUDIT_OPENING_NET_POSITION)} ج.م</td></tr>
        </tbody></table></div>
        <div>
          <div class="font-extrabold text-sm mb-2 ${bad.length ? 'text-rose-700' : 'text-emerald-700'}">${bad.length ? `لقيت ${bad.length} حركة خزينة غير سليمة` : 'مفيش حركات خزينة شاذة'}</div>
          ${bad.length ? `<div class="overflow-x-auto"><table class="w-full text-xs border-collapse"><thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border">التاريخ</th><th class="p-2 border">المحفظة</th><th class="p-2 border">النوع</th><th class="p-2 border">المبلغ</th><th class="p-2 border">البيان</th><th class="p-2 border">المشكلة</th><th class="p-2 border"></th></tr></thead><tbody>${badRows}</tbody></table></div>` : ''}
          <p class="text-[11px] text-zinc-500 mt-3">صافي الربح هنا = (صافي المركز الحالي − صافي المركز الافتتاحي الثابت). يعني أي رصيد غلط في الخزينة أو العملاء أو سعر المخزن بيظهر مباشرة في الربح.</p>
        </div>
      </div>`;
  }

  // ---------- استيراد شيتات الإكسل لعملاء المصنعية ----------
  const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  const MI = { wb: null, file: '', sheet: '', rows: [], headerIdx: 0, map: {} };

  function miLoadXlsx() {
    return new Promise((resolve, reject) => {
      if (window.XLSX) return resolve(window.XLSX);
      const sc = document.createElement('script');
      sc.src = XLSX_URL;
      sc.onload = () => resolve(window.XLSX);
      sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة الإكسل — تأكد من الإنترنت'));
      document.head.appendChild(sc);
    });
  }
  const miAr2En = (str) => String(str).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  const miIso = (y, m, d) => (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '';
  function miParseDate(v) {
    if (v === '' || v === null || v === undefined) return '';
    if (v instanceof Date && !isNaN(v)) { const d2 = new Date(v.getTime() + 12 * 3600 * 1000); return miIso(d2.getFullYear(), d2.getMonth() + 1, d2.getDate()); } // +12 ساعة لتفادي فروق المنطقة الزمنية
    if (typeof v === 'number') {
      if (v < 20000 || v > 80000) return '';
      const dt = new Date(Math.round((v - 25569) * 86400 * 1000));
      return miIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
    const t = miAr2En(v).trim();
    let m = t.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (m) return miIso(+m[1], +m[2], +m[3]);
    m = t.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/);
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return miIso(y, +m[2], +m[1]); } // يوم/شهر/سنة
    return '';
  }
  function miParseAmount(v) {
    if (v === '' || v === null || v === undefined) return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    const t = miAr2En(v).replace(/[,٬\s]/g, '').replace(/٫/g, '.').replace(/[^\d.\-]/g, '');
    const n = parseFloat(t);
    return isFinite(n) ? n : 0;
  }
  const miCell = (row, i) => (i >= 0 && row ? row[i] : '');
  function miHeaderIdx(rows) {
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const texts = (rows[i] || []).filter((c) => typeof c === 'string' && c.trim() && !/^[\d.,\s\-\/]+$/.test(miAr2En(c)));
      if (texts.length >= 2) return i;
    }
    return 0;
  }
  function miColName(rows, hIdx, c) {
    const h = String((rows[hIdx] || [])[c] ?? '').trim();
    return h ? h : `عمود ${String.fromCharCode(65 + (c % 26))}`;
  }
  function miGuess(rows, hIdx) {
    const n = Math.max(...rows.slice(0, 30).map((r) => (r || []).length), 0);
    const g = { date: -1, note: -1, out: -1, in: -1, pay: -1 };
    const has = (t, words) => words.some((w) => t.includes(w));
    for (let c = 0; c < n; c++) {
      const h = String((rows[hIdx] || [])[c] ?? '').replace(/\s+/g, ' ').trim();
      if (!h) continue;
      if (g.date < 0 && has(h, ['تاريخ', 'التاريخ', 'date', 'يوم'])) g.date = c;
      else if (g.note < 0 && has(h, ['بيان', 'البيان', 'ملاحظ', 'تفاصيل', 'الصنف', 'صنف', 'شيت', 'رقم'])) g.note = c;
      else if (g.out < 0 && has(h, ['خروج', 'خرج', 'تسليم', 'مدين', 'له', 'سحب'])) g.out = c;
      else if (g.in < 0 && has(h, ['دخول', 'دخل', 'مرتجع', 'استلام'])) g.in = c;
      else if (g.pay < 0 && has(h, ['دفع', 'تحصيل', 'مدفوع', 'سداد', 'دائن', 'نقد'])) g.pay = c;
    }
    return g;
  }
  function miFmtVal(v) {
    if (v instanceof Date && !isNaN(v)) return miParseDate(v);
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(r2(v));
    return String(v).trim();
  }
  function miBuildTxs(rows, hIdx, map, withExtras = true) {
    const txs = []; const warn = []; let skipped = 0; let lastDate = ''; const textOnly = [];
    const mapped = new Set([map.date, map.note, map.out, map.in, map.pay]);
    const nCols = Math.max(...rows.slice(0, 40).map((r) => (r || []).length), 0);
    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const noteRaw = String(miCell(row, map.note) ?? '').trim();
      if (/^(الإجمالي|اجمالي|إجمالي|المجموع|مجموع|الرصيد|total)/i.test(noteRaw)) { skipped++; continue; }
      const dateRaw = miCell(row, map.date);
      let date = miParseDate(dateRaw);
      const out = miParseAmount(miCell(row, map.out));
      const inn = miParseAmount(miCell(row, map.in));
      const pay = miParseAmount(miCell(row, map.pay));
      if (!(out || inn || pay)) {
        if (noteRaw || dateRaw) { skipped++; textOnly.push({ row: r + 1, text: (row.filter((c) => c !== '').map(miFmtVal).join(' | ')).slice(0, 90) }); }
        continue;
      }
      let noteFull = noteRaw;
      if (withExtras) {
        const parts = [];
        for (let c = 0; c < nCols; c++) {
          if (mapped.has(c)) continue;
          const v = row[c];
          if (v === '' || v === null || v === undefined) continue;
          parts.push(`${miColName(rows, hIdx, c)}: ${miFmtVal(v)}`);
        }
        if (parts.length) noteFull = (noteRaw ? noteRaw + ' | ' : '') + parts.join(' | ');
      }
      if (!date) { if (lastDate) { date = lastDate; warn.push(`صف ${r + 1}: تاريخ غير مقروء — استُخدم تاريخ الصف السابق (${lastDate})`); } else { skipped++; warn.push(`صف ${r + 1}: تاريخ غير مقروء — تم تخطيه`); continue; } }
      lastDate = date;
      [['out', out], ['in', inn], ['payment', pay]].forEach(([kind, amt]) => {
        if (amt > 0) txs.push({ date, kind, amount: r2(amt), note: noteFull, row: r + 1 });
        else if (amt < 0) { skipped++; warn.push(`صف ${r + 1}: مبلغ بالسالب في عمود ${kind === 'out' ? 'الخروج' : kind === 'in' ? 'الدخول' : 'الدفعة'} — تم تخطيه`); }
      });
    }
    return { txs, skipped, warn, textOnly };
  }
  window._mi = { miParseDate, miParseAmount, miHeaderIdx, miGuess, miBuildTxs, MI, get buildSheetPdfBlob() { return buildSheetPdfBlob; } };

  const miOpts = (rows, hIdx, sel) => {
    const n = Math.max(...rows.slice(0, 30).map((r) => (r || []).length), 0);
    let h = `<option value="-1" ${sel === -1 ? 'selected' : ''}>— بدون —</option>`;
    for (let c = 0; c < n; c++) h += `<option value="${c}" ${sel === c ? 'selected' : ''}>${miColName(rows, hIdx, c)}</option>`;
    return h;
  };

  window.openMfgImportModal = function () {
    MI.wb = null; MI.rows = [];
    openModal('استيراد شيت إكسل لعميل مصنعية', `
      <div class="space-y-3 text-xs" id="mi-root">
        <div class="bg-amber-50 border gold-border rounded-xl p-3 text-amber-950 font-bold leading-6">اختار ملف الإكسل، وبعدها اختار الشيت والعميل وحدد أعمدة التاريخ والخروج والدخول والدفعة. كل عميل ممكن يكون أعمدته مختلفة. المعاينة بتظهر قبل ما يتسجل أي حاجة.</div>
        <div><label class="block font-bold text-zinc-600 mb-1">ملف الإكسل (xlsx / xls / csv)</label><input type="file" id="mi-file" accept=".xlsx,.xls,.csv" onchange="miFileChosen(this)" class="w-full px-3 py-2 border rounded-xl bg-white" /></div>
        <div id="mi-step2"></div>
      </div>`, 'max-w-3xl');
  };

  window.miFileChosen = async function (inp) {
    const f = inp.files && inp.files[0];
    if (!f) return;
    const box = document.getElementById('mi-step2');
    box.innerHTML = '<p class="text-zinc-500">جاري قراءة الملف...</p>';
    try {
      const X = await miLoadXlsx();
      const buf = await f.arrayBuffer();
      MI.wb = X.read(buf, { type: 'array', cellDates: true });
      MI.file = f.name;
      const names = MI.wb.SheetNames;
      const clients = db.manufacturing || [];
      box.innerHTML = `
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div><label class="block font-bold text-zinc-600 mb-1">الشيت</label><select id="mi-sheet" onchange="miSheetChosen()" class="w-full px-3 py-2 border rounded-xl font-bold">${names.map((n) => `<option value="${n}">${n}</option>`).join('')}</select></div>
          <div><label class="block font-bold text-zinc-600 mb-1">العميل في البرنامج</label><select id="mi-client" class="w-full px-3 py-2 border rounded-xl font-bold"></select></div>
        </div>
        <div id="mi-map" class="mt-3"></div>`;
      window.miSheetChosen();
    } catch (e) {
      box.innerHTML = `<p class="text-rose-600 font-bold">${e.message || e}</p>`;
    }
  };

  window.miSheetChosen = function () {
    const X = window.XLSX;
    const name = document.getElementById('mi-sheet').value;
    MI.sheet = name;
    const ws = MI.wb.Sheets[name];
    const rawAll = X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true });
    const fmtAll = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true, dateNF: 'dd/mm/yyyy' });
    MI.rows = []; MI.fmt = [];
    rawAll.forEach((r, i) => { if (r.some((c) => c !== '')) { MI.rows.push(r); MI.fmt.push((fmtAll[i] || []).map((c) => String(c ?? '').trim().slice(0, 200))); } });
    MI.headerIdx = miHeaderIdx(MI.rows);
    MI.map = miGuess(MI.rows, MI.headerIdx);
    // مطابقة اسم الشيت باسم العميل
    const clients = db.manufacturing || [];
    const norm = (x) => String(x).replace(/\s+/g, '').toLowerCase();
    const hit = clients.find((c) => norm(c.name) === norm(name)) || clients.find((c) => norm(name).includes(norm(c.name)) || norm(c.name).includes(norm(name)));
    document.getElementById('mi-client').innerHTML = `<option value="">— اختر العميل —</option>${clients.map((c) => `<option value="${c.id}" ${hit && hit.id === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}`;
    window.miRenderMap();
  };

  window.miRenderMap = function () {
    const rows = MI.rows, h = MI.headerIdx, m = MI.map;
    const fld = (key, label) => `<div><label class="block font-bold text-zinc-600 mb-1">${label}</label><select id="mi-c-${key}" onchange="miMapChanged()" class="w-full px-2 py-1.5 border rounded-lg">${miOpts(rows, h, m[key])}</select></div>`;
    document.getElementById('mi-map').innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
        <div><label class="block font-bold text-zinc-600 mb-1">صف العناوين</label><input type="number" min="1" id="mi-hrow" value="${h + 1}" onchange="miHeaderChanged()" class="w-full px-2 py-1.5 border rounded-lg" /></div>
        ${fld('date', 'التاريخ')}${fld('note', 'البيان')}${fld('out', 'خروج (+)')}${fld('in', 'دخول (−)')}${fld('pay', 'دفعة (−)')}
      </div>
      <label class="flex items-center gap-2 font-bold text-emerald-800 mt-2 cursor-pointer"><input type="checkbox" id="mi-ledger" checked onchange="miMapChanged()" class="w-4 h-4 accent-emerald-700" /> سجّل الحركات كمان في حساب العميل (يحدّث رصيده). لو شيلتها يتحفظ الشيت للعرض بس.</label>
      <label class="flex items-center gap-2 font-bold text-zinc-700 mt-2 cursor-pointer"><input type="checkbox" id="mi-extras" onchange="miMapChanged()" class="w-4 h-4 accent-amber-600" /> كمان ضيف باقي الأعمدة جوه بيان كل حركة (مش لازم، لأن الشيت بيتحفظ بأعمدته الأصلية)</label>
      <label class="flex items-center gap-2 font-bold text-zinc-700 mt-2 cursor-pointer"><input type="checkbox" id="mi-treasury" class="w-4 h-4 accent-amber-600" /> سجّل الدفعات في الخزينة كمان (سيبها فاضية لو دي حسابات قديمة والفلوس اتسجلت قبل كده)</label>
      <div id="mi-preview" class="mt-3"></div>`;
    window.miMapChanged();
  };
  window.miHeaderChanged = function () {
    MI.headerIdx = Math.max(0, (Number(document.getElementById('mi-hrow').value) || 1) - 1);
    MI.map = miGuess(MI.rows, MI.headerIdx);
    window.miRenderMap();
  };
  window.miMapChanged = function () {
    ['date', 'note', 'out', 'in', 'pay'].forEach((k) => { const el = document.getElementById('mi-c-' + k); if (el) MI.map[k] = Number(el.value); });
    const ledgerOn = document.getElementById('mi-ledger')?.checked !== false;
    const withEx = document.getElementById('mi-extras')?.checked === true;
    const { txs, skipped, warn, textOnly } = miBuildTxs(MI.rows, MI.headerIdx, MI.map, withEx);
    const sum = (k) => r2(txs.filter((t) => t.kind === k).reduce((s, t) => s + t.amount, 0));
    // معاينة الشيت بكل أعمدته (مش بس الأعمدة المختارة)، وتحت كل عنوان دوره لو مختار
    const roles = {}; [['date', 'تاريخ'], ['note', 'بيان'], ['out', 'خروج'], ['in', 'دخول'], ['pay', 'دفعة']].forEach(([k, l]) => { if (MI.map[k] >= 0) roles[MI.map[k]] = l; });
    const nC = Math.max(...MI.fmt.slice(MI.headerIdx).map((r) => r.length), 0);
    const hdr = MI.fmt[MI.headerIdx] || [];
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const first = `<tr class="bg-zinc-950 text-amber-400">${Array.from({ length: nC }, (_, c) => `<th class="p-1.5 border text-right whitespace-nowrap">${esc(hdr[c]) || miColName(MI.rows, MI.headerIdx, c)}${roles[c] ? `<div class="text-[10px] text-emerald-300 font-bold">← ${roles[c]}</div>` : ''}</th>`).join('')}</tr>` +
      MI.fmt.slice(MI.headerIdx + 1, MI.headerIdx + 9).map((r) => `<tr>${Array.from({ length: nC }, (_, c) => `<td class="p-1.5 border whitespace-nowrap ${roles[c] ? 'bg-emerald-50/60' : ''}">${esc(r[c])}</td>`).join('')}</tr>`).join('');
    const pv = document.getElementById('mi-preview');
    if (!pv) return;
    pv.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center mb-2">
        <div class="bg-zinc-950 text-white rounded-xl p-2"><div class="text-zinc-400">حركات هتتسجل</div><div class="font-extrabold text-amber-400 text-sm">${txs.length}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-2"><div class="text-zinc-400">إجمالي الخروج</div><div class="font-extrabold text-sm">${fmt(sum('out'))}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-2"><div class="text-zinc-400">إجمالي الدخول</div><div class="font-extrabold text-sm">${fmt(sum('in'))}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-2"><div class="text-zinc-400">إجمالي الدفعات</div><div class="font-extrabold text-sm">${fmt(sum('payment'))}</div></div>
      </div>
      <p class="font-bold text-zinc-700 mb-1">الشيت كله (${nC} عمود) — أول 8 صفوف، والأعمدة المخضّرة هي اللي هتتسجل منها الحركات:</p>
      <div class="overflow-x-auto"><table class="w-full border-collapse text-[11px]"><tbody>${first}</tbody></table></div>
      <p class="text-zinc-500 mt-1">الشيت بيتحفظ بكل أعمدته كما هو، والأعمدة الخمسة المختارة فوق هي بس اللي بتتحول لحركات في الحساب.</p>
      ${skipped ? `<p class="text-zinc-500 mt-1">صفوف اتخطّت: ${skipped} (فاضية أو إجمالي أو من غير مبلغ)</p>` : ''}
      ${textOnly && textOnly.length ? `<div class="mt-1 text-zinc-600"><div class="font-bold">صفوف فيها بيانات بس من غير مبلغ، ما اتستوردتش:</div>${textOnly.slice(0, 4).map((t) => `<div>صف ${t.row}: ${t.text}</div>`).join('')}${textOnly.length > 4 ? `<div>... و${textOnly.length - 4} صف تاني</div>` : ''}</div>` : ''}
      ${warn.length ? `<div class="mt-1 text-amber-800 font-bold">${warn.slice(0, 5).map((w) => `<div>⚠ ${w}</div>`).join('')}${warn.length > 5 ? `<div>... و${warn.length - 5} تنبيه تاني</div>` : ''}</div>` : ''}
      <div class="flex justify-end gap-2 mt-3"><button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-zinc-100 font-semibold">إلغاء</button><button type="button" onclick="miRun()" class="px-5 py-2 rounded-xl btn-gold font-bold">حفظ الشيت بأعمدته${ledgerOn ? ' + تسجيل ' + txs.length + ' حركة' : ''}</button></div>`;
  };

  window.miRun = function () {
    const clientId = document.getElementById('mi-client').value;
    if (!clientId) { alert('اختار العميل اللي هتستورد له الشيت.'); return; }
    const p = (db.manufacturing || []).find((x) => x.id === clientId);
    if (!p) return;
    if (!db.mfgSheets) db.mfgSheets = {};
    const ledgerOn = document.getElementById('mi-ledger')?.checked !== false;
    const { txs } = miBuildTxs(MI.rows, MI.headerIdx, MI.map, document.getElementById('mi-extras')?.checked === true);
    const key = MI.file + '|' + MI.sheet;
    const had = db.mfgSheets[clientId];
    if (had && !confirm('العميل ده عنده شيت محفوظ قبل كده. هيتم استبداله بالشيت الجديد. تكمل؟')) return;
    if (ledgerOn && txs.length && (db.partyTx || []).some((t) => t.partyId === clientId && t.importKey === key) &&
        !confirm('حركات الشيت ده اتسجلت قبل كده لنفس العميل. لو كملت هتتكرر في الحساب. تكمل؟')) return;
    if (MI.fmt.length > 3000) { alert('الشيت كبير جداً (أكتر من 3000 صف). قسّمه لملفين.'); return; }
    if (!requirePassword('استيراد شيت إكسل')) return;

    // نسخة الشيت بأعمدته كما هي (نفس القيم المعروضة في الإكسل)
    db.mfgSheets[clientId] = { file: MI.file, sheet: MI.sheet, headerIdx: MI.headerIdx, rows: MI.fmt, at: todayISO() };

    let msg = `تم حفظ الشيت لـ ${p.name} (${MI.fmt.length} صف) بنفس أعمدته.`;
    if (ledgerOn && txs.length) {
      const toTreasury = !!document.getElementById('mi-treasury')?.checked;
      if (!db.partyTx) db.partyTx = [];
      txs.forEach((t) => {
        let treasuryId = null;
        if (t.kind === 'payment' && toTreasury) {
          treasuryId = uid();
          db.treasury.push({ id: treasuryId, date: t.date, wallet: 'cash', type: 'in', amount: t.amount, note: `دفعة مصنعية: ${p.name} (${t.note || 'استيراد إكسل'})` });
        }
        db.partyTx.push({
          id: uid(), partyType: 'manufacturing', partyId: clientId, date: t.date, kind: t.kind, amount: t.amount,
          wallet: 'cash', noTreasury: !treasuryId, note: `${t.note || ''} (استيراد إكسل)`.trim(), treasuryId, importKey: key
        });
      });
      p.balance = computePartyLedgerWithBalance('manufacturing', clientId).closingBalance;
      msg += ` وتم تسجيل ${txs.length} حركة، ورصيده الجديد: ${fmt(p.balance)} ج.م`;
    }
    logAudit('create', 'عملاء المصنعية', `حفظ شيت إكسل (${MI.sheet}) لـ ${p.name}${ledgerOn ? ` + ${txs.length} حركة` : ''}`);
    saveDB();
    closeModal();
    alert(msg);
  };

  // عرض شيت العميل بنفس أعمدته
  window.openMfgSheetModal = function (clientId) {
    const p = (db.manufacturing || []).find((x) => x.id === clientId);
    const sh = db.mfgSheets && db.mfgSheets[clientId];
    if (!p || !sh) return;
    const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const h = sh.headerIdx;
    const above = sh.rows.slice(0, h).map((r) => r.filter((c) => c !== '').map(esc).join(' — ')).filter(Boolean);
    const nCols = Math.max(...sh.rows.slice(h).map((r) => r.length), 0);
    const head = sh.rows[h] || [];
    const body = sh.rows.slice(h + 1).map((r) => `<tr>${Array.from({ length: nCols }, (_, c) => `<td class="p-1.5 border whitespace-nowrap">${esc(r[c] ?? '')}</td>`).join('')}</tr>`).join('');
    openModal(`شيت ${p.name}`, `
      <div class="text-xs space-y-2">
        <div class="no-print flex flex-wrap items-center justify-between gap-2">
          <span class="text-zinc-500">${esc(sh.file)} — شيت «${esc(sh.sheet)}» — ${sh.rows.length - h - 1} صف — اتحفظ ${sh.at} | رصيد البرنامج الحالي: <b>${fmt(computePartyLedgerWithBalance('manufacturing', clientId).closingBalance)} ج.م</b> (للمقارنة برصيد الشيت)</span>
          <span class="flex gap-2"><button type="button" onclick="sendMfgSheetPdf('${clientId}', this)" class="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-bold"><i class="fa-brands fa-whatsapp ml-1"></i> PDF / واتساب</button><button type="button" onclick="window.print()" class="px-3 py-1.5 rounded-lg bg-zinc-950 text-amber-400 font-bold"><i class="fa-solid fa-print ml-1"></i> طباعة</button>
          <button type="button" onclick="miDeleteSheet('${clientId}')" class="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-600 font-bold"><i class="fa-solid fa-trash ml-1"></i> حذف الشيت</button></span>
        </div>
        ${above.length ? `<div class="font-bold text-zinc-700">${above.join('<br>')}</div>` : ''}
        <div class="overflow-x-auto"><table class="w-full border-collapse"><thead><tr class="bg-zinc-950 text-amber-400">${Array.from({ length: nCols }, (_, c) => `<th class="p-1.5 border text-right whitespace-nowrap">${esc(head[c] ?? '')}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>
      </div>`, 'max-w-5xl');
  };
  window.miDeleteSheet = function (clientId) {
    if (!confirm('حذف الشيت المحفوظ لهذا العميل؟ (حركات حسابه ما بتتأثرش)')) return;
    if (!requirePassword('حذف شيت إكسل')) return;
    delete db.mfgSheets[clientId];
    saveDB(); closeModal();
  };

  // ---------- PDF شيت العميل: بنفس الأعمدة وبعرض الورقة (أفقي لو الأعمدة كتير) ----------
  async function buildSheetPdfBlob(p, sh) {
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const h = sh.headerIdx;
    const head = sh.rows[h] || [];
    const nCols = Math.max(...sh.rows.slice(h).map((r) => r.length), 0);
    const landscape = nCols > 6;
    const PW = landscape ? 1123 : 794, PH = landscape ? 794 : 1123;
    const fs = nCols <= 6 ? 12 : (nCols <= 9 ? 11 : 10);
    const pad = nCols > 10 ? 4 : 6;
    const title = `كشف حساب — ${p.name}`;
    const above = sh.rows.slice(0, h).map((r) => r.filter((c) => c !== '').map(esc).join(' — ')).filter(Boolean);
    const data = sh.rows.slice(h + 1);

    const headBlock = () => {
      const d = document.createElement('div');
      d.style.cssText = 'background:#09090b;color:#fff;padding:10px 14px;border-radius:10px;border:1px solid #d4af37;display:flex;justify-content:space-between;align-items:center;';
      d.innerHTML = `<div><div style="font-size:16px;font-weight:800;color:#f5d061;">شركة الماجيك لصناعة البلاستيك</div>
        <div style="font-size:12px;color:#e4e4e7;margin-top:3px;">كشف حساب عميل المصنعية: <b>${esc(p.name)}</b>${p.excelRef ? ' — شيت: ' + esc(p.excelRef) : ''}</div>
        ${above.length ? `<div style="font-size:11px;color:#d4d4d8;margin-top:3px;">${above.join('<br>')}</div>` : ''}</div>`;
      return d;
    };
    const th = () => `<thead><tr style="background:#18181b;color:#f5d061;">${Array.from({ length: nCols }, (_, c) => `<th style="padding:${pad}px;border:1px solid #3f3f46;text-align:right;">${esc(head[c] ?? '')}</th>`).join('')}</tr></thead>`;
    const tr = (r) => `<tr>${Array.from({ length: nCols }, (_, c) => `<td style="padding:${pad}px;border:1px solid #e4e4e7;text-align:right;">${esc(r[c] ?? '')}</td>`).join('')}</tr>`;
    const tableHtml = (rowsArr) => `<table style="width:100%;border-collapse:collapse;font-size:${fs}px;table-layout:auto;">${th()}<tbody>${rowsArr.map(tr).join('')}</tbody></table>`;

    const staging = document.createElement('div');
    staging.style.cssText = `position:fixed;left:-9999px;top:0;width:${PW}px;background:#fff;z-index:-1;`;
    document.body.appendChild(staging);
    try {
      const mk = (n) => {
        const sh2 = createPdfPageShell(n, '', title, `عدد الأعمدة: ${nCols}`);
        sh2.page.style.width = PW + 'px'; sh2.page.style.minHeight = PH + 'px';
        return sh2;
      };
      // قياس سعة الصفحة وارتفاع الصفوف
      const probe = mk(1); staging.appendChild(probe.page);
      const hb = headBlock(); probe.body.appendChild(hb);
      const holder = document.createElement('div'); holder.innerHTML = tableHtml(data); probe.body.appendChild(holder);
      await new Promise((r) => requestAnimationFrame(r));
      const emptyProbe = mk(1); staging.appendChild(emptyProbe.page);
      await new Promise((r) => requestAnimationFrame(r));
      const cap = emptyProbe.body.offsetHeight;           // سعة جسم الصفحة الفاضية
      const headH = hb.getBoundingClientRect().height + 12;
      const theadH = holder.querySelector('thead').getBoundingClientRect().height;
      const rowH = Array.from(holder.querySelectorAll('tbody > tr')).map((x) => x.getBoundingClientRect().height);
      probe.page.remove(); emptyProbe.page.remove();

      const pagesRows = []; let cur = []; let used = headH + theadH;
      rowH.forEach((hh, i) => {
        if (cur.length && used + hh > cap - 4) { pagesRows.push(cur); cur = []; used = theadH; }
        cur.push(data[i]); used += hh;
      });
      pagesRows.push(cur);

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF(landscape ? 'l' : 'p', 'mm', 'a4');
      const pageWmm = pdf.internal.pageSize.getWidth(), pageHmm = pdf.internal.pageSize.getHeight();
      const mg = 5, uw = pageWmm - mg * 2, uh = pageHmm - mg * 2;

      for (let i = 0; i < pagesRows.length; i++) {
        const pg = mk(i + 1);
        pg.page.querySelector('[data-page-label]').textContent = `صفحة ${i + 1} من ${pagesRows.length}`;
        if (i === 0) pg.body.appendChild(headBlock());
        const w = document.createElement('div'); w.innerHTML = tableHtml(pagesRows[i]); pg.body.appendChild(w);
        staging.appendChild(pg.page);
        await new Promise((r) => requestAnimationFrame(r));
        const canvas = await html2canvas(pg.page, { scale: 2, width: PW, windowWidth: PW, backgroundColor: '#ffffff', useCORS: true });
        if (i > 0) pdf.addPage();
        const rh = (canvas.height * uw) / canvas.width;
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', mg, mg, uw, Math.min(rh, uh));
        pg.page.remove();
      }
      return pdf.output('blob');
    } finally {
      staging.remove();
    }
  }

  window.sendMfgSheetPdf = async function (clientId, btnEl) {
    const p = (db.manufacturing || []).find((x) => x.id === clientId);
    const sh = db.mfgSheets && db.mfgSheets[clientId];
    if (!p || !sh) return;
    const orig = btnEl ? btnEl.innerHTML : '';
    if (btnEl) { btnEl.disabled = true; btnEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري تجهيز PDF...'; }
    try {
      const blob = await buildSheetPdfBlob(p, sh);
      const fileName = `كشف_حساب_${p.name.replace(/\s+/g, '_')}_${todayISO()}.pdf`;
      const file = new File([blob], fileName, { type: 'application/pdf' });
      const caption = `كشف حساب ${p.name} — شركة الماجيك لصناعة البلاستيك`;
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ title: fileName, text: caption, files: [file] }); return; }
        catch (err) { if (err && err.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      const phone = typeof formatEgyptWhatsAppPhone === 'function' ? formatEgyptWhatsAppPhone(p.phone) : '';
      window.open(phone ? `https://wa.me/${phone}?text=${encodeURIComponent(caption)}` : `https://wa.me/?text=${encodeURIComponent(caption)}`, '_blank', 'noopener,noreferrer');
    } catch (e) {
      alert('تعذّر تجهيز الـ PDF: ' + (e.message || e));
    } finally {
      if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = orig; }
    }
  };

  // كشف حساب المصنعية PDF: لو العميل عنده شيت محفوظ يطلع الشيت بأعمدته (مش حساب البرنامج)
  const origSendStatementPdf = window.sendStatementPdfWhatsApp;
  if (origSendStatementPdf) {
    window.sendStatementPdfWhatsApp = function (type, partyId, btnEl) {
      if (type === 'manufacturing' && db.mfgSheets && db.mfgSheets[partyId]) return window.sendMfgSheetPdf(partyId, btnEl);
      return origSendStatementPdf.apply(this, arguments);
    };
  }

  // زر «الشيت» جنب كل عميل عنده شيت محفوظ
  const origRenderMfg = window.renderManufacturing;
  if (origRenderMfg) {
    window.renderManufacturing = function () {
      origRenderMfg.apply(this, arguments);
      const tbody = document.getElementById('manufacturing-tbody');
      if (!tbody || !db.mfgSheets) return;
      tbody.querySelectorAll('tr').forEach((tr) => {
        const b = Array.from(tr.querySelectorAll('button')).find((x) => /openStatementModal\('manufacturing'/.test(x.getAttribute('onclick') || ''));
        const m = b && (b.getAttribute('onclick') || '').match(/openStatementModal\('manufacturing','([^']+)'\)/);
        if (!m || !db.mfgSheets[m[1]]) return;
        const btn = document.createElement('button');
        btn.className = 'px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs font-bold';
        btn.innerHTML = '<i class="fa-solid fa-file-excel ml-1"></i> الشيت';
        btn.onclick = () => window.openMfgSheetModal(m[1]);
        b.parentElement.insertBefore(btn, b);
      });
    };
    window.renderManufacturing();
  }

  (function addMfgImportButton() {
    const add = () => {
      const anchor = document.querySelector('#sec-manufacturing button[onclick*="openPartyModal(\'manufacturing\')"]');
      if (!anchor || document.getElementById('mfg-import-btn')) return;
      const b = document.createElement('button');
      b.id = 'mfg-import-btn';
      b.className = 'admin-only px-3.5 py-2 bg-emerald-700 text-white text-xs font-bold rounded-xl hover:bg-emerald-800 transition';
      b.innerHTML = '<i class="fa-solid fa-file-excel ml-1"></i> استيراد من إكسل';
      b.onclick = () => window.openMfgImportModal();
      anchor.parentElement.insertBefore(b, anchor);
    };
    add();
  })();

  // ---------- ربط التقارير الجديدة بقسم التقارير ----------
  const CUSTOM = {
    itemcard_inventory: () => renderItemReport('inventory'),
    itemcard_materials: () => renderItemReport('materials'),
    daily: () => renderDailyReport(),
    profit: () => renderProfitReport(),
    check: () => renderCheckReport()
  };
  const origRenderReport = window.renderReport;
  window.renderReport = function (type) {
    if (!CUSTOM[type]) return origRenderReport(type);
    currentReport = type;
    document.querySelectorAll('.rep-btn').forEach((b) => {
      b.className = b.dataset.rep === type
        ? 'rep-btn px-3 py-1.5 rounded-lg text-xs font-bold btn-gold'
        : 'rep-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 text-zinc-700';
    });
    CUSTOM[type]();
  };

  // ---------- زر «الحركات» جنب كل صنف في المخزن والخامات ----------
  function itemCardBody(stockType, it, from, to) {
    const s = itemStats(stockType, it, from, to);
    const period = (from || to) ? `من ${from || 'البداية'} إلى ${to || 'اليوم'}` : 'كل المدة';
    let run = s.openP;
    const canDel = typeof canEditOrDelete === 'function' && canEditOrDelete();
    const rows = s.periodRows.map((m) => {
      run = r2(run + m.inQ - m.outQ);
      return `<tr>
        <td class="p-2 border whitespace-nowrap">${m.date}</td>
        <td class="p-2 border font-bold">${m.kind}</td>
        <td class="p-2 border">${m.ref}</td>
        <td class="p-2 border text-emerald-700 font-bold">${m.inQ ? fmtQty(m.inQ) : '-'}</td>
        <td class="p-2 border text-rose-700 font-bold">${m.outQ ? fmtQty(m.outQ) : '-'}</td>
        <td class="p-2 border font-extrabold bg-amber-50/60">${fmtQty(run)}</td>
        ${canDel ? `<td class="p-2 border text-center no-print"><button type="button" onclick="icDeleteMove('${m.doc}','${m.docId}')" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 text-xs font-bold"><i class="fa-solid fa-trash"></i> حذف</button></td>` : ''}
      </tr>`;
    }).join('');
    return `
      <div class="text-xs space-y-3">
        <div class="font-extrabold text-sm">كارت صنف: ${it.name} <span class="text-zinc-500 font-normal">| ${stockType === 'inventory' ? 'مخزن المنتجات' : 'الخامات'} | الفترة: ${period} | ${todayISO()}</span></div>
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
          <div class="bg-zinc-950 text-white rounded-xl p-2.5"><div class="text-zinc-400">رصيد أول الفترة</div><div class="text-sm font-extrabold text-sky-400">${fmtQty(s.openP)} ${it.unit || ''}</div></div>
          <div class="bg-zinc-950 text-white rounded-xl p-2.5"><div class="text-zinc-400">إجمالي الوارد</div><div class="text-sm font-extrabold text-emerald-400">${fmtQty(s.inP)}</div></div>
          <div class="bg-zinc-950 text-white rounded-xl p-2.5"><div class="text-zinc-400">إجمالي الصادر</div><div class="text-sm font-extrabold text-rose-400">${fmtQty(s.outP)}</div></div>
          <div class="bg-zinc-950 text-white rounded-xl p-2.5"><div class="text-zinc-400">رصيد آخر الفترة</div><div class="text-sm font-extrabold text-amber-400">${fmtQty(s.closeP)}</div></div>
          <div class="bg-zinc-950 text-white rounded-xl p-2.5"><div class="text-zinc-400">الرصيد الحالي</div><div class="text-sm font-extrabold">${fmtQty(it.qty)}</div></div>
        </div>
        <div class="overflow-x-auto"><table class="w-full border-collapse">
          <thead><tr class="bg-zinc-950 text-amber-400"><th class="p-2 border text-right">التاريخ</th><th class="p-2 border text-right">النوع</th><th class="p-2 border text-right">البيان</th><th class="p-2 border text-right">وارد</th><th class="p-2 border text-right">صادر</th><th class="p-2 border text-right">الرصيد</th>${canDel ? '<th class="p-2 border no-print">إجراء</th>' : ''}</tr></thead>
          <tbody>
            <tr class="bg-sky-50"><td class="p-2 border" colspan="5">رصيد أول الفترة</td><td class="p-2 border font-extrabold">${fmtQty(s.openP)}</td>${canDel ? '<td class="p-2 border no-print"></td>' : ''}</tr>
            ${rows || '<tr><td colspan="${canDel ? 7 : 6}" class="p-4 text-center text-zinc-400">لا توجد حركات في هذه الفترة</td></tr>'}
          </tbody>
        </table></div>
      </div>`;
  }

  // حذف حركة صنف = حذف المستند الأصلي (فاتورة / أمر تشغيل / مرتجع / تسوية) وعكس أثره
  window.icDeleteMove = function (doc, docId) {
    if (!isAdmin()) { alert('الحذف متاح للمدير العام فقط.'); return; }
    const names = { invoice: 'فاتورة المبيعات', production: 'أمر التشغيل', return: 'مرتجع المبيعات', purchase: 'فاتورة المشتريات', preturn: 'مرتجع المشتريات', adj: 'تسوية الجرد' };
    const c = window._ic;
    const msg = doc === 'adj'
      ? 'سيتم حذف تسوية الجرد هذه وعكس أثرها على كمية الصنف. متابعة؟'
      : `حذف هذه الحركة يحذف ${names[doc]} بالكامل (بكل أصنافه) ويعكس أثره على المخزن والحسابات والخزينة. متابعة؟`;
    if (!confirm(msg)) return;
    if (doc === 'adj') {
      if (!requirePassword('حذف تسوية جرد')) return;
      const a = (db.stockAdjustments || []).find((x) => x.id === docId);
      if (!a) return;
      const item = (db[a.stockType] || []).find((x) => x.id === a.itemId);
      if (item) item.qty = Math.max(0, N(item.qty) - N(a.diff));
      db.stockAdjustments = db.stockAdjustments.filter((x) => x.id !== docId);
      logAudit('delete', 'الجرد الفعلي', `حذف تسوية ${a.itemName} (فارق ${fmtQty(a.diff)}) من كارت الصنف`);
      saveDB();
    } else if (doc === 'invoice') deleteInvoice(docId);
    else if (doc === 'production') deleteProduction(docId);
    else if (doc === 'return') deleteReturn(docId);
    else if (doc === 'purchase') deletePurchase(docId);
    else if (doc === 'preturn') deletePurchaseReturn(docId);
    if (c && document.getElementById('ic-body')) window.icRefresh();
  };

  window._ic = { stockType: 'inventory', id: '' };
  window.icRefresh = function () {
    const c = window._ic;
    const it = (db[c.stockType] || []).find((x) => x.id === c.id);
    const body = document.getElementById('ic-body');
    if (!it || !body) return;
    const from = document.getElementById('ic-from')?.value || '';
    const to = document.getElementById('ic-to')?.value || '';
    body.innerHTML = itemCardBody(c.stockType, it, from, to);
  };
  window.icReset = function () {
    document.getElementById('ic-from').value = '';
    document.getElementById('ic-to').value = '';
    window.icRefresh();
  };
  window.openItemCardModal = function (stockType, id) {
    const it = (db[stockType] || []).find((x) => x.id === id);
    if (!it) return;
    window._ic = { stockType, id };
    openModal(`حركات الصنف: ${it.name}`, `
      <div class="no-print flex flex-wrap items-end gap-2 mb-3 bg-zinc-50 p-2.5 rounded-xl border text-xs">
        <div><label class="block font-bold text-zinc-600 mb-1">من</label><input type="date" id="ic-from" onchange="icRefresh()" class="px-2 py-1.5 border rounded-lg" /></div>
        <div><label class="block font-bold text-zinc-600 mb-1">إلى</label><input type="date" id="ic-to" onchange="icRefresh()" class="px-2 py-1.5 border rounded-lg" /></div>
        <button type="button" onclick="icReset()" class="px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold">كل المدة</button>
        <button type="button" onclick="window.print()" class="px-3 py-1.5 rounded-lg bg-zinc-950 text-amber-400 font-bold"><i class="fa-solid fa-print ml-1"></i> طباعة</button>
      </div>
      <div id="ic-body"></div>`, 'max-w-4xl');
    window.icRefresh();
  };

  const origRenderStock = window.renderStock;
  window.renderStock = function (type) {
    origRenderStock(type);
    const tbody = document.getElementById(type + '-tbody');
    if (!tbody) return;
    const q = (document.getElementById('search-' + type)?.value || '').trim().toLowerCase();
    const list = (db[type] || []).filter((i) => i.name.toLowerCase().includes(q));
    Array.from(tbody.querySelectorAll('tr')).forEach((tr, idx) => {
      const it = list[idx];
      if (!it || tr.children.length < 8) return;
      const last = tr.children[tr.children.length - 1];
      const btn = `<button onclick="openItemCardModal('${type}','${it.id}')" class="px-2.5 py-1 rounded-lg bg-zinc-900 text-amber-400 hover:bg-zinc-800 text-xs font-bold whitespace-nowrap"><i class="fa-solid fa-clock-rotate-left ml-1"></i> الحركات</button>`;
      last.innerHTML = btn + (last.textContent.trim() === '-' ? '' : ' ' + last.innerHTML);
      last.classList.add('whitespace-nowrap');
    });
  };
  window.renderStock('inventory');
  window.renderStock('materials');

  // ---------- صافي المركز المالي في أي تاريخ (للجرد وصافي الربح) ----------
  // بيتحسب بالرجوع من الأرصدة الحالية: نعكس كل حركة تاريخها >= التاريخ المطلوب
  function nextDay(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  }
  function partyBalAtStartOf(type, party, D) {
    let bal = N(party.balance);
    (db.partyTx || []).forEach((t) => {
      if (t.partyType !== type || t.partyId !== party.id || (t.date || '') < D) return;
      if (t.kind === 'payment' || t.kind === 'return') bal += N(t.amount);
      else if (t.kind === 'debt') bal -= N(t.amount);
    });
    if (type === 'customers') (db.invoices || []).forEach((inv) => { if (inv.customerId === party.id && (inv.date || '') >= D) bal -= N(inv.remaining); });
    if (type === 'suppliers') (db.purchases || []).forEach((p) => { if (p.supplierId === party.id && (p.date || '') >= D) bal -= N(p.remaining); });
    return bal;
  }
  function stockValueAtStartOf(stockType, D) {
    return (db[stockType] || []).reduce((sum, it) => {
      const after = getItemMovements(stockType, it.id).filter((m) => (m.date || '') >= D).reduce((x, m) => x + m.inQ - m.outQ, 0);
      return sum + (N(it.qty) - after) * N(it.price);
    }, 0);
  }
  function positionAtStartOf(D) {
    const treasury = (db.treasury || []).filter((t) => (t.date || '') < D).reduce((s, t) => s + (t.type === 'in' ? 1 : -1) * N(t.amount), 0);
    const customers = (db.customers || []).reduce((s, c) => s + partyBalAtStartOf('customers', c, D), 0);
    const partners = (db.partners || []).reduce((s, c) => s + partyBalAtStartOf('partners', c, D), 0);
    const suppliers = (db.suppliers || []).reduce((s, c) => s + partyBalAtStartOf('suppliers', c, D), 0);
    const mfg = (db.manufacturing || []).reduce((s, c) => {
      const led = computePartyLedgerWithBalance('manufacturing', c.id, { dateFrom: D });
      return s + (led.hasLedgerTxs ? led.prePeriodBal : N(c.balance));
    }, 0);
    const inventory = stockValueAtStartOf('inventory', D);
    const materials = stockValueAtStartOf('materials', D);
    const assets = treasury + customers + mfg + partners + inventory + materials;
    return { treasury: r2(treasury), customers: r2(customers), mfg: r2(mfg), partners: r2(partners), suppliers: r2(suppliers), inventory: r2(inventory), materials: r2(materials), assets: r2(assets), net: r2(assets - suppliers) };
  }
  const origComputeAuditData = window.computeAuditData;
  window.computeAuditData = function () {
    const d = origComputeAuditData();
    d.hasFrom = !!d.from;
    d.openingNet = d.from ? positionAtStartOf(d.from).net : AUDIT_OPENING_NET_POSITION;
    d.closingNet = d.to ? positionAtStartOf(nextDay(d.to)).net : d.netPosition;
    d.netProfit = r2(d.closingNet - d.openingNet);
    return d;
  };

  // الأزرار الجديدة
  const firstBtn = document.querySelector('#sec-reports .rep-btn');
  if (firstBtn && !document.querySelector('[data-rep="daily"]')) {
    [
      ['itemcard_inventory', 'تقرير أصناف المخزن'],
      ['itemcard_materials', 'تقرير أصناف الخامات'],
      ['daily', 'يومية الخزينة والمحافظ'],
      ['profit', 'ربحية الأصناف'],
      ['check', 'فحص الخزينة والربح']
    ].forEach(([key, label]) => {
      const b = document.createElement('button');
      b.className = 'rep-btn px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 text-zinc-700';
      b.dataset.rep = key;
      b.textContent = label;
      b.onclick = () => window.renderReport(key);
      firstBtn.parentElement.appendChild(b);
    });
  }
})();
