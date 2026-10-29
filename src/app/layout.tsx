import type { Metadata } from 'next'
// Shared styles first, then each feature's; the order is the cascade order.
import './globals.css'
import '@/styles/toasts.css'
import '@/styles/workspace.css'
import '@/styles/vocab.css'
import '@/styles/chat.css'
import { AuthProvider } from '@/components/auth/AuthProvider'
import { ToastProvider } from '@/components/ui/Toast'
import { CreditsToastProvider } from '@/components/ui/CreditsToast'
import { NotificationsProvider } from '@/components/notifications/NotificationsProvider'
import Navbar from '@/components/layout/Navbar'
import ConditionalFooter from '@/components/layout/ConditionalFooter'

export const metadata: Metadata = {
  title: 'Aieo — IELTS Writing Practice',
  description: 'A cozy IELTS writing studio you\'ll love',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@400;500;600;700;800&family=Manrope:wght@300;400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <AuthProvider>
          <ToastProvider>
            <CreditsToastProvider>
              <NotificationsProvider>
                <Navbar />
                <main className="pt-20 min-h-screen relative z-[1]">
                  {children}
                </main>
                <ConditionalFooter />
              </NotificationsProvider>
            </CreditsToastProvider>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  )
}
