import { describe, expect, it } from 'vitest';
import { afterRun, checkSchedule, describeRepeat, isDue, newSchedule, nextRunAfter } from '../schedules';
import type { Repeat } from '../schedules';

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
// 30 Nov 2026 is a Monday.
const MON_0951 = at(2026, 11, 30, 9, 51);

describe('nextRunAfter', () => {
  it('daily: later today if the time is ahead, tomorrow if it has passed', () => {
    expect(nextRunAfter({ kind: 'daily', time: '10:30' }, MON_0951)).toBe(at(2026, 11, 30, 10, 30));
    expect(nextRunAfter({ kind: 'daily', time: '08:00' }, MON_0951)).toBe(at(2026, 12, 1, 8, 0));
  });
  it('daily: the exact time now is not due again until tomorrow', () => {
    expect(nextRunAfter({ kind: 'daily', time: '09:51' }, MON_0951)).toBe(at(2026, 12, 1, 9, 51));
  });
  it('weekdays skips the weekend', () => {
    const fri = at(2026, 12, 4, 9, 0);
    expect(nextRunAfter({ kind: 'weekdays', time: '08:00' }, fri)).toBe(at(2026, 12, 7, 8, 0));
  });
  it('weekly uses the chosen days', () => {
    expect(nextRunAfter({ kind: 'weekly', time: '07:00', days: [3, 5] }, MON_0951)).toBe(at(2026, 12, 2, 7, 0));
    expect(nextRunAfter({ kind: 'weekly', time: '07:00', days: [1] }, MON_0951)).toBe(at(2026, 12, 7, 7, 0));
  });
  it('once is due only while ahead', () => {
    expect(nextRunAfter({ kind: 'once', at: MON_0951 + 1000 }, MON_0951)).toBe(MON_0951 + 1000);
    expect(nextRunAfter({ kind: 'once', at: MON_0951 - 1000 }, MON_0951)).toBeNull();
  });
  it('interval stays on its grid, with no drift and no run storm after a long sleep', () => {
    const r: Repeat = { kind: 'interval', everyMinutes: 30 };
    const anchor = MON_0951;
    expect(nextRunAfter(r, anchor + 5 * 60_000, anchor)).toBe(anchor + 30 * 60_000);
    expect(nextRunAfter(r, anchor + 10 * 3_600_000 + 60_000, anchor)).toBe(anchor + 10.5 * 3_600_000);
  });
});

describe('schedules', () => {
  const base = { name: 'Morning check', text: 'Open the dashboard and tell me the totals.', mode: 'ask' as const };
  it('a new schedule is due at its first time and not before', () => {
    const s = newSchedule({ ...base, repeat: { kind: 'daily', time: '10:30' } }, MON_0951);
    expect(s.nextAt).toBe(at(2026, 11, 30, 10, 30));
    expect(isDue(s, MON_0951)).toBe(false);
    expect(isDue(s, at(2026, 11, 30, 10, 30))).toBe(true);
  });
  it('a first interval run is one interval from now', () => {
    const s = newSchedule({ ...base, repeat: { kind: 'interval', everyMinutes: 60 } }, MON_0951);
    expect(s.nextAt).toBe(MON_0951 + 3_600_000);
  });
  it('after a run the next time moves on, and a once turns itself off', () => {
    const daily = newSchedule({ ...base, repeat: { kind: 'daily', time: '10:30' } }, MON_0951);
    const ran = afterRun(daily, at(2026, 11, 30, 10, 30));
    expect(ran.nextAt).toBe(at(2026, 12, 1, 10, 30));
    expect(ran.enabled).toBe(true);
    const once = newSchedule({ ...base, repeat: { kind: 'once', at: MON_0951 + 60_000 } }, MON_0951);
    const done = afterRun(once, MON_0951 + 60_000);
    expect(done.enabled).toBe(false);
    expect(done.nextAt).toBeNull();
    expect(isDue(done, MON_0951 + 120_000)).toBe(false);
  });
  it('a missed run is caught up once, then waits for the next time', () => {
    const s = newSchedule({ ...base, repeat: { kind: 'daily', time: '08:00' } }, at(2026, 11, 27, 7, 0));
    const later = at(2026, 11, 30, 9, 51);
    expect(isDue(s, later)).toBe(true);
    expect(afterRun(s, later).nextAt).toBe(at(2026, 12, 1, 8, 0));
  });
  it('checks what can be saved', () => {
    const ok = { ...base, repeat: { kind: 'daily', time: '08:00' } as Repeat };
    expect(checkSchedule(ok)).toBeNull();
    expect(checkSchedule({ ...ok, name: ' ' })).toMatch(/name/);
    expect(checkSchedule({ ...ok, text: '' })).toMatch(/what the task/);
    expect(checkSchedule({ ...ok, startUrl: 'javascript:alert(1)' })).toMatch(/web address/);
    expect(checkSchedule({ ...ok, startUrl: 'https://example.com' })).toBeNull();
    expect(checkSchedule({ ...ok, repeat: { kind: 'daily', time: '25:00' } })).toMatch(/time/);
    expect(checkSchedule({ ...ok, repeat: { kind: 'interval', everyMinutes: 1 } })).toMatch(/5 minutes/);
    expect(checkSchedule({ ...ok, repeat: { kind: 'weekly', time: '08:00', days: [] } })).toMatch(/day/);
    expect(checkSchedule({ ...ok, repeat: { kind: 'once', at: 5 } }, 10)).toMatch(/ahead/);
  });
  it('describes a repeat in words', () => {
    expect(describeRepeat({ kind: 'weekdays', time: '08:00' })).toBe('Weekdays at 08:00');
    expect(describeRepeat({ kind: 'interval', everyMinutes: 120 })).toBe('Every 2 h');
    expect(describeRepeat({ kind: 'weekly', time: '07:00', days: [5, 1] })).toBe('Mon, Fri at 07:00');
  });
});
