(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MarketHours = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var SCHEDULES = {
    indian_stock: {
      label: 'Indian Stock (NSE/BSE)',
      timeZone: 'Asia/Kolkata',
      hoursLabel: '09:15–15:30 IST, Mon–Fri',
      openMin: 9 * 60 + 15,
      closeMin: 15 * 60 + 30,
    },
    us_stock: {
      label: 'US Stock (NYSE/NASDAQ)',
      timeZone: 'America/New_York',
      hoursLabel: '09:30–16:00 ET, Mon–Fri',
      openMin: 9 * 60 + 30,
      closeMin: 16 * 60,
    },
    crypto: {
      label: 'Crypto',
      alwaysOpen: true,
      hoursLabel: '24/7',
    },
  };

  function zonedParts(date, timeZone) {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    var map = {};
    parts.forEach(function (p) { map[p.type] = p.value; });
    var hour = Number(map.hour) % 24;
    var minute = Number(map.minute);
    return {
      weekday: map.weekday,
      dayKey: map.year + '-' + map.month + '-' + map.day,
      minutes: hour * 60 + minute,
    };
  }

  function isInstantOpen(date, schedule, inclusiveEnd) {
    var p = zonedParts(date, schedule.timeZone);
    if (p.weekday === 'Sat' || p.weekday === 'Sun') return false;
    return inclusiveEnd
      ? p.minutes >= schedule.openMin && p.minutes <= schedule.closeMin
      : p.minutes >= schedule.openMin && p.minutes < schedule.closeMin;
  }

  function checkSessionMarketStatus(market, startValue, endValue, now) {
    var schedule = SCHEDULES[market];
    if (!schedule) return null;
    if (schedule.alwaysOpen) {
      return {
        level: 'success',
        title: 'Market Open (24/7)',
        message: 'Crypto markets trade 24/7 — live prices will be available throughout this session.',
      };
    }

    var start = startValue ? new Date(startValue) : null;
    var end = endValue ? new Date(endValue) : null;
    var hasWindow = start && end && !isNaN(start.getTime()) && !isNaN(end.getTime()) && end > start;

    if (!hasWindow) {
      var openNow = isInstantOpen(now || new Date(), schedule, false);
      return {
        level: openNow ? 'success' : 'warning',
        title: openNow ? 'Market Currently Open' : 'Market Currently Closed',
        message: schedule.label + ' trading hours: ' + schedule.hoursLabel + '. Select session start and end times to check your schedule.',
      };
    }

    var startOpen = isInstantOpen(start, schedule, false);
    var endOpen = isInstantOpen(end, schedule, true);
    var sameDay = zonedParts(start, schedule.timeZone).dayKey === zonedParts(end, schedule.timeZone).dayKey;

    if (startOpen && endOpen && sameDay) {
      return {
        level: 'success',
        title: 'Market Open',
        message: schedule.label + ' is open during your selected session (' + schedule.hoursLabel + '). Live prices will update normally.',
      };
    }

    if (startOpen || endOpen) {
      return {
        level: 'warning',
        title: 'Market Partially Closed',
        message: 'Part of your selected session falls outside ' + schedule.label + ' hours (' + schedule.hoursLabel + '). Prices freeze at the last closing price when the market closes.',
      };
    }

    return {
      level: 'warning',
      title: 'Market Closed',
      message: schedule.label + ' is closed during your selected session (' + schedule.hoursLabel + '). Start/end prices will fall back to the last closing price (points may be 0).',
    };
  }

  return { SCHEDULES: SCHEDULES, checkSessionMarketStatus: checkSessionMarketStatus };
}));
