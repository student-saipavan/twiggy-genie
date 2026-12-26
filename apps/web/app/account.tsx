'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { allergenLabels, cities, dietLabels, type AccountView, type ProfileView } from '../../../src/profile-options';
import { Genie } from './genie';

type Mode = 'login' | 'signup';
type SignupStep = 'account' | 'preferences';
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

function FieldError({ name, message }: { name: string; message?: string }) {
  return message && <span id={`${name}-error`} className="field-error">{message}</span>;
}

function invalidField(name: string, message?: string, hint?: string) {
  return { 'aria-invalid': message ? true : undefined, 'aria-describedby': [hint, message && `${name}-error`].filter(Boolean).join(' ') || undefined };
}

function ProfileFields({ profile, fields }: { profile?: ProfileView; fields: Record<string, string> }) {
  const extras = profile?.allergens.filter((name) => !Object.hasOwn(allergenLabels, name)).join(', ');
  const errors = Object.fromEntries(Object.entries(fields).map(([name, message]) => [name.replace(/^profile\./, ''), message]));
  const pinError = errors.delivery_location ?? errors['delivery_location.lat'] ?? errors['delivery_location.lng'];

  return (
    <>
      <section className="profile-section" aria-labelledby="delivery-heading">
        <h2 id="delivery-heading">Delivery</h2>
        <label className="field">
          <span id="address-label">Delivery address</span>
          <textarea name="address" aria-labelledby="address-label" autoComplete="street-address" minLength={4} maxLength={300} rows={2} defaultValue={profile?.address ?? ''} required {...invalidField('address', errors.address)} />
          <FieldError name="address" message={errors.address} />
        </label>
        <label className="field">
          <span id="city-label">City</span>
          <select name="city" aria-labelledby="city-label" autoComplete="address-level2" defaultValue={profile?.city ?? ''} required {...invalidField('city', errors.city)}>
            <option value="" disabled>Select your city</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
          <FieldError name="city" message={errors.city} />
        </label>
        <details className="delivery-pin" open={profile?.delivery_location !== undefined || Boolean(pinError)}>
          <summary>Delivery pin for ETA (optional)</summary>
          <p className="field-hint">Enter both coordinates for your delivery address, or leave both blank.</p>
          <div className="field-grid">
            <label className="field">
              Latitude
              <input name="delivery-lat" type="number" step="any" min={-90} max={90} defaultValue={profile?.delivery_location?.lat ?? ''} {...invalidField('pin', pinError)} />
            </label>
            <label className="field">
              Longitude
              <input name="delivery-lng" type="number" step="any" min={-180} max={180} defaultValue={profile?.delivery_location?.lng ?? ''} {...invalidField('pin', pinError)} />
            </label>
          </div>
          <FieldError name="pin" message={pinError} />
        </details>
      </section>
      <section className="profile-section" aria-labelledby="food-heading">
        <h2 id="food-heading">Food preferences</h2>
        <label className="field">
          <span id="diet-label">Diet</span>
          <select name="diet" aria-labelledby="diet-label" defaultValue={profile?.diet ?? ''} required {...invalidField('diet', errors.diet)}>
            <option value="" disabled>Select your diet</option>
            {Object.entries(dietLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <FieldError name="diet" message={errors.diet} />
        </label>
        <label className="field budget-field">
          <span id="budget-label">Default budget (₹)</span>
          <input name="budget" aria-labelledby="budget-label" type="number" inputMode="numeric" min={1} max={100_000} step={1} defaultValue={profile?.budget ?? 500} required {...invalidField('budget', errors.budget)} />
          <FieldError name="budget" message={errors.budget} />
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
          <span id="other-allergens-label">Other allergens (optional)</span>
          <input name="extra-allergens" aria-labelledby="other-allergens-label" maxLength={300} defaultValue={extras} {...invalidField('allergen', errors.allergens, 'allergen-help')} />
          <span className="field-hint" id="allergen-help">Separate names with commas.</span>
          <FieldError name="allergen" message={errors.allergens} />
        </label>
      </section>
    </>
  );
}

function Message({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  const remaining = Object.entries(feedback.fields ?? {}).map(([field, message]) => [field.replace(/^profile\./, ''), message])
    .filter(([field]) => !/^(?:email|password|address|city|diet|budget|allergens|delivery_location(?:\.(?:lat|lng))?)$/.test(field));
  return (
    <div className={`feedback ${feedback.kind}`} role={feedback.kind === 'error' ? 'alert' : 'status'}>
      {feedback.text}
      {remaining.length > 0 && (
        <ul>
          {remaining.map(([field, message]) => <li key={field}>{field} · {message}</li>)}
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
  const [signupStep, setSignupStep] = useState<SignupStep>('account');
  const [user, setUser] = useState<AccountView | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [screen, setScreen] = useState<'genie' | 'profile'>('genie');
  const stepHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (mode === 'signup') stepHeading.current?.focus();
  }, [mode, signupStep]);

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
    setSignupStep('account');
    setFeedback(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!user && mode === 'signup' && signupStep === 'account') {
      setFeedback(null);
      setSignupStep('preferences');
      return;
    }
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
      if (!user && mode === 'signup' && error instanceof AccountRequestError
        && (error.status === 409 || error.fields?.email || error.fields?.password)) setSignupStep('account');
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
  const collectingPreferences = !user && isSignup && signupStep === 'preferences';
  const fields = feedback?.fields ?? {};
  const action = user ? 'Save profile' : isSignup ? 'Create account' : 'Sign in';

  return (
    <div className={`shell ${user ? 'signed-in' : ''}`}>
      <a className="skip-link" href={user && screen === 'genie' ? '#genie-main' : '#account-main'}>Skip to content</a>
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
      <main id="account-main" tabIndex={-1} className={`account-panel${user || isSignup ? ' account-panel-detail' : ''}`} aria-busy={loading || pending} hidden={Boolean(user && screen === 'genie')}>
        {loading ? <p role="status">Checking your session…</p> : (
          <>
            <h1 ref={stepHeading} tabIndex={-1}>{user ? 'Your profile' : action}</h1>
            {user?.email && <p className="account-email">{user.email}</p>}
            {!user && isSignup && <ol className="signup-progress" aria-label="Account setup">
              <li aria-current={!collectingPreferences ? 'step' : undefined}>1. Account</li>
              <li aria-current={collectingPreferences ? 'step' : undefined}>2. Delivery &amp; diet</li>
            </ol>}
            <Message feedback={feedback} />
            <form onSubmit={submit} key={user ? `${user.id}:${JSON.stringify(user.profile)}` : mode}>
              {!user && (
                <fieldset className="form-fields" hidden={collectingPreferences}>
                  <label className="field"><span id="email-label">Email</span>
                    <input name="email" aria-labelledby="email-label" type="email" autoComplete="email" maxLength={254} required {...invalidField('email', fields.email)} />
                    <FieldError name="email" message={fields.email} />
                  </label>
                  <label className="field">
                    <span id="password-label">Password</span>
                    <input name="password" aria-labelledby="password-label" type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} minLength={isSignup ? 12 : undefined} maxLength={128} required {...invalidField('password', fields.password, isSignup ? 'password-help' : undefined)} />
                    {isSignup && <span className="field-hint" id="password-help">Use at least 12 characters.</span>}
                    <FieldError name="password" message={fields.password} />
                  </label>
                </fieldset>
              )}
              {(user || isSignup) && <fieldset className="form-fields" hidden={!user && !collectingPreferences} disabled={!user && !collectingPreferences}>
                <ProfileFields profile={user?.profile} fields={fields} />
              </fieldset>}
              <div className="account-actions">
                {collectingPreferences && <button className="secondary" type="button" disabled={pending} onClick={() => setSignupStep('account')}>Back</button>}
                <button className="primary" type="submit" disabled={pending}>{pending ? 'Please wait…' : !user && isSignup && !collectingPreferences ? 'Continue' : action}</button>
              </div>
            </form>
            {!user && <p className="account-switch">{isSignup ? 'Already have an account?' : 'New to Twiggy?'}{' '}
              <button type="button" onClick={() => chooseMode(isSignup ? 'login' : 'signup')} disabled={pending}>{isSignup ? 'Sign in' : 'Create account'}</button>
            </p>}
          </>
        )}
      </main>
    </div>
  );
}
