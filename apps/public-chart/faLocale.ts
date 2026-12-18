import { registerLocale } from '../../src/core/i18n';

export function registerChartiseFaLocale(): void {
  registerLocale({
    locale: 'fa',
    direction: 'rtl',
    messages: {
      'widget.topbar.indicators': 'اندیکاتورها',
      'widget.symbolPicker.tab.indices': 'شاخص‌ها',
      'chartise.action.language': 'تغییر زبان',
      'chartise.action.copyLink': 'کپی لینک نماد',
      'chartise.action.shareAnalysis': 'اشتراک تحلیل',
      'chartise.action.fullscreen': 'نمایش تمام‌صفحه',
      'chartise.marketWatch.title': 'دیده‌بان بازار',
      'chartise.replay.title': 'ترید ریپلی',
      'chartise.paper.title': 'پیپر تریدینگ',
      'chartise.strategy.title': 'تستر استراتژی',
      'chartise.pine.title': 'ویرایشگر پایـن',
      'widget.topbar.compare': 'مقایسه',
      'widget.topbar.layout': 'چیدمان',
      'widget.topbar.alerts': 'هشدارها',
      'widget.topbar.chartStyle': 'نوع نمودار',
      'widget.topbar.timeframe': 'تایم‌فریم',
      'widget.topbar.timeframes': 'تایم‌فریم‌ها',
      'widget.topbar.timeframeUnavailable': 'در این نماد پشتیبانی نمی‌شود',
      'widget.topbar.undo': 'بازگشت',
      'widget.topbar.redo': 'تکرار',
      'widget.topbar.screenshot': 'اسکرین‌شات',
      'widget.topbar.fullscreen': 'تمام‌صفحه',
      'widget.topbar.currentLayout': 'چیدمان — {layout}',
      'widget.topbar.currentStyle': 'نوع نمودار — {style}',
      'widget.topbar.currentTimeframe': 'تایم‌فریم — {timeframe}',
      'widget.topbar.switchTimeframe': 'تغییر تایم‌فریم به {timeframe}',

      'widget.indicatorPicker.title': 'اندیکاتورها',
      'widget.indicatorPicker.search': 'جستجو (مثلاً RSI، MACD، EMA)…',
      'widget.indicatorPicker.onChart': 'روی چارت · {count}',
      'widget.indicatorPicker.remove': 'حذف از چارت',
      'widget.indicatorPicker.noMatch': 'اندیکاتوری یافت نشد.',
      'widget.indicatorPicker.empty': 'اندیکاتوری در فهرست نیست.',
      'widget.indicatorPicker.general': 'عمومی',

      'widget.comparePicker.title': 'مقایسه نماد',
      'widget.comparePicker.search': 'جستجوی نماد برای مقایسه…',
      'widget.comparePicker.remove': 'حذف مقایسه',
      'widget.comparePicker.placement.newPane': 'پنل جدید',
      'widget.comparePicker.placement.newScale': 'مقیاس قیمتی جدید',
      'widget.comparePicker.placement.same': 'هم‌مقیاس درصدی',

      'widget.layoutPicker.layout': 'چیدمان',
      'widget.layoutPicker.sync': 'همگام‌سازی',
      'widget.layoutPicker.gridHint': 'برای تغییر چیدمان روی یکی از خانه‌ها کلیک کنید.',

      'widget.objectTree.objectTree': 'درخت اشیا',
      'widget.objectTree.mainChart': 'چارت اصلی',
      'widget.objectTree.price': 'قیمت',
      'widget.objectTree.remove': 'حذف',
      'widget.objectTree.removeAll': 'حذف همه',
      'widget.objectTree.hide': 'مخفی',
      'widget.objectTree.show': 'نمایش',
      'widget.objectTree.lock': 'قفل',
      'widget.objectTree.unlock': 'باز کردن قفل',
      'widget.objectTree.duplicate': 'تکثیر',
      'widget.objectTree.indicatorSettings': 'تنظیمات اندیکاتور',
      'widget.objectTree.emptyHint': 'برای مشاهده در درخت اشیا، اندیکاتور یا خط رسم اضافه کنید',

      'widget.bottombar.timeZone': 'منطقه زمانی',
      'widget.bottombar.chartSettings': 'تنظیمات چارت'
    }
  });
}
