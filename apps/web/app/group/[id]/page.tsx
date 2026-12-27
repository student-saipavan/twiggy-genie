import type { Metadata } from 'next';
import Link from 'next/link';
import { GroupGuest } from './group-guest';

export const metadata: Metadata = { title: 'Twiggy group order', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <div className="shell">
    <header className="masthead">
      <span className="brand">Twiggy <span>Genie</span></span>
      <Link href="/">Go to Genie</Link>
    </header>
    <main className="account-panel group-guest">
      <h1>Suggest a dish</h1>
      <GroupGuest id={id} />
    </main>
  </div>;
}
