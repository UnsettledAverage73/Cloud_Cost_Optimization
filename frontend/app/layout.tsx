import type { Metadata, Viewport } from 'next'
import { MonitoringProvider } from '@/components/monitoring-provider'
import { OptimisticToastProvider } from '@/components/ui/optimistic-toast'
import './globals.css'

export const metadata: Metadata = {
  title: 'CloudPulse — Real-Time AWS FinOps & Cost Optimization',
  description: 'Apple-grade minimalism meets real-time AWS cost optimization, telemetry intelligence, and autonomous EC2 scheduling.',
  generator: 'CloudPulse',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '32x32' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/favicon.ico',
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  colorScheme: 'dark light',
  themeColor: '#09090B',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark bg-[#09090B]" suppressHydrationWarning>
      <head>
        <link rel="dns-prefetch" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-background text-foreground antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        <MonitoringProvider>
          <OptimisticToastProvider>
            {children}
          </OptimisticToastProvider>
        </MonitoringProvider>
      </body>
    </html>
  )
}
