import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Route, Switch, Link, Redirect, useLocation, useParams, Router as WouterRouter } from 'wouter';
import {
  Activity, ArrowDownLeft, ArrowLeft, ArrowRight, BadgeCheck, Banknote, BriefcaseBusiness,
  Check, CheckCircle2, ChevronRight, CircleHelp, Compass, CreditCard, FileCheck2,
  Fuel, Gauge, Gavel, House, LockKeyhole, LogOut, MapPin, Moon, Package, Plus, ShieldCheck,
  Sun, Truck, Users, WalletCards, X, Award, Coins, Gift, ScrollText, UserPlus, Percent,
} from 'lucide-react';
import {
  useGetCurrentUser, getGetCurrentUserQueryKey, useRegisterAccount, useLoginAccount,
  useLogoutAccount, useGetDashboard, getGetDashboardQueryKey, useListLoads,
  getListLoadsQueryKey, useCreateLoad, useQuoteLoad, useGetLoad, getGetLoadQueryKey,
  useListLoadBids, getListLoadBidsQueryKey, useCreateBid, useAcceptBid,
  useListJobs, getListJobsQueryKey, useActOnJob, useRateJob, useGetWallet,
  getGetWalletQueryKey, useCreateTopUp, useGetAdminSummary, getGetAdminSummaryQueryKey,
  useListOperators, getListOperatorsQueryKey, useDecideOperator,
  useGetPlatformSettings, getGetPlatformSettingsQueryKey, useUpdatePlatformSettings,
  useGetOperatorProfile, getGetOperatorProfileQueryKey, useUpdateOperatorProfile,
  useListDisputes, getListDisputesQueryKey, useResolveDispute,
  useRequestUploadUrl, useCompleteUpload, useCheckAgentCode, getCheckAgentCodeQueryKey,
} from '@workspace/api-client-react';
import type { DisputeResolutionInputDecision, Job, Load, OperatorProfileInputTruckClass, PlatformSettings, User } from '@workspace/api-client-react';
import RouteMapPicker, { type RoutePoint } from '@/components/RouteMapPicker';
import { Form } from '@/components/ui/form';
import NotFound from '@/pages/not-found';
import {
  LevelBadge, BidTrust, BadgeExplainer, NoticesBanner, BidFeeEstimate, FeesLevelsPage, PerksPage, MyAgentSection,
  AgentHomePage, AgentSignupsPage, AgentEarningsPage, AgentRulesPage, AdminAgentsTab, AdminPayoutsTab, AdminPerksTab, AdminLevelsTab,
} from '@/program';
import { money, prettyDate, greetingName, DEMO_MODE, plural, Metric, Field, PageLoading, SkeletonList, QueryError, EmptyState, statusTone } from '@/shared';
import Welcome, { TruckArt } from '@/components/Welcome';
import './index.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 1500 } } });
const storagePhotoUrl = (objectPath: string) => `/api/storage${objectPath}`;

type UploadState = { id: string; name: string; label: string; objectPath?: string; error?: string };
type OperatorTruckFormValues = {
  truckClass: OperatorProfileInputTruckClass;
  payloadTonnes: number | undefined;
  truckDescription: string;
  plate: string;
  documents: string;
};

async function resizeImage(file: File): Promise<Blob> {
  let source: CanvasImageSource;
  let sourceWidth: number;
  let sourceHeight: number;
  let releaseSource: () => void = () => {};
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    source = bitmap;
    sourceWidth = bitmap.width;
    sourceHeight = bitmap.height;
    releaseSource = () => bitmap.close();
  } else {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      URL.revokeObjectURL(url);
      throw new Error('This image could not be opened in your browser.');
    }
    source = image;
    sourceWidth = image.naturalWidth;
    sourceHeight = image.naturalHeight;
    releaseSource = () => URL.revokeObjectURL(url);
  }
  const ratio = Math.min(1, 1280 / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * ratio));
  const height = Math.max(1, Math.round(sourceHeight * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    releaseSource();
    throw new Error('This image could not be resized in your browser.');
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  releaseSource();
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image resizing failed. Please try another photo.')), 'image/jpeg', 0.84);
  });
}

function readBrowserLocation(): Promise<{ latitude?: number; longitude?: number }> {
  if (!navigator.geolocation) return Promise.resolve({});
  return new Promise(resolve => {
    navigator.geolocation.getCurrentPosition(
      position => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
      () => resolve({}),
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: 5_000 },
    );
  });
}

function App() {
  useEffect(() => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
        <Router />
      </WouterRouter>
    </QueryClientProvider>
  );
}

function Router() {
  const current = useGetCurrentUser({ query: { queryKey: getGetCurrentUserQueryKey(), retry: false } });
  const user = current.data?.user;
  const logout = useLogoutAccount();
  const [location, setLocation] = useLocation();
  const [logoutError, setLogoutError] = useState('');
  const [dark, setDark] = useState(() => localStorage.getItem('freightbid-theme') === 'dark');
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('freightbid-theme', dark ? 'dark' : 'light');
  }, [dark]);
  const doLogout = () => {
    setLogoutError('');
    logout.mutate(undefined, {
      onSuccess: () => {
        queryClient.clear();
        setLocation('/');
      },
      onError: () => setLogoutError('Could not sign out. Please try again.'),
    });
  };
  if (current.isLoading) return <LoadingScreen />;
  if (!user) return <Welcome><AuthPage /></Welcome>;
  if (user.role === 'agent') return (
    <AppFrame user={user} location={location} dark={dark} onTheme={() => setDark(!dark)} onLogout={doLogout} logoutPending={logout.isPending} logoutError={logoutError}>
      <Switch>
        <Route path="/" component={() => <AgentHomePage user={user} />} />
        <Route path="/signups" component={AgentSignupsPage} />
        <Route path="/earnings" component={AgentEarningsPage} />
        <Route path="/rules" component={AgentRulesPage} />
        <Route path="/profile" component={AgentRulesPage} />
        <Route path="/join/:code" component={() => <Redirect to="/" />} />
        <Route component={NotFound} />
      </Switch>
    </AppFrame>
  );
  return (
    <AppFrame user={user} location={location} dark={dark} onTheme={() => setDark(!dark)} onLogout={doLogout} logoutPending={logout.isPending} logoutError={logoutError}>
      <Switch>
        <Route path="/" component={() => user.role === 'admin' ? <AdminPage /> : <HomePage user={user} />} />
        <Route path="/loads/new" component={() => <NewLoadPage />} />
        <Route path="/loads/:id" component={() => <LoadDetailsPage user={user} />} />
        <Route path="/admin/loads" component={AdminLoadsPage} />
        <Route path="/jobs" component={() => <JobsPage user={user} />} />
        <Route path="/wallet" component={() => <WalletPage user={user} />} />
        <Route path="/fees" component={FeesLevelsPage} />
        <Route path="/perks" component={PerksPage} />
        <Route path="/join/:code" component={() => <Redirect to="/" />} />
        <Route path="/profile" component={() => <ProfilePage user={user} />} />
        <Route path="/admin" component={AdminPage} />
        <Route component={NotFound} />
      </Switch>
    </AppFrame>
  );
}

function AppFrame({ user, location, dark, onTheme, onLogout, logoutPending, logoutError, children }: {
  user: User; location: string; dark: boolean; onTheme: () => void; onLogout: () => void; logoutPending: boolean; logoutError: string; children: ReactNode;
}) {
  const isAdmin = user.role === 'admin';
  const items = user.role === 'agent'
    ? [{ href: '/', label: 'Home', icon: House }, { href: '/signups', label: 'Sign ups', icon: UserPlus }, { href: '/earnings', label: 'Earnings', icon: Coins }, { href: '/rules', label: 'Rules', icon: ScrollText }]
    : isAdmin
    ? [{ href: '/admin', label: 'Overview', icon: Gauge }, { href: '/admin/loads', label: 'Loads', icon: Package }, { href: '/profile', label: 'Account', icon: Users }]
    : user.role === 'shipper'
      ? [{ href: '/', label: 'Home', icon: House }, { href: '/loads/new', label: 'Post load', icon: Plus }, { href: '/jobs', label: 'Jobs', icon: BriefcaseBusiness }, { href: '/wallet', label: 'Wallet', icon: WalletCards }, { href: '/profile', label: 'Profile', icon: Users }]
      : [{ href: '/', label: 'Find loads', icon: Compass }, { href: '/jobs', label: 'Jobs', icon: BriefcaseBusiness }, { href: '/perks', label: 'Perks', icon: Gift }, { href: '/wallet', label: 'Wallet', icon: WalletCards }, { href: '/profile', label: 'Profile', icon: Users }];
  return (
    <div className="app-shell">
      <header className="topbar">
        <Link href="/" className="brand" data-testid="link-brand">
          <span className="brand-mark"><Truck size={20} strokeWidth={2.4} /></span>
          <span>Freight<span className="brand-accent">Bid</span></span>
        </Link>
        <div className="topbar-right">
          <span className="region-tag"><span className="live-dot" /> ZW MARKETPLACE</span>
          <button className="icon-button theme-toggle" onClick={onTheme} aria-label="Switch theme" data-testid="button-theme">
            {dark ? <Sun size={19} /> : <Moon size={19} />}
          </button>
          <button className="button button-outline logout-button" onClick={onLogout} aria-label="Sign out" disabled={logoutPending} data-testid="button-logout"><LogOut size={16} />{logoutPending ? 'Signing out…' : 'Sign out'}</button>
          <Link href="/profile" className="user-chip" data-testid="link-profile">
            <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span><span>{greetingName(user.name)}</span>
          </Link>
        </div>
      </header>
      <main className="main-content">{logoutError && <div className="inline-error page-error" role="alert">{logoutError}</div>}{user.role === 'operator' && <NoticesBanner />}{children}</main>
      <nav className="bottom-nav" aria-label="Main navigation">
        {items.map(({ href, label, icon: Icon }) => (
          <Link href={href} key={href} className={`nav-item ${location === href || (href === '/' && location.startsWith('/loads/') && location !== '/loads/new') ? 'active' : ''}`} data-testid={`link-nav-${label.toLowerCase().replace(' ', '-')}`}>
            <Icon size={20} strokeWidth={location === href ? 2.6 : 1.8} /><span>{label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

function LoadingScreen() {
  return <div className="loading-screen"><span className="brand-mark"><Truck size={22} /></span><div className="skeleton-line" /><p>Getting FreightBid ready</p></div>;
}

function AuthPage() {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const [location] = useLocation();
  const joinCode = /^\/join\/([A-Za-z0-9]{4,12})/.exec(location)?.[1]?.toUpperCase() ?? '';
  const [mode, setMode] = useState<'login' | 'register'>(joinCode ? 'register' : 'login');
  const [role, setRole] = useState<'shipper' | 'operator'>('shipper');
  const [agentCode, setAgentCode] = useState(joinCode);
  const cleanCode = agentCode.trim().toUpperCase();
  const codeCheck = useCheckAgentCode(cleanCode, { query: { queryKey: getCheckAgentCodeQueryKey(cleanCode), enabled: cleanCode.length >= 7, retry: false } });
  const [error, setError] = useState('');
  const login = useLoginAccount();
  const register = useRegisterAccount();
  const busy = login.isPending || register.isPending;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    const done = (response: { user: User }) => {
      qc.setQueryData(getGetCurrentUserQueryKey(), { user: response.user });
      setLocation(response.user.role === 'admin' ? '/admin' : '/');
    };
    const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : 'We could not sign you in. Try again.');
    if (mode === 'login') login.mutate({ data: { email, password } }, { onSuccess: done, onError: fail });
    else register.mutate({ data: { name: String(form.get('name')), email, password, role, phone: String(form.get('phone') || '') || undefined, agentCode: cleanCode || undefined, area: String(form.get('area') || '').trim() || undefined } }, { onSuccess: done, onError: fail });
  };
  return (
    <div className="auth-page">
      <section className="auth-story">
        <Link className="brand brand-light" href="/"><span className="brand-mark"><Truck size={20} /></span><span>Freight<span className="brand-accent">Bid</span></span></Link>
        <div className="story-copy"><span className="eyebrow">ZIMBABWE MOVES HERE</span><h1>Good freight.<br /><em>Better journeys.</em></h1><p>A trusted meeting point for the people who move Zimbabwe forward.</p></div>
        <div className="route-graphic" aria-hidden="true"><div className="route-line" /><span className="route-point start"><MapPin size={16} /></span><span className="route-point end"><MapPin size={16} /></span><span className="route-label one">HARARE</span><span className="route-label two">BULAWAYO</span><Truck className="route-truck" size={32} /></div>
        <div className="trust-note"><ShieldCheck size={19} /><span>Verified operators. Clear prices. Every mile accounted for.</span></div>
      </section>
      <section className="auth-panel">
        <div className="auth-card">
          <span className="eyebrow">YOUR NEXT MOVE STARTS HERE</span>
          <h2>{mode === 'login' ? 'Welcome back.' : 'Join the network.'}</h2>
          <p className="muted">{mode === 'login' ? 'Sign in to keep your freight moving.' : 'Create an account to get moving.'}</p>
          <div className="auth-tabs"><button className={mode === 'login' ? 'selected' : ''} onClick={() => { setMode('login'); setError(''); }} data-testid="button-signin-tab">Sign in</button><button className={mode === 'register' ? 'selected' : ''} onClick={() => { setMode('register'); setError(''); }} data-testid="button-register-tab">Create account</button></div>
          <form onSubmit={submit} className="form-stack">
            {mode === 'register' && <Field label="Full name"><input name="name" required minLength={2} placeholder="Your name" data-testid="input-name" /></Field>}
            {mode === 'register' && <Field label="Phone number"><input name="phone" type="tel" autoComplete="tel" placeholder="+263 77 000 0000" data-testid="input-phone" /></Field>}
            <Field label="Email address"><input name="email" type="email" autoComplete="email" required placeholder="you@example.com" data-testid="input-email" /></Field>
            <Field label="Password"><input name="password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required minLength={mode === 'register' ? 8 : 1} placeholder="At least 8 characters" data-testid="input-password" /></Field>
            {mode === 'register' && <div className="role-picker"><span className="field-label">I am joining as</span><div><button type="button" className={role === 'shipper' ? 'selected' : ''} onClick={() => setRole('shipper')} data-testid="button-role-shipper"><Package size={17} /> Shipper</button><button type="button" className={role === 'operator' ? 'selected' : ''} onClick={() => setRole('operator')} data-testid="button-role-operator"><Truck size={17} /> Truck operator</button></div></div>}
            {mode === 'register' && <Field label="Your area (optional)"><input name="area" placeholder="e.g. Chitungwiza" data-testid="input-area" /></Field>}
            {mode === 'register' && <Field label="Agent code (optional)"><input name="agentCode" value={agentCode} onChange={event => setAgentCode(event.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12))} placeholder="If an agent helped you join" autoCapitalize="characters" data-testid="input-agent-code" />{cleanCode.length >= 7 && codeCheck.data && <small className="field-hint">{codeCheck.data.active ? `Signing up with ${codeCheck.data.agentName}.` : 'This code is not active. You can carry on without it.'}</small>}</Field>}
            {error && <div className="inline-error" role="alert">{error}</div>}
            <button className="button button-primary button-full" disabled={busy} data-testid="button-auth-submit">{busy ? <span className="button-loading" /> : mode === 'login' ? 'Sign in' : 'Create account'}<ArrowRight size={17} /></button>
          </form>
          {mode === 'login' && DEMO_MODE && <details className="demo-credentials" open><summary>DEMO ONLY · test accounts</summary><div className="demo-account-list"><span>Admin</span><code>admin@demo.test</code><span>Shipper</span><code>shipper@demo.test</code><span>Operators</span><code>op1@demo.test · op2@demo.test · op3@demo.test</code></div><small>Shared password: <code>Demo1234!</code></small></details>}
          <div className="auth-assurance"><LockKeyhole size={15} /> Your account is protected with secure sign-in</div>
        </div>
      </section>
    </div>
  );
}

function HomePage({ user }: { user: User }) {
  const dashboard = useGetDashboard({ query: { queryKey: getGetDashboardQueryKey(), refetchInterval: 5000 } });
  const loads = useListLoads({ query: { queryKey: getListLoadsQueryKey(), refetchInterval: 5000, enabled: user.role === 'operator' } });
  if (dashboard.isLoading || (user.role === 'operator' && loads.isLoading)) return <PageLoading />;
  if (dashboard.isError) return <QueryError text="Your dashboard could not load." retry={() => dashboard.refetch()} />;
  const data = dashboard.data;
  const availableLoads = loads.data || [];
  return (
    <div className="page">
      <div className="page-heading">
        <div><span className="eyebrow">{user.role === 'operator' ? 'OPERATOR BOARD' : 'SHIPPER DESK'} / ZIMBABWE</span><h1>Good day, {greetingName(user.name)}.</h1><p>{user.role === 'operator' ? 'Find a load that fits your truck and your route.' : 'Your freight, moving with confidence.'}</p></div>
        {user.role === 'shipper' && <Link href="/loads/new" className="button button-primary" data-testid="button-post-load"><Plus size={18} /> Post a load</Link>}
      </div>
      <section className="hero-strip"><TruckArt className="hero-truck" />
        <div className="hero-top"><span className="live-badge"><span className="live-dot" /> LIVE NETWORK</span><span className="hero-route">MUTARE <ArrowRight size={14} /> HARARE <ArrowRight size={14} /> BULAWAYO</span></div>
        <h2>{user.role === 'operator' ? 'Your next load is out there.' : 'The road ahead, made clearer.'}</h2>
        <p>{user.role === 'operator' ? 'Browse real loads. Make a fair offer. Get moving.' : 'Compare operator bids and know what your journey will cost.'}</p>
        <div className="hero-bottom"><span><ShieldCheck size={16} /> Verified network</span><span><Activity size={16} /> Updated every 5 sec</span></div>
      </section>
      <section className="metric-grid">
        <Metric label={user.role === 'operator' ? 'Loads to bid on' : 'Open loads'} value={user.role === 'operator' ? availableLoads.length : data?.openLoads ?? 0} icon={<Package />} />
        <Metric label="Active jobs" value={data?.activeJobs ?? 0} icon={<Truck />} />
        <Metric label="Completed" value={data?.completedJobs ?? 0} icon={<CheckCircle2 />} />
        <Metric label={user.role === 'operator' ? 'Reliability' : 'Pending bids'} value={user.role === 'operator' ? `${data?.reliabilityScore ?? user.reliabilityScore}%` : data?.pendingBids ?? 0} icon={user.role === 'operator' ? <BadgeCheck /> : <Activity />} />
      </section>
      {user.role === 'shipper' ? (
        <section className="content-section">
          <div className="section-heading"><div><span className="eyebrow">YOUR FREIGHT</span><h2>Recent loads</h2></div><Link href="/jobs" className="text-link">View jobs <ArrowRight size={15} /></Link></div>
          {data?.recentLoads?.length ? <div className="load-list">{data.recentLoads.map(load => <LoadCard key={load.id} load={load} />)}</div> : <EmptyState icon={<Package />} title="No loads posted yet" text="Create your first load and invite operators to bid." action={<Link className="button button-primary" href="/loads/new"><Plus size={16} /> Post a load</Link>} />}
        </section>
      ) : (
        <section className="content-section">
          <div className="section-heading"><div><span className="eyebrow">OPEN MARKET</span><h2>Loads near your routes</h2></div><span className="refresh-note"><span className="live-dot" /> Live updates</span></div>
          {loads.isError ? <QueryError text="Could not refresh available loads." retry={() => loads.refetch()} /> : availableLoads.length ? <div className="load-list">{availableLoads.map(load => <LoadCard key={load.id} load={load} />)}</div> : <EmptyState icon={<Compass />} title="Quiet roads, for now" text="New loads will show here as shippers post them." />}
        </section>
      )}
    </div>
  );
}

function LoadCard({ load }: { load: Load }) {
  return <Link href={`/loads/${load.id}`} className="load-card" data-testid={`card-load-${load.id}`}>
    <div className="load-card-head"><div className="load-card-price"><strong>{money(load.offerCents)}</strong><small>{load.distanceKm} km · {load.weightTonnes} t</small></div><span className={`status-pill ${statusTone(load.status)}`}>{load.status.replaceAll('_', ' ')}</span><span className="route-distance">{load.distanceKm} km</span></div>
    <div className="route-points"><div className="route-stop"><span className="stop-dot pickup" /><div><small>PICKUP</small><b>{load.pickup}</b></div></div><div className="route-dash" /><div className="route-stop"><span className="stop-dot dropoff" /><div><small>DELIVERY</small><b>{load.dropoff}</b></div></div></div>
    <div className="load-card-foot"><span>{load.category} <i /> {load.weightTonnes} t</span><span className="mono load-price">{money(load.offerCents)}</span><span className="bid-count">{plural(load.bidCount, 'bid')} <ChevronRight size={15} /></span></div>
  </Link>;
}

function NewLoadPage() {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const create = useCreateLoad();
  const quote = useQuoteLoad();
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [loadPhotos, setLoadPhotos] = useState<string[]>([]);
  const [uploadingLoadPhotos, setUploadingLoadPhotos] = useState(false);
  const [journey, setJourney] = useState<Record<string, string>>({});
  const [pickup, setPickup] = useState<RoutePoint>(() => ({
    name: journey.pickup || 'Harare, Zimbabwe',
    lat: Number(journey.pickupLat) || -17.8252,
    lng: Number(journey.pickupLng) || 31.0335,
  }));
  const [dropoff, setDropoff] = useState<RoutePoint>(() => ({
    name: journey.dropoff || 'Bulawayo, Zimbabwe',
    lat: Number(journey.dropoffLat) || -20.1594,
    lng: Number(journey.dropoffLng) || 28.5833,
  }));
  const [quoteData, setQuoteData] = useState<{ requiredClass: string; distanceKm: number; minimumCents: number; fuelLitres: number; fuelCostCents: number } | null>(null);
  const continueToOffer = (form: HTMLFormElement | null) => {
    if (!form || !form.reportValidity()) return;
    setError('');
    const values: Record<string, string> = {};
    new FormData(form).forEach((value, key) => {
      if (typeof value === 'string') values[key] = value;
    });
    const numeric = (name: string, fallback = 0) => Number(values[name]) || fallback;
    quote.mutate({ data: {
      pickupLat: numeric('pickupLat'), pickupLng: numeric('pickupLng'),
      dropoffLat: numeric('dropoffLat'), dropoffLng: numeric('dropoffLng'),
      weightTonnes: numeric('weightTonnes'),
    } }, {
      onSuccess: result => {
        setJourney(values);
        setQuoteData(result);
        setStep(2);
      },
      onError: reason => setError(reason instanceof Error ? reason.message : 'We could not calculate a minimum offer. Check the route and weight.'),
    });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const numeric = (name: string, fallback = 0) => Number(journey[name]) || fallback;
    create.mutate({ data: {
      pickup: journey.pickup || '', pickupLat: numeric('pickupLat'), pickupLng: numeric('pickupLng'),
      dropoff: journey.dropoff || '', dropoffLat: numeric('dropoffLat'), dropoffLng: numeric('dropoffLng'),
      pickupAt: new Date(String(form.get('pickupAt'))).toISOString(), category: journey.category || '',
      weightTonnes: numeric('weightTonnes'), itemCount: numeric('itemCount', 1), loadingHelp: journey.loadingHelp === 'on',
      photos: loadPhotos, offerCents: Math.round((Number(form.get('offer')) || 0) * 100),
    } }, {
      onSuccess: load => {
        qc.invalidateQueries({ queryKey: getListLoadsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        setLocation(`/loads/${load.id}`);
      },
      onError: reason => setError(reason instanceof Error ? reason.message : 'Could not post this load. Please review the details.'),
    });
  };
  return <div className="page narrow-page">
    <Link href="/" className="back-link"><ArrowLeft size={16} /> Back to home</Link>
    <div className="page-heading compact"><div><span className="eyebrow">SHIPPER / NEW LOAD</span><h1>Post freight.</h1><p>Share the essentials. Let operators bring the right offer.</p></div></div>
    <div className="stepper" aria-label={`Step ${step} of 2`}><div className={`step ${step >= 1 ? 'current' : ''}`}><span>1</span><div><b>Journey</b><small>Route & cargo</small></div></div><div className={`step-line ${step === 2 ? 'complete' : ''}`} /><div className={`step ${step >= 2 ? 'current' : ''}`}><span>2</span><div><b>Offer</b><small>Timing & price</small></div></div></div>
    <form className="form-card form-stack" onSubmit={submit}>
      {step === 1 ? <>
        <div className="form-section-title"><span className="step-number">01</span><div><h2>Where is it going?</h2><p>Choose the collection and delivery points.</p></div></div>
        <Field label="Pickup location"><input name="pickup" required value={pickup.name} onChange={event => setPickup({ ...pickup, name: event.target.value })} placeholder="Search or select on map" data-testid="input-pickup" /></Field>
        <input type="hidden" name="pickupLat" value={pickup.lat} /><input type="hidden" name="pickupLng" value={pickup.lng} />
        <Field label="Drop-off location"><input name="dropoff" required value={dropoff.name} onChange={event => setDropoff({ ...dropoff, name: event.target.value })} placeholder="Search or select on map" data-testid="input-dropoff" /></Field>
        <input type="hidden" name="dropoffLat" value={dropoff.lat} /><input type="hidden" name="dropoffLng" value={dropoff.lng} />
        <RouteMapPicker pickup={pickup} dropoff={dropoff} onPickupChange={setPickup} onDropoffChange={setDropoff} />
        <div className="form-section-title spaced"><span className="step-number">02</span><div><h2>What are we moving?</h2><p>Accurate details help operators quote confidently.</p></div></div>
        <Field label="Freight category"><select name="category" required defaultValue={journey.category || ''}><option value="" disabled>Select a category</option><option>Building materials</option><option>Furniture</option><option>Agricultural produce</option><option>Livestock</option><option>Machinery</option><option>Vehicle</option><option>Perishables</option><option>General goods</option></select></Field>
        <div className="field-row"><Field label="Weight (tonnes)"><input name="weightTonnes" type="number" min="0.1" step="0.1" required defaultValue={journey.weightTonnes} placeholder="e.g. 12.5" data-testid="input-weight" /></Field><Field label="Number of items"><input name="itemCount" type="number" min="1" required defaultValue={journey.itemCount || '1'} data-testid="input-count" /></Field></div>
        <label className="check-row"><input type="checkbox" name="loadingHelp" defaultChecked={journey.loadingHelp === 'on'} /><span><b>Loading help needed</b><small>Let operators know if assistance is required.</small></span></label>
        <PhotoUploadField label="Freight photos" value={loadPhotos} onChange={setLoadPhotos} onBusyChange={setUploadingLoadPhotos} maxFiles={4} testId="input-load-photos" />
        {error && <div className="inline-error" role="alert">{error}</div>}
        <button type="button" className="button button-primary button-full" disabled={uploadingLoadPhotos || quote.isPending} onClick={event => continueToOffer(event.currentTarget.form)} data-testid="button-journey-next">{quote.isPending ? 'Calculating minimum…' : uploadingLoadPhotos ? 'Finishing photo uploads…' : 'Continue to offer'} <ArrowRight size={17} /></button>
      </> : <>
        <div className="form-section-title"><span className="step-number">03</span><div><h2>Set your terms.</h2><p>Share your ready time and starting offer.</p></div></div>
        <Field label="Ready for collection"><input name="pickupAt" type="datetime-local" required data-testid="input-pickup-at" /></Field>
        {quoteData && <div className="quote-breakdown"><div><span>Minimum for {quoteData.requiredClass}</span><strong className="mono">{money(quoteData.minimumCents)}</strong></div><small>{quoteData.distanceKm} km · {quoteData.fuelLitres} L fuel · {money(quoteData.fuelCostCents)} fuel cost</small></div>}
        <Field label="Your offer (USD)"><div className="money-input"><span>$</span><input name="offer" type="number" min={quoteData ? (quoteData.minimumCents / 100).toFixed(2) : '0'} step="0.01" required defaultValue={quoteData ? (quoteData.minimumCents / 100).toFixed(2) : ''} placeholder="0.00" data-testid="input-offer" /></div></Field>
        <div className="notice-box"><ShieldCheck size={19} /><p>Your offer is visible to verified operators. You can compare bids before choosing a carrier.</p></div>
        {error && <div className="inline-error" role="alert">{error}</div>}
        <div className="button-row"><button type="button" className="button button-outline" onClick={() => setStep(1)}><ArrowLeft size={16} /> Back</button><button type="submit" disabled={create.isPending} className="button button-primary button-grow" data-testid="button-submit-load">{create.isPending ? 'Posting…' : 'Post load'} <ArrowRight size={17} /></button></div>
      </>}
    </form>
  </div>;
}

function LoadDetailsPage({ user }: { user: User }) {
  const params = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const id = Number(params.id);
  const qc = useQueryClient();
  const loadQuery = useGetLoad(id, { query: { queryKey: getGetLoadQueryKey(id), enabled: Number.isFinite(id), refetchInterval: 5000 } });
  const bidsQuery = useListLoadBids(id, { query: { queryKey: getListLoadBidsQueryKey(id), enabled: Number.isFinite(id), refetchInterval: 5000 } });
  const operatorProfile = useGetOperatorProfile({ query: { queryKey: getGetOperatorProfileQueryKey(), enabled: user.role === 'operator' } });
  const createBid = useCreateBid();
  const acceptBid = useAcceptBid();
  const [bidError, setBidError] = useState('');
  const [accepted, setAccepted] = useState('');
  const [selectedBidTruckId, setSelectedBidTruckId] = useState('');
  const [offerCents, setOfferCents] = useState<number | null>(null);
  if (loadQuery.isLoading) return <PageLoading />;
  if (loadQuery.isError || !loadQuery.data) return <QueryError text="This load could not be found." retry={() => loadQuery.refetch()} />;
  const load = loadQuery.data;
  const compatibleTrucks = (operatorProfile.data?.trucks ?? []).filter(
    truck => truck.payloadTonnes !== null && truck.payloadTonnes >= load.weightTonnes,
  );
  const selectedTruck = compatibleTrucks.find(truck => String(truck.id) === selectedBidTruckId) ?? compatibleTrucks[0];
  const bidMinimumCents = load.operatorTruckQuotes?.find(quote => quote.truckId === selectedTruck?.id)?.minimumCents ?? load.minimumCents;
  const isOwner = load.shipperId === user.id;
  const submitBid = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBidError('');
    const form = new FormData(event.currentTarget);
    createBid.mutate({ id, data: {
      truckId: Number(form.get('truckId')),
      priceCents: Math.round(Number(form.get('price')) * 100),
      etaHours: Number(form.get('eta')),
    } }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListLoadBidsQueryKey(id) });
        qc.invalidateQueries({ queryKey: getGetLoadQueryKey(id) });
      },
      onError: reason => setBidError(reason instanceof Error ? reason.message : 'Could not submit your offer.'),
    });
  };
  const chooseBid = (bidId: number) => acceptBid.mutate({ id, data: { bidId } }, {
    onSuccess: job => {
      setAccepted('Carrier confirmed. Your job is now active.');
      qc.invalidateQueries({ queryKey: getListJobsQueryKey() });
      setTimeout(() => setLocation('/jobs'), 700);
      void job;
    },
    onError: reason => setBidError(reason instanceof Error ? reason.message : 'This operator could not be booked. Please try again.'),
  });
  return <div className="page narrow-page">
    <Link href="/" className="back-link"><ArrowLeft size={16} /> Back to marketplace</Link>
    <div className="page-heading compact"><div><span className="eyebrow">LOAD / #{load.id}</span><h1>{load.pickup} <ArrowRight className="heading-arrow" size={26} /> {load.dropoff}</h1><p>Posted by {load.shipperName} · {prettyDate(load.createdAt)}</p></div></div>
    <section className="load-overview card-surface">
      <div className="load-price-hero"><div><small>SHIPPER OFFER</small><strong className="mono">{money(load.offerCents)}</strong><span>{load.distanceKm} km · {load.category}</span></div><span className={`status-pill ${statusTone(load.status)}`}>{load.status.replaceAll('_', ' ')}</span></div>
      <div className="route-timeline"><TimelineStop type="pickup" label="COLLECTION" value={load.pickup} sub={prettyDate(load.pickupAt)} /><div className="timeline-connector"><span>{load.distanceKm} km</span></div><TimelineStop type="dropoff" label="DELIVERY" value={load.dropoff} sub={load.requiredClass ? `Truck class ${load.requiredClass}` : 'Destination'} /></div>
      <div className="overview-facts"><span><Package size={16} /> {load.category}</span><span><Truck size={16} /> {load.weightTonnes} tonnes</span><span><Banknote size={16} /> Offer {money(load.offerCents)}</span><span><Activity size={16} /> {plural(load.bidCount, 'bid')}</span></div>
      {load.photos?.length > 0 && <div className="stored-photo-grid">{load.photos.map((path, index) => <img key={`${path}-${index}`} src={storagePhotoUrl(path)} alt={`Freight photo ${index + 1}`} loading="lazy" />)}</div>}
    </section>
    <div className="section-heading bids-heading"><div><span className="eyebrow">OPEN COMPETITION</span><h2>{isOwner || user.role === 'admin' ? 'Operator offers' : 'Your offer'}</h2></div><span className="refresh-note"><span className="live-dot" /> Live</span></div>
    {(isOwner || user.role === 'admin') && bidsQuery.data?.some(bid => bid.levelName) && <BadgeExplainer />}
    {accepted && <div className="success-banner"><CheckCircle2 size={18} /> {accepted} <Link href="/jobs">View job</Link></div>}
    {bidError && <div className="inline-error page-error" role="alert">{bidError}</div>}
    {bidsQuery.isLoading ? <SkeletonList /> : bidsQuery.isError ? <QueryError text="Bids could not be refreshed." retry={() => bidsQuery.refetch()} /> : bidsQuery.data?.length ? <div className="bid-list">{bidsQuery.data.map(bid => <article className="bid-card" key={bid.id} data-testid={`card-bid-${bid.id}`}><div className="bid-card-main">{bid.truckPhoto ? <img className="bid-truck-photo" src={storagePhotoUrl(bid.truckPhoto)} alt={`${bid.operatorName}'s truck`} loading="lazy" /> : <span className="avatar avatar-truck">{bid.operatorName.slice(0, 1)}</span>}<div className="bid-name"><b>{bid.operatorName}</b><span>{bid.truckClass} · {bid.truckPayloadTonnes ?? '—'} t payload · {bid.truckDescription}</span><small><BadgeCheck size={13} /> {bid.reliabilityScore}% reliability · {bid.completedJobs} completed</small><BidTrust bid={bid} />{bid.feeCents !== null && bid.feeCents !== undefined && <small>FreightBid fee {money(bid.feeCents)} ({bid.feePercent}%)</small>}</div><div className="bid-price"><strong className="mono">{money(bid.priceCents)}</strong><span>ETA {bid.etaHours}h</span><span className={`status-pill ${statusTone(bid.status)}`}>{bid.status.replaceAll('_', ' ')}</span></div></div>{isOwner && load.status === 'bidding' && bid.status === 'open' && <button className="button button-primary button-full bid-accept" disabled={acceptBid.isPending} onClick={() => chooseBid(bid.id)} data-testid={`button-accept-bid-${bid.id}`}><Check size={16} /> Accept operator</button>}</article>)}</div> : <EmptyState icon={<BriefcaseBusiness />} title="No bids yet" text="Operators are reviewing this route. New offers appear here as they arrive." />}
    {!isOwner && user.role === 'operator' && load.status === 'bidding' && <form onSubmit={submitBid} className="form-card form-stack bid-form">
      <div className="form-section-title"><span className="step-number">+</span><div><h2>Make your offer</h2><p>Put forward a competitive price and arrival estimate.</p></div></div>
      <Field label="Registered truck"><select name="truckId" value={selectedTruck?.id ? String(selectedTruck.id) : ''} onChange={event => setSelectedBidTruckId(event.target.value)} required data-testid="select-bid-truck"><option value="" disabled>Select a truck that can carry this load</option>{compatibleTrucks.map(truck => <option key={truck.id} value={truck.id}>{truck.plate} · {truck.description} · {truck.payloadTonnes} t</option>)}</select><small className="field-hint">Only trucks with enough registered payload are available for this load.</small></Field>
      <div className="quote-breakdown"><div><span>Minimum for selected truck</span><strong className="mono">{money(bidMinimumCents)}</strong></div><small>{load.distanceKm} km · price is recalculated for the selected truck before bidding</small></div>
      <div className="field-row"><Field label="Price (USD)"><div className="money-input"><span>$</span><input name="price" type="number" required min={(bidMinimumCents / 100).toFixed(2)} step="5" defaultValue={(bidMinimumCents / 100).toFixed(2)} onInput={event => setOfferCents(Math.round(Number(event.currentTarget.value) * 100))} key={`${selectedTruck?.id ?? 'none'}-${bidMinimumCents}`} data-testid="input-bid-price" /></div></Field><Field label="ETA (hours)"><input name="eta" type="number" min="1" required placeholder="e.g. 8" data-testid="input-bid-eta" /></Field></div>
      <BidFeeEstimate priceCents={offerCents ?? bidMinimumCents} />
      {selectedTruck && <div className="registered-truck-summary"><small>SELECTED VEHICLE</small><b>{selectedTruck.payloadTonnes ?? '—'} t payload</b><span>{selectedTruck.description} · {selectedTruck.plate}</span>{!operatorProfile.data?.approved && <small>Profile changes require operator approval before bidding.</small>}</div>}
      {bidError && <div className="inline-error">{bidError}</div>}
      {!operatorProfile.isLoading && !operatorProfile.isError && compatibleTrucks.length === 0 && <div className="notice-box"><Truck size={18} /><p>No registered truck has enough payload capacity for this load. Add or update a truck in your profile.</p></div>}
      <button className="button button-primary button-full" disabled={createBid.isPending || operatorProfile.isLoading || operatorProfile.isError || !selectedTruck || !operatorProfile.data?.approved} data-testid="button-submit-bid">{createBid.isPending ? 'Sending offer…' : 'Send offer'} <ArrowRight size={16} /></button>
    </form>}
  </div>;
}

function JobsPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const jobsQuery = useListJobs({ query: { queryKey: getListJobsQueryKey(), refetchInterval: 5000 } });
  const act = useActOnJob();
  const rate = useRateJob();
  const [actionError, setActionError] = useState('');
  const [delivery, setDelivery] = useState<Record<number, string>>({});
  const [photosByAction, setPhotosByAction] = useState<Record<string, string[]>>({});
  const [uploadingJobPhotos, setUploadingJobPhotos] = useState<Record<string, boolean>>({});
  const [rating, setRating] = useState<Record<number, number>>({});
  const actOn = (job: Job, action: 'start_trip' | 'loaded' | 'delivered' | 'cancel' | 'dispute' | 'report_no_show') => {
    setActionError('');
    const data: { action: typeof action; deliveryCode?: string; photos?: string[] } = { action };
    if (action === 'delivered') data.deliveryCode = delivery[job.id] || '';
    if (action === 'loaded' || action === 'delivered') data.photos = photosByAction[`${job.id}:${action}`] || [];
    act.mutate({ id: job.id, data }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListJobsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      },
      onError: reason => setActionError(reason instanceof Error ? reason.message : 'That job update could not be saved.'),
    });
  };
  if (jobsQuery.isLoading) return <PageLoading />;
  if (jobsQuery.isError) return <QueryError text="Your jobs could not load." retry={() => jobsQuery.refetch()} />;
  const all = jobsQuery.data || [];
  const active = all.filter(job => !['completed', 'delivered', 'cancelled', 'canceled'].includes(job.status.toLowerCase()));
  const completed = all.filter(job => ['completed', 'delivered'].includes(job.status.toLowerCase()));
  const advance: Record<string, 'start_trip' | 'loaded' | 'delivered' | null> = { accepted: 'start_trip', en_route: 'loaded', in_transit: 'delivered' };
  return <div className="page">
    <div className="page-heading"><div><span className="eyebrow">{user.role.toUpperCase()} / WORKBOARD</span><h1>Jobs in motion.</h1><p>Every active journey, with the next step in view.</p></div></div>
    {actionError && <div className="inline-error page-error">{actionError}</div>}
    <section className="content-section"><div className="section-heading"><div><span className="eyebrow">ON THE ROAD</span><h2>Active jobs <span className="count-badge">{active.length}</span></h2></div><span className="refresh-note"><span className="live-dot" /> Live updates</span></div>
      {active.length ? <div className="job-list">{active.map(job => {
        const next = user.role === 'operator' ? advance[job.status.toLowerCase()] || null : null;
        const photoAction = next === 'loaded' || next === 'delivered' ? next : null;
        const photoKey = photoAction ? `${job.id}:${photoAction}` : '';
        const actionPhotos = photoKey ? photosByAction[photoKey] || [] : [];
        const canCancel = ['accepted', 'en_route'].includes(job.status.toLowerCase());
        const canReportNoShow = user.role === 'shipper' && job.status.toLowerCase() === 'accepted';
        const canDispute = user.role === 'shipper' && job.status.toLowerCase() === 'in_transit';
        return <article className="job-card" key={job.id} data-testid={`card-job-${job.id}`}><div className="job-card-top"><span className="job-reference">JOB #{job.id}</span><span className={`status-pill ${statusTone(job.status)}`}>{job.status.replaceAll('_', ' ')}</span></div><div className="job-route"><b>{job.load.pickup}</b><span><ArrowRight size={16} /> {job.load.distanceKm} km</span><b>{job.load.dropoff}</b></div><StatusStepper status={job.status} /><div className="job-info-row"><span><Truck size={15} /> {job.bid.operatorName} <LevelBadge name={job.bid.levelName} /></span><strong className="mono">{money(job.bid.priceCents)}</strong></div>
            {user.role === 'shipper' && job.deliveryCode && <div className="delivery-code-panel" data-testid={`delivery-code-${job.id}`}><div><span>DELIVERY CONFIRMATION CODE</span><small>Keep it private until the load is delivered, then give it to your operator.</small></div><strong className="mono" aria-label={`Delivery code ${job.deliveryCode}`}>{job.deliveryCode}</strong></div>}
            {next === 'loaded' && <PhotoUploadField label="Pickup confirmation photos (required)" value={photosByAction[photoKey] || []} onChange={paths => setPhotosByAction({ ...photosByAction, [photoKey]: paths })} onBusyChange={busy => setUploadingJobPhotos(current => ({ ...current, [photoKey]: busy }))} maxFiles={4} testId={`input-job-pickup-photos-${job.id}`} />}
           {next === 'delivered' && <PhotoUploadField label="Delivery confirmation photos (required)" value={photosByAction[photoKey] || []} onChange={paths => setPhotosByAction({ ...photosByAction, [photoKey]: paths })} onBusyChange={busy => setUploadingJobPhotos(current => ({ ...current, [photoKey]: busy }))} maxFiles={4} testId={`input-job-delivery-photos-${job.id}`} />}
             <div className="job-actions">{next && <>{next === 'delivered' && <input className="delivery-code" value={delivery[job.id] || ''} onChange={e => setDelivery({ ...delivery, [job.id]: e.target.value.replace(/\D/g, '').slice(0, 4) })} inputMode="numeric" pattern="[0-9]{4}" placeholder="Code from shipper" maxLength={4} aria-label="4-digit delivery code from shipper" data-testid={`input-code-${job.id}`} />}<button className="button button-primary" disabled={act.isPending || (photoKey !== '' && (uploadingJobPhotos[photoKey] || actionPhotos.length === 0)) || (next === 'delivered' && (delivery[job.id] || '').length !== 4)} onClick={() => actOn(job, next)} data-testid={`button-job-${next}-${job.id}`}>{photoKey !== '' && uploadingJobPhotos[photoKey] ? 'Finishing photo uploads…' : next === 'start_trip' ? 'Start trip' : next === 'loaded' ? 'Confirm pickup' : 'Confirm delivery'} <ArrowRight size={15} /></button></>}
           {canCancel && <button className="button button-outline danger-text" disabled={act.isPending} onClick={() => { if (window.confirm('Cancel this job? Cancellation fees may apply depending on the booking time.')) actOn(job, 'cancel'); }} data-testid={`button-cancel-job-${job.id}`}>Cancel job</button>}
           {canReportNoShow && <button className="button button-outline" disabled={act.isPending} onClick={() => { if (window.confirm('Report this operator as a no-show? This can only be reported after 60 minutes.')) actOn(job, 'report_no_show'); }} data-testid={`button-no-show-${job.id}`}>Report no-show</button>}
           {canDispute && <button className="button button-quiet" onClick={() => actOn(job, 'dispute')} disabled={act.isPending} data-testid={`button-dispute-${job.id}`}>Report an issue</button>}</div>
        </article>;
      })}</div> : <EmptyState icon={<Truck />} title="No active jobs" text="When a bid is accepted, your journey will appear here." />}</section>
    <section className="content-section completed-section"><div className="section-heading"><div><span className="eyebrow">DELIVERED</span><h2>Completed jobs <span className="count-badge">{completed.length}</span></h2></div></div>
      {completed.length ? <div className="job-list">{completed.map(job => <article className="job-card completed-card" key={job.id}><div className="job-card-top"><span className="job-reference">JOB #{job.id}</span><span className="status-pill tone-green">Completed</span></div><div className="job-route"><b>{job.load.pickup}</b><span><ArrowRight size={16} /> {job.load.distanceKm} km</span><b>{job.load.dropoff}</b></div><div className="job-info-row"><span>{job.bid.operatorName}</span><strong className="mono">{money(job.bid.priceCents)}</strong></div>{user.role === 'shipper' && <div className="rating-row"><span>Rate this journey</span><div>{[1, 2, 3, 4, 5].map(star => <button key={star} className={`star-button ${star <= (rating[job.id] || 0) ? 'filled' : ''}`} onClick={() => { setRating({ ...rating, [job.id]: star }); rate.mutate({ id: job.id, data: { stars: star } }, { onError: reason => setActionError(reason instanceof Error ? reason.message : 'Rating could not be saved.') }); }} aria-label={`Rate ${star} stars`} data-testid={`button-rate-${job.id}-${star}`}>★</button>)}</div></div>}</article>)}</div> : <p className="muted empty-line">Completed journeys will be listed here.</p>}</section>
  </div>;
}

function WalletPage({ user }: { user: User }) {
  const qc = useQueryClient();
  const walletQuery = useGetWallet({ query: { queryKey: getGetWalletQueryKey(), refetchInterval: 5000 } });
  const topUp = useCreateTopUp();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(''); setNotice('');
    const form = new FormData(event.currentTarget);
    topUp.mutate({ data: { amountCents: Math.round(Number(form.get('amount')) * 100), method: String(form.get('method')) as 'ecocash' | 'innbucks' | 'onemoney' | 'card' } }, {
      onSuccess: () => { qc.invalidateQueries({ queryKey: getGetWalletQueryKey() }); setNotice('Simulated top-up added to your wallet.'); },
      onError: reason => setError(reason instanceof Error ? reason.message : 'Top-up could not be completed.'),
    });
  };
  if (walletQuery.isLoading) return <PageLoading />;
  if (walletQuery.isError || !walletQuery.data) return <QueryError text="Wallet information could not load." retry={() => walletQuery.refetch()} />;
  const wallet = walletQuery.data;
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">MONEY / WALLET</span><h1>Clear money, clear miles.</h1><p>Track available funds, holds and wallet activity.</p></div>{user.role === 'operator' && <Link href="/fees" className="button button-outline" data-testid="link-fees-wallet"><Percent size={16} /> Fees and levels</Link>}</div>
    <section className="wallet-hero"><div className="wallet-label"><WalletCards size={18} /> AVAILABLE BALANCE</div><div className="wallet-amount mono">{money(wallet.availableCents)}</div><div className="wallet-foot"><span>Wallet balance <b className="mono">{money(wallet.balanceCents)}</b></span><span>On hold <b className="mono">{money(wallet.holdCents)}</b></span></div><div className="wallet-pattern" aria-hidden="true"><span /><span /><span /></div></section>
    <div className="wallet-stats"><div><small>Open bid reserve</small><strong className="mono">{money(wallet.openBidReserveCents)}</strong></div><div><small>Current holds</small><strong className="mono">{money(wallet.holdCents)}</strong></div></div>
    <form className="form-card form-stack topup-form" onSubmit={submit}><div className="form-section-title"><span className="step-number"><Plus size={17} /></span><div><h2>Simulated top-up</h2><p>Test funds for a smoother booking flow.</p></div></div><Field label="Amount (USD)"><div className="money-input"><span>$</span><input name="amount" type="number" min="1" step="0.01" required placeholder="100.00" data-testid="input-topup-amount" /></div></Field><Field label="Payment method"><select name="method" defaultValue="ecocash" data-testid="select-topup-method"><option value="ecocash">EcoCash</option><option value="innbucks">InnBucks</option><option value="onemoney">OneMoney</option><option value="card">Card</option></select></Field>{error && <div className="inline-error">{error}</div>}{notice && <div className="success-banner"><CheckCircle2 size={17} /> {notice}</div>}<button className="button button-primary button-full" disabled={topUp.isPending} data-testid="button-topup">{topUp.isPending ? 'Adding funds…' : 'Add test funds'} <ArrowRight size={16} /></button></form>
    <section className="content-section"><div className="section-heading"><div><span className="eyebrow">WALLET LEDGER</span><h2>Recent activity</h2></div></div>{wallet.entries.length ? <div className="ledger-list">{wallet.entries.map(entry => <div className="ledger-entry" key={entry.id}><span className="ledger-icon"><ArrowDownLeft size={16} /></span><div><b>{entry.description}</b><small>{prettyDate(entry.createdAt)}</small></div><strong className="mono">{money(entry.amountCents)}</strong></div>)}</div> : <EmptyState icon={<CreditCard />} title="No wallet activity" text="Transactions will appear here when they happen." />}</section>
  </div>;
}

function ProfilePage({ user }: { user: User }) {
  const qc = useQueryClient();
  const dash = useGetDashboard({ query: { queryKey: getGetDashboardQueryKey(), refetchInterval: 5000 } });
  const wallet = useGetWallet({ query: { queryKey: getGetWalletQueryKey(), enabled: user.role !== 'admin' } });
  const operatorProfile = useGetOperatorProfile({ query: { queryKey: getGetOperatorProfileQueryKey(), enabled: user.role === 'operator' } });
  const updateProfile = useUpdateOperatorProfile();
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [truckPhotos, setTruckPhotos] = useState<string[]>([]);
  const [uploadingTruckPhoto, setUploadingTruckPhoto] = useState(false);
  const [editingTruckId, setEditingTruckId] = useState<number | null | undefined>(undefined);
  const trucks = operatorProfile.data?.trucks ?? [];
  const editingTruck = trucks.find(truck => truck.id === editingTruckId);
  const truckForm = useForm<OperatorTruckFormValues>({
    defaultValues: {
      truckClass: 'Medium',
      payloadTonnes: undefined,
      truckDescription: '',
      plate: '',
      documents: '',
    },
  });
  const { reset: resetTruckForm, register: registerTruck } = truckForm;
  useEffect(() => {
    if (editingTruckId === undefined && operatorProfile.data) {
      setEditingTruckId(operatorProfile.data.trucks[0]?.id ?? null);
    }
  }, [editingTruckId, operatorProfile.data]);
  useEffect(() => {
    resetTruckForm({
      truckClass: (editingTruck?.truckClass as OperatorProfileInputTruckClass) ?? 'Medium',
      payloadTonnes: editingTruck?.payloadTonnes ?? undefined,
      truckDescription: editingTruck?.description ?? '',
      plate: editingTruck?.plate ?? '',
      documents: editingTruck?.documents.join('\n') ?? '',
    });
    setTruckPhotos(editingTruck?.photoUrl ? [editingTruck.photoUrl] : []);
  }, [editingTruckId, editingTruck?.truckClass, editingTruck?.payloadTonnes, editingTruck?.description, editingTruck?.plate, editingTruck?.documents, editingTruck?.photoUrl, resetTruckForm]);
  const submitOperatorProfile = (values: OperatorTruckFormValues) => {
    setProfileError('');
    setProfileSuccess('');
    const documents = values.documents
      .split(/\n|,/)
      .map(value => value.trim())
      .filter(Boolean);
    updateProfile.mutate({ data: {
      ...(editingTruck ? { truckId: editingTruck.id } : {}),
      truckClass: values.truckClass,
      payloadTonnes: Number(values.payloadTonnes),
      truckDescription: values.truckDescription.trim(),
      plate: values.plate.trim(),
      documents,
      ...(truckPhotos[0] ? { photoUrl: truckPhotos[0] } : {}),
    } }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getGetCurrentUserQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
        qc.invalidateQueries({ queryKey: getListOperatorsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetOperatorProfileQueryKey() });
        setProfileSuccess(editingTruck ? 'Truck details updated and sent for review.' : 'Truck added and sent for review.');
      },
      onError: reason => setProfileError(reason instanceof Error ? reason.message : 'Operator profile could not be submitted. Please try again.'),
    });
  };
  return <div className="page narrow-page">
    <div className="page-heading"><div><span className="eyebrow">ACCOUNT / PROFILE</span><h1>Your FreightBid ID.</h1><p>Account details and network standing.</p></div></div>
    <section className="profile-card card-surface"><div className="profile-banner" /><div className="profile-identity"><span className="avatar avatar-large">{user.name.slice(0, 1).toUpperCase()}</span><div><h2>{user.name}</h2><p>{user.email}</p></div><span className="status-pill tone-green"><ShieldCheck size={13} /> {user.role}</span></div><div className="profile-details"><div><small>ACCOUNT ROLE</small><b>{user.role === 'operator' ? 'Truck operator' : user.role === 'shipper' ? 'Shipper' : 'Administrator'}</b></div><div><small>RELIABILITY</small><b>{user.reliabilityScore}%</b></div><div><small>COMPLETED JOBS</small><b>{user.completedJobs}</b></div>{user.role === 'operator' && <div><small>OPERATOR STATUS</small><b className={user.operatorApproved ? 'approved' : 'pending'}>{user.operatorApproved ? 'Approved' : 'Review pending'}</b></div>}</div></section>
    {user.role === 'operator' && !user.operatorApproved && <div className="notice-box"><FileCheck2 size={19} /><p>Your operator approval is being reviewed. Approved operators can place bids on open loads.</p></div>}
    {user.role === 'operator' && operatorProfile.isLoading && <div className="form-card"><p className="muted">Loading your registered vehicle…</p></div>}
    {user.role === 'operator' && operatorProfile.isError && <QueryError text="Your registered vehicle could not load." retry={() => operatorProfile.refetch()} />}
    {user.role === 'operator' && operatorProfile.data && <>
      <section className="content-section fleet-section">
        <div className="section-heading"><div><span className="eyebrow">YOUR FLEET</span><h2>Registered trucks</h2><p>Each vehicle keeps its own capacity, plate, photo and documents.</p></div><button type="button" className="button button-primary" onClick={() => { setEditingTruckId(null); setProfileError(''); setProfileSuccess(''); }} data-testid="button-add-truck"><Plus size={16} /> Add truck</button></div>
        {trucks.length ? <div className="fleet-list">{trucks.map(truck => <article className={`fleet-truck-card ${editingTruck?.id === truck.id ? 'fleet-truck-active' : ''}`} key={truck.id} data-testid={`card-registered-truck-${truck.id}`}>
          <div className="fleet-truck-details"><div><b>{truck.description}</b><span>{truck.truckClass} · {truck.payloadTonnes ?? '—'} t payload · {truck.plate}</span><small>{truck.documents.length} document{truck.documents.length === 1 ? '' : 's'}{truck.photoUrl ? ' · photo added' : ''}</small></div><button type="button" className="button button-outline" onClick={() => { setEditingTruckId(truck.id); setProfileError(''); setProfileSuccess(''); }} data-testid={`button-edit-truck-${truck.id}`}>Edit truck</button></div>
        </article>)}</div> : <EmptyState icon={<Truck />} title="No trucks registered" text="Add your first truck to see loads it can carry." />}
      </section>
      <Form {...truckForm}>
        <form key={editingTruckId ?? 'new-truck'} className="form-card form-stack operator-profile-form" onSubmit={truckForm.handleSubmit(submitOperatorProfile)}>
          <div className="form-section-title"><span className="step-number"><Truck size={17} /></span><div><h2>{editingTruck ? 'Edit truck details' : 'Add a truck'}</h2><p>Keep each vehicle’s capacity and supporting documents ready for review.</p></div></div>
          <Field label="Truck class"><select {...registerTruck('truckClass', { required: true })} required data-testid="select-truck-class"><option value="Light">Light</option><option value="Medium">Medium</option><option value="Heavy rigid">Heavy rigid</option><option value="Semi/interlink">Semi/interlink</option><option value="Specialist">Specialist</option></select></Field>
          <Field label="Registered payload capacity (tonnes)"><input {...registerTruck('payloadTonnes', { valueAsNumber: true, required: true, min: 0.1, max: 1000 })} type="number" min="0.1" max="1000" step="0.1" required placeholder="e.g. 100" data-testid="input-payload-tonnes" /><small className="field-hint">Loads above this registered capacity will not appear for bidding.</small></Field>
          <Field label="Truck description"><input {...registerTruck('truckDescription', { required: true, minLength: 3 })} required minLength={3} placeholder="Make, model and capacity" data-testid="input-truck-description" /></Field>
          <Field label="Registration plate"><input {...registerTruck('plate', { required: true })} required placeholder="e.g. AXX 1234" data-testid="input-truck-plate" /></Field>
          <Field label="Document references"><textarea {...registerTruck('documents')} rows={3} placeholder="Paste document URLs or references, one per line" data-testid="input-operator-documents" /><small className="field-hint">Add each document URL or reference on a separate line.</small></Field>
          <PhotoUploadField label="Truck photo (optional)" value={truckPhotos} onChange={setTruckPhotos} onBusyChange={setUploadingTruckPhoto} maxFiles={1} testId="input-operator-truck-photo" />
          {profileError && <div className="inline-error" role="alert">{profileError}</div>}
          {profileSuccess && <div className="success-banner" role="status"><CheckCircle2 size={17} /> {profileSuccess}</div>}
          <button className="button button-primary button-full" disabled={updateProfile.isPending || uploadingTruckPhoto} data-testid="button-submit-operator-profile">{updateProfile.isPending ? 'Saving details…' : uploadingTruckPhoto ? 'Finishing photo upload…' : editingTruck ? 'Save truck changes' : 'Add truck and submit'} <ArrowRight size={16} /></button>
        </form>
      </Form>
    </>}
    {user.role === 'operator' && <Link href="/fees" className="wallet-mini" data-testid="link-fees-profile"><div><Award size={18} /><span>Fees and levels</span></div><ChevronRight size={18} /></Link>}
    {(user.role === 'shipper' || user.role === 'operator') && <MyAgentSection />}
    {user.role !== 'admin' && <section className="wallet-mini"><div><WalletCards size={18} /><span>Wallet available</span></div><strong className="mono">{money(wallet.data?.availableCents)}</strong><Link href="/wallet"><ChevronRight size={18} /></Link></section>}
    <section className="content-section"><div className="section-heading"><div><span className="eyebrow">NETWORK STANDING</span><h2>Built on follow-through</h2></div></div><div className="trust-panel"><ShieldCheck size={24} /><p>Your reliability score reflects completed deliveries and verified activity across the FreightBid network.</p><strong>{dash.data?.reliabilityScore ?? user.reliabilityScore}<small> / 100</small></strong></div></section>
  </div>;
}

function AdminLoadsPage() {
  const loads = useListLoads({ query: { queryKey: getListLoadsQueryKey(), refetchInterval: 5000 } });
  if (loads.isLoading) return <PageLoading />;
  if (loads.isError) return <QueryError text="Marketplace loads could not load." retry={() => loads.refetch()} />;
  return <div className="page">
    <div className="page-heading"><div><span className="eyebrow">FREIGHTBID / ADMINISTRATION</span><h1>Loads & offers.</h1><p>Review posted freight and open each load to inspect operator bids.</p></div></div>
    <section className="content-section">
      <div className="section-heading"><div><span className="eyebrow">MARKETPLACE</span><h2>All posted loads</h2></div><span className="refresh-note"><span className="live-dot" /> Refreshes every 5 sec</span></div>
      {loads.data?.length ? <div className="load-list">{loads.data.map(load => <LoadCard key={load.id} load={load} />)}</div> : <EmptyState icon={<Package />} title="No demo loads yet" text="Development accounts receive sample loads when the API starts. Shippers can also post a load to test the flow." />}
    </section>
  </div>;
}

type AdminTab = 'overview' | 'approvals' | 'disputes' | 'pricing' | 'agents' | 'payouts' | 'levels' | 'perks';
const ADMIN_TABS: { value: AdminTab; label: string; icon: typeof Gauge }[] = [
  { value: 'overview', label: 'Overview', icon: Gauge },
  { value: 'approvals', label: 'Approvals', icon: FileCheck2 },
  { value: 'disputes', label: 'Disputes', icon: Gavel },
  { value: 'pricing', label: 'Pricing', icon: Fuel },
  { value: 'agents', label: 'Agents', icon: UserPlus },
  { value: 'payouts', label: 'Payouts', icon: Coins },
  { value: 'levels', label: 'Levels', icon: Award },
  { value: 'perks', label: 'Perks', icon: Gift },
];

function AdminPage() {
  const qc = useQueryClient();
  const summary = useGetAdminSummary({ query: { queryKey: getGetAdminSummaryQueryKey(), refetchInterval: 5000 } });
  const operators = useListOperators({ query: { queryKey: getListOperatorsQueryKey(), refetchInterval: 5000 } });
  const settings = useGetPlatformSettings({ query: { queryKey: getGetPlatformSettingsQueryKey() } });
  const disputes = useListDisputes({ query: { queryKey: getListDisputesQueryKey(), refetchInterval: 5000 } });
  const decide = useDecideOperator();
  const update = useUpdatePlatformSettings();
  const resolve = useResolveDispute();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [disputeError, setDisputeError] = useState('');
  const [resolvedDispute, setResolvedDispute] = useState<number | null>(null);
  const [resolutionById, setResolutionById] = useState<Record<number, DisputeResolutionInputDecision>>({});
  const [truckClasses, setTruckClasses] = useState<PlatformSettings['truckClasses']>([]);
  useEffect(() => {
    if (settings.data) setTruckClasses(settings.data.truckClasses);
  }, [settings.data]);
  const mutateDecision = (id: number, approved: boolean) => decide.mutate({ id, data: { approved } }, {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: getListOperatorsQueryKey() });
      qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() });
    },
    onError: reason => setError(reason instanceof Error ? reason.message : 'Operator decision could not be saved.'),
  });
  const saveSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(''); setSaved(false);
    const form = new FormData(event.currentTarget);
    const numeric = (key: keyof PlatformSettings) => Number(form.get(key));
    update.mutate({ data: {
      commissionPercent: numeric('commissionPercent'), minimumCommissionCents: Math.round(numeric('minimumCommissionCents') * 100),
      bookingDepositCents: Math.round(numeric('bookingDepositCents') * 100), graceMinutes: numeric('graceMinutes'),
      dieselPriceCentsPerLitre: Math.round(numeric('dieselPriceCentsPerLitre') * 100), marginPercent: numeric('marginPercent'),
      roadFactor: numeric('roadFactor'), returnShare: numeric('returnShare'), truckClasses,
    } }, { onSuccess: () => { qc.invalidateQueries({ queryKey: getGetPlatformSettingsQueryKey() }); setSaved(true); }, onError: reason => setError(reason instanceof Error ? reason.message : 'Settings could not be saved.') });
  };
  const resolveCase = (id: number, decision: DisputeResolutionInputDecision) => {
    setDisputeError('');
    setResolvedDispute(null);
    resolve.mutate({ id, data: { decision } }, {
      onSuccess: () => {
        setResolvedDispute(id);
        qc.invalidateQueries({ queryKey: getListDisputesQueryKey() });
        qc.invalidateQueries({ queryKey: getGetAdminSummaryQueryKey() });
        qc.invalidateQueries({ queryKey: getListJobsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      },
      onError: reason => setDisputeError(reason instanceof Error ? reason.message : 'This dispute could not be resolved. Please try again.'),
    });
  };
  const s = settings.data;
  const pending = useMemo(() => (operators.data || []).filter(o => !o.approved), [operators.data]);
  if (summary.isLoading || operators.isLoading || settings.isLoading) return <PageLoading />;
  if (summary.isError || operators.isError || settings.isError) return <QueryError text="Admin data could not load." retry={() => { summary.refetch(); operators.refetch(); settings.refetch(); }} />;
  return <div className="page">
    <div className="page-heading"><div><span className="eyebrow">FREIGHTBID / ADMINISTRATION</span><h1>Keep the network moving.</h1><p>Marketplace health, operator trust and pricing controls.</p></div></div>
    {error && <div className="inline-error page-error">{error}</div>}
    <div className="admin-tabs">{ADMIN_TABS.map(({ value, label, icon: Icon }) => <button key={value} className={tab === value ? 'active' : ''} onClick={() => setTab(value)} data-testid={`button-admin-${value}`}><Icon size={16} />{value === 'approvals' ? `${label}${pending.length ? ` · ${pending.length}` : ''}` : value === 'disputes' ? `${label}${disputes.data?.length ? ` · ${disputes.data.length}` : ''}` : label}</button>)}</div>
    {tab === 'overview' && <><div className="admin-metrics"><Metric label="Network users" value={summary.data?.users ?? 0} icon={<Users />} /><Metric label="Active loads" value={summary.data?.activeLoads ?? 0} icon={<Package />} /><Metric label="Pending operators" value={summary.data?.pendingOperators ?? 0} icon={<FileCheck2 />} /><Metric label="Revenue to date" value={money(summary.data?.revenueCents)} icon={<Banknote />} /><Metric label="Fees before agents" value={money(summary.data?.grossRevenueCents)} icon={<Banknote />} /><Metric label="Agent earnings" value={money(summary.data?.agentEarningsCents)} icon={<Coins />} /><Metric label="Fees given up for levels this month" value={money(summary.data?.feesGivenUpThisMonthCents)} icon={<Award />} /></div><section className="content-section"><div className="section-heading"><div><span className="eyebrow">MARKET PULSE</span><h2>Revenue activity</h2></div><span className="refresh-note"><span className="live-dot" /> Live</span></div>{summary.data?.recentRevenue?.length ? <div className="revenue-chart">{summary.data.recentRevenue.map((item, index) => { const max = Math.max(...summary.data!.recentRevenue.map(d => d.amountCents), 1); return <div className="revenue-day" key={`${item.day}-${index}`}><div className="revenue-bar-wrap"><span className="revenue-value mono">{money(item.amountCents)}</span><div className="revenue-bar" style={{ height: `${Math.max(8, item.amountCents / max * 100)}%` }} /></div><small>{item.day}</small></div>; })}</div> : <EmptyState icon={<Activity />} title="No revenue activity yet" text="Recent platform revenue will be shown here." />}<div className="admin-summary-foot"><span><CircleHelp size={16} /> Open disputes</span><strong>{summary.data?.openDisputes ?? 0}</strong></div></section></>}
    {tab === 'approvals' && <section className="content-section admin-section"><div className="section-heading"><div><span className="eyebrow">TRUST & SAFETY</span><h2>Operator approvals</h2></div><span className="count-badge">{pending.length} awaiting review</span></div>{pending.length ? <div className="operator-list">{pending.map(operator => <article className="operator-card" key={operator.id}><div className="operator-profile"><span className="avatar">{operator.name.slice(0, 1)}</span><div><b>{operator.name}</b><small>{operator.email}</small><span>{operator.trucks.length ? `${operator.trucks.length} registered truck${operator.trucks.length === 1 ? '' : 's'}` : 'Truck details not supplied'}</span><small>{operator.completedJobs} completed · {operator.reliabilityScore}% reliability</small></div></div>{operator.trucks.length > 0 && <div className="operator-review-trucks">{operator.trucks.map(truck => <div className="operator-review-truck" key={truck.id} data-testid={`review-truck-${truck.id}`}><b>{truck.truckClass} · {truck.payloadTonnes ?? 'Capacity not set'}{truck.payloadTonnes !== null ? ' t' : ''}</b><span>{truck.description} · {truck.plate}</span><small><FileCheck2 size={13} /> {truck.documents.length} document{truck.documents.length === 1 ? '' : 's'} submitted</small></div>)}</div>}<div className="button-row"><button className="button button-outline danger-text" onClick={() => mutateDecision(operator.id, false)} disabled={decide.isPending} data-testid={`button-reject-${operator.id}`}><X size={16} /> Decline</button><button className="button button-primary button-grow" onClick={() => mutateDecision(operator.id, true)} disabled={decide.isPending} data-testid={`button-approve-${operator.id}`}><Check size={16} /> Approve operator</button></div></article>)}</div> : <EmptyState icon={<BadgeCheck />} title="All operators reviewed" text="New operator applications will appear here." />}</section>}
    {tab === 'disputes' && <section className="content-section admin-section"><div className="section-heading"><div><span className="eyebrow">TRUST & SAFETY</span><h2>Dispute resolution</h2></div><span className="refresh-note"><span className="live-dot" /> Live queue</span></div>
      <p className="section-intro">Review the reported issue and record a resolution for the delivery.</p>
      {disputeError && <div className="inline-error page-error" role="alert">{disputeError}</div>}
      {resolvedDispute !== null && <div className="success-banner" role="status"><CheckCircle2 size={17} /> Dispute #{resolvedDispute} resolved. The job and dispute queue have been refreshed.</div>}
      {disputes.isLoading ? <SkeletonList /> : disputes.isError ? <QueryError text="The dispute queue could not load." retry={() => disputes.refetch()} /> : disputes.data?.length ? <div className="dispute-list">{disputes.data.map(dispute => <article className="dispute-card" key={dispute.id} data-testid={`card-dispute-${dispute.id}`}>
        <div className="dispute-head"><span className="dispute-id">DISPUTE #{dispute.id} · JOB #{dispute.jobId}</span><span className={`status-pill ${statusTone(dispute.status)}`}>{dispute.status.replaceAll('_', ' ')}</span></div>
        <p className="dispute-reason">{dispute.reason}</p>
        <div className="dispute-parties"><span><small>SHIPPER</small><b>{dispute.shipperName}</b></span><span><small>OPERATOR</small><b>{dispute.operatorName}</b></span><span><small>REPORTED</small><b>{prettyDate(dispute.createdAt)}</b></span></div>
        <Field label="Resolution"><select value={resolutionById[dispute.id] || 'complete_job'} onChange={event => setResolutionById({ ...resolutionById, [dispute.id]: event.target.value as DisputeResolutionInputDecision })} data-testid={`select-dispute-resolution-${dispute.id}`}><option value="complete_job">Complete the job</option><option value="rule_for_shipper">Rule in favour of shipper</option><option value="rule_for_operator">Rule in favour of operator</option></select></Field>
        <button className="button button-primary button-full" onClick={() => resolveCase(dispute.id, resolutionById[dispute.id] || 'complete_job')} disabled={resolve.isPending} data-testid={`button-resolve-dispute-${dispute.id}`}>{resolve.isPending ? 'Recording resolution…' : 'Confirm resolution'} <Check size={16} /></button>
      </article>)}</div> : <EmptyState icon={<Gavel />} title="No disputes to resolve" text="New delivery disputes will appear in this queue." />}</section>}
    {tab === 'pricing' && <form className="form-card form-stack settings-form" onSubmit={saveSettings}><div className="form-section-title"><span className="step-number"><Fuel size={17} /></span><div><h2>Marketplace pricing</h2><p>Update the platform's fee and fuel assumptions.</p></div></div><div className="settings-grid"><Field label="Commission (%)"><input name="commissionPercent" type="number" min="0" step="0.1" defaultValue={s?.commissionPercent} /></Field><Field label="Minimum commission (USD)"><input name="minimumCommissionCents" type="number" min="0" step="0.01" defaultValue={(s?.minimumCommissionCents || 0) / 100} /></Field><Field label="Booking deposit (USD)"><input name="bookingDepositCents" type="number" min="0" step="0.01" defaultValue={(s?.bookingDepositCents || 0) / 100} /></Field><Field label="Grace period (minutes)"><input name="graceMinutes" type="number" min="0" step="1" defaultValue={s?.graceMinutes} /></Field><Field label="Diesel price (USD / litre)"><input name="dieselPriceCentsPerLitre" type="number" min="0" step="0.01" defaultValue={(s?.dieselPriceCentsPerLitre || 0) / 100} /></Field><Field label="Margin (%)"><input name="marginPercent" type="number" min="0" step="0.1" defaultValue={s?.marginPercent} /></Field><Field label="Road factor"><input name="roadFactor" type="number" min="0" step="0.01" defaultValue={s?.roadFactor} /></Field><Field label="Return share"><input name="returnShare" type="number" min="0" step="0.01" defaultValue={s?.returnShare} /></Field></div><div className="class-settings"><div><h3>Truck class pricing</h3><p>Set payload, consumption, and minimum fare for each truck class.</p></div>{truckClasses.map((truckClass, index) => <div className="class-settings-row" key={truckClass.name}><strong>{truckClass.name}</strong><Field label="Payload (t)"><input type="number" min="0.1" step="0.1" value={truckClass.payloadTonnes} onChange={event => setTruckClasses(current => current.map((item, i) => i === index ? { ...item, payloadTonnes: Number(event.target.value) } : item))} /></Field><Field label="Empty L / 100 km"><input type="number" min="0" step="0.1" value={truckClass.emptyLitresPer100km} onChange={event => setTruckClasses(current => current.map((item, i) => i === index ? { ...item, emptyLitresPer100km: Number(event.target.value) } : item))} /></Field><Field label="Loaded L / 100 km"><input type="number" min="0" step="0.1" value={truckClass.fullLitresPer100km} onChange={event => setTruckClasses(current => current.map((item, i) => i === index ? { ...item, fullLitresPer100km: Number(event.target.value) } : item))} /></Field><Field label="Minimum fare (USD)"><input type="number" min="0" step="0.01" value={(truckClass.minimumFareCents / 100).toFixed(2)} onChange={event => setTruckClasses(current => current.map((item, i) => i === index ? { ...item, minimumFareCents: Math.round(Number(event.target.value) * 100) } : item))} /></Field></div>)}</div>{error && <div className="inline-error">{error}</div>}{saved && <div className="success-banner"><CheckCircle2 size={16} /> Pricing settings saved.</div>}<button className="button button-primary button-full" disabled={update.isPending} data-testid="button-save-settings">{update.isPending ? 'Saving…' : 'Save pricing settings'} <Check size={17} /></button></form>}
    {tab === 'agents' && <AdminAgentsTab />}
    {tab === 'payouts' && <AdminPayoutsTab />}
    {tab === 'levels' && <AdminLevelsTab />}
    {tab === 'perks' && <AdminPerksTab />}
  </div>;
}

function StatusStepper({ status }: { status: string }) {
  const stages = ['Posted', 'Bidding', 'Accepted', 'En route', 'In transit', 'Delivered'];
  const current = status.toLowerCase();
  const indexByStatus: Record<string, number> = { posted: 0, bidding: 1, accepted: 2, en_route: 3, in_transit: 4, delivered: 5, completed: 5 };
  const active = indexByStatus[current] ?? -1;
  return <div className="status-stepper">{stages.map((stage, index) => <div className={`status-step ${index < active ? 'done' : ''} ${index === active ? 'current' : ''}`} key={stage}><span>{index < active ? <Check size={12} /> : index + 1}</span><small>{stage}</small>{index < stages.length - 1 && <i />}</div>)}</div>;
}

function TimelineStop({ type, label, value, sub }: { type: string; label: string; value: string; sub: string }) {
  return <div className="timeline-stop"><span className={`stop-dot ${type}`} /><div><small>{label}</small><b>{value}</b><span>{sub}</span></div></div>;
}

function PhotoUploadField({ label, value, onChange, onBusyChange, maxFiles = 4, testId }: {
  label: string; value: string[]; onChange: (paths: string[]) => void; onBusyChange?: (busy: boolean) => void; maxFiles?: number; testId: string;
}) {
  const requestUpload = useRequestUploadUrl();
  const completeUpload = useCompleteUpload();
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [selectionError, setSelectionError] = useState('');
  const [busy, setBusy] = useState(false);
  const updateUpload = (id: string, patch: Partial<UploadState>) => {
    setUploads(current => current.map(item => item.id === id ? { ...item, ...patch } : item));
  };
  const onFilesSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const selected = Array.from(input.files || []);
    input.value = '';
    setSelectionError('');
    if (!selected.length) return;
    const remaining = maxFiles - value.length;
    if (remaining <= 0) {
      setSelectionError(`You can attach up to ${maxFiles} photo${maxFiles === 1 ? '' : 's'}.`);
      return;
    }
    if (selected.length > remaining) {
      setSelectionError(`Only ${remaining} more photo${remaining === 1 ? '' : 's'} can be attached.`);
      return;
    }
    setBusy(true);
    onBusyChange?.(true);
    let nextPaths = [...value];
    for (const file of selected) {
      const id = crypto.randomUUID();
      setUploads(current => [...current, { id, name: file.name, label: 'Preparing image…' }]);
      try {
        if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
        const [blob, location] = await Promise.all([resizeImage(file), readBrowserLocation()]);
        const baseName = file.name.replace(/\.[^.]+$/, '').trim() || 'freight-photo';
        const name = `${baseName}.jpg`;
        updateUpload(id, { label: 'Requesting secure upload…' });
        const signed = await requestUpload.mutateAsync({
          data: { name, size: blob.size, contentType: blob.type },
        });
        updateUpload(id, { label: 'Uploading resized photo…' });
        const response = await fetch(signed.uploadURL, {
          method: 'PUT',
          headers: { 'Content-Type': blob.type },
          body: blob,
        });
        if (!response.ok) throw new Error('Photo upload did not complete. Please try again.');
        updateUpload(id, { label: 'Saving photo details…' });
        const completed = await completeUpload.mutateAsync({
          data: {
            objectPath: signed.objectPath,
            name,
            size: blob.size,
            contentType: blob.type,
            ...(location.latitude !== undefined ? { latitude: location.latitude } : {}),
            ...(location.longitude !== undefined ? { longitude: location.longitude } : {}),
          },
        });
        nextPaths = [...nextPaths, completed.objectPath];
        onChange(nextPaths);
        updateUpload(id, { label: 'Uploaded', objectPath: completed.objectPath });
      } catch (reason) {
        updateUpload(id, {
          label: 'Upload failed',
          error: reason instanceof Error ? reason.message : 'Could not upload this image.',
        });
      }
    }
    setBusy(false);
    onBusyChange?.(false);
  };
  const removePhoto = (path: string) => {
    onChange(value.filter(item => item !== path));
    setUploads(current => current.filter(item => item.objectPath !== path));
  };
  return <div className="photo-upload-field">
    <span className="field-label">{label} <small className="photo-limit">UP TO {maxFiles}</small></span>
    <label className={`photo-picker ${busy || value.length >= maxFiles ? 'disabled' : ''}`}>
      <input type="file" accept="image/*" capture="environment" multiple={maxFiles > 1} disabled={busy || value.length >= maxFiles} onChange={onFilesSelected} data-testid={testId} />
      <span className="photo-picker-icon"><Plus size={17} /></span>
      <span><b>{busy ? 'Uploading photos…' : 'Take a photo or choose an image'}</b><small>Images are resized to 1280px before upload.</small></span>
    </label>
    <p className="photo-privacy">Allow location access to attach optional browser coordinates to upload metadata.</p>
    {selectionError && <div className="inline-error" role="alert">{selectionError}</div>}
    {uploads.length > 0 && <ul className="upload-status-list">{uploads.map(item => <li className={item.error ? 'upload-failed' : item.objectPath ? 'upload-done' : ''} key={item.id}><span className="upload-state-dot" /><span><b>{item.name}</b><small>{item.error || item.label}</small></span></li>)}</ul>}
    {value.length > 0 && <div className="photo-preview-grid">{value.map((path, index) => <div className="photo-preview" key={`${path}-${index}`}><img src={storagePhotoUrl(path)} alt={`${label} ${index + 1}`} /><button type="button" onClick={() => removePhoto(path)} aria-label={`Remove ${label} ${index + 1}`} data-testid={`button-remove-${testId}-${index}`}><X size={14} /></button></div>)}</div>}
  </div>;
}

export default App;
