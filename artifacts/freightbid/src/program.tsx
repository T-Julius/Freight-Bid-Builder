import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import {
  Award, Bell, CheckCircle2, Coins, Copy, Flag, Gift, Percent, ScrollText, Share2, Star, UserPlus, Users,
} from 'lucide-react';
import {
  useGetMyAgent, getGetMyAgentQueryKey, useReportMyAgent,
  useListNotices, getListNoticesQueryKey, useMarkNoticeRead,
  useGetMyLevel, getGetMyLevelQueryKey,
  useListPerks, getListPerksQueryKey, useClaimPerk,
  useGetAgentHome, getGetAgentHomeQueryKey, useListAgentSignups, getListAgentSignupsQueryKey,
  useListAgentEarnings, getListAgentEarningsQueryKey, useGetAgentRules, getGetAgentRulesQueryKey,
  useListAgents, getListAgentsQueryKey, useCreateAgent, useGetAgent, getGetAgentQueryKey, useUpdateAgent,
  useChangeAgentStatus, useMoveAgentLink, useNoteAgentComplaint, useDecideAgentEarning,
  useGetPayouts, getGetPayoutsQueryKey, useMarkPayoutPaid,
  useGetProgramSettings, getGetProgramSettingsQueryKey, useUpdateProgramSettings,
  useUpdateLevelConfig, usePreviewLevelConfig, useRunLevelReviewNow,
  useListAdminPerks, getListAdminPerksQueryKey, useCreatePerk, useUpdatePerk, useEndPerk,
  getGetAdminSummaryQueryKey,
} from '@workspace/api-client-react';
import type {
  AdminPerk, AgentStatusInputAction, Bid, LevelConfig, LevelPreview, LevelRule, PerkClaim, User,
} from '@workspace/api-client-react';
import { money, prettyDate, plural, Metric, Field, PageLoading, SkeletonList, QueryError, EmptyState, statusTone, DEMO_MODE } from '@/shared';

const errorText = (reason: unknown, fallback: string) => reason instanceof Error ? reason.message : fallback;
const day = (raw?: string | null) => raw ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(raw.length === 10 ? `${raw}T12:00:00` : raw)) : '';
const today = () => new Date().toISOString().slice(0, 10);
const numberOrNull = (raw: FormDataEntryValue | null | string) => {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};
const centsOrNull = (raw: FormDataEntryValue | null | string) => {
  const value = numberOrNull(raw);
  return value === null ? null : Math.round(value * 100);
};
const blankIfNull = (value: number | null | undefined) => value === null || value === undefined ? '' : String(value);
const joinUrl = (joinPath: string) => `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}${joinPath}`;

// ---------- Badges on bids and jobs ----------

export function LevelBadge({ name }: { name?: string | null }) {
  if (!name) return null;
  return <span className="level-badge" title={`${name} level driver`}><Award size={12} /> {name}</span>;
}

export function BidTrust({ bid }: { bid: Bid }) {
  return <span className="bid-trust">
    <LevelBadge name={bid.levelName} />
    <span className="stars"><Star size={12} /> {bid.averageStars !== null && bid.averageStars !== undefined ? `${bid.averageStars.toFixed(1)} from ${plural(bid.ratingsCount, 'rating')}` : 'No ratings yet'}</span>
  </span>;
}

export function BadgeExplainer() {
  return <p className="section-intro badge-explainer"><Award size={13} /> A level badge means the driver met FreightBid's figures for ratings, completed jobs and turning up on time over recent months.</p>;
}

// ---------- Driver notices, fee estimate, fees and levels, perks ----------

export function NoticesBanner() {
  const qc = useQueryClient();
  const notices = useListNotices({ query: { queryKey: getListNoticesQueryKey(), refetchInterval: 60000 } });
  const mark = useMarkNoticeRead();
  const unread = (notices.data ?? []).filter(notice => !notice.read).slice(0, 2);
  if (!unread.length) return null;
  return <div className="notice-stack">{unread.map(notice => <div className="program-notice" key={notice.id} data-testid={`notice-${notice.id}`}>
    <Bell size={17} />
    <div><b>{notice.title}</b><p>{notice.body}</p><Link href="/fees">See fees and levels</Link></div>
    <button className="button button-quiet" disabled={mark.isPending} onClick={() => mark.mutate({ id: notice.id }, { onSuccess: () => qc.invalidateQueries({ queryKey: getListNoticesQueryKey() }) })}>Got it</button>
  </div>)}</div>;
}

export function BidFeeEstimate({ priceCents }: { priceCents: number }) {
  const level = useGetMyLevel({ query: { queryKey: getGetMyLevelQueryKey() } });
  if (!level.data) return null;
  const { feePercent, minimumFeeCents, currentLevelName } = level.data;
  const fee = Math.max(minimumFeeCents, Math.round((priceCents * feePercent) / 100));
  return <div className="quote-breakdown fee-estimate" data-testid="bid-fee-estimate">
    <div><span>FreightBid fee at {currentLevelName} ({feePercent}%)</span><strong className="mono">{money(fee)}</strong></div>
    <small>You keep {money(Math.max(0, priceCents - fee))} if this offer is chosen. The fee is fixed when you send the offer, at least {money(minimumFeeCents)}. <Link href="/fees">How levels work</Link></small>
  </div>;
}

export function FeesLevelsPage() {
  const level = useGetMyLevel({ query: { queryKey: getGetMyLevelQueryKey() } });
  if (level.isLoading) return <PageLoading />;
  if (level.isError || !level.data) return <QueryError text="Your fees and level could not load." retry={() => level.refetch()} />;
  const data = level.data;
  const needs = (row: typeof data.levels[number]) => {
    const parts = [
      row.minStars !== null ? `${row.minStars}★ average` : null,
      row.minRatings !== null ? `${plural(row.minRatings, 'rating')}` : null,
      row.minJobs !== null ? `${plural(row.minJobs, 'job')}` : null,
      row.minJobValueCents !== null ? `${money(row.minJobValueCents)} of jobs` : null,
      row.minReliability !== null ? `${row.minReliability}% reliability` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Everyone starts here';
  };
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">MONEY / FEES AND LEVELS</span><h1>Your fee: {data.feePercent}%.</h1><p>Good ratings and finished jobs move you up a level, and higher levels pay a lower fee.</p></div></div>
    <section className="level-hero card-surface">
      <div><small>YOUR LEVEL</small><strong>{data.currentLevelName}</strong><span>Fee {data.feePercent}% of your price, at least {money(data.minimumFeeCents)}</span></div>
      <LevelBadge name={data.currentLevel > 0 ? data.currentLevelName : null} />
    </section>
    {data.suspended && <div className="notice-box"><Flag size={18} /><p>Your account is suspended for now, so you are on the Standard fee until the suspension ends.</p></div>}
    <section className="content-section">
      <div className="section-heading"><div><span className="eyebrow">LAST {data.windowDays} DAYS</span><h2>Your figures</h2></div></div>
      <div className="metric-grid">
        <Metric label="Average stars" value={data.stats.averageStars !== null ? data.stats.averageStars.toFixed(1) : 'None yet'} icon={<Star />} />
        <Metric label="Ratings" value={data.stats.ratings} icon={<Users />} />
        <Metric label="Jobs delivered" value={data.stats.jobs} icon={<CheckCircle2 />} />
        <Metric label="Value of jobs" value={money(data.stats.jobValueCents)} icon={<Coins />} />
        <Metric label="Reliability" value={`${data.stats.reliability}%`} icon={<Award />} />
      </div>
      {data.nextLevelName
        ? <div className="notice-box"><Award size={18} /><p>To reach {data.nextLevelName}: {data.nextLevelGaps.length ? data.nextLevelGaps.join('; ') : 'you already meet the figures'}. Levels are checked on {day(data.nextReviewOn)}.</p></div>
        : <p className="section-intro">Levels are checked once a month. The next check is on {day(data.nextReviewOn)}.</p>}
    </section>
    <section className="content-section">
      <div className="section-heading"><div><span className="eyebrow">RATE TABLE</span><h2>Levels and fees</h2></div></div>
      <div className="prog-list">{data.levels.map(row => <article className={`prog-card ${row.level === data.currentLevel ? 'prog-card-active' : ''}`} key={row.level}>
        <div className="prog-row"><b>{row.name}</b><span className="mono">{row.open ? `${row.feePercent}% fee` : 'Not open yet'}</span></div>
        <small>{row.open ? needs(row) : 'FreightBid has not set the figures for this level yet.'}</small>
      </article>)}</div>
      <p className="section-intro">If you drop below your level's figures you go down one level at a time. A no-show strike or a suspension puts you back on Standard.</p>
    </section>
  </div>;
}

export function PerksPage() {
  const perks = useListPerks({ query: { queryKey: getListPerksQueryKey() } });
  const claim = useClaimPerk();
  const [code, setCode] = useState<PerkClaim | null>(null);
  const [error, setError] = useState('');
  if (perks.isLoading) return <PageLoading />;
  if (perks.isError) return <QueryError text="Partner perks could not load." retry={() => perks.refetch()} />;
  const list = perks.data ?? [];
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">REWARDS / PARTNER PERKS</span><h1>Perks on the road.</h1><p>Discounts from FreightBid partners for drivers at higher levels.</p></div></div>
    {error && <div className="inline-error page-error" role="alert">{error}</div>}
    {code && <section className="claim-code card-surface" data-testid="perk-claim-code">
      <small>SHOW THIS AT {code.partner.toUpperCase()}</small>
      <strong className="mono">{code.code}</strong>
      <span>{code.offer}</span>
      <span>{code.driverName} · {code.plate} · {code.levelName}</span>
      <small>Made {prettyDate(code.createdAt)}. The same code shows again for 24 hours.</small>
      <button className="button button-outline" onClick={() => setCode(null)}>Close</button>
    </section>}
    {list.length ? <div className="prog-list">{list.map(perk => <article className="prog-card" key={perk.id} data-testid={`card-perk-${perk.id}`}>
      <div className="prog-row"><b><Gift size={15} /> {perk.partner}</b><span className="status-pill tone-slate">{perk.levelNames.join(', ')}</span></div>
      <p>{perk.offer}</p>
      <small>{perk.howToClaim} · Until {day(perk.endsOn)}</small>
      {perk.canUse
        ? <button className="button button-primary" disabled={claim.isPending} onClick={() => { setError(''); claim.mutate({ id: perk.id }, { onSuccess: setCode, onError: reason => setError(errorText(reason, 'This perk could not be claimed.')) }); }} data-testid={`button-claim-perk-${perk.id}`}>Get my code</button>
        : <small className="muted">Open to {perk.levelNames.join(', ')} drivers. <Link href="/fees">See how to move up</Link></small>}
    </article>)}</div> : <EmptyState icon={<Gift />} title="No perks yet" text="Partner discounts will show here when FreightBid adds them." />}
  </div>;
}

// ---------- Who signed someone up ----------

export function MyAgentSection() {
  const agent = useGetMyAgent({ query: { queryKey: getGetMyAgentQueryKey() } });
  const report = useReportMyAgent();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  if (!agent.data?.agent) return null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const text = String(new FormData(event.currentTarget).get('text') || '').trim();
    report.mutate({ data: { text } }, {
      onSuccess: () => { setDone('Thank you. FreightBid will look into it.'); setOpen(false); },
      onError: reason => setError(errorText(reason, 'Your report could not be sent.')),
    });
  };
  return <section className="content-section">
    <div className="section-heading"><div><span className="eyebrow">YOUR AGENT</span><h2>Signed up by {agent.data.agent.name}</h2><p className="muted">{agent.data.agent.area}</p></div></div>
    {done && <div className="success-banner" role="status"><CheckCircle2 size={17} /> {done}</div>}
    {!open ? <button className="button button-quiet" onClick={() => setOpen(true)} data-testid="button-report-agent"><Flag size={15} /> Report a problem with this agent</button>
      : <form className="form-card form-stack" onSubmit={submit}>
        <Field label="What happened?"><textarea name="text" rows={3} required minLength={5} maxLength={2000} placeholder="For example, the agent asked you for money" data-testid="input-agent-report" /></Field>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <div className="button-row"><button className="button button-primary" disabled={report.isPending}>Send report</button><button type="button" className="button button-outline" onClick={() => setOpen(false)}>Cancel</button></div>
      </form>}
  </section>;
}

// ---------- Sales agent screens ----------

export function AgentHomePage({ user }: { user: User }) {
  const home = useGetAgentHome({ query: { queryKey: getGetAgentHomeQueryKey(), refetchInterval: 15000 } });
  const [copied, setCopied] = useState(false);
  if (home.isLoading) return <PageLoading />;
  if (home.isError || !home.data) return <QueryError text="Your agent page could not load." retry={() => home.refetch()} />;
  const data = home.data;
  const link = joinUrl(data.joinPath);
  const message = `Join FreightBid with my code ${data.code}: ${link}`;
  const copy = () => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); };
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">SALES AGENT / {data.area.toUpperCase()}</span><h1>Hello, {user.name.split(' ')[0]}.</h1><p>Share your code. You earn when the people you sign up start moving freight.</p></div></div>
    {data.status !== 'active' && <div className="notice-box"><Flag size={18} /><p>Your agent account is {data.status}. Your code does not sign anyone up right now. Speak to FreightBid if you think this is wrong.</p></div>}
    <section className="claim-code card-surface agent-code-card">
      <small>YOUR CODE</small>
      <strong className="mono" data-testid="agent-code">{data.code}</strong>
      <span className="mono join-link">{link}</span>
      <div className="button-row">
        <button className="button button-outline" onClick={copy} data-testid="button-copy-link"><Copy size={15} /> {copied ? 'Copied' : 'Copy link'}</button>
        <a className="button button-primary" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" data-testid="link-share-whatsapp"><Share2 size={15} /> Share on WhatsApp</a>
      </div>
    </section>
    <section className="metric-grid">
      <Metric label="Earned this month" value={money(data.earnedThisMonthCents)} icon={<Coins />} />
      <Metric label="Waiting" value={money(data.pendingCents)} icon={<Bell />} />
      <Metric label="Ready to pay" value={money(data.payableCents)} icon={<CheckCircle2 />} />
      <Metric label="Paid to date" value={money(data.paidToDateCents)} icon={<Percent />} />
      <Metric label="Sign ups" value={data.signUps} icon={<UserPlus />} />
    </section>
  </div>;
}

export function AgentSignupsPage() {
  const signups = useListAgentSignups({ query: { queryKey: getListAgentSignupsQueryKey(), refetchInterval: 15000 } });
  if (signups.isLoading) return <PageLoading />;
  if (signups.isError) return <QueryError text="Your sign ups could not load." retry={() => signups.refetch()} />;
  const list = signups.data ?? [];
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">SALES AGENT / SIGN UPS</span><h1>People you signed up.</h1><p>Where each driver and customer is on the way to earning for you.</p></div></div>
    {list.length ? <div className="prog-list">{list.map(person => <article className="prog-card" key={person.id}>
      <div className="prog-row"><b>{person.name}</b><span className={`status-pill ${person.kind === 'driver' ? 'tone-amber' : 'tone-slate'}`}>{person.kind === 'driver' ? 'Driver' : 'Customer'}</span></div>
      <small>{person.area ? `${person.area} · ` : ''}Signed up {day(person.signedUpAt)}</small>
      <div className="prog-row"><span>{person.stage}</span>{person.kind === 'driver'
        ? <span className="mono">{person.jobsDone} of {person.jobsNeeded} jobs</span>
        : <span className="mono">{money(person.shareEarnedCents)} earned</span>}</div>
      <small>{person.kind === 'driver'
        ? `${person.documentsIn ? 'Documents in' : 'Documents not in yet'} · ${person.approved ? 'Approved' : 'Not approved yet'}${person.rewardStatus ? ` · Reward ${person.rewardStatus}` : ''}`
        : person.firstJobDone ? `First job done${person.shareEndsOn ? ` · Fee share until ${day(person.shareEndsOn)}` : ''}` : 'No job done yet'}</small>
    </article>)}</div> : <EmptyState icon={<UserPlus />} title="No sign ups yet" text="When someone joins with your code or link, they show here." />}
  </div>;
}

export function AgentEarningsPage() {
  const earnings = useListAgentEarnings({ query: { queryKey: getListAgentEarningsQueryKey(), refetchInterval: 15000 } });
  if (earnings.isLoading) return <PageLoading />;
  if (earnings.isError) return <QueryError text="Your earnings could not load." retry={() => earnings.refetch()} />;
  const list = earnings.data ?? [];
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">SALES AGENT / EARNINGS</span><h1>What you have earned.</h1><p>Each amount waits a short time before it can be paid, in case a job is disputed.</p></div></div>
    {list.length ? <div className="prog-list">{list.map(entry => <article className="prog-card" key={entry.id}>
      <div className="prog-row"><b>{entry.personName}</b><strong className="mono">{money(entry.amountCents)}</strong></div>
      <div className="prog-row"><small>{entry.reason}</small><span className={`status-pill ${earningTone(entry.status)}`}>{earningLabel(entry.status)}</span></div>
      <small>{day(entry.createdAt)}{entry.payableOn && entry.status === 'pending' ? ` · Can be paid from ${day(entry.payableOn)}` : ''}{entry.status === 'flagged' ? ' · FreightBid is checking this one' : ''}{entry.cancelReason ? ` · ${entry.cancelReason}` : ''}</small>
    </article>)}</div> : <EmptyState icon={<Coins />} title="Nothing earned yet" text="Earnings show here once the people you signed up finish jobs." />}
  </div>;
}

export function AgentRulesPage() {
  const rules = useGetAgentRules({ query: { queryKey: getGetAgentRulesQueryKey() } });
  if (rules.isLoading) return <PageLoading />;
  if (rules.isError || !rules.data) return <QueryError text="The agent rules could not load." retry={() => rules.refetch()} />;
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">SALES AGENT / RULES</span><h1>How it works.</h1><p>You accepted the agent agreement on {day(rules.data.agreementAcceptedOn)}.</p></div></div>
    <ol className="rules-list">{rules.data.rules.map((rule, index) => <li key={index}>{rule}</li>)}</ol>
  </div>;
}

function earningLabel(status: string) {
  return ({ pending: 'Waiting', flagged: 'Being checked', payable: 'Ready to pay', paid: 'Paid', cancelled: 'Cancelled' } as Record<string, string>)[status] ?? status;
}
function earningTone(status: string) {
  return ({ pending: 'tone-amber', flagged: 'tone-red', payable: 'tone-green', paid: 'tone-green', cancelled: 'tone-slate' } as Record<string, string>)[status] ?? statusTone(status);
}

// ---------- Administrator: agents ----------

export function AdminAgentsTab() {
  const qc = useQueryClient();
  const agents = useListAgents({ query: { queryKey: getListAgentsQueryKey(), refetchInterval: 15000 } });
  const create = useCreateAgent();
  const move = useMoveAgentLink();
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const refresh = () => { qc.invalidateQueries({ queryKey: getListAgentsQueryKey() }); qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() }); };
  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(''); setNotice('');
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) || '').trim();
    create.mutate({ data: {
      name: text('name'), email: text('email'), password: text('password'), phone: text('phone'), area: text('area'),
      payoutNumber: text('payoutNumber'), agreementAcceptedOn: text('agreementAcceptedOn'), idDocumentSeen: form.get('idDocumentSeen') === 'on',
    } }, {
      onSuccess: agent => { setNotice(`${agent.name} is set up with code ${agent.code}.`); setAdding(false); refresh(); setOpenId(agent.id); },
      onError: reason => setError(errorText(reason, 'The agent could not be added.')),
    });
  };
  const submitMove = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(''); setNotice('');
    const element = event.currentTarget;
    const form = new FormData(element);
    const agentId = String(form.get('agentId') || '');
    move.mutate({ data: { email: String(form.get('email') || '').trim(), agentId: agentId ? Number(agentId) : null, reason: String(form.get('reason') || '').trim() } }, {
      onSuccess: () => { setNotice('The sign up link was changed and noted in the history.'); element.reset(); refresh(); },
      onError: reason => setError(errorText(reason, 'The link could not be changed.')),
    });
  };
  if (agents.isLoading) return <SkeletonList />;
  if (agents.isError || !agents.data) return <QueryError text="Agents could not load." retry={() => agents.refetch()} />;
  const data = agents.data;
  if (openId !== null) return <AgentDetail id={openId} agents={data.agents.map(agent => ({ id: agent.id, name: agent.name }))} onBack={() => { setOpenId(null); refresh(); }} />;
  return <section className="content-section admin-section">
    <div className="admin-metrics">
      <Metric label="Active agents" value={data.activeAgents} icon={<Users />} />
      <Metric label="Earning this month" value={data.activeAgentsEarningThisMonth} icon={<Coins />} />
      <Metric label="Complaints per 20 sign ups" value={data.complaintsPer20SignUps.toFixed(1)} icon={<Flag />} />
      <Metric label="Earnings to check" value={data.flaggedEarnings} icon={<Bell />} />
    </div>
    <div className="section-heading"><div><span className="eyebrow">SALES AGENTS</span><h2>Agents</h2></div><button className="button button-primary" onClick={() => setAdding(!adding)} data-testid="button-add-agent"><UserPlus size={16} /> {adding ? 'Close' : 'Add agent'}</button></div>
    {error && <div className="inline-error page-error" role="alert">{error}</div>}
    {notice && <div className="success-banner" role="status"><CheckCircle2 size={17} /> {notice}</div>}
    {adding && <form className="form-card form-stack" onSubmit={submitCreate}>
      <div className="form-section-title"><span className="step-number"><UserPlus size={17} /></span><div><h2>Add an agent</h2><p>FreightBid makes their code. Give them the email and password to sign in.</p></div></div>
      <div className="settings-grid">
        <Field label="Full name"><input name="name" required minLength={2} data-testid="input-agent-name" /></Field>
        <Field label="Area"><input name="area" required minLength={2} placeholder="e.g. Mbare, Harare" data-testid="input-agent-area" /></Field>
        <Field label="Email"><input name="email" type="email" required data-testid="input-agent-email" /></Field>
        <Field label="Password for them"><input name="password" type="text" required minLength={8} data-testid="input-agent-password" /></Field>
        <Field label="Phone"><input name="phone" type="tel" required minLength={6} data-testid="input-agent-phone" /></Field>
        <Field label="EcoCash number for payouts"><input name="payoutNumber" required minLength={6} data-testid="input-agent-payout" /></Field>
        <Field label="Agreement accepted on"><input name="agreementAcceptedOn" type="date" required defaultValue={today()} data-testid="input-agent-agreement" /></Field>
        <label className="check-field"><input name="idDocumentSeen" type="checkbox" data-testid="input-agent-id-seen" /> ID document seen</label>
      </div>
      <button className="button button-primary button-full" disabled={create.isPending} data-testid="button-save-agent">{create.isPending ? 'Adding…' : 'Add agent'}</button>
    </form>}
    {data.agents.length ? <div className="prog-list">{data.agents.map(agent => <article className="prog-card" key={agent.id} data-testid={`card-agent-${agent.id}`}>
      <div className="prog-row"><b>{agent.name}</b><span className={`status-pill ${agent.status === 'active' ? 'tone-green' : agent.status === 'suspended' ? 'tone-red' : 'tone-slate'}`}>{agent.status}</span></div>
      <small>{agent.area} · Code <span className="mono">{agent.code}</span></small>
      <small>{plural(agent.signUps, 'sign up')} · {agent.driversAtTarget} drivers at target · {agent.customersInShare} customers in fee share · {plural(agent.complaints, 'complaint')}</small>
      <div className="prog-row"><span>Ready to pay <b className="mono">{money(agent.payableCents)}</b> · Waiting <b className="mono">{money(agent.pendingCents)}</b></span><button className="button button-outline" onClick={() => setOpenId(agent.id)} data-testid={`button-open-agent-${agent.id}`}>Open</button></div>
      {agent.warnings.map(warning => <div className="inline-warning" key={warning}><Flag size={13} /> {warning}</div>)}
    </article>)}</div> : <EmptyState icon={<Users />} title="No agents yet" text="Add your first sales agent to give them a code." />}
    <form className="form-card form-stack" onSubmit={submitMove}>
      <div className="form-section-title"><span className="step-number"><Users size={17} /></span><div><h2>Change who signed someone up</h2><p>Every change is kept in the history with your reason.</p></div></div>
      <Field label="Their email"><input name="email" type="email" required /></Field>
      <Field label="Agent"><select name="agentId" defaultValue=""><option value="">No agent</option>{data.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name} ({agent.code})</option>)}</select></Field>
      <Field label="Reason"><input name="reason" required minLength={3} /></Field>
      <button className="button button-outline button-full" disabled={move.isPending}>Change link</button>
    </form>
  </section>;
}

function AgentDetail({ id, agents, onBack }: { id: number; agents: { id: number; name: string }[]; onBack: () => void }) {
  const qc = useQueryClient();
  const agent = useGetAgent(id, { query: { queryKey: getGetAgentQueryKey(id) } });
  const update = useUpdateAgent();
  const status = useChangeAgentStatus();
  const decide = useDecideAgentEarning();
  const note = useNoteAgentComplaint();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  void agents;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: getGetAgentQueryKey(id) });
    qc.invalidateQueries({ queryKey: getListAgentsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetPayoutsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() });
  };
  const ok = (text: string) => () => { setNotice(text); setError(''); refresh(); };
  const fail = (fallback: string) => (reason: unknown) => { setNotice(''); setError(errorText(reason, fallback)); };
  const askReason = (question: string) => {
    const reason = window.prompt(question)?.trim();
    return reason && reason.length >= 3 ? reason : null;
  };
  const changeStatus = (action: AgentStatusInputAction, label: string) => {
    const reason = askReason(`Reason to ${label}?`);
    if (!reason) return;
    status.mutate({ id, data: { action, reason } }, { onSuccess: ok(`Done: ${label}.`), onError: fail('That change could not be saved.') });
  };
  const decideEarning = (earningId: number, decision: 'approve' | 'cancel') => {
    const reason = askReason(decision === 'approve' ? 'Why is this earning fine to pay?' : 'Why is this earning cancelled?');
    if (!reason) return;
    decide.mutate({ id: earningId, data: { decision, reason } }, { onSuccess: ok(decision === 'approve' ? 'Earning approved.' : 'Earning cancelled and reversed.'), onError: fail('That earning could not be changed.') });
  };
  if (agent.isLoading) return <SkeletonList />;
  if (agent.isError || !agent.data) return <QueryError text="This agent could not load." retry={() => agent.refetch()} />;
  const a = agent.data;
  const saveDetails = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) || '').trim();
    const reason = text('reason');
    update.mutate({ id, data: {
      name: text('name'), phone: text('phone'), area: text('area'), payoutNumber: text('payoutNumber'),
      agreementAcceptedOn: text('agreementAcceptedOn'), idDocumentSeen: form.get('idDocumentSeen') === 'on',
      ...(reason ? { reason } : {}),
    } }, { onSuccess: ok('Agent details saved.'), onError: fail('The details could not be saved.') });
  };
  return <section className="content-section admin-section">
    <button className="button button-quiet" onClick={onBack}>Back to all agents</button>
    <div className="section-heading"><div><span className="eyebrow">AGENT · CODE {a.code}</span><h2>{a.name}</h2><p className="muted">{a.email} · {a.phone ?? 'No phone'} · {a.area}</p></div><span className={`status-pill ${a.status === 'active' ? 'tone-green' : a.status === 'suspended' ? 'tone-red' : 'tone-slate'}`}>{a.status}{a.holdPayable ? ' · payouts held' : ''}</span></div>
    {error && <div className="inline-error page-error" role="alert">{error}</div>}
    {notice && <div className="success-banner" role="status"><CheckCircle2 size={17} /> {notice}</div>}
    <div className="button-row wrap">
      {a.status === 'active' && <button className="button button-outline" onClick={() => changeStatus('suspend', 'suspend this agent')}>Suspend</button>}
      {a.status === 'suspended' && <button className="button button-outline" onClick={() => changeStatus('reactivate', 'reactivate this agent')}>Reactivate</button>}
      {a.status !== 'ended' && <button className="button button-outline danger-text" onClick={() => changeStatus('end', 'end this agent')}>End agent</button>}
      {a.holdPayable ? <button className="button button-outline" onClick={() => changeStatus('release_payable', 'release held payouts')}>Release payouts</button>
        : <button className="button button-outline" onClick={() => changeStatus('hold_payable', 'hold payouts')}>Hold payouts</button>}
    </div>
    <form className="form-card form-stack" onSubmit={saveDetails} key={`${a.id}-${a.payoutNumber}-${a.phone}`}>
      <div className="form-section-title"><span className="step-number"><ScrollText size={17} /></span><div><h2>Details</h2><p>A new payout number needs a reason.</p></div></div>
      <div className="settings-grid">
        <Field label="Full name"><input name="name" required minLength={2} defaultValue={a.name} /></Field>
        <Field label="Area"><input name="area" required minLength={2} defaultValue={a.area} /></Field>
        <Field label="Phone"><input name="phone" required minLength={6} defaultValue={a.phone ?? ''} /></Field>
        <Field label="EcoCash number for payouts"><input name="payoutNumber" required minLength={6} defaultValue={a.payoutNumber} /></Field>
        <Field label="Agreement accepted on"><input name="agreementAcceptedOn" type="date" required defaultValue={a.agreementAcceptedOn.slice(0, 10)} /></Field>
        <label className="check-field"><input name="idDocumentSeen" type="checkbox" defaultChecked={a.idDocumentSeen} /> ID document seen</label>
        <Field label="Reason for change (if any)"><input name="reason" /></Field>
      </div>
      <button className="button button-primary button-full" disabled={update.isPending}>Save details</button>
    </form>
    {a.flags.length > 0 && <div className="prog-list">{a.flags.map(flag => <div className="inline-warning" key={flag.id}><Flag size={13} /> {flag.reason} · {day(flag.createdAt)}</div>)}</div>}
    <h3 className="sub-heading">Earnings</h3>
    {a.earnings.length ? <div className="prog-list">{a.earnings.map(entry => <article className="prog-card" key={entry.id}>
      <div className="prog-row"><b>{entry.personName}</b><strong className="mono">{money(entry.amountCents)}</strong></div>
      <div className="prog-row"><small>{entry.reason} · {day(entry.createdAt)}</small><span className={`status-pill ${earningTone(entry.status)}`}>{earningLabel(entry.status)}</span></div>
      {entry.flagReason && <div className="inline-warning"><Flag size={13} /> {entry.flagReason}</div>}
      {entry.cancelReason && <small>{entry.cancelReason}</small>}
      {['pending', 'flagged', 'payable'].includes(entry.status) && <div className="button-row">
        {entry.status === 'flagged' && <button className="button button-outline" disabled={decide.isPending} onClick={() => decideEarning(entry.id, 'approve')}>Approve</button>}
        <button className="button button-outline danger-text" disabled={decide.isPending} onClick={() => decideEarning(entry.id, 'cancel')}>Cancel</button>
      </div>}
    </article>)}</div> : <p className="section-intro">No earnings yet.</p>}
    <h3 className="sub-heading">Sign ups</h3>
    {a.signups.length ? <div className="prog-list">{a.signups.map(person => <article className="prog-card" key={person.userId}>
      <div className="prog-row"><b>{person.name}</b><span className="status-pill tone-slate">{person.kind}</span></div>
      <small>{person.email} · {person.stage} · Signed up {day(person.signedUpAt)} · {person.source}</small>
    </article>)}</div> : <p className="section-intro">No sign ups yet.</p>}
    <h3 className="sub-heading">Complaints</h3>
    {a.complaints.length ? <div className="prog-list">{a.complaints.map(complaint => <article className="prog-card" key={complaint.id}>
      <div className="prog-row"><b>{complaint.reportedBy}</b><small>{day(complaint.createdAt)}</small></div>
      <p>{complaint.text}</p>
      {complaint.note ? <small>Note: {complaint.note}</small> : <button className="button button-quiet" onClick={() => { const text = window.prompt('Note on this complaint')?.trim(); if (text && text.length >= 2) note.mutate({ id: complaint.id, data: { note: text } }, { onSuccess: ok('Note saved.'), onError: fail('The note could not be saved.') }); }}>Add a note</button>}
    </article>)}</div> : <p className="section-intro">No complaints.</p>}
    <h3 className="sub-heading">History</h3>
    {a.history.length ? <div className="ledger-list">{a.history.map(entry => <div className="ledger-entry" key={entry.id}><div><b>{entry.action.replaceAll('_', ' ')}</b><small>{entry.actorName} · {prettyDate(entry.createdAt)}{entry.reason ? ` · ${entry.reason}` : ''}</small></div></div>)}</div> : <p className="section-intro">Nothing changed yet.</p>}
  </section>;
}

// ---------- Administrator: payouts ----------

export function AdminPayoutsTab() {
  const qc = useQueryClient();
  const payouts = useGetPayouts({ query: { queryKey: getGetPayoutsQueryKey(), refetchInterval: 15000 } });
  const pay = useMarkPayoutPaid();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  if (payouts.isLoading) return <SkeletonList />;
  if (payouts.isError || !payouts.data) return <QueryError text="Payouts could not load." retry={() => payouts.refetch()} />;
  const data = payouts.data;
  const markPaid = (agentId: number, name: string, cents: number) => {
    const reference = window.prompt(`EcoCash reference for paying ${name} ${money(cents)}`)?.trim();
    if (!reference || reference.length < 3) return;
    pay.mutate({ data: { agentId, reference } }, {
      onSuccess: () => { setNotice(`${name} marked as paid.`); setError(''); qc.invalidateQueries({ queryKey: getGetPayoutsQueryKey() }); qc.invalidateQueries({ queryKey: getListAgentsQueryKey() }); },
      onError: reason => { setNotice(''); setError(errorText(reason, 'The payout could not be recorded.')); },
    });
  };
  const matches = data.ledgerOwedCents === data.totalPayableCents;
  return <section className="content-section admin-section">
    <div className="section-heading"><div><span className="eyebrow">AGENT PAYOUTS · {data.month}</span><h2>Ready to pay {money(data.totalPayableCents)}</h2></div></div>
    <p className="section-intro">Pay each agent by EcoCash yourself, then mark them paid here with the reference. FreightBid does not send the money.</p>
    <div className={matches ? 'success-banner' : 'inline-warning'}>{matches ? <CheckCircle2 size={15} /> : <Flag size={13} />} Books show {money(data.ledgerOwedCents)} owed to agents and {money(data.ledgerPaidOutCents)} paid out so far.{matches ? '' : ' Some of what is owed is still waiting or held.'}</div>
    {error && <div className="inline-error page-error" role="alert">{error}</div>}
    {notice && <div className="success-banner" role="status"><CheckCircle2 size={17} /> {notice}</div>}
    {data.lines.length ? <div className="prog-list">{data.lines.map(line => <article className="prog-card" key={line.agentId}>
      <div className="prog-row"><b>{line.agentName}</b><strong className="mono">{money(line.payableCents)}</strong></div>
      <div className="prog-row"><small>EcoCash {line.payoutNumber} · {plural(line.earnings, 'earning')}</small>
        {line.held ? <span className="status-pill tone-red">Held</span> : <button className="button button-primary" disabled={pay.isPending} onClick={() => markPaid(line.agentId, line.agentName, line.payableCents)} data-testid={`button-mark-paid-${line.agentId}`}>Mark paid</button>}</div>
    </article>)}</div> : <EmptyState icon={<Coins />} title="Nothing to pay" text="Agent earnings show here once their waiting time is over." />}
    <h3 className="sub-heading">Paid before</h3>
    {data.history.length ? <div className="ledger-list">{data.history.map(entry => <div className="ledger-entry" key={entry.id}><div><b>{entry.agentName} · {money(entry.amountCents)}</b><small>{entry.payoutNumber} · Ref {entry.reference} · {prettyDate(entry.paidAt)}</small></div></div>)}</div> : <p className="section-intro">No payouts yet.</p>}
  </section>;
}

// ---------- Administrator: perks ----------

export function AdminPerksTab() {
  const qc = useQueryClient();
  const perks = useListAdminPerks({ query: { queryKey: getListAdminPerksQueryKey() } });
  const settings = useGetProgramSettings({ query: { queryKey: getGetProgramSettingsQueryKey() } });
  const create = useCreatePerk();
  const update = useUpdatePerk();
  const end = useEndPerk();
  const [editing, setEditing] = useState<AdminPerk | null | undefined>(undefined);
  const [error, setError] = useState('');
  const names = settings.data?.levelConfig.levels.map(level => level.name) ?? ['Standard', 'Trusted', 'Pro', 'Top'];
  const refresh = () => qc.invalidateQueries({ queryKey: getListAdminPerksQueryKey() });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) || '').trim();
    const levels = form.getAll('levels').map(Number);
    if (!levels.length) { setError('Tick at least one level.'); return; }
    const data = { partner: text('partner'), offer: text('offer'), levels, howToClaim: text('howToClaim'), startsOn: text('startsOn'), endsOn: text('endsOn'), ...(text('reason') ? { reason: text('reason') } : {}) };
    const done = { onSuccess: () => { setEditing(undefined); refresh(); }, onError: (reason: unknown) => setError(errorText(reason, 'The perk could not be saved.')) };
    if (editing) update.mutate({ id: editing.id, data }, done); else create.mutate({ data }, done);
  };
  if (perks.isLoading) return <SkeletonList />;
  if (perks.isError) return <QueryError text="Perks could not load." retry={() => perks.refetch()} />;
  return <section className="content-section admin-section">
    <div className="section-heading"><div><span className="eyebrow">PARTNER PERKS</span><h2>Perks</h2></div><button className="button button-primary" onClick={() => setEditing(editing === undefined ? null : undefined)} data-testid="button-add-perk"><Gift size={16} /> {editing === undefined ? 'Add perk' : 'Close'}</button></div>
    {error && <div className="inline-error page-error" role="alert">{error}</div>}
    {editing !== undefined && <form className="form-card form-stack" onSubmit={submit} key={editing?.id ?? 'new'}>
      <div className="form-section-title"><span className="step-number"><Gift size={17} /></span><div><h2>{editing ? 'Change perk' : 'Add a perk'}</h2><p>Drivers at the levels you tick can get a code to show the partner.</p></div></div>
      <Field label="Partner"><input name="partner" required minLength={2} defaultValue={editing?.partner} placeholder="e.g. a fuel station or tyre shop" data-testid="input-perk-partner" /></Field>
      <Field label="Offer"><input name="offer" required minLength={2} defaultValue={editing?.offer} placeholder="e.g. 5 cents off a litre" data-testid="input-perk-offer" /></Field>
      <Field label="How to claim"><input name="howToClaim" required minLength={2} defaultValue={editing?.howToClaim} placeholder="e.g. show your code at the till" /></Field>
      <div className="check-row"><span className="field-label">Open to</span>{names.map((name, level) => <label className="check-field" key={level}><input type="checkbox" name="levels" value={level} defaultChecked={editing ? editing.levels.includes(level) : level > 0} /> {name}</label>)}</div>
      <div className="settings-grid">
        <Field label="Starts on"><input name="startsOn" type="date" required defaultValue={editing?.startsOn.slice(0, 10) ?? today()} /></Field>
        <Field label="Ends on"><input name="endsOn" type="date" required defaultValue={editing?.endsOn.slice(0, 10)} /></Field>
      </div>
      {editing && <Field label="Reason for change"><input name="reason" /></Field>}
      <button className="button button-primary button-full" disabled={create.isPending || update.isPending} data-testid="button-save-perk">Save perk</button>
    </form>}
    {perks.data?.length ? <div className="prog-list">{perks.data.map(perk => <article className="prog-card" key={perk.id}>
      <div className="prog-row"><b>{perk.partner}</b><span className={`status-pill ${perk.ended ? 'tone-slate' : 'tone-green'}`}>{perk.ended ? 'Ended' : 'Live'}</span></div>
      <p>{perk.offer}</p>
      <small>{perk.levels.map(level => names[level] ?? `Level ${level}`).join(', ')} · {day(perk.startsOn)} to {day(perk.endsOn)} · {plural(perk.claims, 'claim')}, {perk.claimsThisMonth} this month</small>
      {!perk.ended && <div className="button-row"><button className="button button-outline" onClick={() => setEditing(perk)}>Change</button><button className="button button-outline danger-text" disabled={end.isPending} onClick={() => { if (window.confirm(`End the ${perk.partner} perk now?`)) end.mutate({ id: perk.id }, { onSuccess: refresh, onError: reason => setError(errorText(reason, 'The perk could not be ended.')) }); }}>End now</button></div>}
    </article>)}</div> : <EmptyState icon={<Gift />} title="No perks yet" text="Add a partner discount for drivers at higher levels." />}
  </section>;
}

// ---------- Administrator: levels and reward settings ----------

const LEVEL_FIELDS: { key: keyof LevelRule; label: string; money?: boolean; step: string }[] = [
  { key: 'minStars', label: 'Average stars at least', step: '0.1' },
  { key: 'minRatings', label: 'Ratings at least', step: '1' },
  { key: 'minJobs', label: 'Jobs delivered at least', step: '1' },
  { key: 'minJobValueCents', label: 'Value of jobs at least (USD)', money: true, step: '1' },
  { key: 'minReliability', label: 'Reliability at least (%)', step: '1' },
  { key: 'feePercent', label: 'Fee (%)', step: '0.1' },
];

export function AdminLevelsTab() {
  const qc = useQueryClient();
  const settings = useGetProgramSettings({ query: { queryKey: getGetProgramSettingsQueryKey() } });
  const saveSettings = useUpdateProgramSettings();
  const saveLevels = useUpdateLevelConfig();
  const preview = usePreviewLevelConfig();
  const review = useRunLevelReviewNow();
  const [config, setConfig] = useState<LevelConfig | null>(null);
  const [previewResult, setPreviewResult] = useState<LevelPreview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (settings.data && !config) setConfig(settings.data.nextLevelConfig ?? settings.data.levelConfig);
  }, [settings.data, config]);
  if (settings.isLoading || !config) return settings.isError ? <QueryError text="Level settings could not load." retry={() => settings.refetch()} /> : <SkeletonList />;
  if (!settings.data) return null;
  const s = settings.data;
  const done = (text: string) => () => { setNotice(text); setError(''); qc.invalidateQueries({ queryKey: getGetProgramSettingsQueryKey() }); qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() }); };
  const fail = (fallback: string) => (reason: unknown) => { setNotice(''); setError(errorText(reason, fallback)); };
  const submitSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    saveSettings.mutate({ data: {
      driverRewardCents: centsOrNull(form.get('driverReward')),
      driverRewardJobs: Number(form.get('driverRewardJobs') || 3),
      holdingDays: numberOrNull(form.get('holdingDays')),
      customerSharePercent: numberOrNull(form.get('customerSharePercent')),
      customerShareMonths: Number(form.get('customerShareMonths') || 3),
      firstLookLevels: form.getAll('firstLookLevels').map(Number),
      firstLookMinutes: numberOrNull(form.get('firstLookMinutes')),
      urgentPickupHours: numberOrNull(form.get('urgentPickupHours')),
    } }, { onSuccess: done('Reward settings saved. They apply from now.'), onError: fail('The reward settings could not be saved.') });
  };
  const setRule = (level: number, key: keyof LevelRule, raw: string, isMoney?: boolean) => {
    setPreviewResult(null);
    setConfig(current => current && ({
      ...current,
      levels: current.levels.map((rule, index) => index !== level ? rule : {
        ...rule,
        [key]: key === 'name' ? raw : isMoney ? centsOrNull(raw) : numberOrNull(raw),
      }),
    }));
  };
  const names = config.levels.map(level => level.name);
  return <section className="content-section admin-section">
    {error && <div className="inline-error page-error" role="alert">{error}</div>}
    {notice && <div className="success-banner" role="status"><CheckCircle2 size={17} /> {notice}</div>}
    <form className="form-card form-stack" onSubmit={submitSettings}>
      <div className="form-section-title"><span className="step-number"><Coins size={17} /></span><div><h2>Agent rewards and first look</h2><p>Leave a box empty to keep that part switched off.</p></div></div>
      <div className="settings-grid">
        <Field label="Reward per driver (USD)"><input name="driverReward" type="number" min="0" step="0.01" defaultValue={s.driverRewardCents === null ? '' : s.driverRewardCents / 100} data-testid="input-driver-reward" /></Field>
        <Field label="Jobs a driver must finish"><input name="driverRewardJobs" type="number" min="1" max="50" required defaultValue={s.driverRewardJobs} /></Field>
        <Field label="Days before an earning can be paid"><input name="holdingDays" type="number" min="0" max="365" defaultValue={blankIfNull(s.holdingDays)} data-testid="input-holding-days" /></Field>
        <Field label="Agent share of customer fees (%)"><input name="customerSharePercent" type="number" min="0" max="100" step="0.1" defaultValue={blankIfNull(s.customerSharePercent)} data-testid="input-share-percent" /></Field>
        <Field label="Months the share runs (3 to 6)"><input name="customerShareMonths" type="number" min="3" max="6" required defaultValue={s.customerShareMonths} /></Field>
        <Field label="First look (minutes)"><input name="firstLookMinutes" type="number" min="0" max="1440" defaultValue={blankIfNull(s.firstLookMinutes)} data-testid="input-first-look" /></Field>
        <Field label="No first look if pickup is within (hours)"><input name="urgentPickupHours" type="number" min="0" max="720" defaultValue={blankIfNull(s.urgentPickupHours)} /></Field>
      </div>
      <div className="check-row"><span className="field-label">First look goes to</span>{[1, 2, 3].map(level => <label className="check-field" key={level}><input type="checkbox" name="firstLookLevels" value={level} defaultChecked={s.firstLookLevels.includes(level)} /> {names[level]}</label>)}</div>
      <button className="button button-primary button-full" disabled={saveSettings.isPending} data-testid="button-save-rewards">Save reward settings</button>
    </form>
    <div className="form-card form-stack">
      <div className="form-section-title"><span className="step-number"><Award size={17} /></span><div><h2>Driver levels</h2><p>A level opens once all its figures and its fee are filled in. New figures start at the review on {day(s.nextReviewOn)}, and drivers who already bid keep the fee they bid at.</p></div></div>
      {s.nextLevelConfig && <div className="inline-warning"><Bell size={13} /> New figures are saved and start on {day(s.nextReviewOn)}.</div>}
      <div className="settings-grid">
        <Field label="Look back over"><select value={config.windowDays} onChange={event => { setPreviewResult(null); setConfig({ ...config, windowDays: Number(event.target.value) as 30 | 90 }); }}><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select></Field>
        <Field label="Lowest fee allowed (%)"><input type="number" min="0" max="100" step="0.1" value={blankIfNull(config.lowestFeePercent)} onChange={event => { setPreviewResult(null); setConfig({ ...config, lowestFeePercent: numberOrNull(event.target.value) }); }} /></Field>
      </div>
      {config.levels.map((rule, level) => <fieldset className="level-fieldset" key={level}>
        <legend>{level === 0 ? 'Starting level' : `Level ${level}`}</legend>
        <Field label="Name"><input value={rule.name} maxLength={30} onChange={event => setRule(level, 'name', event.target.value)} data-testid={`input-level-name-${level}`} /></Field>
        {level === 0 ? <p className="section-intro">Everyone starts here and pays the standard fee of {s.standardFeePercent}%, set under Pricing.</p>
          : <div className="settings-grid">{LEVEL_FIELDS.map(field => <Field key={field.key} label={field.label}><input type="number" min="0" step={field.step} value={field.money ? (rule[field.key] === null ? '' : String(Number(rule[field.key]) / 100)) : blankIfNull(rule[field.key] as number | null)} onChange={event => setRule(level, field.key, event.target.value, field.money)} data-testid={`input-level-${level}-${field.key}`} /></Field>)}</div>}
      </fieldset>)}
      {previewResult && <div className="notice-box"><Award size={18} /><p>With these figures: {previewResult.counts.map(count => `${count.drivers} ${count.name}`).join(', ')} out of {plural(previewResult.drivers, 'driver')}. FreightBid would give up about {money(previewResult.feeGivenUpPerMonthCents)} a month in fees.</p></div>}
      <div className="button-row">
        <button type="button" className="button button-outline" disabled={preview.isPending} onClick={() => preview.mutate({ data: config }, { onSuccess: result => { setPreviewResult(result); setError(''); }, onError: fail('The preview could not run.') })} data-testid="button-preview-levels">Preview</button>
        <button type="button" className="button button-primary" disabled={saveLevels.isPending} onClick={() => saveLevels.mutate({ data: config }, { onSuccess: done(`Level figures saved. They start on ${day(s.nextReviewOn)}.`), onError: fail('The level figures could not be saved.') })} data-testid="button-save-levels">Save level figures</button>
      </div>
      {(s.testMode || DEMO_MODE) && <div className="test-box"><small>TEST MODE ONLY</small><p>Run this month's level check now, so you can try new figures without waiting for the 1st.</p><button type="button" className="button button-outline" disabled={review.isPending} onClick={() => review.mutate(undefined, { onSuccess: result => done(`Level check run: ${result.changed} of ${plural(result.drivers, 'driver')} changed level.`)(), onError: fail('The level check could not run.') })} data-testid="button-run-review">Run level check now</button></div>}
    </div>
  </section>;
}
