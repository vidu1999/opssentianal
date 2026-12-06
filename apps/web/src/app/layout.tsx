import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/components/providers';

export const metadata: Metadata = {
  title: 'OpsSentinel — Enterprise AI Observability & Incident Response',
  description: 'Intelligent Observability. Proactive Reliability. Smarter Incident Response.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070B14] text-slate-100 antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
