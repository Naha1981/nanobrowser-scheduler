// Settings → Scheduled tasks: tasks Naha-browser starts on its own, once or on a repeat. Added by NahaLabs.
import { useState } from 'react';
import { checkSchedule, describeRepeat, MAX_SCHEDULES, newSchedule, nextRunAfter, RUN_NOW, schedulesStorage } from '@src/store/schedules';
import type { Repeat, Schedule } from '@src/store/schedules';
import type { PermissionMode } from '@src/store/types';
import { Button, Field, Input, Notice, Select, Switch } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { SettingsCard } from './SettingsCard';

const NONE: Schedule[] = [];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
type Kind = Repeat['kind'];

function localInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export function SchedulesSection() {
  const list = useStorage(schedulesStorage, NONE);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [startUrl, setStartUrl] = useState('');
  const [mode, setMode] = useState<PermissionMode>('ask');
  const [kind, setKind] = useState<Kind>('daily');
  const [time, setTime] = useState('08:00');
  const [days, setDays] = useState<number[]>([1]);
  const [every, setEvery] = useState(60);
  const [once, setOnce] = useState(() => localInput(Date.now() + 3_600_000));
  const [error, setError] = useState<string | null>(null);

  const repeat = (): Repeat =>
    kind === 'once'
      ? { kind, at: new Date(once).getTime() }
      : kind === 'interval'
        ? { kind, everyMinutes: Number(every) }
        : kind === 'weekly'
          ? { kind, time, days }
          : { kind, time };

  const save = async () => {
    const draft = { name, text, startUrl: startUrl.trim() || undefined, mode, repeat: repeat() };
    const problem = checkSchedule(draft);
    if (problem) return setError(problem);
    if (list.length >= MAX_SCHEDULES) return setError(`There can be at most ${MAX_SCHEDULES} scheduled tasks.`);
    await schedulesStorage.set(l => [...l, newSchedule(draft)]);
    setError(null);
    setAdding(false);
    setName('');
    setText('');
    setStartUrl('');
  };

  const toggle = (s: Schedule, enabled: boolean) =>
    void schedulesStorage.set(l =>
      l.map(x => (x.id === s.id ? { ...x, enabled, nextAt: enabled ? nextRunAfter(x.repeat, Date.now(), x.createdAt) : null } : x)),
    );

  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.schedules')}</h2>
      <SettingsCard title={t('settings.nav.schedules')} description={t('schedules.hint')} className="flex flex-col gap-6 pt-2">
        <Notice tone="info">{t('schedules.chromeOpen')}</Notice>
        {adding ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={e => {
              e.preventDefault();
              void save();
            }}>
            <Field label={t('schedules.name')}>
              <Input value={name} maxLength={60} onChange={e => setName(e.target.value)} aria-label={t('schedules.name')} />
            </Field>
            <Field label={t('schedules.task')}>
              <textarea
                className="min-h-24 rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm"
                value={text}
                maxLength={8000}
                onChange={e => setText(e.target.value)}
                aria-label={t('schedules.task')}
              />
            </Field>
            <Field label={t('schedules.startUrl')}>
              <Input value={startUrl} placeholder="https://" onChange={e => setStartUrl(e.target.value)} aria-label={t('schedules.startUrl')} />
            </Field>
            <Field label={t('schedules.repeat')}>
              <Select value={kind} onChange={e => setKind(e.target.value as Kind)} aria-label={t('schedules.repeat')}>
                <option value="daily">{t('schedules.daily')}</option>
                <option value="weekdays">{t('schedules.weekdays')}</option>
                <option value="weekly">{t('schedules.weekly')}</option>
                <option value="interval">{t('schedules.interval')}</option>
                <option value="once">{t('schedules.once')}</option>
              </Select>
            </Field>
            {kind === 'daily' || kind === 'weekdays' || kind === 'weekly' ? (
              <Field label={t('schedules.time')}>
                <Input type="time" value={time} onChange={e => setTime(e.target.value)} aria-label={t('schedules.time')} />
              </Field>
            ) : null}
            {kind === 'weekly' ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('schedules.days')}>
                {DAYS.map((d, i) => (
                  <label key={d} className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={days.includes(i)}
                      onChange={e => setDays(cur => (e.target.checked ? [...cur, i] : cur.filter(x => x !== i)))}
                    />
                    {d}
                  </label>
                ))}
              </div>
            ) : null}
            {kind === 'interval' ? (
              <Field label={t('schedules.everyMinutes')}>
                <Input type="number" min={5} max={10080} value={every} onChange={e => setEvery(Number(e.target.value))} aria-label={t('schedules.everyMinutes')} />
              </Field>
            ) : null}
            {kind === 'once' ? (
              <Field label={t('schedules.at')}>
                <Input type="datetime-local" value={once} onChange={e => setOnce(e.target.value)} aria-label={t('schedules.at')} />
              </Field>
            ) : null}
            <Field label={t('schedules.mode')} hint={t('schedules.modeHint')}>
              <Select value={mode} onChange={e => setMode(e.target.value as PermissionMode)} aria-label={t('schedules.mode')}>
                <option value="ask">{t('schedules.modeAsk')}</option>
                <option value="auto">{t('schedules.modeAuto')}</option>
              </Select>
            </Field>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <div className="flex gap-2">
              <Button variant="primary" type="submit">
                {t('common.save')}
              </Button>
              <Button variant="ghost" onClick={() => setAdding(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <Button className="self-start" variant="primary" onClick={() => setAdding(true)}>
            {t('schedules.new')}
          </Button>
        )}
        {list.length ? (
          <ul className="divide-y divide-nb-border border-t border-nb-border" aria-label={t('settings.nav.schedules')}>
            {list.map(s => (
              <li key={s.id} className="flex flex-col gap-1 py-3" data-schedule={s.id}>
                <div className="flex items-center gap-3">
                  <Switch checked={s.enabled} aria-label={`${s.name}`} onChange={on => toggle(s, on)} />
                  <span className="font-medium">{s.name}</span>
                  <span className="flex-1" />
                  <Button onClick={() => void chrome.runtime.sendMessage({ type: RUN_NOW, id: s.id })}>{t('schedules.runNow')}</Button>
                  <Button variant="danger" onClick={() => void schedulesStorage.set(l => l.filter(x => x.id !== s.id))}>
                    {t('schedules.delete')}
                  </Button>
                </div>
                <p className="text-sm text-nb-muted">
                  {describeRepeat(s.repeat)} · {s.mode === 'ask' ? t('schedules.modeAsk') : t('schedules.modeAuto')}
                </p>
                <p className="text-sm text-nb-muted">
                  {s.enabled && s.nextAt ? `${t('schedules.next')}: ${new Date(s.nextAt).toLocaleString()}` : t('schedules.off')}
                  {s.lastRunAt ? ` · ${t('schedules.last')}: ${new Date(s.lastRunAt).toLocaleString()}${s.lastNote ? `, ${s.lastNote}` : ''}` : ''}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </SettingsCard>
    </div>
  );
}
