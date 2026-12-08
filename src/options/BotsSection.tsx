// Settings → Bots: saved bot templates. The first is Facebook Page Manager. Built by NahaLabs.
// Nothing posts, replies or sends until the owner taps Approve on the queue.
import { useEffect, useRef, useState } from 'react';
import { approve, deleteAllData, draftPost, editText, ownerAlertLink, processComments, processMessage, reject, runAutoReplies, setPaused } from '@src/bots/pagemanager/actions';
import { detectIntent, LANGUAGES, weeklyReport } from '@src/bots/pagemanager/engine';
import { fetchComments, fetchInbox } from '@src/bots/pagemanager/graph';
import type { GraphConfig } from '@src/bots/pagemanager/graph';
import { readPhoto, renderPostBlob } from '@src/bots/pagemanager/image';
import { emptyState } from '@src/bots/pagemanager/types';
import type { PageManagerState, Product, QueueItem } from '@src/bots/pagemanager/types';
import { clearPageManagerToken, liveDeps, pageManagerSecret, pageManagerStorage } from '@src/store/pagemanager';
import { Button, Field, Input, Notice, Select, Switch } from '@src/ui/components';
import { useStorage } from '@src/ui/hooks';
import { t } from '@src/ui/i18n';
import { SettingsCard } from './SettingsCard';

const EMPTY = emptyState();
const TABS = ['Approvals', 'Comments and chat', 'Products and replies', 'Daily post', 'Orders', 'Report', 'Settings'] as const;
type Tab = (typeof TABS)[number];
const deps = () => liveDeps(renderPostBlob);

const KIND: Record<QueueItem['kind'], string> = {
  'private-reply': 'Private message to the buyer',
  'comment-reply': 'Public reply to a comment',
  messenger: 'Messenger reply',
  post: 'Facebook post',
  order: 'Order',
};

/** A text box for a stored value. It keeps what the owner types while the save catches up, so fast typing never loses letters. */
function StoredInput({ value, onValue, ...props }: { value: string; onValue: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [local, setLocal] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setLocal(value);
  }, [value]);
  return (
    <Input
      {...props}
      value={local}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        setLocal(value);
      }}
      onChange={e => {
        setLocal(e.target.value);
        onValue(e.target.value);
      }}
    />
  );
}

const uid = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function ApprovalCard({ item }: { item: QueueItem }) {
  const [text, setText] = useState(item.text);
  const [busy, setBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const open = item.status === 'pending' || item.status === 'failed';
  const go = async () => {
    setBusy(true);
    if (text !== item.text) await editText(deps(), item.id, text);
    await approve(deps(), item.id);
    setBusy(false);
  };
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-nb-border p-3" data-queue-item={item.id} data-status={item.status} data-kind={item.kind}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{KIND[item.kind]}</span>
        {item.to ? <span className="text-sm text-nb-muted">to {item.to.name}</span> : null}
        {item.needsOwner ? <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900">You decide</span> : null}
        <span className="flex-1" />
        <span className="text-xs text-nb-muted" data-role="status">
          {item.status === 'sent' ? 'Sent' : item.status === 'rejected' ? 'Rejected' : item.status === 'failed' ? 'Failed' : item.status === 'sending' ? 'Sending' : 'Waiting for you'}
        </span>
      </div>
      {item.original ? <p className="text-sm text-nb-muted">They wrote: "{item.original}"</p> : null}
      <p className="text-xs text-nb-muted">{item.reason}</p>
      {item.image ? (
        <div className="flex flex-col gap-1 text-sm">
          <span>
            Picture: {item.image.title}, {item.image.price}
            {item.image.dataUrl ? ', with your photo' : ', brand card'}
          </span>
          {open ? (
            <input
              type="file"
              accept="image/*"
              aria-label="Choose a photo for this post"
              onChange={e => {
                const f = e.target.files?.[0];
                if (!f) return;
                readPhoto(f)
                  .then(dataUrl => pageManagerStorage.set(s => ({ ...s, queue: s.queue.map(q => (q.id === item.id ? { ...q, image: { ...(q.image as NonNullable<QueueItem['image']>), dataUrl } } : q)) })))
                  .then(() => setPhotoError(''))
                  .catch(err => setPhotoError((err as Error).message));
              }}
            />
          ) : null}
          {photoError ? <Notice tone="error">{photoError}</Notice> : null}
        </div>
      ) : null}
      {open ? (
        <textarea className="min-h-16 rounded-lg border border-nb-border bg-nb-bg px-2.5 py-1.5 text-sm" value={text} onChange={e => setText(e.target.value)} aria-label="Words that will be sent" />
      ) : (
        <p className="whitespace-pre-wrap rounded-lg bg-nb-surface px-2.5 py-1.5 text-sm">{item.text}</p>
      )}
      {item.error ? <Notice tone="error">{item.error}</Notice> : null}
      {open ? (
        <div className="flex gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void go()}>
            Approve
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void reject(deps(), item.id)}>
            Reject
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function Approvals({ s }: { s: PageManagerState }) {
  const open = s.queue.filter(q => q.status === 'pending' || q.status === 'failed' || q.status === 'sending');
  const done = s.queue.filter(q => q.status === 'sent' || q.status === 'rejected').slice(-15).reverse();
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info">Nothing is sent until you tap Approve. You can change the words first. Reject throws a draft away.</Notice>
      {open.length ? (
        <ul className="flex flex-col gap-3" aria-label="Waiting for your approval">
          {open.map(q => (
            <ApprovalCard key={q.id + q.status + q.text} item={q} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-nb-muted">Nothing is waiting for you.</p>
      )}
      {done.length ? (
        <>
          <h4 className="text-sm font-medium">Done</h4>
          <ul className="flex flex-col gap-2" aria-label="Done">
            {done.map(q => (
              <ApprovalCard key={q.id + q.status} item={q} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function CommentsAndChat({ s }: { s: PageManagerState }) {
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [chatName, setChatName] = useState('');
  const [chatText, setChatText] = useState('');
  const [note, setNote] = useState('');
  const cfg = async (): Promise<GraphConfig> => ({ base: s.settings.graphBase, token: await pageManagerSecret.get() });
  const fetchAll = async () => {
    try {
      const c = await cfg();
      const comments = await fetchComments(c, s.settings.pageId.trim());
      const r = await processComments(deps(), comments);
      let msgs = 0;
      for (const m of await fetchInbox(c, s.settings.pageId.trim())) msgs += await processMessage(deps(), m);
      setNote(`Loaded ${comments.length} comments (${r.added} drafts, ${r.skipped} already handled) and ${msgs} message drafts.`);
    } catch (error) {
      setNote((error as Error).message);
    }
  };
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info">Drafts only. Comments come from your Page with the button below, or you can paste one to try the template with no Facebook account.</Notice>
      <div className="flex flex-col gap-2">
        <Button variant="primary" className="self-start" disabled={!s.settings.pageId} onClick={() => void fetchAll()}>
          Fetch from my Page
        </Button>
        {!s.settings.pageId ? <p className="text-sm text-nb-muted">Add your Page ID and token in Settings to fetch.</p> : null}
        {note ? <Notice tone="ok">{note}</Notice> : null}
      </div>
      <div className="flex flex-col gap-2 border-t border-nb-border pt-4">
        <h4 className="font-medium">Try a comment</h4>
        <Field label="Customer name">
          <Input value={name} onChange={e => setName(e.target.value)} aria-label="Comment from" />
        </Field>
        <Field label="Comment">
          <Input value={text} onChange={e => setText(e.target.value)} aria-label="Comment text" />
        </Field>
        <Button
          className="self-start"
          disabled={!text.trim()}
          onClick={() => {
            void processComments(deps(), [{ id: `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, from: { name: name.trim() || 'Customer' }, message: text.trim() }]).then(r => {
              setNote(r.added ? `${r.added} draft(s) added to Approvals (this reads as: ${detectIntent(text)}).` : 'No reply is needed for that comment.');
              setText('');
            });
          }}>
          Add comment
        </Button>
      </div>
      <div className="flex flex-col gap-2 border-t border-nb-border pt-4">
        <h4 className="font-medium">Try a Messenger chat</h4>
        <Field label="Customer name">
          <Input value={chatName} onChange={e => setChatName(e.target.value)} aria-label="Chat from" />
        </Field>
        <Field label="Message">
          <Input value={chatText} onChange={e => setChatText(e.target.value)} aria-label="Chat message" />
        </Field>
        <Button
          className="self-start"
          disabled={!chatText.trim()}
          onClick={() => {
            const who = chatName.trim() || 'Customer';
            void processMessage(deps(), { id: `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, psid: `test-${who.toLowerCase().replace(/\W+/g, '-')}`, name: who, message: chatText.trim() }).then(n => {
              setNote(`${n} draft(s) added to Approvals.`);
              setChatText('');
            });
          }}>
          Add message
        </Button>
      </div>
      <div className="flex items-center gap-3 border-t border-nb-border pt-4">
        <Button onClick={() => void runAutoReplies(deps()).then(r => setNote(r.sent ? `Auto-replied to ${r.sent}.` : r.capped ? 'Daily cap reached.' : 'Auto-reply is off or nothing qualifies.'))}>Run auto-replies now</Button>
        <span className="text-sm text-nb-muted">Only when Auto-reply is on in Settings.</span>
      </div>
    </div>
  );
}

function ProductsAndReplies({ s }: { s: PageManagerState }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [reply, setReply] = useState('');
  const add = () => {
    if (!name.trim() || !price.trim()) return;
    const p: Product = { id: uid(), name: name.trim().slice(0, 80), price: price.trim().slice(0, 30), stock: stock.trim().slice(0, 60), note: '' };
    void pageManagerStorage.set(x => ({ ...x, products: [...x.products, p].slice(0, 200) }));
    setName('');
    setPrice('');
    setStock('');
  };
  return (
    <div className="flex flex-col gap-5">
      <Notice tone="info">Prices in a draft come only from this list. If a customer asks about something that is not here, the draft says you will confirm.</Notice>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Field label="Product name">
          <Input value={name} onChange={e => setName(e.target.value)} aria-label="Product name" />
        </Field>
        <Field label="Price (as you write it, e.g. R120)">
          <Input value={price} onChange={e => setPrice(e.target.value)} aria-label="Product price" />
        </Field>
        <Field label="Stock note (optional)">
          <Input value={stock} onChange={e => setStock(e.target.value)} aria-label="Product stock" />
        </Field>
      </div>
      <Button className="self-start" variant="primary" onClick={add}>
        Add product
      </Button>
      <ul className="divide-y divide-nb-border border-t border-nb-border" aria-label="Products">
        {s.products.map(p => (
          <li key={p.id} className="flex items-center gap-3 py-2" data-product={p.name}>
            <span className="font-medium">{p.name}</span>
            <span className="text-nb-muted">{p.price}</span>
            {p.stock ? <span className="text-sm text-nb-muted">{p.stock}</span> : null}
            <span className="flex-1" />
            <Button variant="danger" onClick={() => void pageManagerStorage.set(x => ({ ...x, products: x.products.filter(q => q.id !== p.id) }))}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <h4 className="font-medium">Friendly replies</h4>
      <p className="text-sm text-nb-muted">Used for kind comments. Write {'{name}'} where the customer's first name goes.</p>
      <ul className="flex flex-col gap-1" aria-label="Replies">
        {s.replies.map((r, i) => (
          <li key={i} className="flex items-center gap-3 text-sm">
            <span className="flex-1">{r}</span>
            <Button variant="ghost" onClick={() => void pageManagerStorage.set(x => ({ ...x, replies: x.replies.filter((_, j) => j !== i) }))}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Input className="flex-1" value={reply} onChange={e => setReply(e.target.value)} aria-label="New reply" />
        <Button
          onClick={() => {
            if (!reply.trim()) return;
            void pageManagerStorage.set(x => ({ ...x, replies: [...x.replies, reply.trim().slice(0, 300)] }));
            setReply('');
          }}>
          Add reply
        </Button>
      </div>
    </div>
  );
}

function DailyPost({ s }: { s: PageManagerState }) {
  const [note, setNote] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <Notice tone="info">
        The caption is a fixed phrase in your language, then English. It is not machine translation, so read it and edit it before you approve. The picture is a Naha-browser brand card, or your own photo with the name and price on it. Instagram needs a public picture link, so for Instagram, download the picture and post it yourself.
      </Notice>
      <Button
        className="self-start"
        variant="primary"
        onClick={() => void draftPost(deps()).then(ok => setNote(ok ? 'Daily post drafted. Open Approvals.' : 'Add a product with a price first.'))}>
        Draft today's post
      </Button>
      {note ? <Notice tone="ok">{note}</Notice> : null}
      <p className="text-sm text-nb-muted">Language: {LANGUAGES[s.settings.language] ?? 'English'} (change it in Settings).</p>
    </div>
  );
}

function Orders({ s }: { s: PageManagerState }) {
  const csv = () => {
    const rows = [['id', 'created', 'customer', 'item', 'price', 'address'], ...s.orders.map(o => [o.id, new Date(o.createdAt).toISOString(), o.customer, o.item, o.price, o.address])];
    const body = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'orders.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="flex flex-col gap-4">
      <h4 className="font-medium">Alerts</h4>
      {s.notices.length ? (
        <ul className="flex flex-col gap-2" aria-label="Alerts">
          {s.notices.slice(-10).reverse().map(n => {
            const links = ownerAlertLink(s, n);
            return (
              <li key={n.id} className="rounded-lg border border-nb-border px-3 py-2 text-sm">
                {n.text}
                <span className="ml-2 text-nb-muted">{new Date(n.at).toLocaleString()}</span>
                <span className="ml-3 flex gap-3">
                  {links.email ? <a className="underline" href={links.email}>Email it</a> : null}
                  {links.whatsapp ? <a className="underline" href={links.whatsapp} target="_blank" rel="noreferrer">WhatsApp it</a> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-nb-muted">No alerts yet.</p>
      )}
      <h4 className="font-medium">Orders</h4>
      <ul className="divide-y divide-nb-border" aria-label="Orders">
        {s.orders.map(o => (
          <li key={o.id} className="py-2 text-sm" data-order={o.id}>
            {o.item} {o.price ? `(${o.price})` : ''} for {o.customer}, {o.address}
          </li>
        ))}
      </ul>
      {!s.orders.length ? <p className="text-sm text-nb-muted">No orders yet.</p> : null}
      <Button className="self-start" disabled={!s.orders.length} onClick={csv}>
        Export orders as CSV
      </Button>
    </div>
  );
}

function Report({ s }: { s: PageManagerState }) {
  const [text, setText] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <Button className="self-start" variant="primary" onClick={() => setText(weeklyReport(s, Date.now()).text)}>
        Make this week's report
      </Button>
      {text ? <pre className="whitespace-pre-wrap rounded-lg bg-nb-surface p-3 text-sm" aria-label="Weekly report">{text}</pre> : <p className="text-sm text-nb-muted">Made on your computer from what is stored here. Nothing is emailed.</p>}
    </div>
  );
}

function SettingsPanel({ s }: { s: PageManagerState }) {
  const token = useStorage(pageManagerSecret, '');
  const [tok, setTok] = useState('');
  const set = (patch: Partial<PageManagerState['settings']>) => void pageManagerStorage.set(x => ({ ...x, settings: { ...x.settings, ...patch } }));
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="warn">
        Automated replies must follow Meta's platform terms. Naha-browser never stores your Facebook password: you paste a Page access token you made yourself, it stays in this browser, and it is sent only to the address below.
      </Notice>
      <Field label="Page name">
        <StoredInput value={s.settings.pageName} onValue={v => set({ pageName: v })} aria-label="Page name" />
      </Field>
      <Field label="Page ID">
        <StoredInput value={s.settings.pageId} onValue={v => set({ pageId: v })} aria-label="Page ID" />
      </Field>
      <Field label="Page access token" hint={token ? 'A token is saved. It is never shown again.' : 'Not set.'}>
        <div className="flex gap-2">
          <Input className="flex-1" type="password" autoComplete="off" value={tok} onChange={e => setTok(e.target.value)} aria-label="Page access token" />
          <Button
            onClick={() => {
              if (!tok.trim()) return;
              void pageManagerSecret.set(tok.trim()).then(() => setTok(''));
            }}>
            Save token
          </Button>
          <Button variant="ghost" onClick={() => void clearPageManagerToken()}>
            Forget it
          </Button>
        </div>
      </Field>
      <Field label="Facebook address (leave empty for Meta's)">
        <StoredInput value={s.settings.graphBase} onValue={v => set({ graphBase: v })} aria-label="Facebook address" placeholder="https://graph.facebook.com" />
      </Field>
      <Field label="Daily post language">
        <Select value={s.settings.language} onChange={e => set({ language: e.target.value })} aria-label="Daily post language">
          {Object.entries(LANGUAGES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Your email for order alerts (optional)">
        <StoredInput value={s.settings.ownerEmail} onValue={v => set({ ownerEmail: v })} aria-label="Owner email" />
      </Field>
      <Field label="Your WhatsApp number for order alerts (optional)">
        <StoredInput value={s.settings.ownerWhatsApp} onValue={v => set({ ownerWhatsApp: v })} aria-label="Owner WhatsApp" />
      </Field>
      <div className="flex items-center gap-3">
        <Switch checked={s.settings.autoReply} aria-label="Auto-reply to simple comments" onChange={on => set({ autoReply: on })} />
        <span>Auto-reply to simple comments (off by default)</span>
      </div>
      <p className="text-sm text-nb-muted">Only friendly replies from your own list go out by themselves. Prices, orders, questions and anything you must decide always wait for you.</p>
      <Field label="Daily cap for auto-replies">
        <StoredInput inputMode="numeric" value={String(s.settings.dailyCap)} onValue={v => /^\d{1,3}$/.test(v.trim()) && set({ dailyCap: Math.min(200, Number(v)) })} aria-label="Daily cap" />
      </Field>
      <div className="flex items-center gap-3">
        <Switch checked={s.settings.paused} aria-label="Pause all" onChange={on => void setPaused(deps(), on)} />
        <span>Pause all (nothing sends while this is on)</span>
      </div>
      <div className="border-t border-nb-border pt-4">
        <Button
          variant="danger"
          onClick={() => {
            if (window.confirm('Delete every product, reply, draft, order, chat, log line and the saved token for this template?')) void deleteAllData(deps(), clearPageManagerToken);
          }}>
          Delete all data
        </Button>
      </div>
    </div>
  );
}

function PageManager({ s }: { s: PageManagerState }) {
  const [tab, setTab] = useState<Tab>('Approvals');
  const waiting = s.queue.filter(q => q.status === 'pending' || q.status === 'failed').length;
  return (
    <div className="flex flex-col gap-4" data-bot="facebook-page-manager">
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-nb-border pb-2">
        {TABS.map(name => (
          <button
            key={name}
            role="tab"
            type="button"
            aria-selected={tab === name}
            className={`rounded-lg px-3 py-1.5 text-sm ${tab === name ? 'bg-nb-surface font-medium' : 'text-nb-fg/80 hover:bg-nb-surface/60'}`}
            onClick={() => setTab(name)}>
            {name}
            {name === 'Approvals' && waiting ? ` (${waiting})` : ''}
          </button>
        ))}
      </div>
      {s.settings.paused ? <Notice tone="warn">Paused. Nothing will be sent.</Notice> : null}
      {tab === 'Approvals' ? <Approvals s={s} /> : null}
      {tab === 'Comments and chat' ? <CommentsAndChat s={s} /> : null}
      {tab === 'Products and replies' ? <ProductsAndReplies s={s} /> : null}
      {tab === 'Daily post' ? <DailyPost s={s} /> : null}
      {tab === 'Orders' ? <Orders s={s} /> : null}
      {tab === 'Report' ? <Report s={s} /> : null}
      {tab === 'Settings' ? <SettingsPanel s={s} /> : null}
    </div>
  );
}

export function BotsSection() {
  const s = useStorage(pageManagerStorage, EMPTY);
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.bots')}</h2>
      <SettingsCard title={t('settings.nav.bots')} description="Saved bots you can add and run from Naha-browser. They only draft. You approve before anything is posted or sent." className="flex flex-col gap-4 pt-2">
        <div className="flex flex-col gap-2 rounded-xl border border-nb-border p-4" data-template="facebook-page-manager">
          <div className="flex items-center gap-3">
            <h3 className="text-lg font-semibold">Facebook Page Manager</h3>
            <span className="flex-1" />
            {s.enabled ? (
              <span className="text-sm text-nb-muted">Added</span>
            ) : (
              <Button variant="primary" onClick={() => void pageManagerStorage.set(x => ({ ...x, enabled: true }))}>
                Add this bot
              </Button>
            )}
          </div>
          <p className="text-sm text-nb-muted">
            For small brands that live on Facebook. Reads comments and spots buyers, drafts the price as a private message, drafts friendly replies, chats on Messenger to collect an order, drafts a daily post (your language and English) and a weekly report. Free, local, and nothing goes out without your tap.
          </p>
        </div>
      </SettingsCard>
      {s.enabled ? (
        <SettingsCard title="Facebook Page Manager" className="pt-2">
          <PageManager s={s} />
        </SettingsCard>
      ) : null}
    </div>
  );
}
