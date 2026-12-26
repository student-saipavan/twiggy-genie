'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { allergenLabels, cities, dietLabels, type AccountView, type ProfileView } from '../../../src/profile-options';
import { Genie } from './genie';

type Mode = 'login' | 'signup';
type Feedback = { kind: 'success' | 'error'; text: string; fields?: Record<string, string> };

class AccountRequestError extends Error {
  constructor(readonly status: number, message: string, readonly fields?: Record<string, string>) {
    super(message);
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, { cache: 'no-store', ...init });
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new AccountRequestError(response.status, body?.error?.message ?? 'Could not reach Twiggy. Try again.', body?.error?.fields);
  }
  return body as T;
}

function send<T>(path: string, method: 'POST' | 'PATCH', data: object) {
  return api<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}

function readProfile(form: FormData) {
  const extras = String(form.get('extra-allergens') ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  const lat = String(form.get('delivery-lat') ?? '');
  const lng = String(form.get('delivery-lng') ?? '');
  return {
    address: String(form.get('address') ?? ''), city: String(form.get('city') ?? ''), diet: String(form.get('diet') ?? ''),
    budget: Number(form.get('budget')), allergens: [...form.getAll('allergen').map(String), ...extras],
    delivery_location: lat || lng ? { lat: lat ? Number(lat) : null, lng: lng ? Number(lng) : null } : null,
  };
}

function ProfileFields({ profile }: { profile?: ProfileView }) {
  const extras = profile?.allergens.filter((name) => !Object.hasOwn(allergenLabels, name)).join(', ');

  return (
    <>
      <label className="field">
        Delivery address
        <textarea name="address" autoComplete="street-address" minLength={4} maxLength={300} rows={2} defaultValue={profile?.address ?? ''} required />
      </label>
      <div className="field-grid">
        <label className="field">
          City
          <select name="city" autoComplete="address-level2" defaultValue={profile?.city ?? ''} required>
            <option value="" disabled>Select your city</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </label>
        <label className="field">
          Diet
          <select name="diet" defaultValue={profile?.diet ?? ''} required>
            <option value="" disabled>Select your diet</option>
            {Object.entries(dietLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <details className="delivery-pin" open={profile?.delivery_location !== undefined}>
        <summary>Delivery pin for ETA (optional)</summary>
        <p className="field-hint">Enter both coordinates for your delivery address, or leave both blank.</p>
        <div className="field-grid">
          <label className="field">
            Latitude
            <input name="delivery-lat" type="number" step="any" min={-90} max={90} defaultValue={profile?.delivery_location?.lat ?? ''} />
          </label>
          <label className="field">
            Longitude
            <input name="delivery-lng" type="number" step="any" min={-180} max={180} defaultValue={profile?.delivery_location?.lng ?? ''} />
          </label>
        </div>
      </details>
      <label className="field budget-field">
        Default budget (₹)
        <input name="budget" type="number" inputMode="numeric" min={1} max={100_000} step={1} defaultValue={profile?.budget ?? 500} required />
      </label>
      <fieldset className="allergens">
        <legend>Allergens to avoid</legend>
        <div className="checkbox-grid">
          {Object.entries(allergenLabels).map(([value, label]) => (
            <label className="option" key={value}>
              <input type="checkbox" name="allergen" value={value} defaultChecked={profile?.allergens.includes(value) ?? false} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        Other allergens (optional)
        <input name="extra-allergens" maxLength={300} defaultValue={extras} aria-describedby="allergen-help" />
        <span className="field-hint" id="allergen-help">Separate names with commas.</span>
      </label>
    </>
  );
}

function Message({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  return (
    <div className={`feedback ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
      {feedback.text}
      {feedback.fields && (
        <ul>
          {Object.entries(feedback.fields).map(([field, message]) => <li key={field}>{field.replace(/^profile\./, '')}: {message}</li>)}
        </ul>
      )}
    </div>
  );
}

function errorFeedback(error: unknown): Feedback {
  return error instanceof AccountRequestError
    ? { kind: 'error', text: error.message, fields: error.fields }
    : { kind: 'error', text: 'Could not reach Twiggy. Try again.' };
}

export function Account() {
  const [mode, setMode] = useState<Mode>('login');
  const [user, setUser] = useState<AccountView | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [screen, setScreen] = useState<'genie' | 'profile'>('genie');

  useEffect(() => {
    const controller = new AbortController();
    api<{ user: AccountView }>('/profile', { signal: controller.signal })
      .then(({ user }) => { if (!controller.signal.aborted) setUser(user); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !(error instanceof AccountRequestError && error.status === 401)) {
          setFeedback(errorFeedback(error));
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  function chooseMode(next: Mode) {
    setMode(next);
    setFeedback(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setFeedback(null);

    try {
      if (user) {
        const result = await send<{ user: AccountView }>('/profile', 'PATCH', readProfile(form));
        setUser(result.user);
        setFeedback({ kind: 'success', text: 'Your profile is saved.' });
      } else {
        const credentials = { email: String(form.get('email')), password: String(form.get('password')) };
        const data = mode === 'signup' ? { ...credentials, profile: readProfile(form) } : credentials;
        const result = await send<{ user: AccountView }>(`/auth/${mode}`, 'POST', data);
        setUser(result.user);
        setScreen('genie');
        setFeedback({ kind: 'success', text: mode === 'signup' ? 'Your account is ready.' : 'You’re signed in.' });
      }
    } catch (error) {
      if (user && error instanceof AccountRequestError && error.status === 401) {
        setUser(null);
        setMode('login');
      }
      setFeedback(errorFeedback(error));
    } finally {
      setPending(false);
    }
  }

  async function logout() {
    if (pending) return;
    setPending(true);
    setFeedback(null);
    try {
      await send<void>('/auth/logout', 'POST', {});
      setUser(null);
      setMode('login');
      setFeedback({ kind: 'success', text: 'You’re signed out.' });
    } catch (error) {
      setFeedback(errorFeedback(error));
    } finally {
      setPending(false);
    }
  }

  const isSignup = mode === 'signup';
  const action = user ? 'Save profile' : isSignup ? 'Create account' : 'Sign in';

  return (
    <div className={`shell ${user ? 'signed-in' : ''}`}>
      <header className="masthead">
        <span className="brand">Twiggy <span>Genie</span></span>
        {!user && <Link href="/admin">Admin sign-in</Link>}
        {user && <nav className="account-nav" aria-label="Twiggy">
          <button type="button" aria-pressed={screen === 'genie'} onClick={() => setScreen('genie')}>Genie</button>
          <button type="button" aria-pressed={screen === 'profile'} onClick={() => setScreen('profile')}>Profile</button>
          <button type="button" onClick={logout} disabled={pending}>Sign out</button>
        </nav>}
      </header>
      {user && <Genie key={user.id} profile={user.profile} active={screen === 'genie'} />}
      <main className="account-panel" aria-busy={loading || pending} hidden={Boolean(user && screen === 'genie')}>
        {loading ? <p role="status">Checking your session…</p> : (
          <>
            <h1>{user ? 'Your profile' : action}</h1>
            {user?.email && <p className="account-email">{user.email}</p>}
            {!user && (
              <div className="mode-picker" aria-label="Account options">
                <button type="button" aria-pressed={!isSignup} onClick={() => chooseMode('login')} disabled={pending}>Sign in</button>
                <button type="button" aria-pressed={isSignup} onClick={() => chooseMode('signup')} disabled={pending}>Create account</button>
              </div>
            )}
            <Message feedback={feedback} />
            <form onSubmit={submit} key={user ? `${user.id}:${JSON.stringify(user.profile)}` : mode}>
              {!user && (
                <>
                  <label className="field">Email<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
                  <label className="field">
                    Password
                    <input name="password" type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} minLength={isSignup ? 12 : undefined} maxLength={128} aria-describedby={isSignup ? 'password-help' : undefined} required />
                    {isSignup && <span className="field-hint" id="password-help">Use at least 12 characters.</span>}
                  </label>
                </>
              )}
              {(user || isSignup) && <ProfileFields profile={user?.profile} />}
              <button className="primary" type="submit" disabled={pending}>{pending ? 'Please wait…' : action}</button>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
