import { useCallback, useEffect, useState } from 'react'
import { getStrings } from './i18n.js'
import BookingPage from './pages/BookingPage.jsx'
import PaymentPage from './pages/PaymentPage.jsx'
import PendingPage from './pages/PendingPage.jsx'
import RebookPage from './pages/RebookPage.jsx'
import AdminPage from './pages/AdminPage.jsx'

/**
 * Hash routing (no react-router — deps stay minimal):
 *   #/book?clinic=<slug>&doctor=<id>   or   #/book/:clinicSlug/:doctorId
 *   #/payment/:bookingId
 *   #/pending/:bookingId
 *   #/rebook — rebook after a missed (No-Show) appointment, same payment
 *   #/admin
 * Anything else redirects to #/book.
 * The EN/AR toggle lives in the header above <main>, so it is present and
 * working on every page (book, payment, pending, rebook, admin).
 */
function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/book'
  const [pathPart, queryPart] = raw.split('?')
  const segments = pathPart.split('/').filter(Boolean)
  const query = new URLSearchParams(queryPart || '')
  return { segments, query }
}

export default function App() {
  const [lang, setLang] = useState(() => localStorage.getItem('goclinic-lang') || 'en')
  const [route, setRoute] = useState(parseHash)
  const t = getStrings(lang)

  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  useEffect(() => {
    localStorage.setItem('goclinic-lang', lang)
    document.documentElement.lang = lang
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'
  }, [lang])

  const toggleLang = useCallback(() => setLang((l) => (l === 'en' ? 'ar' : 'en')), [])

  const [page, param1, param2] = route.segments
  const isAdmin = page === 'admin'
  const isPayment = page === 'payment'
  const isPending = page === 'pending'
  const isRebook = page === 'rebook'

  // Route params: /book/:clinicSlug/:doctorId takes precedence over ?clinic=&doctor=
  const clinicSlug = page === 'book' ? param1 || route.query.get('clinic') || 'motasem-clinic' : null
  const doctorId = page === 'book' ? param2 || route.query.get('doctor') || '' : null
  // Rebook uses the same clinic as the booking page (default demo clinic).
  const rebookClinicSlug = route.query.get('clinic') || 'motasem-clinic'

  return (
    <div>
      <header className="topbar">
        <div className="brand">GOclinic <span>— {t.patientBooking}</span></div>
        <nav>
          <a href="#/book" className={!isAdmin ? 'active' : ''}>{t.bookAppointment}</a>
          <a href="#/admin" className={isAdmin ? 'active' : ''}>{t.doctorAdmin}</a>
        </nav>
        <div className="spacer" />
        <button type="button" className="lang-toggle" onClick={toggleLang} aria-label="Switch language / تغيير اللغة">
          {t.language}
        </button>
      </header>

      <div className="subheader">
        <h1 style={{ margin: 0 }}>{isAdmin ? t.doctorAdmin : t.patientBooking}</h1>
        <p>{t.tagline}</p>
      </div>

      <main>
        {isAdmin && <AdminPage t={t} lang={lang} />}
        {isPayment && <PaymentPage t={t} bookingId={param1} />}
        {isPending && <PendingPage t={t} bookingId={param1} />}
        {isRebook && <RebookPage t={t} clinicSlug={rebookClinicSlug} />}
        {!isAdmin && !isPayment && !isPending && !isRebook && (
          <BookingPage t={t} lang={lang} clinicSlug={clinicSlug} doctorId={doctorId} />
        )}
      </main>

      <footer className="footer">{t.footer}</footer>
    </div>
  )
}
