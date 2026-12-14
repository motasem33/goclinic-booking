import { useCallback, useEffect, useState } from 'react'
import { ApiError, api, formatDate, formatDateTime, formatMoney } from '../api.js'
import HoldCountdown from '../components/HoldCountdown.jsx'

/**
 * Pending screen — route #/pending/:bookingId.
 * Booking status PendingPaymentConfirmation: shows the hold countdown,
 * polls the booking so a clinic confirm/reject shows up, and explains
 * what happens next. No card payment is involved at any point.
 */
export default function PendingPage({ t, bookingId }) {
  const [booking, setBooking] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [holdExpired, setHoldExpired] = useState(false)

  const load = useCallback(async () => {
    try {
      const b = await api.getBooking(bookingId)
      setBooking(b)
      setError('')
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? t.apiUnreachable : err.message)
    } finally {
      setLoading(false)
    }
  }, [bookingId, t])

  useEffect(() => {
    load()
    // Poll every 30 seconds so a clinic confirm/reject appears without reload.
    const timer = setInterval(load, 30000)
    return () => clearInterval(timer)
  }, [load])

  if (loading) return <div className="page"><p>{t.loading}</p></div>
  if (error && !booking) return <div className="page"><div className="error-box">{error}</div></div>
  if (!booking) return <div className="page"><p>{t.loading}</p></div>

  const status = booking.status || 'PendingPaymentConfirmation'
  const isConfirmed = status === 'Confirmed'
  const isRejected = status === 'Rejected' || status === 'Expired' || status === 'Cancelled'
  const price = booking.amount ?? booking.service?.price
  const currency = booking.currency || booking.service?.currency || 'JOD'

  return (
    <div className="page">
      <div className="small-note small-screen-note">{t.smallScreenNote}</div>
      {error && <div className="error-box">{error}</div>}

      <div className="card">
        <div className="card-head">
          {t.pendingTitle}
          <span className={`badge badge-${status}`}>{status}</span>
        </div>
        <div className="card-body">
          {isConfirmed ? (
            <div className="success-box">
              <strong>{t.paymentConfirmed.replace(/ —.*$/, '')}.</strong> {t.nextConfirmed}
            </div>
          ) : isRejected ? (
            <div className="error-box">
              {status === 'Rejected' ? t.paymentRejected : t.holdExpired} — {t.nextRejected}
            </div>
          ) : (
            <div className="info-note">{t.paymentSubmittedHint}</div>
          )}

          <dl className="kv">
            <dt>{t.patient}</dt><dd>{booking.patientName || booking.patient?.name}</dd>
            <dt>{t.doctor}</dt><dd>{booking.doctorName || booking.doctor?.name}</dd>
            <dt>{t.service}</dt><dd>{booking.serviceName || booking.service?.name}</dd>
            <dt>{t.date}</dt><dd>{formatDate(booking.startUtc || booking.start)}</dd>
            <dt>{t.time}</dt><dd>{formatDateTime(booking.startUtc || booking.start)}</dd>
            <dt>{t.amount}</dt><dd>{formatMoney(price, currency)}</dd>
            <dt>{t.reference}</dt><dd>{booking.paymentReference || booking.reference || '—'}</dd>
            <dt>{t.status}</dt><dd><span className={`badge badge-${status}`}>{status}</span></dd>
            {!isConfirmed && !isRejected && (
              <>
                <dt>{t.holdRemaining}</dt>
                <dd>
                  <HoldCountdown
                    expiresAt={booking.holdExpiresAt || booking.holdExpires}
                    onExpire={() => setHoldExpired(true)}
                  />
                  {holdExpired && <span> — {t.holdExpired}</span>}
                </dd>
              </>
            )}
          </dl>

          <h3 style={{ marginTop: 16 }}>{t.whatHappensNext}</h3>
          <ul className="check-list">
            <li>{t.nextConfirmed}</li>
            <li>{t.nextRejected}</li>
          </ul>
          <div className="small-note" style={{ marginTop: 12 }}>
            <strong>{t.honestLimitTitle}.</strong> {t.honestLimit}
          </div>

          <div className="btn-row">
            <button type="button" className="btn btn-blue" onClick={load}>{t.refreshStatus}</button>
            <a className="btn btn-navy" href="#/book">{t.bookAppointment}</a>
            {(isRejected || holdExpired) && (
              <a className="btn btn-orange" href="#/book">{t.bookAppointment}</a>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
