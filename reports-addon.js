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
      (db.production || []).forEach((po) => (po.prodWithdraws || []).forEach((p) => {
        if (p.prodId === itemId) mv.push({ date: po.date, kind: 'سحب من المخزن (تشغيل)', ref: `أمر تشغيل #${po.number}`, inQ: 0, outQ: N(p.qty), doc: 'production', docId: po.id, docNo: po.number });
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
        (po.matAdds || []).forEach((m) => {
          if (m.matId === itemId) mv.push({ date: po.date, kind: 'إضافة خامات (تشغيل)', ref: `أمر تشغيل #${po.number}`, inQ: N(m.qty), outQ: 0, doc: 'production', docId: po.id, docNo: po.number });
        });
        if (po.scrapMatId === itemId && N(po.scrapQty) > 0) mv.push({ date: po.date, kind: 'كسر / راجع', ref: `أمر تشغيل #${po.number}`, inQ: N(po.scrapQty), outQ: 0, doc: 'production', docId: po.id, docNo: po.number });
      });
      (db.purchaseReturns || []).forEach((r) => {
        if (r.matId === itemId) mv.push({ date: r.date, kind: 'مرتجع مشتريات', ref: `مرتجع #${r.number} - ${r.supplierName}`, inQ: 0, outQ: N(r.qty), doc: 'preturn', docId: r.id, docNo: r.number });
      });
    }
    (db.stockAdjustments || []).forEach((a) => {
      if (a.stockType === stockType && a.itemId === itemId && N(a.diff) !== 0) {
        mv.push({ date: a.date, kind: a.manual ? 'حركة يدوية' : 'تسوية جرد', ref: a.note || 'تسوية جرد فعلي', inQ: a.diff > 0 ? N(a.diff) : 0, outQ: a.diff < 0 ? Math.abs(N(a.diff)) : 0, doc: 'adj', docId: a.id, docNo: '' });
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
      (po.matAdds || []).forEach((m) => { matCost -= N(m.qty) * (matPrice.get(m.matId) || 0); });   // خامات اتضافت للمخزون = بتخفّض التكلفة
      (po.prodWithdraws || []).forEach((x) => { matCost += N(x.qty) * N((db.inventory || []).find((i) => i.id === x.prodId)?.price); }); // منتجات اتسحبت من المخزن واستُخدمت في التشغيل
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

  // ---------- مطابقة رصيد المصنعية من الشيت + زر فتح الشيت ----------
  const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  function loadXlsx() {
    return new Promise((resolve, reject) => {
      if (window.XLSX) return resolve(window.XLSX);
      const sc = document.createElement('script');
      sc.src = XLSX_URL;
      sc.onload = () => resolve(window.XLSX);
      sc.onerror = () => reject(new Error('تعذّر تحميل مكتبة قراءة الإكسل — تأكد من الإنترنت'));
      document.head.appendChild(sc);
    });
  }
  const ar2en = (str) => String(str).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  // يرجّع رقم لو الخلية رقم، وإلا null
  function cellNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v === '' || v === null || v === undefined) return null;
    const t = ar2en(v).replace(/[,٬\s]/g, '').replace(/٫/g, '.').replace(/ج\.?م\.?/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
    return parseFloat(t);
  }
  function sheetHeaderIdx(rows) {
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const texts = (rows[i] || []).filter((c) => typeof c === 'string' && c.trim() && !/^[\d.,\s\-\/]+$/.test(ar2en(c)));
      if (texts.length >= 2) return i;
    }
    return 0;
  }
  // آخر رقم في عمود الرصيد (من تحت لفوق)
  function lastNumberInColumn(rows, col, fromRow) {
    for (let r = rows.length - 1; r > fromRow; r--) {
      const n = cellNumber((rows[r] || [])[col]);
      if (n !== null) return { value: n, row: r + 1 };
    }
    return null;
  }
  function guessBalanceCol(rows, hIdx) {
    const nCols = Math.max(...rows.map((r) => (r || []).length), 0);
    for (let c = 0; c < nCols; c++) {
      if (String((rows[hIdx] || [])[c] ?? '').includes('رصيد')) return c;
    }
    for (let c = nCols - 1; c >= 0; c--) if (lastNumberInColumn(rows, c, hIdx)) return c; // آخر عمود فيه أرقام
    return 0;
  }
  window._sheetRec = { cellNumber, sheetHeaderIdx, lastNumberInColumn, guessBalanceCol };

  const SR = { wb: null, clientId: '', rowsBySheet: {} };
  window._sheetRec.SR = SR;
  const esc2 = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');

  window.startSheetReconcile = function (clientId) {
    SR.clientId = clientId; SR.wb = null; SR.rowsBySheet = {};
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.xlsx,.xls,.csv';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      try {
        const X = await loadXlsx();
        SR.wb = X.read(await f.arrayBuffer(), { type: 'array' });
        SR.file = f.name;
        const p = (db.manufacturing || []).find((x) => x.id === clientId);
        const norm = (x) => String(x).replace(/\s+/g, '').toLowerCase();
        const names = SR.wb.SheetNames;
        const hit = names.find((n) => norm(n) === norm(p.name)) || names.find((n) => norm(n).includes(norm(p.name)) || norm(p.name).includes(norm(n))) || names[0];
        openModal(`مطابقة رصيد ${p.name} من الشيت`, `
          <div class="space-y-3 text-xs">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><label class="block font-bold text-zinc-600 mb-1">الشيت (${esc2(f.name)})</label><select id="sr-sheet" onchange="srRefresh(true)" class="w-full px-3 py-2 border rounded-xl font-bold">${names.map((n) => `<option value="${esc2(n)}" ${n === hit ? 'selected' : ''}>${esc2(n)}</option>`).join('')}</select></div>
              <div><label class="block font-bold text-zinc-600 mb-1">عمود الرصيد</label><select id="sr-col" onchange="srRefresh(false)" class="w-full px-3 py-2 border rounded-xl font-bold"></select></div>
            </div>
            <div id="sr-result"></div>
          </div>`, 'max-w-xl');
        window.srRefresh(true);
      } catch (e) { alert(e.message || e); }
    };
    inp.click();
  };

  window.srRefresh = function (resetCol) {
    const X = window.XLSX;
    const name = document.getElementById('sr-sheet').value;
    if (!SR.rowsBySheet[name]) {
      SR.rowsBySheet[name] = X.utils.sheet_to_json(SR.wb.Sheets[name], { header: 1, raw: true, defval: '' }).filter((r) => r.some((c) => c !== ''));
    }
    const rows = SR.rowsBySheet[name];
    const hIdx = sheetHeaderIdx(rows);
    const nCols = Math.max(...rows.map((r) => (r || []).length), 0);
    const colSel = document.getElementById('sr-col');
    if (resetCol) {
      const g = guessBalanceCol(rows, hIdx);
      colSel.innerHTML = Array.from({ length: nCols }, (_, c) => {
        const h = String((rows[hIdx] || [])[c] ?? '').trim() || `عمود ${String.fromCharCode(65 + (c % 26))}`;
        return `<option value="${c}" ${c === g ? 'selected' : ''}>${esc2(h)}</option>`;
      }).join('');
    }
    const col = Number(colSel.value);
    const p = (db.manufacturing || []).find((x) => x.id === SR.clientId);
    const last = lastNumberInColumn(rows, col, hIdx);
    const cur = computePartyLedgerWithBalance('manufacturing', SR.clientId).closingBalance;
    const box = document.getElementById('sr-result');
    if (!last) { box.innerHTML = '<p class="text-rose-600 font-bold">مفيش أرقام في العمود ده. اختار عمود الرصيد الصحيح.</p>'; return; }
    const diff = r2(last.value - cur);
    SR.target = last.value; SR.diff = diff;
    box.innerHTML = `
      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">آخر رصيد في الشيت (صف ${last.row})</div><div class="text-base font-extrabold text-amber-400">${fmt(last.value)}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">رصيد البرنامج الحالي</div><div class="text-base font-extrabold text-sky-400">${fmt(cur)}</div></div>
        <div class="bg-zinc-950 text-white rounded-xl p-3"><div class="text-zinc-400">الفرق</div><div class="text-base font-extrabold ${diff === 0 ? 'text-emerald-400' : 'text-rose-400'}">${diff > 0 ? '+' : ''}${fmt(diff)}</div></div>
      </div>
      <p class="text-zinc-500 mt-2">لما تعتمد، رصيد ${esc2(p.name)} هيبقى ${fmt(last.value)} بإضافة حركة «تسوية مطابقة مع الشيت» بقيمة الفرق في كشف الحساب (من غير ما تلمس الخزينة).</p>
      <div class="flex justify-end gap-2 mt-3"><button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-zinc-100 font-semibold">إلغاء</button><button type="button" onclick="srApply()" class="px-5 py-2 rounded-xl btn-gold font-bold" ${diff === 0 ? 'disabled' : ''}>اعتمد رصيد الشيت</button></div>`;
  };

  window.srApply = function () {
    const p = (db.manufacturing || []).find((x) => x.id === SR.clientId);
    if (!p || !SR.diff) return;
    if (!requirePassword('مطابقة رصيد مصنعية من الشيت')) return;
    if (!db.partyTx) db.partyTx = [];
    db.partyTx.push({
      id: uid(), partyType: 'manufacturing', partyId: p.id, date: todayISO(), kind: 'adjust', amount: SR.diff,
      wallet: 'cash', noTreasury: true, treasuryId: null,
      note: `تسوية مطابقة مع الشيت (رصيد الشيت ${fmt(SR.target)})`
    });
    p.balance = computePartyLedgerWithBalance('manufacturing', p.id).closingBalance;
    logAudit('update', 'عملاء المصنعية', `مطابقة رصيد ${p.name} مع الشيت: ${fmt(SR.target)} (فرق ${fmt(SR.diff)})`);
    saveDB();
    closeModal();
    alert(`تمت المطابقة. رصيد ${p.name} الآن ${fmt(p.balance)} ج.م`);
  };

  // اسم الحركة الجديدة في كشف الحساب
  const origKindLabel = window.partyKindLabel;
  if (origKindLabel) window.partyKindLabel = function (type, kind) { return kind === 'adjust' ? 'تسوية مطابقة مع الشيت' : origKindLabel(type, kind); };

  const origRenderMfg = window.renderManufacturing;
  if (origRenderMfg) {
    window.renderManufacturing = function () {
      origRenderMfg.apply(this, arguments);
      const tbody = document.getElementById('manufacturing-tbody');
      if (!tbody) return;
      tbody.querySelectorAll('tr').forEach((tr) => {
        const b = Array.from(tr.querySelectorAll('button')).find((x) => /openStatementModal\('manufacturing'/.test(x.getAttribute('onclick') || ''));
        const m = b && (b.getAttribute('onclick') || '').match(/openStatementModal\('manufacturing','([^']+)'\)/);
        if (!m) return;
        const id = m[1];
        const mk = (cls, html, fn, title) => { const x = document.createElement('button'); x.className = cls + ' text-xs font-bold px-2.5 py-1 rounded-lg whitespace-nowrap'; x.innerHTML = html; x.title = title || ''; x.onclick = fn; return x; };
        const rec = mk('bg-amber-100 text-amber-950 hover:bg-amber-200 admin-only', '<i class="fa-solid fa-scale-balanced ml-1"></i> مطابقة من الشيت', () => window.startSheetReconcile(id), 'اختار ملف الإكسل من الكمبيوتر وطابق الرصيد');
        b.parentElement.insertBefore(rec, b);
      });
    };
    window.renderManufacturing();
  }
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
        ${typeof canEditOrDelete === 'function' && canEditOrDelete() ? '<button type="button" onclick="icAddMovement()" class="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-bold"><i class="fa-solid fa-plus ml-1"></i> إضافة حركة</button>' : ''}
      </div>
      <div id="ic-body"></div>`, 'max-w-4xl');
    window.icRefresh();
  };

  // إضافة حركة يدوية على صنف (وارد / صادر) — بتتسجل كتسوية وبتظهر في كارت الصنف
  window.icAddMovement = function () {
    const c = window._ic;
    const it = (db[c.stockType] || []).find((x) => x.id === c.id);
    if (!it) return;
    openModal(`إضافة حركة — ${it.name}`, `
      <form onsubmit="icSaveMovement(event)" class="space-y-4 text-sm">
        <div class="bg-zinc-50 border rounded-xl p-3 text-xs font-bold text-zinc-700">الرصيد الحالي: ${fmtQty(it.qty)} ${it.unit || ''}</div>
        <div class="grid grid-cols-2 gap-3">
          <div><label class="block text-xs font-bold text-zinc-600 mb-1">نوع الحركة</label>
            <select name="dir" class="w-full px-3 py-2 border rounded-xl font-bold"><option value="in">وارد (إضافة للرصيد)</option><option value="out">صادر (خصم من الرصيد)</option></select></div>
          <div><label class="block text-xs font-bold text-zinc-600 mb-1">الكمية</label><input type="number" step="0.01" min="0.01" name="qty" required class="w-full px-3 py-2 border rounded-xl" /></div>
        </div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">التاريخ</label><input type="date" name="date" value="${todayISO()}" required class="w-full px-3 py-2 border rounded-xl" /></div>
        <div><label class="block text-xs font-bold text-zinc-600 mb-1">البيان</label><input name="note" placeholder="سبب الحركة (مثلاً: خامة راجعة، تالف، هدية...)" class="w-full px-3 py-2 border rounded-xl" /></div>
        <div class="flex justify-end gap-2"><button type="button" onclick="openItemCardModal('${c.stockType}','${c.id}')" class="px-4 py-2 rounded-xl bg-zinc-100 font-semibold">رجوع</button><button type="submit" class="px-5 py-2 rounded-xl btn-gold font-bold">حفظ الحركة</button></div>
      </form>`, 'max-w-md');
  };
  window.icSaveMovement = function (e) {
    e.preventDefault();
    const c = window._ic;
    const it = (db[c.stockType] || []).find((x) => x.id === c.id);
    if (!it) return;
    const fd = new FormData(e.target);
    const qty = r2(Number(fd.get('qty')) || 0);
    if (qty <= 0) { alert('الكمية لازم تكون أكبر من صفر.'); return; }
    const diff = fd.get('dir') === 'out' ? -qty : qty;
    const bookQty = N(it.qty);
    if (diff < 0 && bookQty + diff < 0 && !confirm(`الحركة هتنزّل الرصيد تحت الصفر (${fmtQty(r2(bookQty + diff))}). تكمل؟`)) return;
    if (!requirePassword('إضافة حركة على صنف')) return;
    it.qty = r2(bookQty + diff);
    if (!db.stockAdjustments) db.stockAdjustments = [];
    db.stockAdjustments.push({ id: uid(), date: fd.get('date'), stockType: c.stockType, itemId: it.id, itemName: it.name, bookQty, actualQty: it.qty, diff, note: (fd.get('note') || '').trim() || 'حركة يدوية', manual: true });
    logAudit('create', 'حركات الأصناف', `حركة يدوية ${diff > 0 ? 'وارد' : 'صادر'} ${fmtQty(qty)} على ${it.name}`);
    saveDB();
    window.openItemCardModal(c.stockType, c.id);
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
