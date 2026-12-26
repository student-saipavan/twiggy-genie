import type { Metadata } from 'next';
import { AdminConsole } from './admin-console';
import './admin.css';

export const metadata: Metadata = { title: 'Twiggy Admin' };

export default function AdminPage() {
  return <AdminConsole />;
}
